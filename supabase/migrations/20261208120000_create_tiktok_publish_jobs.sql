-- TikTok Direct Post jobs and webhook receipts.
-- Jobs are owned by the user who started the post. Webhook receipts are
-- written only by the service role so retries stay idempotent.

CREATE TABLE IF NOT EXISTS public.tiktok_publish_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  publish_id TEXT,
  status TEXT NOT NULL DEFAULT 'initialized'
    CHECK (status IN (
      'initialized',
      'uploading',
      'processing',
      'published',
      'failed',
      'revoked'
    )),
  privacy_level TEXT NOT NULL,
  video_size BIGINT,
  chunk_size BIGINT,
  total_chunk_count INTEGER,
  post_url TEXT,
  fail_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_tiktok_publish_jobs_publish_id
  ON public.tiktok_publish_jobs(publish_id)
  WHERE publish_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_tiktok_publish_jobs_user_id
  ON public.tiktok_publish_jobs(user_id);

ALTER TABLE public.tiktok_publish_jobs ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'tiktok_publish_jobs'
      AND policyname = 'Users can view own TikTok publish jobs'
  ) THEN
    CREATE POLICY "Users can view own TikTok publish jobs"
      ON public.tiktok_publish_jobs FOR SELECT
      USING (user_id = auth.uid());
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.tiktok_webhook_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_key TEXT NOT NULL UNIQUE,
  event_type TEXT NOT NULL,
  publish_id TEXT,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.tiktok_webhook_events ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE public.tiktok_publish_jobs IS
  'Direct Post jobs started by a signed-in user. Status is updated by polling and webhooks.';
COMMENT ON TABLE public.tiktok_webhook_events IS
  'Deduped TikTok webhook receipts. Service role only; no user policy.';
