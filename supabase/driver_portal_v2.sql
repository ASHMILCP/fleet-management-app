-- ==============================================================================
-- FleetPro Driver Portal v2 Migration (Idempotent)
-- Features:
--   1. Shift Start / Navy End / Uber End Odometer & Meter Photo URLs
--   2. Uber Logout Cash Collected, Optional Screenshot, No Trips Today flag
--   3. Fuel Log Odometer at Fill & Required Bill Photo URL
--   4. Driver Expenses Table (Pending -> Approved/Rejected -> Monthly Reimbursement)
--   5. Service / Issue Reports Table (Service done, Tyre, Battery, Noise/Problem, Accident)
--   6. 24-hour driver edit lock + edit_history audit trail on all entry tables
--   7. Strict RLS (driver read/insert own + 24h edit; admin full access) + Storage bucket
--   All TIMESTAMPTZ columns default to NOW() (UTC); dates grouped by shift START IST date.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. EXTEND EXISTING TABLES
-- ------------------------------------------------------------------------------

-- 1a. duty_sessions: separate Navy vs Uber odometer & meter photos + edit history
ALTER TABLE public.duty_sessions
  ADD COLUMN IF NOT EXISTS odometer_start NUMERIC(10, 1) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS odometer_start_photo_url TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS odometer_end_photo_url TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS edit_history JSONB NOT NULL DEFAULT '[]'::jsonb;

-- 1b. fuel_expenses (and fuel_logs if present): odometer at fill, bill photo URL, edit history
DO $$
BEGIN
  IF to_regclass('public.fuel_expenses') IS NOT NULL THEN
    ALTER TABLE public.fuel_expenses
      ADD COLUMN IF NOT EXISTS odometer_reading NUMERIC(10, 1) DEFAULT NULL,
      ADD COLUMN IF NOT EXISTS bill_photo_url TEXT DEFAULT NULL,
      ADD COLUMN IF NOT EXISTS edit_history JSONB NOT NULL DEFAULT '[]'::jsonb;
  END IF;
  IF to_regclass('public.fuel_logs') IS NOT NULL THEN
    ALTER TABLE public.fuel_logs
      ADD COLUMN IF NOT EXISTS odometer_reading NUMERIC(10, 1) DEFAULT NULL,
      ADD COLUMN IF NOT EXISTS bill_photo_url TEXT DEFAULT NULL,
      ADD COLUMN IF NOT EXISTS edit_history JSONB NOT NULL DEFAULT '[]'::jsonb;
  END IF;
END $$;

