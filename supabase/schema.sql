-- Canonical database schema (consolidated). Apply via: npx supabase db push
-- This is the single source of truth for ALL tables.
-- Individual migration files are removed after consolidation.
-- Last consolidated: 2026-06-22

-- ============================================================================
-- 1. USERS TABLE (unified: password + OAuth)
-- ============================================================================
-- Single user table supporting both Argon2id password auth and OAuth providers.
-- password_hash is nullable for OAuth-first users who haven't set a password yet.

CREATE TABLE IF NOT EXISTS public.users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

  -- Core identity
  email TEXT UNIQUE NOT NULL,
  name TEXT,

  -- Password auth (Argon2id only)
  password_hash TEXT,
  password_algorithm TEXT DEFAULT 'argon2id'
    CHECK (password_algorithm IN ('argon2id')),

  -- OAuth identity
  oauth_provider TEXT,
  oauth_id TEXT,
  oauth_email TEXT,
  picture TEXT,

  -- Personal data
  phone TEXT,
  birth_date DATE,

  -- Account status
  deletion_requested_at TIMESTAMPTZ,
  deletion_scheduled_at TIMESTAMPTZ,
  is_active BOOLEAN DEFAULT true,
  email_verified BOOLEAN DEFAULT false,
  email_verified_at TIMESTAMPTZ,
  account_completion_status TEXT DEFAULT 'pending'
    CHECK (account_completion_status IN ('pending', 'completed')),
  account_completed_at TIMESTAMPTZ,

  -- Timestamps
  created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  last_login TIMESTAMPTZ,

  -- Flexible metadata
  metadata JSONB DEFAULT '{}',

  -- Unique constraint per OAuth provider
  UNIQUE(oauth_provider, oauth_id)
);

CREATE INDEX IF NOT EXISTS idx_users_email ON public.users(email);
CREATE INDEX IF NOT EXISTS idx_users_oauth ON public.users(oauth_provider, oauth_id);
CREATE INDEX IF NOT EXISTS idx_users_account_status ON public.users(account_completion_status);
CREATE INDEX IF NOT EXISTS idx_users_created_at ON public.users(created_at);
CREATE INDEX IF NOT EXISTS idx_users_last_login ON public.users(last_login);
CREATE INDEX IF NOT EXISTS users_deletion_scheduled_idx ON public.users(deletion_scheduled_at) WHERE deletion_scheduled_at IS NOT NULL;

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;

CREATE POLICY IF NOT EXISTS "Users can view own data"
  ON public.users FOR SELECT
  USING (id = auth.uid());

CREATE POLICY IF NOT EXISTS "System can insert users"
  ON public.users FOR INSERT
  WITH CHECK (true);

CREATE POLICY IF NOT EXISTS "Users can update own data"
  ON public.users FOR UPDATE
  USING (id = auth.uid())
  WITH CHECK (id = auth.uid());

-- ============================================================================
-- 2. PROFILES TABLE
-- ============================================================================
-- Extended profile data per user. One-to-one with users(id).

CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  display_name TEXT,
  avatar_url TEXT,
  credits_balance NUMERIC(12, 2) DEFAULT 0.00 NOT NULL
    CONSTRAINT profiles_credits_balance_check CHECK (credits_balance >= 0),
  created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_profiles_id ON public.profiles(id);

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

CREATE POLICY IF NOT EXISTS "Users can view own profile"
  ON public.profiles FOR SELECT
  USING (id = auth.uid());

CREATE POLICY IF NOT EXISTS "System can insert profiles"
  ON public.profiles FOR INSERT
  WITH CHECK (true);

CREATE POLICY IF NOT EXISTS "Users can update own profile"
  ON public.profiles FOR UPDATE
  USING (id = auth.uid())
  WITH CHECK (id = auth.uid());

-- ============================================================================
-- 3. RATE_LIMIT_RECORDS TABLE
-- ============================================================================
-- Tracks failed authentication attempts for brute-force protection.

CREATE TABLE IF NOT EXISTS public.rate_limit_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT UNIQUE NOT NULL,
  failed_attempts INTEGER DEFAULT 0 NOT NULL,
  last_attempt TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  locked_until TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rate_limit_email ON public.rate_limit_records(email);
CREATE INDEX IF NOT EXISTS idx_rate_limit_locked ON public.rate_limit_records(locked_until);
CREATE INDEX IF NOT EXISTS idx_rate_limit_last_attempt ON public.rate_limit_records(last_attempt);

