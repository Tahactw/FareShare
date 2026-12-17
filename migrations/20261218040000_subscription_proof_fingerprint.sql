-- Subscription proof content fingerprint (issue #940, Remy 2026-12-18).
--
-- Gap: proof-key uniqueness (20261217133000) stops two rows pointing
-- at the same storage object, but the same InstaPay screenshot
-- uploaded again under a fresh key -- same driver next month, or a
-- different driver -- reached the admin queue as a brand-new proof.
-- One 200 EGP payment could be presented for multiple activations,
-- with manual review as the only line of defense.
--
-- Fix: the client computes SHA-256 of the proof file before upload
-- and stores it with the row; a partial unique index makes a second
-- live row carrying the same fingerprint fail with a unique
-- violation instead of reaching admin. A guard trigger (ordered
-- after driver_subscriptions_guard_write and the proof-key guard,
-- so it sees the final proof key) requires a well-formed
-- fingerprint whenever a non-admin write sets/changes the proof
-- key, and pins the fingerprint when the key does not change, so
-- the hash cannot be cleared or swapped to evade the index.
--
-- Honest limits: the fingerprint is client-computed, so it stops
-- literal reuse through the app and direct API writes that carry
-- the real hash; re-photographing or cropping the image changes
-- the bytes and therefore the hash. This is a layer against
-- literal reuse, not a replacement for admin review of the money.
--
-- Old rows keep proof_sha256 NULL (no backfill: their files were
-- never hashed, and inventing one would be false evidence). They
-- stay fully usable; only new proof submissions are fingerprinted.
-- Rejected rows are excluded from the unique index so a driver
-- whose proof was rejected can resubmit; if that same file is then
-- spent on another live row, flipping the rejected row back to
-- proof_submitted with the same hash hits the index.

ALTER TABLE public.driver_subscriptions
  ADD COLUMN IF NOT EXISTS proof_sha256 TEXT;

ALTER TABLE public.driver_subscriptions
  DROP CONSTRAINT IF EXISTS chk_driver_subs_proof_sha256_fmt;
ALTER TABLE public.driver_subscriptions
  ADD CONSTRAINT chk_driver_subs_proof_sha256_fmt
  CHECK (proof_sha256 IS NULL OR proof_sha256 ~ '^[0-9a-f]{64}$');

CREATE UNIQUE INDEX IF NOT EXISTS idx_driver_subscriptions_proof_sha256
  ON public.driver_subscriptions (proof_sha256)
  WHERE proof_sha256 IS NOT NULL AND status <> 'rejected';

CREATE OR REPLACE FUNCTION public.guard_driver_subscription_proof_sha256()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_user IN ('postgres', 'service_role') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE'
     AND NEW.proof_s3_key IS NOT DISTINCT FROM OLD.proof_s3_key THEN
    -- Proof did not change: the fingerprint is immutable evidence.
    NEW.proof_sha256 := OLD.proof_sha256;
    RETURN NEW;
  END IF;

  IF NEW.proof_s3_key IS NULL THEN
    NEW.proof_sha256 := NULL;
    RETURN NEW;
  END IF;

  -- Admin may open a cycle for a driver who paid in person; that
  -- path carries no uploaded proof file to fingerprint.
  IF public.current_user_is_admin() THEN
    RETURN NEW;
  END IF;

  IF NEW.proof_sha256 IS NULL
     OR NEW.proof_sha256 !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'proof_fingerprint_required'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_driver_subscription_proof_sha256()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS driver_subscriptions_proof_sha256_guard
  ON public.driver_subscriptions;
CREATE TRIGGER driver_subscriptions_proof_sha256_guard
  BEFORE INSERT OR UPDATE ON public.driver_subscriptions
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_driver_subscription_proof_sha256();
