-- ============================================================
-- Fleet Management App — Daily Vehicle Odometer Tracking Migration
-- Run this SQL in Supabase Dashboard -> SQL Editor
-- Safe to run multiple times (idempotent)
-- ============================================================

-- 1. Add baseline/latest odometer reading to vehicles
ALTER TABLE public.vehicles
  ADD COLUMN IF NOT EXISTS current_odometer NUMERIC(10, 1) DEFAULT NULL;

-- 2. Add final closing odometer to duty_sessions
ALTER TABLE public.duty_sessions
  ADD COLUMN IF NOT EXISTS odometer_end NUMERIC(10, 1) DEFAULT NULL;

-- 3. Create vehicle_odometer_logs table for daily closing odometer & calculated daily KM
CREATE TABLE IF NOT EXISTS public.vehicle_odometer_logs (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  vehicle_id UUID NOT NULL REFERENCES public.vehicles(id) ON DELETE CASCADE,
  driver_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  duty_session_id UUID REFERENCES public.duty_sessions(id) ON DELETE SET NULL,
  log_date DATE NOT NULL,
  opening_odometer NUMERIC(10, 1) DEFAULT NULL,
  closing_odometer NUMERIC(10, 1) NOT NULL,
  daily_km NUMERIC(10, 1) NOT NULL DEFAULT 0,
  source TEXT DEFAULT 'LOGOUT',
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- One daily odometer log per vehicle per IST calendar date
CREATE UNIQUE INDEX IF NOT EXISTS idx_vehicle_odometer_logs_vehicle_date
  ON public.vehicle_odometer_logs (vehicle_id, log_date);

CREATE INDEX IF NOT EXISTS idx_vehicle_odometer_logs_date
  ON public.vehicle_odometer_logs (log_date DESC);

-- Enable RLS with permissive app-wide access policy (matching existing tables)
ALTER TABLE public.vehicle_odometer_logs ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'vehicle_odometer_logs'
      AND policyname = 'Allow public full access on vehicle_odometer_logs'
  ) THEN
    CREATE POLICY "Allow public full access on vehicle_odometer_logs"
      ON public.vehicle_odometer_logs
      FOR ALL
      USING (true)
      WITH CHECK (true);
  END IF;
END $$;