ALTER TABLE public.rate_limit_records ENABLE ROW LEVEL SECURITY;

CREATE POLICY IF NOT EXISTS "System only access"
  ON public.rate_limit_records FOR ALL
  USING (false)
  WITH CHECK (false);

-- ============================================================================
-- 4. AUDIT_LOGS TABLE
-- ============================================================================
-- Immutable log of all authentication and security events.

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type TEXT NOT NULL,
  email TEXT,
  user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  attempt_count INTEGER,
  old_algorithm TEXT,
  new_algorithm TEXT,
  error_code TEXT,
  error_message TEXT,
  captcha_provider TEXT,
  captcha_success BOOLEAN,
  ip_address INET,
  user_agent TEXT,
  details JSONB DEFAULT '{}',
  timestamp TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_email ON public.audit_logs(email);
CREATE INDEX IF NOT EXISTS idx_audit_user_id ON public.audit_logs(user_id);
CREATE INDEX IF NOT EXISTS idx_audit_timestamp ON public.audit_logs(timestamp);
CREATE INDEX IF NOT EXISTS idx_audit_event_type ON public.audit_logs(event_type);
CREATE INDEX IF NOT EXISTS idx_audit_event_timestamp ON public.audit_logs(event_type, timestamp);

ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

CREATE POLICY IF NOT EXISTS "Users can view own audit logs"
  ON public.audit_logs FOR SELECT
  USING (user_id = auth.uid());

CREATE POLICY IF NOT EXISTS "System can insert audit logs"
  ON public.audit_logs FOR INSERT
  WITH CHECK (true);

-- ============================================================================
-- 5. SESSIONS TABLE
-- ============================================================================
-- Active user sessions with expiration.

CREATE TABLE IF NOT EXISTS public.sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  ip_address TEXT,
  user_agent TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON public.sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_token_hash ON public.sessions(token_hash);
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON public.sessions(expires_at);

ALTER TABLE public.sessions ENABLE ROW LEVEL SECURITY;

CREATE POLICY IF NOT EXISTS "Users can view own sessions"
  ON public.sessions FOR SELECT
  USING (user_id = auth.uid());

CREATE POLICY IF NOT EXISTS "Users can delete own sessions"
  ON public.sessions FOR DELETE
  USING (user_id = auth.uid());

-- ============================================================================
-- PRIVACY REQUESTS (LGPD/GDPR data subject rights)
-- ============================================================================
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
ALTER TABLE public.privacy_requests ENABLE ROW LEVEL SECURITY;
CREATE POLICY IF NOT EXISTS privacy_requests_deny_client_access ON public.privacy_requests FOR ALL USING (false) WITH CHECK (false);

-- ============================================================================
-- 6. REMEMBER_ME_TOKENS TABLE
-- ============================================================================
-- Long-lived tokens for persistent sessions.

CREATE TABLE IF NOT EXISTS public.remember_me_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  ip_address TEXT,
  user_agent TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_remember_me_tokens_user_id ON public.remember_me_tokens(user_id);
CREATE INDEX IF NOT EXISTS idx_remember_me_tokens_token_hash ON public.remember_me_tokens(token_hash);
CREATE INDEX IF NOT EXISTS idx_remember_me_tokens_expires_at ON public.remember_me_tokens(expires_at);

ALTER TABLE public.remember_me_tokens ENABLE ROW LEVEL SECURITY;

CREATE POLICY IF NOT EXISTS "Users can manage own remember tokens"
  ON public.remember_me_tokens FOR ALL
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- ============================================================================
-- 7. CSRF_TOKENS TABLE
-- ============================================================================
-- Server-side CSRF token storage for form protection.

CREATE TABLE IF NOT EXISTS public.csrf_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_csrf_tokens_hash ON public.csrf_tokens(token_hash);
CREATE INDEX IF NOT EXISTS idx_csrf_tokens_expires_at ON public.csrf_tokens(expires_at);

ALTER TABLE public.csrf_tokens ENABLE ROW LEVEL SECURITY;

CREATE POLICY IF NOT EXISTS "System only access"
  ON public.csrf_tokens FOR ALL
  USING (false)
  WITH CHECK (false);

-- ============================================================================
-- 8. EMAIL_VERIFICATION_TOKENS TABLE
-- ============================================================================
-- Tokens for email verification during registration.

