-- 2026-12-10 ~09:55 EET — Remy — Taha's rule: «كل شخص يقدر يبعت طلب واحد
-- مش اكثر من طلب لتوثيق الحساب وبعدين لما ارفضه ممكن يعمل طلب ثاني».
-- One ACTIVE (pending) verification submission per user per document type.
-- The moment the admin rejects (or approves) a submission its status leaves
-- 'pending', so the partial index frees the user to submit a fresh request.
-- Driver applications use two document types (driver_license +
-- vehicle_registration); each gets its own single pending slot.
-- Pre-check 2026-12-10: production held 0 pending rows (5 approved,
-- 1 rejected), so the index builds without a cleanup pass.
CREATE UNIQUE INDEX IF NOT EXISTS verification_submissions_one_pending_per_type
  ON public.verification_submissions (user_id, submission_type)
  WHERE status = 'pending';
