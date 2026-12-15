-- Early subscription renewal (pr-watch audit, 2026-12-15; Gemini 3.1
-- Pro GO-WITH-EDITS, design notes in AGENT_STATE).
--
-- Gap: the one-open-cycle index included 'active', so a driver could
-- not submit next month's InstaPay proof while his current month was
-- active. At month rollover (00:00 Cairo on the 1st) he was blocked
-- from publishing driver trips until he paid, uploaded proof AND an
-- admin manually confirmed — every month, in the middle of his
-- earning journey.
--
-- Fix: a SEPARATE renewal row per coverage month.
-- * coverage_month (first day of the Cairo month the row pays for) is
--   server-set by the guard on insert, never client-chosen: with an
--   active row covering now and expiring within 10 days, a new row is
--   next month's renewal; earlier than that the insert is refused
--   ('renewal_too_early', no stacking prepaid months); otherwise the
--   row pays for the current month.
-- * Indexes: one pending action (awaiting/proof) per driver, and one
--   open row per (driver, coverage_month). Two 'active' rows may
--   coexist only for different months (current + confirmed renewal).
--   cancel_requested is deliberately NOT in the user-wide pending
--   index: cancelling flips current + future rows to cancel_requested
--   together and must not collide with itself.
-- * Admin confirm sets the window from coverage_month (future renewal
--   starts on the 1st of its month). A proof confirmed after its
--   coverage month passed activates the CURRENT month instead of
--   silently eating the payment. Confirm is blocked while any refund
--   (cancel_requested) is unresolved.
-- * has_active_driver_subscription requires starts_at <= now(), so a
--   confirmed future renewal never activates early on its own.
-- * Cancel: cancelling the current month also cancels a confirmed
--   future renewal (full 200 refund via its own guard computation)
--   and closes a pending renewal proof as cancel_requested with
--   refund 0 — NOT rejected — so the admin still sees it and can
--   check whether the InstaPay money actually landed before closing.

ALTER TABLE public.driver_subscriptions
  ADD COLUMN IF NOT EXISTS coverage_month DATE;

-- Backfill (live table was empty at audit; keeps bundle installs sane).
UPDATE public.driver_subscriptions
SET coverage_month =
  date_trunc('month',
    coalesce(expires_at, created_at) AT TIME ZONE 'Africa/Cairo')::date
WHERE coverage_month IS NULL;

DROP INDEX IF EXISTS public.driver_subscriptions_one_open;
CREATE UNIQUE INDEX IF NOT EXISTS driver_subscriptions_one_pending
  ON public.driver_subscriptions (user_id)
  WHERE status IN ('awaiting_payment', 'proof_submitted');
CREATE UNIQUE INDEX IF NOT EXISTS driver_subscriptions_one_per_month
  ON public.driver_subscriptions (user_id, coverage_month)
  WHERE status IN ('awaiting_payment', 'proof_submitted', 'active',
                   'cancel_requested')
    AND coverage_month IS NOT NULL;

CREATE OR REPLACE FUNCTION public.has_active_driver_subscription(p_user_id TEXT)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.driver_subscriptions
    WHERE user_id = p_user_id
      AND status = 'active'
      AND (starts_at IS NULL OR starts_at <= now())
      AND (expires_at IS NULL OR expires_at > now())
  );
$$;

REVOKE ALL ON FUNCTION public.has_active_driver_subscription(TEXT)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_active_driver_subscription(TEXT)
  TO authenticated, service_role;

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

-- Month-aware subscription notifications: renewal proof/confirmation
-- name the month they pay for; a zero-refund renewal closure asks the
-- admin to verify the money instead of announcing a refund amount.
CREATE OR REPLACE FUNCTION public.push_on_driver_subscription()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_name TEXT;
  v_admins TEXT[];
  v_month_label TEXT;
  v_is_renewal BOOLEAN;
