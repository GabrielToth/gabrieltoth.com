-- Persistent private storage for exact affiliate mappings and the async
-- affiliate request queue.
--
-- Access model: service role only. RLS is enabled with a deny-all policy for
-- client roles, and all privileges are explicitly revoked from anon and
-- authenticated (and PUBLIC). RPCs are SECURITY INVOKER, so they execute with
-- the caller's privileges and are only usable by the service role, which
-- bypasses RLS. No SECURITY DEFINER is used: the functions do not need to
-- cross a privilege boundary.
--
-- Tokens are stored as hashes only. The caller (API) generates raw
-- high-entropy tokens and passes only their hashes:
--   p_capability_hash = hash of the request capability token
--   p_lease_hash      = hash of the worker lease token
--   p_client_hash     = hash identifying the submitting client (rate limiting)

-- ============================================================================
-- TABLES
-- ============================================================================

-- Exact source-url -> affiliate link mappings, keyed per platform.
CREATE TABLE IF NOT EXISTS public.affiliate_mappings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    platform TEXT NOT NULL CHECK (platform IN ('mercado-livre', 'hotmart', 'aliexpress', 'shopee')),
    source_url TEXT NOT NULL CHECK (length(source_url) BETWEEN 1 AND 4096),
    affiliate_url TEXT NOT NULL CHECK (length(affiliate_url) BETWEEN 1 AND 4096),
    operator_platform TEXT,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
    revoked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (platform, source_url)
);

-- Async request queue. status: pending -> claimed -> ready | rejected,
-- plus revoked / expired.
CREATE TABLE IF NOT EXISTS public.affiliate_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    platform TEXT NOT NULL CHECK (platform IN ('mercado-livre', 'hotmart', 'aliexpress', 'shopee')),
    source_url TEXT NOT NULL CHECK (length(source_url) BETWEEN 1 AND 4096),
    capability_hash TEXT NOT NULL UNIQUE CHECK (length(capability_hash) BETWEEN 16 AND 256),
    client_hash TEXT CHECK (client_hash IS NULL OR length(client_hash) <= 256),
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'claimed', 'ready', 'rejected', 'revoked', 'expired')),
    mapping_id UUID REFERENCES public.affiliate_mappings(id) ON DELETE SET NULL,
    result_affiliate_url TEXT CHECK (result_affiliate_url IS NULL OR length(result_affiliate_url) <= 4096),
    operator_platform TEXT,
    -- Lease held by the worker that claimed the request (hash only).
    lease_hash TEXT CHECK (lease_hash IS NULL OR length(lease_hash) BETWEEN 16 AND 256),
    lease_expires_at TIMESTAMPTZ,
    expires_at TIMESTAMPTZ NOT NULL,
    claimed_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (
        (status = 'claimed' AND lease_hash IS NOT NULL AND lease_expires_at IS NOT NULL)
        OR (status <> 'claimed')
    )
);

-- Per-platform queue accounting: global and per-client open-item caps.
-- Mutated only inside the queue RPCs under row lock.
CREATE TABLE IF NOT EXISTS public.affiliate_request_rate_limits (
    platform TEXT NOT NULL CHECK (platform IN ('mercado-livre', 'hotmart', 'aliexpress', 'shopee')),
    client_hash TEXT NOT NULL DEFAULT '',
    pending_count INTEGER NOT NULL DEFAULT 0 CHECK (pending_count >= 0),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (platform, client_hash)
);

