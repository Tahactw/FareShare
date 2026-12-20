-- Custom («أخرى») destination label sanitization (remy-work
-- 2026-12-20 20:29, Gemini API flash-lite GO-WITH-CHANGES, its
-- short-number caveats already met by the shared sanitizer; NO
-- copy/design change; Issues untouched).
--
-- #1444 made destination_label creator-entered free text (1-50)
-- shown on the public home browse (privacy page: unauthenticated
-- visitors see the destination), matches, lobby and the family
-- track page. The share invite already stripped phone/email/URL/
-- coordinate shapes from the label, but storage and display did
-- not: a student could publish «شبرا 0100 123 4567» (or an
-- InstaPay handle, maps link, raw coordinates, or bidi-override
-- controls) as the area name and it rendered raw everywhere --
-- phone numbers are private-optional and never shown to students.
--
-- Fix: the client now runs the shared sanitizeDestinationLabel
-- (trip-share.ts) before storing a written label;
-- these CHECKs forbid the same shapes at rest so a direct
-- PostgREST insert cannot store what the client strips. Arabic-
-- Indic / Extended / fullwidth digits are translate()d to ASCII
-- first (a combined digit-range class is an invalid ARE range
-- under this collation, probed live). Short numbers that belong
-- in area names stay legal («الحي ٧», «بوابة 3», «6 أكتوبر»,
-- «كيلو 4.5»): the digit-run rule needs 7+ digits, the coordinate
-- rule 3+ fractional digits. Live probe before applying: 0
-- violating rows on trips/intents/dropoff.
-- Coordinator applies to Supabase; merging alone changes nothing.

ALTER TABLE public.trips
  DROP CONSTRAINT IF EXISTS chk_trips_destination_label_clean;
ALTER TABLE public.trips
  ADD CONSTRAINT chk_trips_destination_label_clean
  CHECK (
    destination_label !~ '@|https?://|www\.'
    AND destination_label !~ E'[\x01-\x1F\x7F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]'
    AND translate(destination_label,
          '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹０１２３４５６７８９',
          '012345678901234567890123456789')
        !~ '[0-9]([[:space:]\-._/()+،٫٬:;|\\]*[0-9]){6,}|[0-9]+[.٫][0-9]{3,}'
  );

ALTER TABLE public.commute_intents
  DROP CONSTRAINT IF EXISTS chk_intents_destination_label_clean;
ALTER TABLE public.commute_intents
  ADD CONSTRAINT chk_intents_destination_label_clean
  CHECK (
    destination_label !~ '@|https?://|www\.'
    AND destination_label !~ E'[\x01-\x1F\x7F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]'
    AND translate(destination_label,
          '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹０１２３４５６７８９',
          '012345678901234567890123456789')
        !~ '[0-9]([[:space:]\-._/()+،٫٬:;|\\]*[0-9]){6,}|[0-9]+[.٫][0-9]{3,}'
  );

ALTER TABLE public.trip_participants
  DROP CONSTRAINT IF EXISTS chk_participants_dropoff_label_clean;
ALTER TABLE public.trip_participants
  ADD CONSTRAINT chk_participants_dropoff_label_clean
  CHECK (
    dropoff_label IS NULL
    OR (
      dropoff_label !~ '@|https?://|www\.'
      AND dropoff_label !~ E'[\x01-\x1F\x7F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]'
      AND translate(dropoff_label,
            '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹０１２３４５６７８９',
            '012345678901234567890123456789')
          !~ '[0-9]([[:space:]\-._/()+،٫٬:;|\\]*[0-9]){6,}|[0-9]+[.٫][0-9]{3,}'
    )
  );
