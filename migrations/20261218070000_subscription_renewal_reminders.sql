-- Subscription renewal reminders (issue #937, Agent 3).
--
-- Gap (verified on main): subscription notifications exist for
-- activation/rejection/refund (20261215180000) and the renewal
-- window opens in the last 10 days (renewalWindowOpen in
-- src/lib/driver-subscription.ts), but nothing proactively warns
-- the driver. There was no pg_cron job, scheduled workflow, or
-- time-based trigger anywhere in migrations/.github: a driver who
-- did not open the subscription page found out on the 1st, when
-- publishing was already blocked.
--
-- Fix: a dedupe table plus one sender function. Thresholds are
-- Cairo calendar days left in the paid month, counting today:
-- renewal window opens (<= 10), three days left (<= 3), and the
-- final paid day (1). Each run sends only the most urgent due
-- threshold per subscription, so a driver first seen inside the
-- window gets one reminder, not a burst; the unique
-- (subscription_id, event) row is claimed before sending, so
-- retries and overlapping runs can never double-send.
--
-- No reminder when next month is already paid (future active row)
-- or its proof is under review (already renewed), when a
-- cancellation/refund is in flight (cancel_requested), or when
-- the driver is no longer verified (renewal is closed while
-- suspended/rejected, so a pay nudge would be wrong).
--
-- Scheduling choice (free tier, no new secret): pg_cron inside
-- the database calling the sender directly, daily at 07:17 UTC
-- (09:17 Africa/Cairo in winter, 10:17 in summer; the function
-- computes Cairo dates itself, so the exact hour only needs to
-- land on the same Cairo date). Alternatives rejected: an Edge
-- Function still needs a scheduler and a secret to protect it; a
-- GitHub Actions keepalive-style workflow would need a callable
-- RPC (a new secret to guard it, or an anon-callable endpoint)
-- and scheduled workflows can be delayed/dropped and are
-- disabled after 60 days without repo activity. Honest limits:
-- pg_cron must be available on the project (the block below is
-- guarded and only raises a NOTICE if it is not, leaving the
-- function ready to schedule by hand), jobs do not run while a
-- free project is paused, and a missed day is caught up by the
-- most-urgent-threshold rule on the next run.
--
-- Sends go through public.notify_push (in-app inbox row + web
-- push, exception-isolated there), deep-linking to the renewal
-- step. Copy states the money model plainly: 200 EGP per
-- calendar month, no auto-renewal, no commission.

CREATE TABLE IF NOT EXISTS public.subscription_renewal_reminders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subscription_id UUID NOT NULL
    REFERENCES public.driver_subscriptions(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL
    REFERENCES public.user_profiles(user_id) ON DELETE CASCADE,
  coverage_month DATE NOT NULL,
  event TEXT NOT NULL CHECK (event IN (
    'renewal_window_open', 'three_days_left', 'expiry_day'
  )),
  sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (subscription_id, event)
);
CREATE INDEX IF NOT EXISTS idx_subscription_renewal_reminders_user
  ON public.subscription_renewal_reminders (user_id, coverage_month);

-- Server-side bookkeeping only: no client reads or writes it.
ALTER TABLE public.subscription_renewal_reminders
  ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.subscription_renewal_reminders
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.send_subscription_renewal_reminders(
  p_now TIMESTAMPTZ DEFAULT NOW()
) RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_row RECORD;
  v_event TEXT;
  v_title TEXT;
  v_body TEXT;
  v_claimed UUID;
  v_sent INTEGER := 0;
BEGIN
  FOR v_row IN
    SELECT
      s.id AS subscription_id,
      s.user_id,
      COALESCE(
        s.coverage_month,
        date_trunc('month', s.expires_at AT TIME ZONE 'Africa/Cairo')::date
      ) AS coverage_month,
      ((s.expires_at AT TIME ZONE 'Africa/Cairo')::date
        - (p_now AT TIME ZONE 'Africa/Cairo')::date + 1)
        AS days_remaining
    FROM public.driver_subscriptions s
    JOIN public.user_profiles p ON p.user_id = s.user_id
    WHERE s.status = 'active'
      AND s.expires_at IS NOT NULL
      AND s.expires_at > p_now
      AND (s.starts_at IS NULL OR s.starts_at <= p_now)
      AND p.driver_status = 'verified'
      AND ((s.expires_at AT TIME ZONE 'Africa/Cairo')::date
        - (p_now AT TIME ZONE 'Africa/Cairo')::date + 1)
        BETWEEN 1 AND 10
      -- Already renewed: next cycle paid or proof under review.
      AND NOT EXISTS (
        SELECT 1 FROM public.driver_subscriptions n
        WHERE n.user_id = s.user_id
          AND n.id <> s.id
          AND n.status IN ('active', 'proof_submitted')
          AND (
            (s.coverage_month IS NOT NULL
              AND n.coverage_month IS NOT NULL
              AND n.coverage_month > s.coverage_month)
            OR (n.expires_at IS NOT NULL
              AND n.expires_at > s.expires_at)
          )
      )
      -- Cancellation/refund in flight: never nudge to renew.
      AND NOT EXISTS (
        SELECT 1 FROM public.driver_subscriptions c
        WHERE c.user_id = s.user_id
          AND c.status = 'cancel_requested'
      )
  LOOP
    v_event := CASE
      WHEN v_row.days_remaining <= 1 THEN 'expiry_day'
      WHEN v_row.days_remaining <= 3 THEN 'three_days_left'
      ELSE 'renewal_window_open'
    END;

    -- Claim the dedupe row first: exactly once per threshold per
    -- paid cycle, even under retries or overlapping runs.
    INSERT INTO public.subscription_renewal_reminders
      (subscription_id, user_id, coverage_month, event)
    VALUES
      (v_row.subscription_id, v_row.user_id,
       v_row.coverage_month, v_event)
    ON CONFLICT (subscription_id, event) DO NOTHING
    RETURNING id INTO v_claimed;
    IF v_claimed IS NULL THEN
      CONTINUE;
    END IF;

    IF v_event = 'expiry_day' THEN
      v_title := 'النهاردة آخر يوم في اشتراكك ⏳';
      v_body := 'اشتراك السائق بيخلص بنهاية النهاردة. جدّد بـ٢٠٠ جنيه '
        || 'إنستاباي وارفع الإيصال من صفحة الاشتراك عشان نشر الرحلات '
        || 'ما يقفش من بكرة — شهر ميلادي، مفيش تجديد تلقائي ولا '
        || 'عمولة، والأجرة كلها ليك كاش.';
    ELSIF v_event = 'three_days_left' THEN
      v_title := 'اشتراكك قرب يخلص ⏳';
      v_body := 'فاضل ٣ أيام على نهاية اشتراك السائق. جدّد بـ٢٠٠ جنيه '
        || 'إنستاباي وارفع الإيصال من صفحة الاشتراك قبل آخر الشهر — '
        || 'شهر ميلادي، مفيش تجديد تلقائي ولا عمولة، والأجرة كلها '
        || 'ليك كاش.';
    ELSE
      v_title := 'تجديد اشتراكك فتح 🔔';
      v_body := 'اشتراك السائق هيخلص آخر الشهر، وتجديد الشهر الجاي '
        || 'فتح دلوقتي. جدّد بـ٢٠٠ جنيه إنستاباي وارفع الإيصال من '
        || 'صفحة الاشتراك — شهر ميلادي، مفيش تجديد تلقائي ولا '
        || 'عمولة، والأجرة كلها ليك كاش.';
    END IF;

    BEGIN
      PERFORM public.notify_push(
        ARRAY[v_row.user_id],
        v_title,
        v_body,
        '/driver/subscription/',
        'subscription-renewal-' || v_event,
        'subscription_renewal',
        NULL
      );
      v_sent := v_sent + 1;
    EXCEPTION WHEN OTHERS THEN
      -- Release the claim so the next run can retry this driver;
      -- one failure never blocks the rest of the batch.
      DELETE FROM public.subscription_renewal_reminders
      WHERE id = v_claimed;
    END;
  END LOOP;
  RETURN v_sent;
END;
$$;

REVOKE ALL ON FUNCTION
  public.send_subscription_renewal_reminders(TIMESTAMPTZ)
  FROM PUBLIC, anon, authenticated;

-- Daily schedule, guarded: if pg_cron is unavailable on this
-- project/plan the migration still succeeds and the sender stays
-- ready to schedule by hand (see header). cron.schedule with the
-- same job name replaces the existing job, so re-running this
-- migration is idempotent.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_available_extensions WHERE name = 'pg_cron'
  ) THEN
    EXECUTE 'CREATE EXTENSION IF NOT EXISTS pg_cron'
      || ' WITH SCHEMA pg_catalog';
    EXECUTE 'GRANT USAGE ON SCHEMA cron TO postgres';
    EXECUTE 'GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA cron'
      || ' TO postgres';
    PERFORM cron.schedule(
      'fareshare-subscription-renewal-reminders',
      '17 7 * * *',
      $job$SELECT public.send_subscription_renewal_reminders()$job$
    );
  ELSE
    RAISE NOTICE 'pg_cron unavailable: schedule '
      'public.send_subscription_renewal_reminders() daily by hand';
  END IF;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'pg_cron scheduling skipped (%): schedule '
    'public.send_subscription_renewal_reminders() daily by hand',
    SQLERRM;
END;
$$;
