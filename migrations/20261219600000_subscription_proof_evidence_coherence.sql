-- Subscription proof-evidence coherence CHECK
-- (remy-work 2026-12-19 21:29, fleet PR #1132 held unchanged
-- b5d3a29 on the money-copy fix, no other open PRs; Gemini
-- skipped per Taha STOP SIGN-IN 2026-12-18 22:02, NO
-- copy/design change; Issues untouched).
--
-- A driver subscription's proof evidence lived only in the
-- writers: guard_driver_subscription_write stamps submitted_at
-- exactly when a proof key arrives (insert with a key, or the
-- driver resubmit branch) and no path ever clears the key;
-- guard_driver_subscription_proof_sha256 NULLs the fingerprint
-- whenever the key is NULL and pins it while the key is
-- unchanged, so a stored fingerprint always belongs to a stored
-- proof object. The table only format-checked the fingerprint
-- (20261218040000), so a postgres/service bypass write (both
-- guards return NEW untouched there) or a future guard edit
-- could store a fingerprint with no proof object -- a phantom
-- hash that still occupies the partial unique index and blocks
-- the real screenshot from ever being submitted -- or a
-- submitted_at with no proof for the admin queue to review.
--
-- Deliberate exclusions: proof key without fingerprint stays
-- legal (pre-fingerprint rows and the admin in-person path carry
-- no uploaded file to hash), and proof key without submitted_at
-- stays legal so an admin correction attaching a key is not
-- blocked. Live probe: 1 row, 0 incoherent on both shapes.
--
-- Fix: pin the pairing at the table. Existing rows validate;
-- every legitimate writer already stores these shapes.
-- Coordinator applies to Supabase; merging alone changes
-- nothing.

ALTER TABLE public.driver_subscriptions
  DROP CONSTRAINT IF EXISTS chk_driver_subs_proof_evidence_coherence;
ALTER TABLE public.driver_subscriptions
  ADD CONSTRAINT chk_driver_subs_proof_evidence_coherence
  CHECK (
    proof_s3_key IS NOT NULL
    OR (proof_sha256 IS NULL AND submitted_at IS NULL)
  );
