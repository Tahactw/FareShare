-- Message/notification text coherence CHECKs (pr-watch
-- 2026-12-19 09:25, fleet PR #1132 held unchanged b5d3a29 on
-- the money-copy fix, no other open PRs; Gemini skipped per
-- Taha STOP SIGN-IN 2026-12-18 22:02, NO copy/design change;
-- Issues untouched).
--
-- Chat and inbox text shape lived only in the writers.
-- guard_trip_message_insert rejects a blank body
-- (char_length(trim(body)) = 0) and system-type client posts,
-- but returns NEW untouched for postgres/service_role, and
-- trip_messages only capped body at 500 chars -- an
-- admin/service write or a guard replacement could store a
-- whitespace-only bubble in every lobby. Notifications are
-- written server-side by notify_push from templates (non-blank
-- Arabic title/body, local-path url like '/trips/<id>/lobby/'
-- or '/home/', column default '/home/'), and the table only
-- capped lengths (20261219040000) -- a service write could
-- store a blank inbox row, or an external/protocol-relative
-- url that the inbox click and the push payload would follow
-- off-app.
--
-- Fix: CHECKs at exactly the writer forms. Message body
-- non-blank after trim; notification title/body non-blank
-- after trim; notification url a local path (starts with a
-- single '/', never '//'). Existing rows validate (live probe
-- 2026-12-19: 3 messages 0 blank; 4 notifications 0 blank,
-- 0 non-local url).
--
-- Coordinator applies to Supabase; merging alone changes nothing.

ALTER TABLE public.trip_messages
  DROP CONSTRAINT IF EXISTS chk_trip_messages_body_nonblank;
ALTER TABLE public.trip_messages
  ADD CONSTRAINT chk_trip_messages_body_nonblank CHECK (
    char_length(trim(body)) > 0
  );

ALTER TABLE public.notifications
  DROP CONSTRAINT IF EXISTS chk_notifications_text_nonblank;
ALTER TABLE public.notifications
  ADD CONSTRAINT chk_notifications_text_nonblank CHECK (
    char_length(trim(title)) > 0
    AND char_length(trim(body)) > 0
  );

ALTER TABLE public.notifications
  DROP CONSTRAINT IF EXISTS chk_notifications_url_local_path;
ALTER TABLE public.notifications
  ADD CONSTRAINT chk_notifications_url_local_path CHECK (
    url ~ '^/[^/]'
    OR url = '/'
  );
