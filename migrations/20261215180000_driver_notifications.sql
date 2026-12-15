-- Driver-journey notifications (Remy audit, 2026-12-15).
--
-- Gap (verified against live pg_trigger): student activation/rejection
-- and student-ID submission notify, but the whole driver journey was
-- silent — driver documents did not notify admins, driver_status
-- verified/rejected did not notify the driver (the UI copy promises
-- «هنبلغك أول ما الإدارة تراجعه»), a subscription payment proof did
-- not notify the admins who must manually confirm the InstaPay receipt,
-- and subscription active/rejected/refund-pending/refund-sent notified
-- nobody. A proof could sit unseen until an admin happened to open
-- the queue.
--
-- All sends go through public.notify_push (inbox row + web push,
-- exception-isolated there); every call here is additionally wrapped
-- so a notification failure can never roll back the underlying write.
-- AFTER triggers: the BEFORE guard on driver_subscriptions has already
-- rewritten NEW.status/refund fields, so transitions read final values.
-- Transition-gated (IS DISTINCT FROM) so no-op updates never re-fire.

-- 1) Driver document submission -> admins. Extends the existing
-- student-ID function; same trigger (AFTER INSERT on
-- verification_submissions).
CREATE OR REPLACE FUNCTION public.push_on_verification_submitted()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_name TEXT;
  v_admins TEXT[];
  v_doc_label TEXT;
BEGIN
  IF NEW.status <> 'pending' THEN
    RETURN NEW;
  END IF;
  IF NEW.submission_type NOT IN
       ('student_id', 'driver_license', 'vehicle_registration') THEN
    RETURN NEW;
  END IF;
  SELECT ARRAY(SELECT user_id FROM public.user_profiles
               WHERE 'admin' = ANY(role_flags)
                 AND user_id <> NEW.user_id) INTO v_admins;
  IF v_admins IS NULL OR array_length(v_admins, 1) IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT full_name INTO v_name FROM public.user_profiles
  WHERE user_id = NEW.user_id;
  BEGIN
    IF NEW.submission_type = 'student_id' THEN
      PERFORM public.notify_push(
        v_admins,
        'طالب جديد بانتظار التفعيل 🪪',
        COALESCE(v_name, 'طالب') || ' رفع صورة بطاقة الجامعة ومستني مراجعتك.',
        '/admin/verifications/',
        'admin-pending',
        'new_student', NULL
      );
    ELSE
      v_doc_label := CASE NEW.submission_type
        WHEN 'driver_license' THEN 'رخصة القيادة'
        ELSE 'رخصة العربية'
      END;
      PERFORM public.notify_push(
        v_admins,
        'مستند سائق جديد للمراجعة 🚗',
        COALESCE(v_name, 'سائق') || ' رفع ' || v_doc_label ||
          ' ومستني مراجعتك عشان يتوثّق كسائق.',
        '/admin/verifications/',
        'admin-driver-pending',
        'driver', NULL
      );
    END IF;
  EXCEPTION WHEN OTHERS THEN
    NULL; -- a notification failure never blocks the submission
  END;
  RETURN NEW;
END;
$$;

-- 2) Driver verification decision -> the driver.
CREATE OR REPLACE FUNCTION public.push_on_driver_status()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF OLD.driver_status IS NOT DISTINCT FROM NEW.driver_status THEN
    RETURN NEW;
  END IF;
  BEGIN
    IF NEW.driver_status = 'verified' THEN
      PERFORM public.notify_push(
        ARRAY[NEW.user_id],
        'اتوّثقت كسائق ✅',
        'مستنداتك اتقبلت. فاضل خطوة واحدة: ادفع اشتراك الشهر (٢٠٠ جنيه إنستاباي) وارفع صورة التحويل عشان تنزّل رحلاتك وتكسب.',
        '/driver/subscription/',
        'driver-status',
        'driver', NULL
      );
    ELSIF NEW.driver_status = 'rejected' THEN
      PERFORM public.notify_push(
        ARRAY[NEW.user_id],
        'مستندات السائق محتاجة صورة أوضح',
        'طلب التوثيق كسائق ما اتقبلش. افتح صفحة عربيتك وارفع صور أوضح للمستندات وهنراجعها تاني.',
        '/driver/vehicles/',
        'driver-status',
        'driver', NULL
      );
    END IF;
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_push_driver_status ON public.user_profiles;
CREATE TRIGGER trg_push_driver_status
  AFTER UPDATE OF driver_status ON public.user_profiles
  FOR EACH ROW EXECUTE FUNCTION public.push_on_driver_status();

-- 3) Subscription lifecycle: proof -> admins, decisions -> driver,
-- refund request -> admins, refund sent -> driver.
CREATE OR REPLACE FUNCTION public.push_on_driver_subscription()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_name TEXT;
  v_admins TEXT[];
BEGIN
  SELECT full_name INTO v_name FROM public.user_profiles
  WHERE user_id = NEW.user_id;

  BEGIN
    -- Payment proof arrived (first submission or a fresh proof key on
    -- resubmit): the admins confirm receipt manually, so they must
    -- hear about it without opening the queue.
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
          'إثبات دفع اشتراك سائق 💳',
          COALESCE(v_name, 'سائق') ||
            ' دفع اشتراك الشهر ورفع صورة تحويل الإنستاباي. أكّد الاستلام عشان اشتراكه يتفعّل.',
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
      PERFORM public.notify_push(
        ARRAY[NEW.user_id],
        'اشتراكك اتفعّل 🎉',
        'تم تأكيد دفع اشتراك الشهر. نزّل رحلتك وقت ما تكون طالع من الجامعة — الأجرة كلها ليك كاش من الركاب.',
        '/driver/subscription/',
        'subscription',
        'subscription', NULL
      );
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

DROP TRIGGER IF EXISTS trg_push_driver_subscription
  ON public.driver_subscriptions;
CREATE TRIGGER trg_push_driver_subscription
  AFTER INSERT OR UPDATE ON public.driver_subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.push_on_driver_subscription();