CREATE TABLE IF NOT EXISTS public.email_verification_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  token TEXT UNIQUE NOT NULL,
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  verified_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_email_verification_tokens_token ON public.email_verification_tokens(token);
CREATE INDEX IF NOT EXISTS idx_email_verification_tokens_user_id ON public.email_verification_tokens(user_id);
CREATE INDEX IF NOT EXISTS idx_email_verification_tokens_expires_at ON public.email_verification_tokens(expires_at);

ALTER TABLE public.email_verification_tokens ENABLE ROW LEVEL SECURITY;

CREATE POLICY IF NOT EXISTS "System only access"
  ON public.email_verification_tokens FOR ALL
  USING (false)
  WITH CHECK (false);

-- ============================================================================
-- 9. REGISTRATION_SESSIONS TABLE
-- ============================================================================
-- Multi-step registration session persistence.

CREATE TABLE IF NOT EXISTS public.registration_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id TEXT UNIQUE NOT NULL,
  email TEXT NOT NULL,
  name TEXT,
  phone TEXT,
  current_step INTEGER DEFAULT 1,
  temp_token TEXT,
  temp_token_hash TEXT,
  birth_date DATE,
  password_hash TEXT,
  last_activity_at TIMESTAMPTZ DEFAULT NOW(),
  created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_registration_sessions_session_id ON public.registration_sessions(session_id);
CREATE INDEX IF NOT EXISTS idx_registration_sessions_temp_token_hash ON public.registration_sessions(temp_token_hash);
CREATE INDEX IF NOT EXISTS idx_registration_sessions_expires_at ON public.registration_sessions(expires_at);

ALTER TABLE public.registration_sessions ENABLE ROW LEVEL SECURITY;

CREATE POLICY IF NOT EXISTS "System only access"
  ON public.registration_sessions FOR ALL
  USING (false)
  WITH CHECK (false);

-- ============================================================================
-- 10. LINKED_ACCOUNTS TABLE
-- ============================================================================
-- Platform accounts linked to a user (Twitch, YouTube, etc).

CREATE TABLE IF NOT EXISTS public.linked_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  platform TEXT NOT NULL,
  platform_user_id TEXT NOT NULL,
  platform_username TEXT NOT NULL,
  access_token TEXT NOT NULL,
  refresh_token TEXT,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(user_id, platform, platform_user_id)
);

CREATE INDEX IF NOT EXISTS idx_linked_accounts_user_id ON public.linked_accounts(user_id);
CREATE INDEX IF NOT EXISTS idx_linked_accounts_platform ON public.linked_accounts(platform);

ALTER TABLE public.linked_accounts ENABLE ROW LEVEL SECURITY;

CREATE POLICY IF NOT EXISTS "Users can manage own linked accounts"
  ON public.linked_accounts FOR ALL
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- ============================================================================
-- 11. OAUTH_TOKENS TABLE
-- ============================================================================
-- Encrypted OAuth tokens for social media API access.

CREATE TABLE IF NOT EXISTS public.oauth_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  platform TEXT NOT NULL,
  encrypted_token TEXT NOT NULL,
  refresh_token TEXT,
  expires_at TIMESTAMPTZ,
  linked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, platform)
);

CREATE INDEX IF NOT EXISTS idx_oauth_tokens_user_id ON public.oauth_tokens(user_id);
CREATE INDEX IF NOT EXISTS idx_oauth_tokens_platform ON public.oauth_tokens(platform);
CREATE INDEX IF NOT EXISTS idx_oauth_tokens_expires_at ON public.oauth_tokens(expires_at);

ALTER TABLE public.oauth_tokens ENABLE ROW LEVEL SECURITY;

CREATE POLICY IF NOT EXISTS "Users can manage own oauth tokens"
  ON public.oauth_tokens FOR ALL
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- ============================================================================
-- 12. NETWORK_GROUPS TABLE
-- ============================================================================
-- User-defined groups of social networks for publishing.

CREATE TABLE IF NOT EXISTS public.network_groups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, name)
);

CREATE INDEX IF NOT EXISTS idx_network_groups_user_id ON public.network_groups(user_id);

ALTER TABLE public.network_groups ENABLE ROW LEVEL SECURITY;

