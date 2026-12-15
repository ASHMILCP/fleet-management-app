-- ==============================================================================
-- Fix remaining duty_sessions KM values & remove 07 Dec 1-minute ghost session
-- ==============================================================================

-- 1. PREVIEW affected duty_sessions before applying changes
SELECT
  id,
  duty_type,
  session_date,
  start_time AT TIME ZONE 'Asia/Kolkata' AS start_ist,
  end_time AT TIME ZONE 'Asia/Kolkata' AS end_ist,
  total_working_minutes,
  total_km,
  odometer_end,
  notes
FROM public.duty_sessions
WHERE id IN (
  'b07976bc-7200-4f92-ad95-51f23c8c3bef', -- 05 Dec Uber shift (09:33 am - 11:41 pm) -> should be 185 km
  '3f1e3a03-0562-4e0c-a66d-fd30742235f3', -- 07 Dec Uber shift (05:04 pm - 11:19 pm) -> should be 115 km
  '3ccc091f-7564-41c9-b603-93d4184014b0'  -- 07 Dec ghost 1-minute shift (07:59 am - 08:00 am, 173 km) -> DELETE
)
ORDER BY start_time;

-- 2. APPLY fixes inside an atomic transaction
BEGIN;

UPDATE public.duty_sessions
SET total_km = 185
WHERE id = 'b07976bc-7200-4f92-ad95-51f23c8c3bef'
  AND duty_type = 'UBER'
  AND session_date = '2026-12-05';

UPDATE public.duty_sessions
SET total_km = 115
WHERE id = '3f1e3a03-0562-4e0c-a66d-fd30742235f3'
  AND duty_type = 'UBER'
  AND session_date = '2026-12-07';

DELETE FROM public.duty_sessions
WHERE id = '3ccc091f-7564-41c9-b603-93d4184014b0'
  AND total_working_minutes <= 1;

COMMIT;
