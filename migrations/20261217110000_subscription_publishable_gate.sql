-- Subscription sold before driver can publish (2026-12-17; Gemini
-- 3.1 Pro Q1 TRUE, GO-WITH-EDITS per-state blocked copy).
--
-- Gap: guard_driver_subscription_write INSERT checked only
-- driver_status='verified'. Admin can verify driver docs with no
-- vehicle row, and student_status may be unverified/pending — but
-- publishing needs a verified vehicle and sonar/join need a
-- verified student. Such a driver was prompted to pay 200 EGP,
-- the calendar-month clock ticked, and he could not publish.
--
-- Fix: non-admin INSERT (and driver proof resubmit on a pending/
-- rejected row) also requires student_status='verified'
-- ('student_not_verified') and a vehicles row with
-- verification_status='verified' ('verified_vehicle_required'),
-- student checked first per Gemini gate order. Admin/service
-- paths unchanged (cash-in-person, cancel cascade, expiry flip).
-- Function otherwise identical to 20261215230000.

CREATE OR REPLACE FUNCTION public.guard_driver_subscription_write()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_current_month DATE :=
    date_trunc('month', now() AT TIME ZONE 'Africa/Cairo')::date;
  v_covering RECORD;
  v_coverage DATE;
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
      -- Publishability gate (2026-12-17): verified docs alone do not
      -- let a driver publish — he also needs a verified student
      -- account and a verified car. Selling the month before both
      -- exist burns paid days he cannot use. Student first (Gemini
      -- gate order: no student verification, no app at all).
      IF NOT EXISTS (
        SELECT 1 FROM public.user_profiles
        WHERE user_id = NEW.user_id AND student_status = 'verified'
      ) THEN
        RAISE EXCEPTION 'student_not_verified' USING ERRCODE = '23514';
      END IF;
      IF NOT EXISTS (
        SELECT 1 FROM public.vehicles
        WHERE driver_id = NEW.user_id
          AND verification_status = 'verified'
      ) THEN
        RAISE EXCEPTION 'verified_vehicle_required' USING ERRCODE = '23514';
      END IF;
    END IF;
    -- No new cycle while a cancellation refund is unresolved
    -- (pr-watch 2026-12-15): the UI promises «الاشتراك من جديد بيفتح
    -- بعد ما الاسترداد يخلص», and admin confirm is already blocked
    -- behind a pending refund — but the insert itself was allowed,
    -- so a proof uploaded during/after a cancel (slow upload racing
    -- the cancel cascade, or a second tab) landed as a live
    -- proof_submitted row for a cancelled driver awaiting money.
    IF EXISTS (
      SELECT 1 FROM public.driver_subscriptions
      WHERE user_id = NEW.user_id
        AND status = 'cancel_requested'
    ) THEN
      RAISE EXCEPTION 'subscription_cancel_pending' USING ERRCODE = '23514';
    END IF;
    -- Renewal after a month ended: retire the stale active row so the
    -- per-month unique index lets the new cycle open. The UPDATE guard
    -- below permits exactly this active->expired transition.
    UPDATE public.driver_subscriptions
    SET status = 'expired'
    WHERE user_id = NEW.user_id
      AND status = 'active'
      AND expires_at IS NOT NULL
      AND expires_at < now();
    -- Coverage month is server-set. An active row covering now means
    -- this insert is next month's renewal, allowed only in the last
    -- 10 days of the paid month (no stacking prepaid months).
    SELECT expires_at INTO v_covering
    FROM public.driver_subscriptions
    WHERE user_id = NEW.user_id
      AND status = 'active'
      AND (starts_at IS NULL OR starts_at <= now())
      AND (expires_at IS NULL OR expires_at > now())
    ORDER BY expires_at DESC NULLS FIRST
    LIMIT 1;
    IF FOUND THEN
      IF v_covering.expires_at IS NULL
         OR v_covering.expires_at > now() + interval '10 days' THEN
        RAISE EXCEPTION 'renewal_too_early' USING ERRCODE = '23514';
      END IF;
      NEW.coverage_month :=
        (date_trunc('month',
           v_covering.expires_at AT TIME ZONE 'Africa/Cairo')
         + interval '1 month')::date;
    ELSE
      NEW.coverage_month := v_current_month;
    END IF;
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
  NEW.coverage_month := OLD.coverage_month;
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
    -- No activation while a refund is unresolved: a driver who
    -- cancelled must not get a renewal confirmed behind the refund.
    IF NEW.status = 'active' AND OLD.status <> 'active' AND EXISTS (
      SELECT 1 FROM public.driver_subscriptions
      WHERE user_id = OLD.user_id
        AND id <> OLD.id
        AND status = 'cancel_requested'
    ) THEN
      NEW.status := OLD.status;
      RETURN NEW;
    END IF;
    -- Admin confirms receipt: activation window is server-set from
    -- the row's coverage month (Africa/Cairo). A future renewal
    -- starts on the 1st of its month; a proof confirmed after its
    -- coverage month passed pays for the current month instead of
    -- expiring on the spot.
    IF NEW.status = 'active' AND OLD.status <> 'active' THEN
      v_coverage := coalesce(OLD.coverage_month, v_current_month);
      IF v_coverage < v_current_month THEN
        v_coverage := v_current_month;
      END IF;
      NEW.coverage_month := v_coverage;
      NEW.starts_at := greatest(
        now(),
        (v_coverage::timestamp AT TIME ZONE 'Africa/Cairo'));
      NEW.expires_at :=
        (((v_coverage + interval '1 month')::timestamp)
          AT TIME ZONE 'Africa/Cairo') - interval '1 second';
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
  -- A confirmed future renewal is cancelled with it (its own guard
  -- pass computes the full 200), and a pending renewal proof is
  -- closed as a zero-refund cancel_requested so the admin can check
  -- whether that money landed — never silently rejected.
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
      UPDATE public.driver_subscriptions
      SET status = 'cancel_requested',
          refund_instapay = NEW.refund_instapay
      WHERE user_id = OLD.user_id
        AND id <> OLD.id
        AND status = 'active'
        AND starts_at IS NOT NULL
        AND starts_at > now();
      UPDATE public.driver_subscriptions
      SET status = 'cancel_requested',
          refund_instapay = NEW.refund_instapay
      WHERE user_id = OLD.user_id
        AND id <> OLD.id
        AND status IN ('awaiting_payment', 'proof_submitted')
        AND coverage_month IS NOT NULL
        AND coverage_month > v_current_month;
      RETURN NEW;
    END;
  END IF;

  -- Pending future renewal closed by the cancel cascade above (or the
  -- driver withdrawing it himself): zero refund recorded here; the
  -- admin checks the proof against received money before closing.
  IF OLD.status IN ('awaiting_payment', 'proof_submitted')
     AND NEW.status = 'cancel_requested'
     AND OLD.coverage_month IS NOT NULL
     AND OLD.coverage_month > v_current_month
     AND NEW.refund_instapay IS NOT NULL
     AND length(btrim(NEW.refund_instapay)) >= 5 THEN
    NEW.refund_instapay := btrim(NEW.refund_instapay);
    NEW.refund_amount_egp := 0;
    NEW.refund_days_remaining := 0;
    NEW.cancel_requested_at := now();
    NEW.refund_sent_at := NULL;
    NEW.cancelled_at := NULL;
    NEW.proof_s3_key := OLD.proof_s3_key;
    NEW.rejection_reason :=
      'تجديد اتقفل مع إلغاء الاشتراك — راجع وصول الفلوس قبل قفل الاسترداد';
    NEW.submitted_at := OLD.submitted_at;
    NEW.reviewed_by := OLD.reviewed_by;
    NEW.reviewed_at := OLD.reviewed_at;
    NEW.starts_at := OLD.starts_at;
    NEW.expires_at := OLD.expires_at;
    RETURN NEW;
  END IF;

  -- Driver self-service: only (re)submit payment proof. Activation,
  -- expiry, coverage and review fields are admin/server territory.
  IF OLD.status IN ('awaiting_payment', 'rejected', 'proof_submitted')
     AND NEW.proof_s3_key IS NOT NULL
     AND NEW.proof_s3_key IS DISTINCT FROM OLD.proof_s3_key THEN
    -- Same publishability gate on proof (re)submit: a car/student
    -- revoked after the row opened must not restart the paid clock.
    IF NOT EXISTS (
      SELECT 1 FROM public.user_profiles
      WHERE user_id = OLD.user_id AND student_status = 'verified'
    ) THEN
      RAISE EXCEPTION 'student_not_verified' USING ERRCODE = '23514';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.vehicles
      WHERE driver_id = OLD.user_id
        AND verification_status = 'verified'
    ) THEN
      RAISE EXCEPTION 'verified_vehicle_required' USING ERRCODE = '23514';
    END IF;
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
