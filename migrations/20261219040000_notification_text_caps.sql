-- Notification text caps (pr-watch 2026-12-19 01:55, fresh audit
-- hunt, no open PRs; Gemini skipped per Taha STOP SIGN-IN
-- 2026-12-18 22:02, NO copy/design change; Issues untouched).
--
-- notifications.type/title/body/url are the only user-facing text
-- columns with no length CHECK and no guard bound (live-verified
-- 2026-12-19: no constraint mentions them; guard_notification_update
-- pins them on own-row UPDATE but bounds nothing). Rows are written
-- server-side by notify_push (SECURITY DEFINER) from templates that
-- embed bounded user text (full_name <= 200, destination_label
-- <= 200), so today nothing enforces a ceiling if a template or a
-- future caller passes unbounded text: the inbox row, the bell list
-- payload and the push dispatch all carry it verbatim. Live maxes:
-- type 12, title 16, body 98, url 50 (4 rows).
--
-- Fix: CHECK caps with generous headroom over every current
-- template (title 300, body 1000, url 512, type 64), same DROP/ADD
-- pattern as 20261218470000. Columns are NOT NULL, no NULL arm.
-- Existing rows validate; notify_push templates stay far below.
--
-- Coordinator applies to Supabase; merging alone changes nothing.

ALTER TABLE public.notifications
  DROP CONSTRAINT IF EXISTS chk_notifications_type_len;
ALTER TABLE public.notifications
  ADD CONSTRAINT chk_notifications_type_len
  CHECK (char_length(type) <= 64);
ALTER TABLE public.notifications
  DROP CONSTRAINT IF EXISTS chk_notifications_title_len;
ALTER TABLE public.notifications
  ADD CONSTRAINT chk_notifications_title_len
  CHECK (char_length(title) <= 300);
ALTER TABLE public.notifications
  DROP CONSTRAINT IF EXISTS chk_notifications_body_len;
ALTER TABLE public.notifications
  ADD CONSTRAINT chk_notifications_body_len
  CHECK (char_length(body) <= 1000);
ALTER TABLE public.notifications
  DROP CONSTRAINT IF EXISTS chk_notifications_url_len;
ALTER TABLE public.notifications
  ADD CONSTRAINT chk_notifications_url_len
  CHECK (char_length(url) <= 512);