CREATE POLICY IF NOT EXISTS "Users can manage own network groups"
  ON public.network_groups FOR ALL
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- ============================================================================
-- 13. GROUP_NETWORKS TABLE (junction)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.group_networks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id UUID NOT NULL REFERENCES public.network_groups(id) ON DELETE CASCADE,
  platform TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(group_id, platform)
);

CREATE INDEX IF NOT EXISTS idx_group_networks_group_id ON public.group_networks(group_id);

ALTER TABLE public.group_networks ENABLE ROW LEVEL SECURITY;

CREATE POLICY IF NOT EXISTS "Users can manage group networks"
  ON public.group_networks FOR ALL
  USING (
    group_id IN (SELECT id FROM public.network_groups WHERE user_id = auth.uid())
  )
  WITH CHECK (
    group_id IN (SELECT id FROM public.network_groups WHERE user_id = auth.uid())
  );

-- ============================================================================
-- 14. SCHEDULED_POSTS TABLE
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.scheduled_posts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  scheduled_time TIMESTAMPTZ NOT NULL,
  status TEXT DEFAULT 'pending',
  media_type TEXT DEFAULT 'text',
  retry_count INTEGER DEFAULT 0,
  last_retry_at TIMESTAMPTZ,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_scheduled_posts_user_id ON public.scheduled_posts(user_id);
CREATE INDEX IF NOT EXISTS idx_scheduled_posts_status ON public.scheduled_posts(status);
CREATE INDEX IF NOT EXISTS idx_scheduled_posts_scheduled_time ON public.scheduled_posts(scheduled_time);

ALTER TABLE public.scheduled_posts ENABLE ROW LEVEL SECURITY;

CREATE POLICY IF NOT EXISTS "Users can manage own scheduled posts"
  ON public.scheduled_posts FOR ALL
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- ============================================================================
-- 15. SCHEDULED_POST_NETWORKS TABLE (junction)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.scheduled_post_networks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id UUID NOT NULL REFERENCES public.scheduled_posts(id) ON DELETE CASCADE,
  platform TEXT NOT NULL,
  status TEXT DEFAULT 'pending',
  external_id TEXT,
  external_url TEXT,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_scheduled_post_networks_post_id ON public.scheduled_post_networks(post_id);

ALTER TABLE public.scheduled_post_networks ENABLE ROW LEVEL SECURITY;

CREATE POLICY IF NOT EXISTS "Users can manage post networks"
  ON public.scheduled_post_networks FOR ALL
  USING (
    post_id IN (SELECT id FROM public.scheduled_posts WHERE user_id = auth.uid())
  )
  WITH CHECK (
    post_id IN (SELECT id FROM public.scheduled_posts WHERE user_id = auth.uid())
  );

-- ============================================================================
-- 16. PUBLICATION_HISTORY TABLE
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.publication_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  post_id UUID REFERENCES public.scheduled_posts(id) ON DELETE SET NULL,
  platform TEXT NOT NULL,
  status TEXT NOT NULL,
  external_id TEXT,
  external_url TEXT,
  error_message TEXT,
  published_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_publication_history_user_id ON public.publication_history(user_id);
CREATE INDEX IF NOT EXISTS idx_publication_history_platform ON public.publication_history(platform);
CREATE INDEX IF NOT EXISTS idx_publication_history_published_at ON public.publication_history(published_at);

ALTER TABLE public.publication_history ENABLE ROW LEVEL SECURITY;

CREATE POLICY IF NOT EXISTS "Users can view own publication history"
  ON public.publication_history FOR SELECT
  USING (user_id = auth.uid());

-- ============================================================================
-- 17. SCHEDULED_POST_MEDIA TABLE
-- ============================================================================
-- Media files attached to scheduled posts (video uploads, etc).