-- Additional one-way capabilities for atomic duplicate submissions. A
-- deduped queue item can serve several clients without storing or reusing a
-- raw token and without invalidating an earlier client's capability.
CREATE TABLE IF NOT EXISTS public.affiliate_request_capabilities (
    capability_hash TEXT PRIMARY KEY CHECK (length(capability_hash) BETWEEN 16 AND 256),
    request_id UUID NOT NULL REFERENCES public.affiliate_requests(id) ON DELETE CASCADE,
    client_hash TEXT CHECK (client_hash IS NULL OR length(client_hash) <= 256),
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS affiliate_mappings_platform_status_idx
    ON public.affiliate_mappings(platform, status);
CREATE INDEX IF NOT EXISTS affiliate_requests_claimable_idx
    ON public.affiliate_requests(platform, created_at)
    WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS affiliate_requests_lease_expiry_idx
    ON public.affiliate_requests(lease_expires_at)
    WHERE status = 'claimed';
CREATE INDEX IF NOT EXISTS affiliate_requests_client_pending_idx
    ON public.affiliate_requests(platform, client_hash)
    WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS affiliate_request_capabilities_request_id_idx
    ON public.affiliate_request_capabilities(request_id);
CREATE INDEX IF NOT EXISTS affiliate_requests_retention_idx
    ON public.affiliate_requests(platform, updated_at)
    WHERE status IN ('ready', 'rejected', 'revoked', 'expired');

-- ============================================================================
-- RLS + PRIVILEGE LOCKDOWN
-- ============================================================================

ALTER TABLE public.affiliate_mappings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.affiliate_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.affiliate_request_rate_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.affiliate_request_capabilities ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS affiliate_mappings_deny_client_access ON public.affiliate_mappings;
CREATE POLICY affiliate_mappings_deny_client_access
    ON public.affiliate_mappings FOR ALL USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS affiliate_requests_deny_client_access ON public.affiliate_requests;
CREATE POLICY affiliate_requests_deny_client_access
    ON public.affiliate_requests FOR ALL USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS affiliate_request_rate_limits_deny_client_access ON public.affiliate_request_rate_limits;
CREATE POLICY affiliate_request_rate_limits_deny_client_access
    ON public.affiliate_request_rate_limits FOR ALL USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS affiliate_request_capabilities_deny_client_access ON public.affiliate_request_capabilities;
CREATE POLICY affiliate_request_capabilities_deny_client_access
    ON public.affiliate_request_capabilities FOR ALL USING (false) WITH CHECK (false);

REVOKE ALL ON public.affiliate_mappings FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.affiliate_requests FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.affiliate_request_rate_limits FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.affiliate_request_capabilities FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.affiliate_mappings, public.affiliate_requests,
    public.affiliate_request_rate_limits, public.affiliate_request_capabilities
    TO service_role;

-- ============================================================================
-- INTERNAL HELPERS (not part of the public RPC surface)
-- ============================================================================

-- Lazily expire overdue pending/claimed requests and fix open/pending counters.
CREATE OR REPLACE FUNCTION public.affiliate_request_expire_stale(p_platform TEXT)
RETURNS VOID
LANGUAGE plpgsql
AS $$
BEGIN
    WITH candidates AS (
        SELECT id, client_hash
        FROM public.affiliate_requests
        WHERE platform = p_platform AND status IN ('pending', 'claimed')
          AND expires_at <= NOW()
        FOR UPDATE
    ), expired AS (
        UPDATE public.affiliate_requests r
        SET status = 'expired', lease_hash = NULL, lease_expires_at = NULL, updated_at = NOW()
        FROM candidates c
        WHERE r.id = c.id
        RETURNING c.id, c.client_hash
    ), global_count AS (
        SELECT count(*) AS n FROM expired
    ), client_counts AS (
        SELECT COALESCE(client_hash, '') AS client_hash, count(*) AS n
        FROM expired
        WHERE COALESCE(client_hash, '') <> ''
        GROUP BY COALESCE(client_hash, '')
    ), adjustments AS (
        SELECT ''::TEXT AS client_hash, n FROM global_count
        UNION ALL
        SELECT client_hash, n FROM client_counts
    )
    UPDATE public.affiliate_request_rate_limits rl
    SET pending_count = GREATEST(rl.pending_count - c.n, 0), updated_at = NOW()
    FROM adjustments c
    WHERE rl.platform = p_platform AND rl.client_hash = c.client_hash;
END;
$$;

-- Return claimed requests with an expired lease to the pending pool.
CREATE OR REPLACE FUNCTION public.affiliate_request_release_stale_leases(p_platform TEXT)
RETURNS VOID
LANGUAGE plpgsql
AS $$
BEGIN
    UPDATE public.affiliate_requests
    SET status = 'pending', lease_hash = NULL, lease_expires_at = NULL,
        claimed_at = NULL, updated_at = NOW()
    WHERE platform = p_platform AND status = 'claimed' AND lease_expires_at <= NOW()
      AND expires_at > NOW();
END;
$$;

-- ============================================================================
-- RPCs (SECURITY INVOKER — service role only, JSON results)
-- ============================================================================

-- Submit a request. Dedupes against an active mapping (returns ready +
-- affiliateUrl) and against an open request for the same platform + url.
-- Enforces the global queue cap and the per-client pending cap.
CREATE OR REPLACE FUNCTION public.affiliate_request_submit(
    p_platform TEXT,
    p_source_url TEXT,
    p_capability_hash TEXT,
    p_client_hash TEXT,
    p_ttl_seconds INTEGER,
    p_max_pending_for_client INTEGER,
    p_max_queue_size INTEGER
)
RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
    v_mapping public.affiliate_mappings%ROWTYPE;
    v_existing public.affiliate_requests%ROWTYPE;
    v_global_pending INTEGER;
    v_client_pending INTEGER;
    v_capability_count INTEGER;
    v_client TEXT := COALESCE(p_client_hash, '');
    v_id UUID;
BEGIN
    IF p_platform IS NULL OR length(p_platform) NOT BETWEEN 1 AND 64
        OR p_source_url IS NULL OR length(p_source_url) NOT BETWEEN 1 AND 4096
        OR p_capability_hash IS NULL OR length(p_capability_hash) NOT BETWEEN 16 AND 256
        OR p_ttl_seconds IS NULL OR p_ttl_seconds <= 0
        OR p_max_pending_for_client IS NULL OR p_max_pending_for_client <= 0
        OR p_max_queue_size IS NULL OR p_max_queue_size <= 0 THEN
        RAISE EXCEPTION 'invalid affiliate request arguments' USING ERRCODE = '22023';
    END IF;

    -- Serialize submissions for the same product so dedupe is race-free.
    PERFORM pg_advisory_xact_lock(hashtextextended('affiliate:' || p_platform || ':' || p_source_url, 0));

    PERFORM public.affiliate_request_expire_stale(p_platform);

    -- Keep terminal queue history and capabilities for 30 days for status
    -- checks, then remove old private rows on the next submission.
    DELETE FROM public.affiliate_requests
    WHERE platform = p_platform
      AND status IN ('ready', 'rejected', 'revoked', 'expired')
      AND updated_at < NOW() - INTERVAL '30 days';

    SELECT * INTO v_mapping
    FROM public.affiliate_mappings
    WHERE platform = p_platform AND source_url = p_source_url AND status = 'active';

    IF FOUND THEN
        RETURN jsonb_build_object('status', 'ready', 'affiliateUrl', v_mapping.affiliate_url, 'deduped', true);
    END IF;

    SELECT * INTO v_existing
    FROM public.affiliate_requests
    WHERE platform = p_platform AND source_url = p_source_url
      AND status IN ('pending', 'claimed')
    ORDER BY created_at
    LIMIT 1
    FOR UPDATE;

    IF FOUND THEN
        SELECT count(*) INTO v_capability_count
        FROM public.affiliate_request_capabilities
        WHERE request_id = v_existing.id AND expires_at > NOW();
        IF v_capability_count >= 25 THEN
            RAISE EXCEPTION 'too many capabilities for this affiliate request'
                USING ERRCODE = '53400';
        END IF;
        INSERT INTO public.affiliate_request_capabilities (
            capability_hash, request_id, client_hash, expires_at
        ) VALUES (
            p_capability_hash, v_existing.id, NULLIF(v_client, ''), v_existing.expires_at
        ) ON CONFLICT (capability_hash) DO NOTHING;
        RETURN jsonb_build_object('status', v_existing.status, 'requestId', v_existing.id, 'deduped', true);
    END IF;

    -- Lock the platform-global counter row (client_hash '') to serialize caps.
    INSERT INTO public.affiliate_request_rate_limits (platform, client_hash)
    VALUES (p_platform, '')
    ON CONFLICT (platform, client_hash) DO NOTHING;

    SELECT pending_count INTO v_global_pending
    FROM public.affiliate_request_rate_limits
    WHERE platform = p_platform AND client_hash = ''
    FOR UPDATE;

    IF v_client <> '' THEN
        INSERT INTO public.affiliate_request_rate_limits (platform, client_hash)
        VALUES (p_platform, v_client)
        ON CONFLICT (platform, client_hash) DO NOTHING;

        SELECT pending_count INTO v_client_pending
        FROM public.affiliate_request_rate_limits
        WHERE platform = p_platform AND client_hash = v_client
        FOR UPDATE;
    ELSE
        v_client_pending := v_global_pending;
    END IF;

    IF v_global_pending >= p_max_queue_size OR v_client_pending >= p_max_pending_for_client THEN
        RAISE EXCEPTION 'affiliate request rate limit exceeded for platform %', p_platform
            USING ERRCODE = '53400';
    END IF;

    INSERT INTO public.affiliate_requests (
        platform, source_url, capability_hash, client_hash, status, expires_at
    ) VALUES (
        p_platform, p_source_url, p_capability_hash, NULLIF(v_client, ''), 'pending',
        NOW() + make_interval(secs => p_ttl_seconds)
    )
    RETURNING id INTO v_id;

    INSERT INTO public.affiliate_request_capabilities (
        capability_hash, request_id, client_hash, expires_at
    ) VALUES (
        p_capability_hash, v_id, NULLIF(v_client, ''),
        NOW() + make_interval(secs => p_ttl_seconds)
    ) ON CONFLICT (capability_hash) DO NOTHING;

    UPDATE public.affiliate_request_rate_limits
    SET pending_count = pending_count + 1, updated_at = NOW()
    WHERE platform = p_platform AND client_hash IN ('', v_client);

    RETURN jsonb_build_object('status', 'pending', 'requestId', v_id, 'deduped', false);
END;
$$;

-- Public status shape for a request, looked up by capability token hash.
CREATE OR REPLACE FUNCTION public.affiliate_request_status(
    p_capability_hash TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
    v_req public.affiliate_requests%ROWTYPE;
    v_capability_expires_at TIMESTAMPTZ;
    v_request_id UUID;
BEGIN
    SELECT * INTO v_req
    FROM public.affiliate_requests
    WHERE capability_hash = p_capability_hash
    FOR UPDATE;

    IF NOT FOUND THEN
        SELECT c.request_id, c.expires_at
        INTO v_request_id, v_capability_expires_at
        FROM public.affiliate_request_capabilities c
        WHERE c.capability_hash = p_capability_hash;
        IF NOT FOUND THEN
            RETURN jsonb_build_object('status', 'unknown');
        END IF;
        SELECT * INTO v_req
        FROM public.affiliate_requests
        WHERE id = v_request_id
        FOR UPDATE;
        IF NOT FOUND THEN
            RETURN jsonb_build_object('status', 'unknown');
        END IF;
    ELSE
        v_capability_expires_at := v_req.expires_at;
    END IF;

    IF v_capability_expires_at <= NOW() THEN
        RETURN jsonb_build_object('status', 'expired');
    END IF;

    IF v_req.status IN ('pending', 'claimed') AND v_req.expires_at <= NOW() THEN
        UPDATE public.affiliate_requests
        SET status = 'expired', lease_hash = NULL, lease_expires_at = NULL, updated_at = NOW()
        WHERE id = v_req.id;
        UPDATE public.affiliate_request_rate_limits
        SET pending_count = GREATEST(pending_count - 1, 0), updated_at = NOW()
        WHERE platform = v_req.platform AND client_hash = '';
        IF v_req.client_hash IS NOT NULL THEN
            UPDATE public.affiliate_request_rate_limits
            SET pending_count = GREATEST(pending_count - 1, 0), updated_at = NOW()
            WHERE platform = v_req.platform AND client_hash = v_req.client_hash;
        END IF;
        v_req.status := 'expired';
    END IF;

    RETURN jsonb_build_object(
        'status', v_req.status,
        'requestId', v_req.id,
        'platform', v_req.platform,
        'affiliateUrl', v_req.result_affiliate_url,
        'expiresAt', v_req.expires_at
    );
END;
$$;

-- Claim the oldest pending request for a platform. The caller generates the
-- raw lease token and passes only p_lease_hash. Stale leases are released
-- first. Returns {} when nothing is claimable.
CREATE OR REPLACE FUNCTION public.affiliate_request_claim(
    p_platform TEXT,
    p_lease_hash TEXT,
    p_lease_seconds INTEGER
)
RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
    v_req public.affiliate_requests%ROWTYPE;
    v_lease_until TIMESTAMPTZ;
BEGIN
    IF p_platform IS NULL OR length(p_platform) = 0
        OR p_lease_hash IS NULL OR length(p_lease_hash) NOT BETWEEN 16 AND 256
        OR p_lease_seconds IS NULL OR p_lease_seconds <= 0 THEN
        RAISE EXCEPTION 'invalid lease arguments' USING ERRCODE = '22023';
    END IF;

    PERFORM public.affiliate_request_expire_stale(p_platform);
    PERFORM public.affiliate_request_release_stale_leases(p_platform);

    SELECT * INTO v_req
    FROM public.affiliate_requests
    WHERE platform = p_platform AND status = 'pending' AND expires_at > NOW()
    ORDER BY created_at
    LIMIT 1
    FOR UPDATE SKIP LOCKED;

    IF NOT FOUND THEN
        RETURN '{}'::JSONB;
    END IF;

    v_lease_until := NOW() + make_interval(secs => p_lease_seconds);

    UPDATE public.affiliate_requests
    SET status = 'claimed', lease_hash = p_lease_hash,
        lease_expires_at = v_lease_until, claimed_at = NOW(), updated_at = NOW()
    WHERE id = v_req.id;

    RETURN jsonb_build_object(
        'status', 'claimed',
        'requestId', v_req.id,
        'sourceUrl', v_req.source_url,
        'platform', v_req.platform,
        'leaseExpiresAt', v_lease_until
    );
END;
$$;

-- Complete a claimed request: persists the exact mapping and marks it ready.
-- Fails on a stale or mismatched lease.
CREATE OR REPLACE FUNCTION public.affiliate_request_complete(
    p_id UUID,
    p_lease_hash TEXT,
    p_affiliate_url TEXT,
    p_operator_platform TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
    v_req public.affiliate_requests%ROWTYPE;
    v_mapping_id UUID;
BEGIN
    IF p_affiliate_url IS NULL OR length(p_affiliate_url) NOT BETWEEN 1 AND 4096 THEN
        RAISE EXCEPTION 'invalid affiliate url' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_req FROM public.affiliate_requests WHERE id = p_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'affiliate request not found' USING ERRCODE = 'P0002';
    END IF;

    PERFORM pg_advisory_xact_lock(hashtextextended('affiliate:' || v_req.platform || ':' || v_req.source_url, 0));
    SELECT * INTO v_req FROM public.affiliate_requests WHERE id = p_id FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'affiliate request not found' USING ERRCODE = 'P0002';
    END IF;

    IF v_req.status <> 'claimed'
        OR v_req.lease_hash IS DISTINCT FROM p_lease_hash
        OR p_operator_platform IS DISTINCT FROM v_req.platform
        OR v_req.expires_at <= NOW()
        OR v_req.lease_expires_at IS NULL OR v_req.lease_expires_at <= NOW() THEN
        RAISE EXCEPTION 'stale or mismatched lease' USING ERRCODE = '40001';
    END IF;

    INSERT INTO public.affiliate_mappings (platform, source_url, affiliate_url, operator_platform, status)
    VALUES (v_req.platform, v_req.source_url, p_affiliate_url, p_operator_platform, 'active')
    ON CONFLICT (platform, source_url) DO UPDATE
        SET affiliate_url = EXCLUDED.affiliate_url,
            operator_platform = EXCLUDED.operator_platform,
            status = 'active',
            revoked_at = NULL,
            updated_at = NOW()
    RETURNING id INTO v_mapping_id;

    UPDATE public.affiliate_requests
    SET status = 'ready', mapping_id = v_mapping_id, result_affiliate_url = p_affiliate_url,
        operator_platform = p_operator_platform,
        lease_hash = NULL, lease_expires_at = NULL, completed_at = NOW(), updated_at = NOW()
    WHERE id = v_req.id;

    UPDATE public.affiliate_request_rate_limits
    SET pending_count = GREATEST(pending_count - 1, 0), updated_at = NOW()
    WHERE platform = v_req.platform AND client_hash = '';
    IF v_req.client_hash IS NOT NULL THEN
        UPDATE public.affiliate_request_rate_limits
        SET pending_count = GREATEST(pending_count - 1, 0), updated_at = NOW()
        WHERE platform = v_req.platform AND client_hash = v_req.client_hash;
    END IF;

    RETURN jsonb_build_object('status', 'ready', 'requestId', v_req.id,
        'affiliateUrl', p_affiliate_url, 'mappingId', v_mapping_id);
END;
$$;

-- Release a claim back to pending (worker abort). Requires the live lease.
CREATE OR REPLACE FUNCTION public.affiliate_request_release(
    p_id UUID,
    p_lease_hash TEXT,
    p_platform TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
    v_req public.affiliate_requests%ROWTYPE;
BEGIN
    SELECT * INTO v_req FROM public.affiliate_requests WHERE id = p_id FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'affiliate request not found' USING ERRCODE = 'P0002';
    END IF;

    IF v_req.status <> 'claimed'
        OR v_req.lease_hash IS DISTINCT FROM p_lease_hash
        OR v_req.platform IS DISTINCT FROM p_platform
        OR v_req.expires_at <= NOW()
        OR v_req.lease_expires_at IS NULL OR v_req.lease_expires_at <= NOW() THEN
        RAISE EXCEPTION 'stale or mismatched lease' USING ERRCODE = '40001';
    END IF;

    UPDATE public.affiliate_requests
    SET status = 'pending', lease_hash = NULL, lease_expires_at = NULL,
        claimed_at = NULL, updated_at = NOW()
    WHERE id = v_req.id;

    RETURN jsonb_build_object('status', 'pending', 'requestId', v_req.id);
END;
$$;

-- Reject a claimed request. Requires the live lease.
CREATE OR REPLACE FUNCTION public.affiliate_request_reject(
    p_id UUID,
    p_lease_hash TEXT,
    p_platform TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
    v_req public.affiliate_requests%ROWTYPE;
BEGIN
    SELECT * INTO v_req FROM public.affiliate_requests WHERE id = p_id FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'affiliate request not found' USING ERRCODE = 'P0002';
    END IF;

    IF v_req.status <> 'claimed'
        OR v_req.lease_hash IS DISTINCT FROM p_lease_hash
        OR v_req.platform IS DISTINCT FROM p_platform
        OR v_req.expires_at <= NOW()
        OR v_req.lease_expires_at IS NULL OR v_req.lease_expires_at <= NOW() THEN
        RAISE EXCEPTION 'stale or mismatched lease' USING ERRCODE = '40001';
    END IF;

    UPDATE public.affiliate_requests
    SET status = 'rejected', lease_hash = NULL, lease_expires_at = NULL,
        completed_at = NOW(), updated_at = NOW()
    WHERE id = v_req.id;

    UPDATE public.affiliate_request_rate_limits
    SET pending_count = GREATEST(pending_count - 1, 0), updated_at = NOW()
    WHERE platform = v_req.platform AND client_hash = '';
    IF v_req.client_hash IS NOT NULL THEN
        UPDATE public.affiliate_request_rate_limits
        SET pending_count = GREATEST(pending_count - 1, 0), updated_at = NOW()
        WHERE platform = v_req.platform AND client_hash = v_req.client_hash;
    END IF;

    RETURN jsonb_build_object('status', 'rejected', 'requestId', v_req.id);
END;
$$;

-- Directly register an exact mapping (no queue). Reactivates a revoked one.
CREATE OR REPLACE FUNCTION public.affiliate_request_register(
    p_platform TEXT,
    p_source_url TEXT,
    p_affiliate_url TEXT,
    p_operator_platform TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
    v_id UUID;
BEGIN
    IF p_platform IS NULL OR p_platform NOT IN ('mercado-livre', 'hotmart', 'aliexpress', 'shopee')
        OR p_source_url IS NULL OR length(p_source_url) NOT BETWEEN 1 AND 4096
        OR p_affiliate_url IS NULL OR length(p_affiliate_url) NOT BETWEEN 1 AND 4096
        OR p_operator_platform IS DISTINCT FROM p_platform THEN
        RAISE EXCEPTION 'invalid mapping arguments' USING ERRCODE = '22023';
    END IF;

    PERFORM pg_advisory_xact_lock(hashtextextended('affiliate:' || p_platform || ':' || p_source_url, 0));

    INSERT INTO public.affiliate_mappings (platform, source_url, affiliate_url, operator_platform, status)
    VALUES (p_platform, p_source_url, p_affiliate_url, p_operator_platform, 'active')
    ON CONFLICT (platform, source_url) DO UPDATE
        SET affiliate_url = EXCLUDED.affiliate_url,
            operator_platform = EXCLUDED.operator_platform,
            status = 'active',
            revoked_at = NULL,
            updated_at = NOW()
    RETURNING id INTO v_id;

    WITH open_requests AS (
        SELECT id, client_hash
        FROM public.affiliate_requests
        WHERE platform = p_platform AND source_url = p_source_url
          AND status IN ('pending', 'claimed')
        FOR UPDATE
    ), ready_requests AS (
        UPDATE public.affiliate_requests r
        SET status = 'ready', mapping_id = v_id,
            result_affiliate_url = p_affiliate_url,
            operator_platform = p_operator_platform,
            lease_hash = NULL, lease_expires_at = NULL,
            completed_at = NOW(), updated_at = NOW()
        FROM open_requests o
        WHERE r.id = o.id
        RETURNING o.client_hash
    ), global_count AS (
        SELECT count(*) AS n FROM ready_requests
    ), client_counts AS (
        SELECT COALESCE(client_hash, '') AS client_hash, count(*) AS n
        FROM ready_requests WHERE COALESCE(client_hash, '') <> ''
        GROUP BY COALESCE(client_hash, '')
    ), adjustments AS (
        SELECT ''::TEXT AS client_hash, n FROM global_count
        UNION ALL
        SELECT client_hash, n FROM client_counts
    )
    UPDATE public.affiliate_request_rate_limits rl
    SET pending_count = GREATEST(rl.pending_count - c.n, 0), updated_at = NOW()
    FROM adjustments c
    WHERE rl.platform = p_platform AND rl.client_hash = c.client_hash;

    RETURN jsonb_build_object('status', 'active', 'mappingId', v_id, 'affiliateUrl', p_affiliate_url);
END;
$$;

-- Revoke a mapping and any still-open requests for the same source url.
CREATE OR REPLACE FUNCTION public.affiliate_request_revoke(
    p_platform TEXT,
    p_source_url TEXT,
    p_operator_platform TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
    v_id UUID;
    v_pending INTEGER := 0;
BEGIN
    IF p_platform IS NULL OR p_platform NOT IN ('mercado-livre', 'hotmart', 'aliexpress', 'shopee')
        OR p_source_url IS NULL OR length(p_source_url) NOT BETWEEN 1 AND 4096
        OR p_operator_platform IS DISTINCT FROM p_platform THEN
        RAISE EXCEPTION 'invalid revoke arguments' USING ERRCODE = '22023';
    END IF;

    PERFORM pg_advisory_xact_lock(hashtextextended('affiliate:' || p_platform || ':' || p_source_url, 0));
    UPDATE public.affiliate_mappings
    SET status = 'revoked', revoked_at = NOW(),
        operator_platform = COALESCE(p_operator_platform, operator_platform), updated_at = NOW()
    WHERE platform = p_platform AND source_url = p_source_url AND status = 'active'
    RETURNING id INTO v_id;

    WITH open_requests AS (
        SELECT id, client_hash
        FROM public.affiliate_requests
        WHERE platform = p_platform AND source_url = p_source_url
          AND status IN ('pending', 'claimed')
        FOR UPDATE
    ), revoked AS (
        UPDATE public.affiliate_requests r
        SET status = 'revoked', lease_hash = NULL, lease_expires_at = NULL, updated_at = NOW()
        FROM open_requests o
        WHERE r.id = o.id
        RETURNING o.client_hash
    ), global_count AS (
        SELECT count(*) AS n FROM revoked
    ), client_counts AS (
        SELECT COALESCE(client_hash, '') AS client_hash, count(*) AS n
        FROM revoked WHERE COALESCE(client_hash, '') <> ''
        GROUP BY COALESCE(client_hash, '')
    ), adjustments AS (
        SELECT ''::TEXT AS client_hash, n FROM global_count
        UNION ALL
        SELECT client_hash, n FROM client_counts
    ), adjusted AS (
        UPDATE public.affiliate_request_rate_limits rl
        SET pending_count = GREATEST(rl.pending_count - c.n, 0), updated_at = NOW()
        FROM adjustments c
        WHERE rl.platform = p_platform AND rl.client_hash = c.client_hash
        RETURNING CASE WHEN c.client_hash = '' THEN c.n ELSE 0 END AS n
    )
    SELECT COALESCE(sum(n), 0) INTO v_pending FROM adjusted;

    UPDATE public.affiliate_requests
    SET status = 'revoked', result_affiliate_url = NULL, updated_at = NOW()
    WHERE platform = p_platform AND source_url = p_source_url AND status = 'ready';

    RETURN jsonb_build_object(
        'status', CASE WHEN v_id IS NULL THEN 'not_found' ELSE 'revoked' END,
        'mappingId', v_id,
        'requestsRevoked', v_pending
    );
END;
$$;

REVOKE ALL ON FUNCTION public.affiliate_request_expire_stale(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.affiliate_request_release_stale_leases(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.affiliate_request_submit(TEXT, TEXT, TEXT, TEXT, INTEGER, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.affiliate_request_status(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.affiliate_request_claim(TEXT, TEXT, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.affiliate_request_complete(UUID, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.affiliate_request_release(UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.affiliate_request_reject(UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.affiliate_request_register(TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.affiliate_request_revoke(TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.affiliate_request_expire_stale(TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.affiliate_request_release_stale_leases(TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.affiliate_request_submit(TEXT, TEXT, TEXT, TEXT, INTEGER, INTEGER, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.affiliate_request_status(TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.affiliate_request_claim(TEXT, TEXT, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.affiliate_request_complete(UUID, TEXT, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.affiliate_request_release(UUID, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.affiliate_request_reject(UUID, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.affiliate_request_register(TEXT, TEXT, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.affiliate_request_revoke(TEXT, TEXT, TEXT) TO service_role;