BEGIN
  SELECT full_name INTO v_name FROM public.user_profiles
  WHERE user_id = NEW.user_id;
  v_is_renewal := NEW.coverage_month IS NOT NULL
    AND NEW.coverage_month >
      date_trunc('month', now() AT TIME ZONE 'Africa/Cairo')::date;
  v_month_label := CASE extract(month FROM NEW.coverage_month)::int
    WHEN 1 THEN 'يناير' WHEN 2 THEN 'فبراير' WHEN 3 THEN 'مارس'
    WHEN 4 THEN 'أبريل' WHEN 5 THEN 'مايو' WHEN 6 THEN 'يونيو'
    WHEN 7 THEN 'يوليو' WHEN 8 THEN 'أغسطس' WHEN 9 THEN 'سبتمبر'
    WHEN 10 THEN 'أكتوبر' WHEN 11 THEN 'نوفمبر' WHEN 12 THEN 'ديسمبر'
    ELSE 'الشهر الجاي'
  END;

  BEGIN
    IF NEW.status = 'proof_submitted'
       AND (TG_OP = 'INSERT'
            OR OLD.status IS DISTINCT FROM 'proof_submitted'
            OR NEW.proof_s3_key IS DISTINCT FROM OLD.proof_s3_key) THEN
      SELECT ARRAY(SELECT user_id FROM public.user_profiles
                   WHERE 'admin' = ANY(role_flags)
                     AND user_id <> NEW.user_id) INTO v_admins;
      IF v_admins IS NOT NULL AND array_length(v_admins, 1) IS NOT NULL THEN
        PERFORM public.notify_push(
          v_admins,
          CASE WHEN v_is_renewal
               THEN 'إثبات تجديد اشتراك سائق 💳'
               ELSE 'إثبات دفع اشتراك سائق 💳' END,
          COALESCE(v_name, 'سائق') ||
            CASE WHEN v_is_renewal
                 THEN ' دفع اشتراك شهر ' || v_month_label ||
                      ' بدري ورفع صورة تحويل الإنستاباي. أكّد الاستلام عشان الشهر الجاي يبقى جاهز من أوله.'
                 ELSE ' دفع اشتراك الشهر ورفع صورة تحويل الإنستاباي. أكّد الاستلام عشان اشتراكه يتفعّل.'
            END,
          '/admin/verifications/',
          'admin-subscription-pending',
          'subscription', NULL
        );
      END IF;
      RETURN NEW;
    END IF;

    IF TG_OP <> 'UPDATE' OR OLD.status IS NOT DISTINCT FROM NEW.status THEN
      RETURN NEW;
    END IF;

    IF NEW.status = 'active' THEN
      IF NEW.starts_at IS NOT NULL AND NEW.starts_at > now() THEN
        PERFORM public.notify_push(
          ARRAY[NEW.user_id],
          'اشتراك شهر ' || v_month_label || ' اتأكد ✅',
          'تم تأكيد دفع اشتراك شهر ' || v_month_label ||
            ' بدري. هيشتغل لوحده من أول الشهر، ومش هتقف ولا يوم.',
          '/driver/subscription/',
          'subscription',
          'subscription', NULL
        );
      ELSE
        PERFORM public.notify_push(
          ARRAY[NEW.user_id],
          'اشتراكك اتفعّل 🎉',
          'تم تأكيد دفع اشتراك الشهر. نزّل رحلتك وقت ما تكون طالع من الجامعة — الأجرة كلها ليك كاش من الركاب.',
          '/driver/subscription/',
          'subscription',
          'subscription', NULL
        );
      END IF;
    ELSIF NEW.status = 'rejected' THEN
      PERFORM public.notify_push(
        ARRAY[NEW.user_id],
        'إثبات الدفع ما اتقبلش',
        COALESCE(NULLIF(btrim(NEW.rejection_reason), ''),
                 'صورة التحويل مش واضحة.') ||
          ' ارفع صورة أوضح من صفحة الاشتراك وهنراجعها تاني.',
        '/driver/subscription/',
        'subscription',
        'subscription', NULL
      );
    ELSIF NEW.status = 'cancel_requested' THEN
      SELECT ARRAY(SELECT user_id FROM public.user_profiles
                   WHERE 'admin' = ANY(role_flags)
                     AND user_id <> NEW.user_id) INTO v_admins;
      IF v_admins IS NOT NULL AND array_length(v_admins, 1) IS NOT NULL THEN
        IF coalesce(NEW.refund_amount_egp, 0) = 0
           AND NEW.proof_s3_key IS NOT NULL THEN
          PERFORM public.notify_push(
            v_admins,
            'تجديد اتقفل مع إلغاء — راجع الفلوس 💸',
            COALESCE(v_name, 'سائق') ||
              ' لغى اشتراكه وكان رافع إثبات تجديد لشهر ' || v_month_label ||
              ' لسه ما اتأكدش. شوف صورة التحويل: لو الفلوس وصلت رجّعها له، وبعدين اقفل الاسترداد من قائمة الاشتراكات.',
            '/admin/verifications/',
            'admin-subscription-refund',
            'subscription', NULL
          );
        ELSE
          PERFORM public.notify_push(
            v_admins,
            'سائق لغى اشتراكه — استرداد مستني 💸',
            COALESCE(v_name, 'سائق') || ' لغى اشتراكه، وباقي الشهر (' ||
              COALESCE(NEW.refund_amount_egp::text, '؟') ||
              ' جنيه) لازم يرجع له إنستاباي. الرقم في قائمة الاشتراكات.',
            '/admin/verifications/',
            'admin-subscription-refund',
            'subscription', NULL
          );
        END IF;
      END IF;
    ELSIF NEW.status = 'cancelled' THEN
      PERFORM public.notify_push(
        ARRAY[NEW.user_id],
        'باقي الشهر اتبعت لك 💸',
        'رجّعنا لك باقي اشتراك الشهر (' ||
          COALESCE(NEW.refund_amount_egp::text, '؟') ||
          ' جنيه) على إنستاباي اللي كتبته. لو حبيت ترجع تنزّل رحلات، ادفع اشتراك الشهر من صفحة الاشتراك.',
        '/driver/subscription/',
        'subscription',
        'subscription', NULL
      );
    END IF;
  EXCEPTION WHEN OTHERS THEN
    NULL; -- a notification failure never blocks the subscription write
  END;
  RETURN NEW;
END;
$$;
