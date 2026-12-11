-- Cap user-writable text to prevent oversized values from reaching storage, the UI,
-- and downstream integrations. char_length counts characters, nullable columns
-- explicitly allow NULL, and dropping each named constraint first makes re-runs safe.

ALTER TABLE public.user_profiles DROP CONSTRAINT IF EXISTS chk_profiles_full_name_len;
ALTER TABLE public.user_profiles
  ADD CONSTRAINT chk_profiles_full_name_len
  CHECK (char_length(full_name) <= 200);

ALTER TABLE public.user_profiles DROP CONSTRAINT IF EXISTS chk_profiles_faculty_len;
ALTER TABLE public.user_profiles
  ADD CONSTRAINT chk_profiles_faculty_len
  CHECK (char_length(faculty) <= 80);

ALTER TABLE public.user_profiles DROP CONSTRAINT IF EXISTS chk_profiles_phone_e164_len;
ALTER TABLE public.user_profiles
  ADD CONSTRAINT chk_profiles_phone_e164_len
  CHECK (char_length(phone_e164) <= 20);

ALTER TABLE public.user_profiles DROP CONSTRAINT IF EXISTS chk_profiles_instapay_handle_len;
ALTER TABLE public.user_profiles
  ADD CONSTRAINT chk_profiles_instapay_handle_len
  CHECK (instapay_handle IS NULL OR char_length(instapay_handle) <= 120);

ALTER TABLE public.user_profiles DROP CONSTRAINT IF EXISTS chk_profiles_wallet_phone_len;
ALTER TABLE public.user_profiles
  ADD CONSTRAINT chk_profiles_wallet_phone_len
  CHECK (wallet_phone IS NULL OR char_length(wallet_phone) <= 120);

ALTER TABLE public.trips DROP CONSTRAINT IF EXISTS chk_trips_destination_label_len;
ALTER TABLE public.trips
  ADD CONSTRAINT chk_trips_destination_label_len
  CHECK (char_length(destination_label) <= 200);

ALTER TABLE public.commute_intents DROP CONSTRAINT IF EXISTS chk_intents_destination_label_len;
ALTER TABLE public.commute_intents
  ADD CONSTRAINT chk_intents_destination_label_len
  CHECK (char_length(destination_label) <= 200);

ALTER TABLE public.departure_rooms DROP CONSTRAINT IF EXISTS chk_rooms_destination_label_len;
ALTER TABLE public.departure_rooms
  ADD CONSTRAINT chk_rooms_destination_label_len
  CHECK (char_length(destination_label) <= 200);

ALTER TABLE public.trip_participants DROP CONSTRAINT IF EXISTS chk_participants_dropoff_label_len;
ALTER TABLE public.trip_participants
  ADD CONSTRAINT chk_participants_dropoff_label_len
  CHECK (dropoff_label IS NULL OR char_length(dropoff_label) <= 200);

ALTER TABLE public.trip_participants DROP CONSTRAINT IF EXISTS chk_participants_cancellation_reason_len;
ALTER TABLE public.trip_participants
  ADD CONSTRAINT chk_participants_cancellation_reason_len
  CHECK (cancellation_reason IS NULL OR char_length(cancellation_reason) <= 500);

ALTER TABLE public.vehicles DROP CONSTRAINT IF EXISTS chk_vehicles_make_len;
ALTER TABLE public.vehicles
  ADD CONSTRAINT chk_vehicles_make_len
  CHECK (char_length(make) <= 60);

ALTER TABLE public.vehicles DROP CONSTRAINT IF EXISTS chk_vehicles_model_len;
ALTER TABLE public.vehicles
  ADD CONSTRAINT chk_vehicles_model_len
  CHECK (char_length(model) <= 60);

ALTER TABLE public.vehicles DROP CONSTRAINT IF EXISTS chk_vehicles_color_len;
ALTER TABLE public.vehicles
  ADD CONSTRAINT chk_vehicles_color_len
  CHECK (char_length(color) <= 60);

ALTER TABLE public.vehicles DROP CONSTRAINT IF EXISTS chk_vehicles_plate_number_len;
ALTER TABLE public.vehicles
  ADD CONSTRAINT chk_vehicles_plate_number_len
  CHECK (char_length(plate_number) <= 30);

ALTER TABLE public.vehicles DROP CONSTRAINT IF EXISTS chk_vehicles_photo_s3_key_len;
ALTER TABLE public.vehicles
  ADD CONSTRAINT chk_vehicles_photo_s3_key_len
  CHECK (photo_s3_key IS NULL OR char_length(photo_s3_key) <= 512);

ALTER TABLE public.verification_submissions DROP CONSTRAINT IF EXISTS chk_verif_subs_s3_object_key_len;
ALTER TABLE public.verification_submissions
  ADD CONSTRAINT chk_verif_subs_s3_object_key_len
  CHECK (char_length(s3_object_key) <= 512);

ALTER TABLE public.verification_submissions DROP CONSTRAINT IF EXISTS chk_verif_subs_rejection_reason_len;
ALTER TABLE public.verification_submissions
  ADD CONSTRAINT chk_verif_subs_rejection_reason_len
  CHECK (rejection_reason IS NULL OR char_length(rejection_reason) <= 500);