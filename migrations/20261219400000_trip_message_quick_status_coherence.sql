-- Trip-message quick-status + trimmed-body coherence
-- (pr-watch 2026-12-19 14:25, fleet PR #1132 held unchanged
-- b5d3a29 on the money-copy fix, no other open PRs; Gemini
-- skipped per Taha STOP SIGN-IN 2026-12-18 22:02, NO
-- copy/design change; Issues untouched).
--
-- Audit vs code + live probe:
-- 1. A quick_status row is a canned status pill, not free
--    text: the lobby client sends exactly three bodies
--    ('أنا عند نقطة التجمع', 'في الطريق', '٥ دقايق وأوصل')
--    and renders them as trusted status. But
--    guard_trip_message_insert only blocks 'system' for
--    non-service callers, blank bodies, closed trips and
--    rate abuse -- it never pins the quick_status body, and
--    the table only caps body at 500 chars. So any active
--    participant could direct-PostgREST insert an arbitrary
--    500-char body typed quick_status and have it rendered
--    as an official status pill in the 4-slot group.
--    Live probe 2026-12-19: 3 messages (2 quick_status,
--    1 text); one quick_status row carries the retired
--    wording 'أنا عند البوابة' from before the client copy
--    changed to 'أنا عند نقطة التجمع' -- backfilled below
--    to the current writer form (same canned meaning).
-- 2. The client trims every text/quick_status body before
--    insert (sendMessage cleanBody = body.trim()), but
--    neither guard nor table enforces it, so a direct
--    insert could store space-padded bodies the writer
--    never produces. System bodies are server templates
--    embedding member names, so they stay outside the
--    trimmed rule. Live probe: 0 padded rows.
--
-- Fix: backfill the one legacy canned row, then two CHECKs
-- at exactly the writer forms.
-- Coordinator applies to Supabase; merging alone changes
-- nothing.

UPDATE public.trip_messages
SET body = 'أنا عند نقطة التجمع'
WHERE message_type = 'quick_status'
  AND body = 'أنا عند البوابة';

ALTER TABLE public.trip_messages
  DROP CONSTRAINT IF EXISTS chk_trip_messages_quick_status_body;
ALTER TABLE public.trip_messages
  ADD CONSTRAINT chk_trip_messages_quick_status_body
  CHECK (
    message_type <> 'quick_status'
    OR body IN ('أنا عند نقطة التجمع', 'في الطريق', '٥ دقايق وأوصل')
  );

ALTER TABLE public.trip_messages
  DROP CONSTRAINT IF EXISTS chk_trip_messages_body_trimmed;
ALTER TABLE public.trip_messages
  ADD CONSTRAINT chk_trip_messages_body_trimmed
  CHECK (
    message_type = 'system'
    OR body = btrim(body)
  );
