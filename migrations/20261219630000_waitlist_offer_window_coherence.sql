-- Waitlist offer-window coherence (pr-watch 2026-12-19 22:55,
-- fleet PR #1132 held unchanged b5d3a29 on the money-copy fix,
-- no other open PRs; Gemini via API CLI flash-lite after
-- Hydrogen 503 concurred with exact equality, NO copy/design
-- change; Issues untouched).
--
-- A waitlist offer is a 90-second seat hold:
-- offer_next_waitlisted is the sole writer of status
-- 'offered' (the table is SELECT-only for authenticated) and
-- sets offer_expires_at = now() + 90 seconds with
-- updated_at = now() in the same UPDATE, after decrementing
-- trips.seats_available; every other UPDATE (expire, cancel,
-- accept) clears offer_expires_at. But the table only pins
-- (status = 'offered') = (offer_expires_at IS NOT NULL) and
-- offer_expires_at > created_at, so a postgres/service
-- bypass write or writer replacement could store an offered
-- row expiring years later -- the decremented seat stays
-- held, offer expiry never fires, and the queue behind it
-- never advances.
--
-- Fix: one CHECK at exactly the writer form -- an offered
-- row's expiry is its updated_at plus exactly 90 seconds
-- (now() is one transaction timestamp, so the writer's two
-- stamps always differ by exactly the interval). Non-offered
-- rows keep offer_expires_at NULL via the existing CHECK.
-- Existing rows validate (live probe 2026-12-19: 0 waitlist
-- rows).
--
-- Coordinator applies to Supabase; merging alone changes nothing.

ALTER TABLE public.trip_waitlist
  DROP CONSTRAINT IF EXISTS chk_waitlist_offer_window;
ALTER TABLE public.trip_waitlist
  ADD CONSTRAINT chk_waitlist_offer_window
  CHECK (
    status <> 'offered'
    OR offer_expires_at = updated_at + interval '90 seconds'
  );
