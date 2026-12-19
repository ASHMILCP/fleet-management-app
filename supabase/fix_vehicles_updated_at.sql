-- Odometer readings stopped saving after 14 Dec 2026.
-- Cause: the trigger trg_sync_vehicle_current_odometer (enable_strict_rls.sql) sets
-- vehicles.updated_at, but the vehicles table has no updated_at column, so every
-- insert/update on vehicle_odometer_logs failed ("column updated_at of relation vehicles does not exist").
ALTER TABLE public.vehicles ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now();
NOTIFY pgrst, 'reload schema';
