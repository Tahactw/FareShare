-- Allow a dedicated safety-report category for privacy/data requests,
-- so the deletion path promised on /privacy has a real report type on /safety.
ALTER TABLE public.safety_reports
  DROP CONSTRAINT safety_reports_category_check;

ALTER TABLE public.safety_reports
  ADD CONSTRAINT safety_reports_category_check
  CHECK (category IN ('no_show', 'unsafe_driving', 'harassment', 'fare_dispute', 'vehicle_mismatch', 'other', 'data_request'));