CREATE TABLE IF NOT EXISTS public.scheduled_post_media (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id UUID REFERENCES public.scheduled_posts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  storage_mode TEXT NOT NULL DEFAULT 'cloud',
  original_filename TEXT,
  file_size BIGINT NOT NULL,
  mime_type TEXT,
  video_duration_seconds INTEGER,
  storage_path TEXT,
  storage_status TEXT DEFAULT 'pending',
  storage_cost_per_gb_per_day NUMERIC(10, 2) NOT NULL DEFAULT 6.67,
  bandwidth_cost_per_gb NUMERIC(10, 2) NOT NULL DEFAULT 10.00,
  base_fee NUMERIC(10, 2) NOT NULL DEFAULT 2.00,
  storage_days INTEGER,
  total_cost_charged NUMERIC(10, 2),
  total_cost_refunded NUMERIC(10, 2) DEFAULT 0.00,
  billing_status TEXT DEFAULT 'charged',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_scheduled_post_media_post_id ON public.scheduled_post_media(post_id);
CREATE INDEX IF NOT EXISTS idx_scheduled_post_media_user_id ON public.scheduled_post_media(user_id);

ALTER TABLE public.scheduled_post_media ENABLE ROW LEVEL SECURITY;

CREATE POLICY IF NOT EXISTS "Users can manage own post media"
  ON public.scheduled_post_media FOR ALL
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- ============================================================================
-- 18. CREDIT_TRANSACTIONS TABLE
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.credit_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  amount NUMERIC(10, 2) NOT NULL,
  type TEXT NOT NULL,
  description TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_credit_transactions_user_id ON public.credit_transactions(user_id);
CREATE INDEX IF NOT EXISTS idx_credit_transactions_type ON public.credit_transactions(type);
CREATE INDEX IF NOT EXISTS idx_credit_transactions_created_at ON public.credit_transactions(created_at);

ALTER TABLE public.credit_transactions ENABLE ROW LEVEL SECURITY;

CREATE POLICY IF NOT EXISTS "Users can view own transactions"
  ON public.credit_transactions FOR SELECT
  USING (user_id = auth.uid());

-- ============================================================================
-- 19. USER_ACCOUNTS TABLE
-- ============================================================================
-- Atomic credit balance with row locking for concurrent operations.

CREATE TABLE IF NOT EXISTS public.user_accounts (
  user_id UUID PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  balance DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  CONSTRAINT positive_balance CHECK (balance >= 0)
);

ALTER TABLE public.user_accounts ENABLE ROW LEVEL SECURITY;

CREATE POLICY IF NOT EXISTS "Users can view own account"
  ON public.user_accounts FOR SELECT
  USING (user_id = auth.uid());

CREATE POLICY IF NOT EXISTS "System can update accounts"
  ON public.user_accounts FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

-- ============================================================================
-- 20. TRANSACTIONS TABLE (financial audit trail)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.user_accounts(user_id) ON DELETE CASCADE,
  amount DECIMAL(10, 2) NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('debit', 'credit')),
  reason TEXT NOT NULL,
  balance_before DECIMAL(10, 2) NOT NULL,
  balance_after DECIMAL(10, 2) NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_user_transactions ON public.transactions(user_id, created_at DESC);

ALTER TABLE public.transactions ENABLE ROW LEVEL SECURITY;

CREATE POLICY IF NOT EXISTS "Users can view own transactions"
  ON public.transactions FOR SELECT
  USING (user_id = auth.uid());

-- ============================================================================
-- 21. METERING_LOGS TABLE
-- ============================================================================
-- Raw infrastructure consumption tracking (bandwidth, storage, cache, API).

CREATE TABLE IF NOT EXISTS public.metering_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  resource_type TEXT NOT NULL,
  amount BIGINT NOT NULL,
  credits_cost INTEGER NOT NULL,
  metadata JSONB,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_metering_logs_user_id ON public.metering_logs(user_id);
CREATE INDEX IF NOT EXISTS idx_metering_logs_resource_type ON public.metering_logs(resource_type);
CREATE INDEX IF NOT EXISTS idx_metering_logs_created_at ON public.metering_logs(created_at);

ALTER TABLE public.metering_logs ENABLE ROW LEVEL SECURITY;

CREATE POLICY IF NOT EXISTS "Users can view own metering"
  ON public.metering_logs FOR SELECT
  USING (user_id = auth.uid());

-- ============================================================================
-- 22. INFRA_STATS TABLE
-- ============================================================================
-- Aggregated infrastructure usage per user per day.

CREATE TABLE IF NOT EXISTS public.infra_stats (
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  date DATE NOT NULL,
  total_bandwidth BIGINT DEFAULT 0,
  total_storage BIGINT DEFAULT 0,
  total_cache_ops BIGINT DEFAULT 0,
  PRIMARY KEY (user_id, date)
);

ALTER TABLE public.infra_stats ENABLE ROW LEVEL SECURITY;

CREATE POLICY IF NOT EXISTS "Users can view own infra stats"
  ON public.infra_stats FOR SELECT
  USING (user_id = auth.uid());

