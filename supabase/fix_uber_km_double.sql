-- One-time fix script for doubled "Daily Total KM Run" rows in public.trips
-- Background:
--   A DB trigger on public.trips sets km_multiplier = 2 and total_km = entered_km * 2
--   whenever trip_type = 'ONE_SIDE'. Uber logout logged daily KM with trip_type = 'ONE_SIDE',
--   which caused every "Daily Total KM Run" row to store 2x the real distance.
--
-- STEP 1 (Preview): Inspect the exact rows that will be updated.
SELECT
  id,
  trip_date,
  driver_id,
  vehicle_id,
  trip_type,
  entered_km,
  km_multiplier,
  total_km,
  notes
FROM public.trips
WHERE notes ILIKE '%Daily Total KM Run%'
  AND (km_multiplier = 2 OR trip_type = 'ONE_SIDE' OR total_km = entered_km * 2)
ORDER BY trip_date DESC, created_at DESC;

-- STEP 2 (Apply fix): Convert those rows to TWO_SIDE (km_multiplier = 1) so the DB trigger
-- keeps total_km = entered_km (halving the previously doubled total_km).
UPDATE public.trips
SET
  trip_type = 'TWO_SIDE',
  km_multiplier = 1,
  total_km = entered_km
WHERE notes ILIKE '%Daily Total KM Run%'
  AND (km_multiplier = 2 OR trip_type = 'ONE_SIDE' OR total_km = entered_km * 2)
  AND entered_km IS NOT NULL
  AND entered_km > 0;

-- STEP 3 (Optional cleanup preview for known bad historical entries mentioned in audit):
-- - 2026-12-07 1-minute shift with 173 km: duty_sessions.id = '3ccc091f-7564-41c9-b603-93d4184014b0'
-- - 2026-12-05 duplicate Daily KM rows on vehicle 0ea4a8a9-60b8-4c6c-9513-42028761dd61:
--     id = '09e16542-...' (entered_km 186 / was 372) and '594b025b-...' (entered_km 371 / was 742)
-- Run SELECT below first to inspect before deciding whether to delete any bad row:
SELECT
  t.id,
  t.trip_date,
  t.trip_time,
  t.driver_id,
  t.vehicle_id,
  t.trip_type,
  t.entered_km,
  t.km_multiplier,
  t.total_km,
  t.notes,
  t.created_at
FROM public.trips t
WHERE t.trip_date IN ('2026-12-05', '2026-12-07')
  AND t.notes ILIKE '%Daily Total KM Run%'
ORDER BY t.trip_date, t.created_at;
