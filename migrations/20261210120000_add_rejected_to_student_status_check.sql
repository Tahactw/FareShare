-- السبب: بعد دمج PR #17، دالة review() عند رفض بطاقة طالب تضبط student_status='rejected'،
-- لكن CHECK العمود في migration التأسيس يسمح فقط بـ ('unverified','pending_review','verified','suspended')
-- فكل رفض من الأدمن لبطاقة طالب كان سيرمي خطأ CHECK وقت التشغيل ويفشل الرفض نفسه.
-- لا تُعدَّل ملفات الترحيل المطبقة أبدًا؛ لذلك يأتي هذا التغيير في ملف جديد بدلًا من تعديل التأسيس
-- أو migration رقم 20261210110000 (التي تعدّل التريجر فقط ولا تمس الـCHECK).
-- الأمان: القائمة الجديدة مجموعة فوقية للقائمة القديمة، فلا صف موجود يمكن أن يخالفها؛
-- و'rejected' لا تمنح أي صلاحية لأن فحوص RLS تشترط 'verified'.
-- ملحوظة: CHECK عمود driver_status يسمح بـ 'rejected' أصلًا (migration التأسيس سطر 42)، فلا حاجة لتعديله.
ALTER TABLE public.user_profiles
  DROP CONSTRAINT user_profiles_student_status_check;

ALTER TABLE public.user_profiles
  ADD CONSTRAINT user_profiles_student_status_check
  CHECK (student_status IN ('unverified', 'pending_review', 'verified', 'rejected', 'suspended'));
