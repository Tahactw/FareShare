-- Canonical phone + refund-destination format CHECKs (remy-work
-- 2026-12-19 02:29, fresh audit hunt, no open PRs; Gemini skipped
-- per Taha STOP SIGN-IN 2026-12-18 22:02, NO copy/design change;
-- Issues untouched).
--
-- Two client-canonical formats were never mirrored in the DB:
--
-- 1. user_profiles.phone_e164: the profile editor normalizes to
--    ^\+201[0-9]{9}$ before saving (Arabic-Indic digits, spaces,
--    +20/local forms all collapse to one string), and the column
--    is UNIQUE. The DB only capped length (<= 20), so a direct
--    PostgREST write could store the same number in a second
--    format (010... next to +2010...) and defeat the uniqueness
--    the client promises («الرقم ده متسجل على حساب تاني»), or
--    store arbitrary garbage in a private contact field.
--    Live: 1 phone stored, already canonical; admin template
--    '+201000000000' is canonical too.
--
-- 2. driver_subscriptions.refund_instapay: normalizeRefundDestination
--    (#841) stores only an Egyptian mobile 01[0125]xxxxxxxx or a
--    name@instapay handle, because the admin copies the value
--    verbatim into InstaPay and a typo sends the refund to a
--    stranger. The DB guard only required trimmed length >= 5, so
--    a direct PostgREST cancel/edit could store a landline,
--    foreign number, +20 form or garbage and defeat #841.
--    Live: 0 refund destinations stored.
--
-- Fix: CHECKs at exactly the client-canonical stored forms.
-- The handle arm is the lookahead-free equivalent of the client
-- regex (Postgres ARE has no (?=)): alnum start, dot only before
-- an alnum, no trailing dot; total length 12..73 mirrors the
-- client's 3..64-char local part plus '@instapay'. Existing rows
-- validate; every client write path already stores these forms.
--
-- Coordinator applies to Supabase; merging alone changes nothing.

ALTER TABLE public.user_profiles
  DROP CONSTRAINT IF EXISTS chk_profiles_phone_e164_format;
ALTER TABLE public.user_profiles
  ADD CONSTRAINT chk_profiles_phone_e164_format
  CHECK (phone_e164 IS NULL OR phone_e164 ~ '^\+201[0-9]{9}$');

ALTER TABLE public.driver_subscriptions
  DROP CONSTRAINT IF EXISTS chk_driver_subs_refund_instapay_format;
ALTER TABLE public.driver_subscriptions
  ADD CONSTRAINT chk_driver_subs_refund_instapay_format
  CHECK (
    refund_instapay IS NULL
    OR refund_instapay ~ '^01[0125][0-9]{8}$'
    OR (
      refund_instapay ~* '^[A-Za-z0-9]([A-Za-z0-9_-]*(\.[A-Za-z0-9][A-Za-z0-9_-]*)*)?@instapay$'
      AND char_length(refund_instapay) BETWEEN 12 AND 73
    )
  );
