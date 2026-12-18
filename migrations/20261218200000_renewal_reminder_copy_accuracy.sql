-- Subscription renewal reminder copy accuracy (issue #937, Agent 3).
--
-- Gap (verified on main 0ea4800): the sender from
-- 20261218160000 sends only the most urgent due threshold, so a
-- driver first seen with 2 Cairo days left receives the
-- three_days_left event -- whose body hard-coded a 3-days-left claim,
-- overstating the time left by a day. Same class: a driver first
-- seen inside the renewal window (e.g. 5 days left) received
-- a 'window just opened' claim although the window opened days
-- earlier. The subscription card already renders the exact
-- remaining days; this makes the inbox/push copy agree with it.
--
-- Fix: CREATE OR REPLACE the sender with identical thresholds,
-- dedupe, suppression and scheduling behaviour; only the two
-- copy strings change (يومين vs ٣ أيام by actual days_remaining,
-- open-now wording instead of just-opened). No schema change, no new secret,
-- money model unchanged: 200 EGP/calendar month, no
-- auto-renewal, no commission. Ships in the PR for Dash/Remy to
-- apply at merge/deploy; not applied live by Agent 3.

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
      v_body := 'فاضل '
        || CASE WHEN v_row.days_remaining <= 2 THEN 'يومين' ELSE '٣ أيام' END
        || ' على نهاية اشتراك السائق. جدّد بـ٢٠٠ جنيه '
        || 'إنستاباي وارفع الإيصال من صفحة الاشتراك قبل آخر الشهر — '
        || 'شهر ميلادي، مفيش تجديد تلقائي ولا عمولة، والأجرة كلها '
        || 'ليك كاش.';
    ELSE
      v_title := 'تجديد اشتراكك مفتوح 🔔';
      v_body := 'اشتراك السائق هيخلص آخر الشهر، وتجديد الشهر الجاي '
        || 'مفتوح دلوقتي. جدّد بـ٢٠٠ جنيه إنستاباي وارفع الإيصال من '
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
