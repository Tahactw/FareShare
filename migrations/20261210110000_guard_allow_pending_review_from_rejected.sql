-- السبب: كان التريجر يعيد student_status وdriver_status إلى OLD بصمت، فيبطل تحديثات pending_review التي يجريها التطبيق عند رفع بطاقة الطالب أو مستند السائق؛ لذلك يسمح هذا الترحيل بالتحويلين المحددين فقط.
-- الأمان: pending_review لا تمنح أي صلاحية لأن فحوص الصلاحيات في RLS تشترط 'verified'، والحالة 'suspended' مستبعدة من الحالات المسموح التحويل منها فلا يمكن للمستخدم الموقوف الهروب من الإيقاف.
-- لا تُعدَّل ملفات الترحيل المطبقة أبدًا؛ لذلك يأتي هذا التغيير في ملف جديد بدلًا من تعديل 20261209210000_column_guards.sql.
-- يضيف هذا الملف 'rejected' كحالة مصدر لـ student_status حتى يتمكن الطالب المرفوض من إعادة التقديم؛ يضبط تحويل الرفض الإداري في review() الحالة إلى 'rejected'، وبدون ذلك سيبطل التريجر تحويل إعادة الرفع بصمت — الفخ نفسه في PR #5.
CREATE OR REPLACE FUNCTION public.guard_profile_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF public.current_user_is_admin() THEN
    RETURN NEW;
  END IF;
  IF NEW.user_id = public.current_auth_user_id() THEN
    IF (NEW.student_status = 'pending_review'
        AND OLD.student_status IN ('unverified', 'pending_review', 'rejected')) IS NOT TRUE THEN
      NEW.student_status := OLD.student_status;
    END IF;
    IF (NEW.driver_status = 'pending_review'
        AND OLD.driver_status IN ('none', 'rejected', 'pending_review')) IS NOT TRUE THEN
      NEW.driver_status := OLD.driver_status;
    END IF;
    NEW.role_flags := OLD.role_flags;
    NEW.rating_avg := OLD.rating_avg;
    NEW.rating_count := OLD.rating_count;
    NEW.no_show_count := OLD.no_show_count;
    NEW.restricted_until := OLD.restricted_until;
    NEW.phone_verified := OLD.phone_verified;
  END IF;
  RETURN NEW;
END;
$$;
