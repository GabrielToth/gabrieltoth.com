-- Distinguish inbox uploads from Direct Posts. Inbox uploads do not have a
-- privacy level until the creator finishes the post in TikTok.
ALTER TABLE public.tiktok_publish_jobs
  ALTER COLUMN privacy_level DROP NOT NULL;

ALTER TABLE public.tiktok_publish_jobs
  ADD COLUMN mode TEXT NOT NULL DEFAULT 'direct'
    CONSTRAINT tiktok_publish_jobs_mode_check
    CHECK (mode IN ('direct', 'inbox')),
  ADD COLUMN draft_status TEXT
    CONSTRAINT tiktok_publish_jobs_draft_status_check
    CHECK (
      draft_status IS NULL
      OR draft_status IN ('active', 'sent_to_inbox', 'completed', 'failed')
    );

COMMENT ON COLUMN public.tiktok_publish_jobs.mode IS
  'Direct Post or inbox draft upload mode.';
COMMENT ON COLUMN public.tiktok_publish_jobs.draft_status IS
  'Inbox upload state. NULL for Direct Posts.';
