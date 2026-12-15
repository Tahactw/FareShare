-- Subscription cancellation with pro-rata refund (Taha, 2026-12-15
-- 12:49 EET): «ممكن يلغي في أي وقت... السبسكريبشن بيتحسب على الشهر
-- واحنا ممكن نرجع له الباقي». Driver cancels anytime, enters his
-- InstaPay number, refund = 200 x remaining days / days in the paid
-- month (server-computed in the guard, never client-chosen). Once
-- cancellation is confirmed the subscription leaves 'active', so no
-- new driver trips can be published; an already-live trip and its
-- chat stay untouched. Admin sends the refund and marks it done
-- (status 'cancelled', refund_sent_at set).
--
-- Additive columns + wider status check + guard rewrite. The
-- one-open-cycle index now also covers cancel_requested so a driver
-- cannot open a new cycle while a refund is pending. Renewal after
-- a month ends retires the stale active row to 'expired' on insert.

ALTER TABLE public.driver_subscriptions
  ADD COLUMN IF NOT EXISTS cancel_requested_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS refund_instapay TEXT,
  ADD COLUMN IF NOT EXISTS refund_amount_egp NUMERIC(8,2),
  ADD COLUMN IF NOT EXISTS refund_days_remaining INT,
  ADD COLUMN IF NOT EXISTS refund_sent_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ;

ALTER TABLE public.driver_subscriptions
  DROP CONSTRAINT IF EXISTS driver_subscriptions_status_check;
ALTER TABLE public.driver_subscriptions
  ADD CONSTRAINT driver_subscriptions_status_check
  CHECK (status IN ('awaiting_payment', 'proof_submitted', 'active',
                    'rejected', 'expired', 'cancel_requested', 'cancelled'));

DROP INDEX IF EXISTS public.driver_subscriptions_one_open;
CREATE UNIQUE INDEX driver_subscriptions_one_open
  ON public.driver_subscriptions (user_id)
  WHERE status IN ('awaiting_payment', 'proof_submitted', 'active', 'cancel_requested');