-- ============================================================================
-- 23. USAGE_METRICS TABLE
-- ============================================================================
-- Granular usage tracking for the metering system.

CREATE TABLE IF NOT EXISTS public.usage_metrics (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  metric_type TEXT NOT NULL,
  value DECIMAL(15, 2) NOT NULL,
  unit TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_usage_metrics_user_id ON public.usage_metrics(user_id);
CREATE INDEX IF NOT EXISTS idx_usage_metrics_type ON public.usage_metrics(metric_type);
CREATE INDEX IF NOT EXISTS idx_usage_metrics_created_at ON public.usage_metrics(created_at);

ALTER TABLE public.usage_metrics ENABLE ROW LEVEL SECURITY;

CREATE POLICY IF NOT EXISTS "Users can view own usage metrics"
  ON public.usage_metrics FOR SELECT
  USING (user_id = auth.uid());

-- ============================================================================
-- 24. DAILY_USAGE_SUMMARY TABLE
-- ============================================================================
-- Pre-aggregated daily usage for billing.

CREATE TABLE IF NOT EXISTS public.daily_usage_summary (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  date DATE NOT NULL,
  bandwidth_gb DECIMAL(10, 4) NOT NULL DEFAULT 0,
  storage_gb DECIMAL(10, 4) NOT NULL DEFAULT 0,
  cache_ops INTEGER NOT NULL DEFAULT 0,
  api_calls INTEGER NOT NULL DEFAULT 0,
  total_cost DECIMAL(10, 2) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (user_id, date)
);

CREATE INDEX IF NOT EXISTS idx_daily_usage_user_id ON public.daily_usage_summary(user_id);
CREATE INDEX IF NOT EXISTS idx_daily_usage_date ON public.daily_usage_summary(date);

ALTER TABLE public.daily_usage_summary ENABLE ROW LEVEL SECURITY;

CREATE POLICY IF NOT EXISTS "Users can view own daily usage"
  ON public.daily_usage_summary FOR SELECT
  USING (user_id = auth.uid());

-- ============================================================================
-- 25. PRICING_CONFIG TABLE
-- ============================================================================
-- Flexible pricing configuration for metered resources.

CREATE TABLE IF NOT EXISTS public.pricing_config (
  metric_type TEXT PRIMARY KEY,
  cost_per_unit DECIMAL(10, 6) NOT NULL,
  unit TEXT NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

INSERT INTO public.pricing_config (metric_type, cost_per_unit, unit) VALUES
  ('bandwidth', 0.10, 'GB'),
  ('storage', 0.05, 'GB'),
  ('cache_ops', 0.0001, 'operation'),
  ('api_calls', 0.001, 'call')
ON CONFLICT (metric_type) DO NOTHING;

ALTER TABLE public.pricing_config ENABLE ROW LEVEL SECURITY;

CREATE POLICY IF NOT EXISTS "Everyone can view pricing"
  ON public.pricing_config FOR SELECT
  USING (true);

CREATE POLICY IF NOT EXISTS "System can update pricing"
  ON public.pricing_config FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

-- ============================================================================
-- 26. HELPER FUNCTIONS
-- ============================================================================

-- Function: Automatically update updated_at timestamp
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Triggers for automatic timestamp updates
CREATE TRIGGER IF NOT EXISTS update_users_updated_at
  BEFORE UPDATE ON public.users
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER IF NOT EXISTS update_rate_limit_updated_at
  BEFORE UPDATE ON public.rate_limit_records
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER IF NOT EXISTS update_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

-- ============================================================================
-- 27. VIEWS FOR MONITORING
-- ============================================================================

CREATE OR REPLACE VIEW recent_auth_attempts AS
SELECT
  event_type,
  email,
  COUNT(*) as count,
  MAX(timestamp) as latest,
  MIN(timestamp) as oldest
FROM public.audit_logs
WHERE timestamp > NOW() - INTERVAL '24 hours'
GROUP BY event_type, email
ORDER BY latest DESC;

CREATE OR REPLACE VIEW locked_accounts AS
SELECT
  email,
  failed_attempts,
  locked_until,
  NOW() as current_time,
  locked_until - NOW() as time_remaining
FROM public.rate_limit_records
WHERE locked_until IS NOT NULL
  AND locked_until > NOW()
ORDER BY locked_until DESC;

CREATE OR REPLACE VIEW password_migrations AS
SELECT
  email,
  old_algorithm,
  new_algorithm,
  COUNT(*) as migration_count,
  MAX(timestamp) as latest_migration,
  MIN(timestamp) as first_migration
FROM public.audit_logs
WHERE event_type = 'password_migration'
GROUP BY email, old_algorithm, new_algorithm
ORDER BY latest_migration DESC;

-- ============================================================================
-- 28. SCHEDULED STREAMS TABLE
-- ============================================================================
-- Stores user-scheduled live streams with platform selection, timing,
-- and notification preferences. Supports Twitch and Kick platforms.

CREATE TABLE IF NOT EXISTS public.scheduled_streams (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  platform TEXT[] NOT NULL DEFAULT '{twitch,kick}',
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  scheduled_start_time TIMESTAMPTZ NOT NULL,
  duration_minutes INTEGER DEFAULT 60,
  status TEXT NOT NULL DEFAULT 'scheduled'
    CHECK (status IN ('scheduled', 'cancelled', 'live', 'completed')),
  notification_methods TEXT[] DEFAULT '{discord}',
  notification_sent BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_scheduled_streams_user_status
  ON public.scheduled_streams(user_id, status);

CREATE INDEX IF NOT EXISTS idx_scheduled_streams_start_time
  ON public.scheduled_streams(scheduled_start_time)
  WHERE status = 'scheduled';

ALTER TABLE public.scheduled_streams ENABLE ROW LEVEL SECURITY;

CREATE POLICY IF NOT EXISTS "Users can view own scheduled streams"
  ON public.scheduled_streams FOR SELECT
  USING (user_id = auth.uid());

CREATE POLICY IF NOT EXISTS "Users can create own scheduled streams"
  ON public.scheduled_streams FOR INSERT
  WITH CHECK (user_id = auth.uid());

CREATE POLICY IF NOT EXISTS "Users can update own scheduled streams"
  ON public.scheduled_streams FOR UPDATE
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

CREATE POLICY IF NOT EXISTS "Users can delete own scheduled streams"
  ON public.scheduled_streams FOR DELETE
  USING (user_id = auth.uid());

CREATE OR REPLACE FUNCTION update_scheduled_streams_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trigger_update_scheduled_streams_updated_at
  ON public.scheduled_streams;
CREATE TRIGGER trigger_update_scheduled_streams_updated_at
  BEFORE UPDATE ON public.scheduled_streams
  FOR EACH ROW
  EXECUTE FUNCTION update_scheduled_streams_updated_at();

-- ============================================================================
-- 29. CLEANUP FUNCTIONS (testing/development)
-- ============================================================================

CREATE OR REPLACE FUNCTION cleanup_all_users()
RETURNS TABLE(users_deleted INT, rate_limits_deleted INT, audit_logs_deleted INT) AS $$
DECLARE
  v_users_count INT := 0;
  v_rate_limits_count INT := 0;
  v_audit_logs_count INT := 0;
BEGIN
  SELECT COUNT(*) INTO v_users_count FROM public.users;
  SELECT COUNT(*) INTO v_rate_limits_count FROM public.rate_limit_records;
  SELECT COUNT(*) INTO v_audit_logs_count FROM public.audit_logs;

  DELETE FROM public.rate_limit_records;
  DELETE FROM public.audit_logs;
  DELETE FROM public.sessions;
  DELETE FROM public.email_verification_tokens;
  DELETE FROM public.registration_sessions;
  DELETE FROM public.remember_me_tokens;
  DELETE FROM public.csrf_tokens;
  DELETE FROM public.linked_accounts;
  DELETE FROM public.oauth_tokens;
  DELETE FROM public.user_accounts;
  DELETE FROM public.transactions;
  DELETE FROM public.metering_logs;
  DELETE FROM public.usage_metrics;
  DELETE FROM public.daily_usage_summary;
  DELETE FROM public.scheduled_post_media;
  DELETE FROM public.scheduled_post_networks;
  DELETE FROM public.publication_history;
  DELETE FROM public.scheduled_posts;
  DELETE FROM public.scheduled_streams;
  DELETE FROM public.network_groups;
  DELETE FROM public.group_networks;
  DELETE FROM public.pricing_config;
  DELETE FROM public.profiles;
  DELETE FROM public.users;

  RETURN QUERY SELECT v_users_count, v_rate_limits_count, v_audit_logs_count;
END;
$$ LANGUAGE plpgsql;

-- ============================================================================
-- 30. COMMENTS FOR DOCUMENTATION
-- ============================================================================

COMMENT ON TABLE public.users IS 'Unified user accounts: Argon2id password + OAuth providers';
COMMENT ON COLUMN public.users.password_hash IS 'Password hash in Argon2id format (null for OAuth-only users)';
COMMENT ON COLUMN public.users.password_algorithm IS 'Always argon2id';
COMMENT ON COLUMN public.users.account_completion_status IS 'pending if user still needs to fill personal data';
COMMENT ON TABLE public.profiles IS 'Extended user profile with credits balance';
COMMENT ON TABLE public.rate_limit_records IS 'Tracks failed authentication attempts for brute-force protection';
COMMENT ON TABLE public.audit_logs IS 'Immutable log of all authentication and security events';
COMMENT ON TABLE public.sessions IS 'Active user sessions';
COMMENT ON TABLE public.registration_sessions IS 'Multi-step registration session data';
COMMENT ON TABLE public.credit_transactions IS 'Credit purchase and usage history';
COMMENT ON TABLE public.metering_logs IS 'Raw infrastructure consumption data';
COMMENT ON TABLE public.pricing_config IS 'Per-unit pricing for metered resources';
COMMENT ON TABLE public.scheduled_streams IS 'User-scheduled live streams with platform, timing, and notification settings';
COMMENT ON COLUMN public.scheduled_streams.platform IS 'Array of platforms for the stream (twitch, kick)';
COMMENT ON COLUMN public.scheduled_streams.status IS 'Current status: scheduled, cancelled, live, completed';
COMMENT ON COLUMN public.scheduled_streams.notification_methods IS 'Array of notification channels (discord, telegram)';
COMMENT ON COLUMN public.scheduled_streams.notification_sent IS 'Whether notification has been sent for this stream';

-- ============================================================================
-- META_PUBLISH_TASKS TABLE
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.meta_publish_tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

  -- Who created this task (JWT email verified server-side)
  created_by TEXT NOT NULL,

  -- Task lifecycle
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'uploading', 'downloading', 'processing', 'completed', 'failed')),

  -- What to publish
  task_type TEXT NOT NULL
    CHECK (task_type IN ('video', 'post', 'story')),

  -- Full metadata (title, description, hashtags, schedule, platforms, etc.)
  payload JSONB NOT NULL DEFAULT '{}',

  -- Video source: 'smb' (direct from .100), 'upload' (via tus from anywhere), 'local' (already on .203)
  video_source TEXT
    CHECK (video_source IN ('smb', 'upload', 'local')),

  -- SMB path or local path on .203
  video_path TEXT,

  -- Original filename (for display / logs)
  video_original_name TEXT,

  -- Upload progress tracking
  upload_bytes_received BIGINT DEFAULT 0,
  upload_bytes_total BIGINT,

  -- Result
  result JSONB,
  error_message TEXT,

  -- Timestamps
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_meta_publish_tasks_status ON public.meta_publish_tasks(status);
CREATE INDEX IF NOT EXISTS idx_meta_publish_tasks_created_by ON public.meta_publish_tasks(created_by);
CREATE INDEX IF NOT EXISTS idx_meta_publish_tasks_created_at ON public.meta_publish_tasks(created_at);

ALTER TABLE public.meta_publish_tasks ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Allowed users can create tasks"
  ON public.meta_publish_tasks FOR INSERT
  WITH CHECK (
    auth.email() IN (
      'gabrieltothgoncalves@gmail.com',
      'csgoblackbelt@gmail.com'
    )
    AND created_by = auth.email()
  );

CREATE POLICY "Users can view own tasks"
  ON public.meta_publish_tasks FOR SELECT
  USING (
    created_by = auth.email()
    AND auth.email() IN (
      'gabrieltothgoncalves@gmail.com',
      'csgoblackbelt@gmail.com'
    )
  );

CREATE OR REPLACE FUNCTION public.update_meta_publish_tasks_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER set_meta_publish_tasks_updated_at
  BEFORE UPDATE ON public.meta_publish_tasks
  FOR EACH ROW
  EXECUTE FUNCTION public.update_meta_publish_tasks_updated_at();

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
