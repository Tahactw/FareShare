-- Cash-only settlement + intent/dropoff corridor coherence
-- CHECKs (remy-work 2026-12-19 10:29, fleet PR #1132 held
-- unchanged b5d3a29 on money-copy fix, no other open PRs;
-- Gemini skipped per Taha STOP SIGN-IN 2026-12-18 22:02, NO
-- copy/design change; Issues untouched).
--
-- Audit vs code + live probe (0 settlements, 3 intents,
-- 4 participants):
-- 1. settlements.payment_method: cash-only is Taha's standing
--    decision (2026-12-10) and every live writer stamps
--    'cash' -- the summary PAYMENT_METHODS picker is
--    cash-only, both settlement inserts hard-code 'cash',
--    and guard_settlement_update pins the column on update.
--    The table CHECK still allows 'instapay',
--    'mobile_wallet' and 'in_app_card', so a direct-API
--    payer insert (settlements_insert_payer policy) or an
--    admin/service bypass write could record a fare as paid
--    through a channel the app does not support and whose
--    payout details never reach the payer under RLS -- the
--    exact misleading-money claim cash-only removed.
-- 2. commute_intents.destination_label: trips were pinned to
--    the 8 fixed corridors in 20261219270000, but the
--    matching input was not -- the table only caps label
--    length, so a bypass/direct insert could park a
--    searching intent on an invented destination no trip
--    matches (and matches/page copies the label into
--    dropoff_label and trip creation). Live probe: the only
--    3 intents are cancelled legacy rows labelled
--    '<corridor> (من الجامعة)'; backfill strips that suffix
--    to the canonical corridor before the CHECK lands.
-- 3. commute_intents.max_wait_minutes: the shared publish
--    picker is 5/10/15/20/30 and trips were pinned to
--    5..30 in 20261219270000, but intents still allow 60 --
--    matches/page copies the intent value into new trips,
--    so a 60-minute intent states a wait the picker never
--    promised. Live range is 15..30.
-- 4. trip_participants.dropoff_label: every writer stores
--    the trip's corridor label (publish clients store
--    selectedCorridor, reserve callers pass
--    trip.destination_label / intent.destination_label),
--    but reserve_trip_seat takes p_dropoff_label from the
--    caller unchecked and the table only caps length, so a
--    direct RPC call could stamp an arbitrary dropoff the
--    lobby/repeat-last-trip surfaces then trust. Live
--    probe: 0 off-corridor rows.
--
-- Fix: backfill the legacy intent labels, then CHECKs at
-- exactly the writer forms.
-- Coordinator applies to Supabase; merging alone changes nothing.

UPDATE public.commute_intents
SET destination_label = regexp_replace(
      destination_label, ' \(من الجامعة\)$', '')
WHERE destination_label LIKE '% (من الجامعة)';

ALTER TABLE public.settlements
  DROP CONSTRAINT IF EXISTS chk_settlements_cash_only;
ALTER TABLE public.settlements
  ADD CONSTRAINT chk_settlements_cash_only
  CHECK (payment_method = 'cash');

ALTER TABLE public.commute_intents
  DROP CONSTRAINT IF EXISTS chk_intents_destination_corridor;
ALTER TABLE public.commute_intents
  ADD CONSTRAINT chk_intents_destination_corridor
  CHECK (destination_label IN (
    'مدينة نصر',
    'الكوربة ومصر الجديدة',
    'التجمع الخامس',
    'المعادي',
    'الدقي والزمالك',
    'الرحاب',
    'مدينتي',
    'العبور'
  ));

ALTER TABLE public.commute_intents
  DROP CONSTRAINT IF EXISTS chk_intents_max_wait;
ALTER TABLE public.commute_intents
  ADD CONSTRAINT chk_intents_max_wait
  CHECK (max_wait_minutes BETWEEN 5 AND 30);

ALTER TABLE public.trip_participants
  DROP CONSTRAINT IF EXISTS chk_participants_dropoff_corridor;
ALTER TABLE public.trip_participants
  ADD CONSTRAINT chk_participants_dropoff_corridor
  CHECK (dropoff_label IS NULL OR dropoff_label IN (
    'مدينة نصر',
    'الكوربة ومصر الجديدة',
    'التجمع الخامس',
    'المعادي',
    'الدقي والزمالك',
    'الرحاب',
    'مدينتي',
    'العبور'
  ));
