-- ============================================================
-- Fleet Management App — Vehicle Service History & 20K KM Plan
-- Run this SQL in Supabase Dashboard -> SQL Editor
-- Safe to run multiple times (idempotent)
-- ============================================================

-- 1. Add service tracking columns to vehicles
ALTER TABLE public.vehicles
  ADD COLUMN IF NOT EXISTS service_interval_km NUMERIC(10, 1) DEFAULT 20000;

ALTER TABLE public.vehicles
  ADD COLUMN IF NOT EXISTS last_service_odometer NUMERIC(10, 1) DEFAULT NULL;

ALTER TABLE public.vehicles
  ADD COLUMN IF NOT EXISTS next_service_odometer NUMERIC(10, 1) DEFAULT NULL;

ALTER TABLE public.vehicles
  ADD COLUMN IF NOT EXISTS last_service_date DATE DEFAULT NULL;

-- Pre-arrange existing vehicle KL84F7331:
-- 20k service already completed at current ~20,590 km, next periodic service at 40,000 km
UPDATE public.vehicles
SET
  service_interval_km = COALESCE(service_interval_km, 20000),
  last_service_odometer = COALESCE(last_service_odometer, COALESCE(current_odometer, 20590)),
  next_service_odometer = COALESCE(next_service_odometer, 40000),
  last_service_date = COALESCE(last_service_date, '2026-12-15')
WHERE UPPER(REPLACE(registration_number, ' ', '')) = 'KL84F7331';

-- 2. Create vehicle_service_logs table
CREATE TABLE IF NOT EXISTS public.vehicle_service_logs (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  vehicle_id UUID NOT NULL REFERENCES public.vehicles(id) ON DELETE CASCADE,
  driver_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  logged_by_id UUID,
  logged_by_name TEXT,
  logged_by_role TEXT DEFAULT 'ADMIN',
  service_date DATE NOT NULL,
  service_odometer NUMERIC(10, 1) NOT NULL,
  next_due_odometer NUMERIC(10, 1) DEFAULT NULL,
  bill_amount NUMERIC(10, 2) NOT NULL DEFAULT 0,
  service_type TEXT NOT NULL DEFAULT 'PERIODIC_20K',
  reset_service_cycle BOOLEAN NOT NULL DEFAULT true,
  workshop_name TEXT,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_vehicle_service_logs_vehicle_date
  ON public.vehicle_service_logs (vehicle_id, service_date DESC);

-- Enable RLS with permissive app-wide policy matching existing tables
ALTER TABLE public.vehicle_service_logs ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'vehicle_service_logs'
      AND policyname = 'Allow public full access on vehicle_service_logs'
  ) THEN
    CREATE POLICY "Allow public full access on vehicle_service_logs"
      ON public.vehicle_service_logs
      FOR ALL
      USING (true)
      WITH CHECK (true);
  END IF;
END $$;