-- 1c. uber_earnings: cash collected from riders, screenshot URL, no-trips flag, edit history
ALTER TABLE public.uber_earnings
  ADD COLUMN IF NOT EXISTS cash_collected NUMERIC(10, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS summary_photo_url TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS no_trips_today BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS edit_history JSONB NOT NULL DEFAULT '[]'::jsonb;

-- 1d. vehicle_odometer_logs: meter photo URLs + edit history
ALTER TABLE public.vehicle_odometer_logs
  ADD COLUMN IF NOT EXISTS opening_photo_url TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS closing_photo_url TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS edit_history JSONB NOT NULL DEFAULT '[]'::jsonb;

-- 1e. trips & vehicle_service_logs: photo + edit history
ALTER TABLE public.trips
  ADD COLUMN IF NOT EXISTS photo_url TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS edit_history JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE public.vehicle_service_logs
  ADD COLUMN IF NOT EXISTS photo_url TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS edit_history JSONB NOT NULL DEFAULT '[]'::jsonb;

-- ------------------------------------------------------------------------------
-- 2. NEW TABLE: public.driver_expenses
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.driver_expenses (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  driver_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  vehicle_id UUID REFERENCES public.vehicles(id) ON DELETE SET NULL,
  duty_session_id UUID REFERENCES public.duty_sessions(id) ON DELETE SET NULL,
  expense_date DATE NOT NULL DEFAULT (timezone('Asia/Kolkata', now()))::date,
  expense_type TEXT NOT NULL CHECK (expense_type IN ('TOLL', 'PARKING', 'CAR_WASH', 'SMALL_REPAIR', 'OTHER')),
  amount NUMERIC(10, 2) NOT NULL CHECK (amount > 0),
  photo_url TEXT,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
  reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  rejection_reason TEXT,
  edit_history JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_driver_expenses_driver_date
  ON public.driver_expenses (driver_id, expense_date DESC);

CREATE INDEX IF NOT EXISTS idx_driver_expenses_status
  ON public.driver_expenses (status, expense_date DESC);

-- ------------------------------------------------------------------------------
-- 3. NEW TABLE: public.service_issues
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.service_issues (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  vehicle_id UUID NOT NULL REFERENCES public.vehicles(id) ON DELETE CASCADE,
  driver_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  duty_session_id UUID REFERENCES public.duty_sessions(id) ON DELETE SET NULL,
  report_date DATE NOT NULL DEFAULT (timezone('Asia/Kolkata', now()))::date,
  issue_type TEXT NOT NULL CHECK (issue_type IN ('SERVICE_DONE', 'TYRE', 'BATTERY', 'NOISE_PROBLEM', 'ACCIDENT')),
  odometer NUMERIC(10, 1) NOT NULL,
  note TEXT,
  photo_url TEXT,
  status TEXT NOT NULL DEFAULT 'REPORTED' CHECK (status IN ('REPORTED', 'RESOLVED')),
  cost_amount NUMERIC(10, 2) DEFAULT NULL,
  linked_service_log_id UUID REFERENCES public.vehicle_service_logs(id) ON DELETE SET NULL,
  resolved_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  resolved_at TIMESTAMPTZ,
  edit_history JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_service_issues_vehicle_date
  ON public.service_issues (vehicle_id, report_date DESC);

CREATE INDEX IF NOT EXISTS idx_service_issues_driver_status
  ON public.service_issues (driver_id, status);

-- ------------------------------------------------------------------------------
-- 4. RLS HELPER FUNCTIONS & POLICIES FOR NEW TABLES
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role = 'ADMIN'
  );
$$ LANGUAGE sql SECURITY DEFINER STABLE;

CREATE OR REPLACE FUNCTION public.is_driver_owner(target_driver_id UUID)
RETURNS BOOLEAN AS $$
  SELECT auth.uid() = target_driver_id
    OR EXISTS (
      SELECT 1 FROM public.drivers d
      WHERE d.id = target_driver_id AND d.user_id = auth.uid()
    );
$$ LANGUAGE sql SECURITY DEFINER STABLE;

-- driver_expenses RLS
ALTER TABLE public.driver_expenses ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins full access on driver_expenses" ON public.driver_expenses;
CREATE POLICY "Admins full access on driver_expenses"
  ON public.driver_expenses FOR ALL
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Drivers read own driver_expenses" ON public.driver_expenses;
CREATE POLICY "Drivers read own driver_expenses"
  ON public.driver_expenses FOR SELECT
  USING (public.is_driver_owner(driver_id));

DROP POLICY IF EXISTS "Drivers insert own driver_expenses" ON public.driver_expenses;
CREATE POLICY "Drivers insert own driver_expenses"
  ON public.driver_expenses FOR INSERT
  WITH CHECK (
    public.is_driver_owner(driver_id)
    AND status = 'PENDING'
  );

DROP POLICY IF EXISTS "Drivers edit own pending driver_expenses within 24h" ON public.driver_expenses;
CREATE POLICY "Drivers edit own pending driver_expenses within 24h"
  ON public.driver_expenses FOR UPDATE
  USING (
    public.is_driver_owner(driver_id)
    AND status = 'PENDING'
    AND created_at > (NOW() - INTERVAL '24 hours')
  )
  WITH CHECK (
    public.is_driver_owner(driver_id)
    AND status = 'PENDING'
  );

-- service_issues RLS
ALTER TABLE public.service_issues ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins full access on service_issues" ON public.service_issues;
CREATE POLICY "Admins full access on service_issues"
  ON public.service_issues FOR ALL
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Drivers read own service_issues" ON public.service_issues;
CREATE POLICY "Drivers read own service_issues"
  ON public.service_issues FOR SELECT
  USING (public.is_driver_owner(driver_id));

DROP POLICY IF EXISTS "Drivers insert own service_issues" ON public.service_issues;
CREATE POLICY "Drivers insert own service_issues"
  ON public.service_issues FOR INSERT
  WITH CHECK (
    public.is_driver_owner(driver_id)
    AND status = 'REPORTED'
  );

DROP POLICY IF EXISTS "Drivers edit own reported service_issues within 24h" ON public.service_issues;
CREATE POLICY "Drivers edit own reported service_issues within 24h"
  ON public.service_issues FOR UPDATE
  USING (
    public.is_driver_owner(driver_id)
    AND status = 'REPORTED'
    AND created_at > (NOW() - INTERVAL '24 hours')
  )
  WITH CHECK (
    public.is_driver_owner(driver_id)
    AND status = 'REPORTED'
  );

-- ------------------------------------------------------------------------------
-- 5. SUPABASE STORAGE BUCKET & OBJECT POLICIES ('fleet-uploads')
-- ------------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public)
VALUES ('fleet-uploads', 'fleet-uploads', true)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "Admins full access on fleet-uploads" ON storage.objects;
CREATE POLICY "Admins full access on fleet-uploads"
  ON storage.objects FOR ALL
  USING (bucket_id = 'fleet-uploads' AND public.is_admin())
  WITH CHECK (bucket_id = 'fleet-uploads' AND public.is_admin());

DROP POLICY IF EXISTS "Authenticated users read fleet-uploads" ON storage.objects;
CREATE POLICY "Authenticated users read fleet-uploads"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'fleet-uploads' AND auth.role() = 'authenticated');

DROP POLICY IF EXISTS "Drivers upload own folder fleet-uploads" ON storage.objects;
CREATE POLICY "Drivers upload own folder fleet-uploads"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'fleet-uploads'
    AND auth.role() = 'authenticated'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS "Drivers update own folder fleet-uploads" ON storage.objects;
CREATE POLICY "Drivers update own folder fleet-uploads"
  ON storage.objects FOR UPDATE
  USING (
    bucket_id = 'fleet-uploads'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );
