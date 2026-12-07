-- LGPD/GDPR data-subject request tracking.
ALTER TABLE public.users
    ADD COLUMN IF NOT EXISTS deletion_requested_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS deletion_scheduled_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS public.privacy_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    type TEXT NOT NULL CHECK (type IN ('access', 'rectification', 'erasure', 'revoke_platform', 'export')),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'under_review', 'completed', 'canceled', 'failed')),
    platform TEXT CHECK (platform IS NULL OR platform IN ('youtube', 'facebook', 'instagram', 'tiktok', 'twitter', 'linkedin', 'twitch', 'kick', 'kwai')),
    reason TEXT CHECK (reason IS NULL OR length(reason) <= 2000),
    admin_notes TEXT CHECK (admin_notes IS NULL OR length(admin_notes) <= 2000),
    assigned_admin_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
    processed_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS privacy_requests_user_created_idx ON public.privacy_requests(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS privacy_requests_pending_idx ON public.privacy_requests(created_at) WHERE status IN ('pending', 'under_review');
CREATE INDEX IF NOT EXISTS users_deletion_scheduled_idx ON public.users(deletion_scheduled_at) WHERE deletion_scheduled_at IS NOT NULL;
ALTER TABLE public.privacy_requests ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS privacy_requests_deny_client_access ON public.privacy_requests;
CREATE POLICY privacy_requests_deny_client_access ON public.privacy_requests FOR ALL USING (false) WITH CHECK (false);
