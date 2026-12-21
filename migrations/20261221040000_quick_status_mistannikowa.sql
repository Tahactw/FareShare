-- Quick-status whitelist: add 'مستنيكوا' (#1557)
-- The lobby redesign (#1538, Taha-approved Gemini design
-- 2026-12-21) added a fourth quick reply 'مستنيكوا', but
-- chk_trip_messages_quick_status_body (20261219400000) still
-- pins quick_status bodies to the old three, so every tap on
-- it failed the CHECK and the bubble showed «ماتبعتتش —
-- الرسالة ماتبعتتش. جرّب تاني» (Taha screenshot 2026-12-21
-- 08:32 EET). Extend the whitelist to exactly the four
-- strings the client sends; nothing else changes.

ALTER TABLE public.trip_messages
  DROP CONSTRAINT IF EXISTS chk_trip_messages_quick_status_body;
ALTER TABLE public.trip_messages
  ADD CONSTRAINT chk_trip_messages_quick_status_body
  CHECK (
    message_type <> 'quick_status'
    OR body IN ('أنا عند نقطة التجمع', 'في الطريق', '٥ دقايق وأوصل', 'مستنيكوا')
  );