CREATE OR REPLACE FUNCTION public.guard_driver_subscription_write()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_user IN ('postgres', 'service_role') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    -- A driver may only open a cycle for themselves, and only after
    -- document approval (driver_status='verified'). Admin may open one
    -- for a driver (e.g. cash received in person).
    IF NOT public.current_user_is_admin() THEN
      NEW.user_id := public.current_auth_user_id();
      IF NOT EXISTS (
        SELECT 1 FROM public.user_profiles
        WHERE user_id = NEW.user_id AND driver_status = 'verified'
      ) THEN
        RAISE EXCEPTION 'driver_not_verified' USING ERRCODE = '23514';
      END IF;
    END IF;
    -- Renewal after a month ended: retire the stale active row so the
    -- one-open-cycle unique index lets the new cycle open. The UPDATE
    -- guard below permits exactly this active->expired transition.
    UPDATE public.driver_subscriptions
    SET status = 'expired'
    WHERE user_id = NEW.user_id
      AND status = 'active'
      AND expires_at IS NOT NULL
      AND expires_at < now();
    NEW.amount_egp := 200;
    NEW.status := CASE
      WHEN NEW.proof_s3_key IS NOT NULL THEN 'proof_submitted'
      ELSE 'awaiting_payment'
    END;
    NEW.submitted_at := CASE
      WHEN NEW.proof_s3_key IS NOT NULL THEN now() ELSE NULL END;
    NEW.rejection_reason := NULL;
    NEW.reviewed_by := NULL;
    NEW.reviewed_at := NULL;
    NEW.starts_at := NULL;
    NEW.expires_at := NULL;
    NEW.cancel_requested_at := NULL;
    NEW.refund_instapay := NULL;
    NEW.refund_amount_egp := NULL;
    NEW.refund_days_remaining := NULL;
    NEW.refund_sent_at := NULL;
    NEW.cancelled_at := NULL;
    NEW.created_at := now();
    NEW.updated_at := now();
    RETURN NEW;
  END IF;

  -- UPDATE
  NEW.id := OLD.id;
  NEW.user_id := OLD.user_id;
  NEW.amount_egp := OLD.amount_egp;
  NEW.created_at := OLD.created_at;
  NEW.updated_at := now();

  IF public.current_user_is_admin() THEN
    -- Refund amount/days/destination are server-computed at cancel
    -- time; admin only marks the refund sent.
    NEW.cancel_requested_at := OLD.cancel_requested_at;
    NEW.refund_instapay := OLD.refund_instapay;
    NEW.refund_amount_egp := OLD.refund_amount_egp;
    NEW.refund_days_remaining := OLD.refund_days_remaining;
    NEW.refund_sent_at := OLD.refund_sent_at;
    NEW.cancelled_at := OLD.cancelled_at;
    IF NEW.status = 'cancelled' AND OLD.status = 'cancel_requested' THEN
      NEW.refund_sent_at := now();
      NEW.cancelled_at := now();
      NEW.reviewed_by := public.current_auth_user_id();
      NEW.reviewed_at := now();
      RETURN NEW;
    END IF;
    IF NEW.status = 'active'
       AND OLD.status NOT IN ('awaiting_payment', 'proof_submitted', 'rejected', 'expired') THEN
      NEW.status := OLD.status;
      RETURN NEW;
    END IF;
    -- Admin confirms receipt: activation window is server-set.
    -- Monthly subscription (Taha, 2026-12-15): active until the end
    -- of the current calendar month (Africa/Cairo), renewed at the
    -- start of the next month.
    IF NEW.status = 'active' AND OLD.status <> 'active' THEN
      NEW.starts_at := now();
      NEW.expires_at :=
        ((date_trunc('month', now() AT TIME ZONE 'Africa/Cairo')
          + interval '1 month') AT TIME ZONE 'Africa/Cairo')
        - interval '1 second';
      NEW.reviewed_by := public.current_auth_user_id();
      NEW.reviewed_at := now();
      NEW.rejection_reason := NULL;
    ELSIF NEW.status = 'rejected' AND OLD.status <> 'rejected' THEN
      NEW.reviewed_by := public.current_auth_user_id();
      NEW.reviewed_at := now();
      NEW.starts_at := NULL;
      NEW.expires_at := NULL;
    END IF;
    RETURN NEW;
  END IF;

  -- System expiry transition (triggered by the renewal insert above):
  -- an active row past its month may only flip to expired, untouched
  -- otherwise.
  IF OLD.status = 'active' AND NEW.status = 'expired'
     AND OLD.expires_at IS NOT NULL AND OLD.expires_at < now() THEN
    NEW.proof_s3_key := OLD.proof_s3_key;
    NEW.rejection_reason := OLD.rejection_reason;
    NEW.submitted_at := OLD.submitted_at;
    NEW.reviewed_by := OLD.reviewed_by;
    NEW.reviewed_at := OLD.reviewed_at;
    NEW.starts_at := OLD.starts_at;
    NEW.expires_at := OLD.expires_at;
    NEW.cancel_requested_at := OLD.cancel_requested_at;
    NEW.refund_instapay := OLD.refund_instapay;
    NEW.refund_amount_egp := OLD.refund_amount_egp;
    NEW.refund_days_remaining := OLD.refund_days_remaining;
    NEW.refund_sent_at := OLD.refund_sent_at;
    NEW.cancelled_at := OLD.cancelled_at;
    RETURN NEW;
  END IF;

  -- Cancellation anytime with pro-rata refund (Taha, 2026-12-15):
  -- driver confirms + gives his InstaPay number; the refund is
  -- computed HERE from the paid month's dates (200 x remaining days
  -- / days in month, today through last paid day inclusive, Cairo),
  -- never client-chosen. Status leaves 'active' immediately, so no
  -- new driver trips can be published; live trips/chat untouched.
  IF OLD.status = 'active' AND NEW.status = 'cancel_requested'
     AND NEW.refund_instapay IS NOT NULL
     AND length(btrim(NEW.refund_instapay)) >= 5 THEN
    DECLARE
      v_expiry_date DATE := (OLD.expires_at AT TIME ZONE 'Africa/Cairo')::date;
      v_today DATE := (now() AT TIME ZONE 'Africa/Cairo')::date;
      v_days_in_month INT := extract(day FROM (date_trunc('month', v_expiry_date) + interval '1 month' - interval '1 day'))::int;
      v_remaining INT := greatest(0, least(v_days_in_month, (v_expiry_date - v_today) + 1));
    BEGIN
      NEW.refund_instapay := btrim(NEW.refund_instapay);
      NEW.refund_days_remaining := v_remaining;
      NEW.refund_amount_egp := round(200 * v_remaining::numeric / v_days_in_month, 2);
      NEW.cancel_requested_at := now();
      NEW.refund_sent_at := NULL;
      NEW.cancelled_at := NULL;
      NEW.proof_s3_key := OLD.proof_s3_key;
      NEW.rejection_reason := OLD.rejection_reason;
      NEW.submitted_at := OLD.submitted_at;
      NEW.reviewed_by := OLD.reviewed_by;
      NEW.reviewed_at := OLD.reviewed_at;
      NEW.starts_at := OLD.starts_at;
      NEW.expires_at := OLD.expires_at;
      RETURN NEW;
    END;
  END IF;

  -- Driver self-service: only (re)submit payment proof. Activation,
  -- expiry and review fields are admin/server territory.
  IF OLD.status IN ('awaiting_payment', 'rejected', 'proof_submitted')
     AND NEW.proof_s3_key IS NOT NULL
     AND NEW.proof_s3_key IS DISTINCT FROM OLD.proof_s3_key THEN
    NEW.status := 'proof_submitted';
    NEW.submitted_at := now();
    NEW.rejection_reason := NULL;
  ELSE
    NEW.status := OLD.status;
    NEW.proof_s3_key := OLD.proof_s3_key;
    NEW.submitted_at := OLD.submitted_at;
    NEW.rejection_reason := OLD.rejection_reason;
  END IF;
  NEW.reviewed_by := OLD.reviewed_by;
  NEW.reviewed_at := OLD.reviewed_at;
  NEW.starts_at := OLD.starts_at;
  NEW.expires_at := OLD.expires_at;
  NEW.cancel_requested_at := OLD.cancel_requested_at;
  NEW.refund_instapay := OLD.refund_instapay;
  NEW.refund_amount_egp := OLD.refund_amount_egp;
  NEW.refund_days_remaining := OLD.refund_days_remaining;
  NEW.refund_sent_at := OLD.refund_sent_at;
  NEW.cancelled_at := OLD.cancelled_at;
  RETURN NEW;
END;
$$;
