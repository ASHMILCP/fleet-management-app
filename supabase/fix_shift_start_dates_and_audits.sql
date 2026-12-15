-- ==============================================================================
-- FleetPro Data & Timestamp Alignment SQL
-- 1. Move cross-midnight shifts (Dec 4 & Dec 6) from logout date to shift START date (IST)
--    and realign vehicle_odometer_logs / trips so Dec 4, 5, 6, 7 each show their true single-day KM:
--      Dec 4: 19402 -> 19588 = 186 km
--      Dec 5: 19588 -> 19773 = 185 km
--      Dec 6: 19773 -> 19946 = 173 km
--      Dec 7: 19946 -> 20061 = 115 km
-- 2. Fix TIMESTAMPTZ DEFAULT values (`now()` instead of `timezone('Asia/Kolkata', now())`)
--    so PostgreSQL never shifts timestamps by +05:30 before JS formats them in Asia/Kolkata.
-- 3. Fix @admin's double-shifted created_at timestamp (`20:51+00` -> `15:21+00`).
-- ==============================================================================

-- STEP 1 (Preview): Inspect affected rows before updating
SELECT id, trip_date, trip_time, entered_km, km_multiplier, total_km, notes
FROM public.trips
WHERE id IN (
  '09e16542-95ca-4a71-979d-dd9e02ee4f78',
  '594b025b-2f90-4c8a-967f-1d3070cb8bb6',
  'd73b8119-9685-461f-b6ef-ff0b155d709d',
  '37ae5662-36c9-4258-a28e-3f61b70e6233',
  'f7b8848b-ea77-4a64-9a41-3af6e59d6c1f',
  'c43d198e-1d26-4b77-b419-3577b7b449d9'
)
ORDER BY trip_date, created_at;

SELECT id, role, username, name, created_at
FROM public.profiles
ORDER BY created_at DESC;

-- STEP 2 (Apply shift start-date & odometer split for Dec 4-7)
-- 2a. Move 186 km shift (10:12 am - 12:39 am) from 2026-12-05 -> 2026-12-04
UPDATE public.trips
SET trip_date = '2026-12-04'
WHERE id = '09e16542-95ca-4a71-979d-dd9e02ee4f78';

-- Recompute 2026-12-05's single-day KM (19773 - 19588 = 185 km instead of 371 km)
UPDATE public.trips
SET entered_km = 185, total_km = 185
WHERE id = '594b025b-2f90-4c8a-967f-1d3070cb8bb6';

-- 2b. Move 173 km shift (10:27 am - 01:05 am) from 2026-12-07 -> 2026-12-06
UPDATE public.trips
SET trip_date = '2026-12-06'
WHERE id = 'd73b8119-9685-461f-b6ef-ff0b155d709d';

-- Recompute 2026-12-07's single-day KM (20061 - 19946 = 115 km instead of 288 km)
UPDATE public.trips
SET entered_km = 115, total_km = 115
WHERE id = '37ae5662-36c9-4258-a28e-3f61b70e6233';

-- 2c. Also align post-midnight Uber Earnings logged right after those two shifts (00:40 am Dec 5 -> Dec 4, 01:06 am Dec 7 -> Dec 6)
UPDATE public.trips SET trip_date = '2026-12-04' WHERE id = 'f7b8848b-ea77-4a64-9a41-3af6e59d6c1f';
UPDATE public.uber_earnings SET earnings_date = '2026-12-04' WHERE id = 'f7b8848b-ea77-4a64-9a41-3af6e59d6c1f';

UPDATE public.trips SET trip_date = '2026-12-06' WHERE id = 'c43d198e-1d26-4b77-b419-3577b7b449d9';
UPDATE public.uber_earnings SET earnings_date = '2026-12-06' WHERE id = 'c43d198e-1d26-4b77-b419-3577b7b449d9';

-- 2d. Align vehicle_odometer_logs for Dec 4, 5, 6, 7 so odometer daily_km matches
INSERT INTO public.vehicle_odometer_logs (
  vehicle_id, driver_id, duty_session_id, log_date, opening_odometer, closing_odometer, daily_km, source, notes, created_at
)
VALUES (
  '0ea4a8a9-60b8-4c6c-9513-42028761dd61',
  'f15cfcd4-30cf-4136-aed1-fe8017bf378b',
  '4e90e3a6-20a9-4b74-97f0-77b7b826e584',
  '2026-12-04',
  19402,
  19588,
  186,
  'LOGOUT',
  'Uber Final Logout Odometer',
  '2026-12-04T19:09:37.631+00:00'
)
ON CONFLICT (vehicle_id, log_date) DO UPDATE
SET opening_odometer = 19402, closing_odometer = 19588, daily_km = 186;

UPDATE public.vehicle_odometer_logs
SET opening_odometer = 19588, closing_odometer = 19773, daily_km = 185
WHERE id = '04342aa1-9021-44e1-9a0c-19f442e3ee94';

INSERT INTO public.vehicle_odometer_logs (
  vehicle_id, driver_id, duty_session_id, log_date, opening_odometer, closing_odometer, daily_km, source, notes, created_at
)
VALUES (
  '0ea4a8a9-60b8-4c6c-9513-42028761dd61',
  'f15cfcd4-30cf-4136-aed1-fe8017bf378b',
  '775d2dd0-4e68-49b5-8f6d-a63f37c9b6b2',
  '2026-12-06',
  19773,
  19946,
  173,
  'LOGOUT',
  'Uber Final Logout Odometer',
  '2026-12-06T19:35:19.65+00:00'
)
ON CONFLICT (vehicle_id, log_date) DO UPDATE
SET opening_odometer = 19773, closing_odometer = 19946, daily_km = 173;

UPDATE public.vehicle_odometer_logs
SET opening_odometer = 19946, closing_odometer = 20061, daily_km = 115
WHERE id = '01a72740-82e5-4d54-8b37-96232275578a';

-- STEP 3 (Fix TIMESTAMPTZ defaults & @admin's double-shifted created_at)
ALTER TABLE public.profiles ALTER COLUMN created_at SET DEFAULT now();
ALTER TABLE public.vehicles ALTER COLUMN created_at SET DEFAULT now();
ALTER TABLE public.companies ALTER COLUMN created_at SET DEFAULT now();
ALTER TABLE public.duty_sessions ALTER COLUMN created_at SET DEFAULT now();
ALTER TABLE public.trips ALTER COLUMN created_at SET DEFAULT now();

UPDATE public.profiles
SET created_at = created_at - interval '5 hours 30 minutes'
WHERE id = '78f943ab-b6b3-4655-bda8-fe2869ae543d'
  AND created_at >= '2026-12-15T20:50:00+00:00';
