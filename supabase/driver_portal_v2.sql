-- ==============================================================================
-- FleetPro Driver Portal v2 Migration (Idempotent, Text & Numbers Only)
-- Features:
--   1. Shift Start / Navy End / Uber End Odometer on duty_sessions (no file uploads)
--   2. Fuel Log Odometer at Fill, Fuel Station Name & Bill Number
--   3. Uber Logout Cash Collected, Optional Number of Trips (rides_count), No Trips flag
--   4. Driver Expenses Table (Pending -> Approved/Rejected -> Monthly Reimbursement)
--   5. Service / Issue Reports Table (Service done, Tyre, Battery, Noise/Problem, Accident)
--   6. 24-hour driver edit lock + edit_history audit trail on all entry tables
--   7. Strict RLS (driver read/insert own + 24h edit; admin full access)
--   All TIMESTAMPTZ columns default to NOW() (UTC); dates grouped by shift START IST date.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 0. ENSURE PREREQUISITE SERVICE HISTORY COLUMNS & TABLE EXIST
-- ------------------------------------------------------------------------------
ALTER TABLE public.vehicles
  ADD COLUMN IF NOT EXISTS current_odometer NUMERIC(10, 1) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS service_interval_km NUMERIC(10, 1) DEFAULT 20000,
  ADD COLUMN IF NOT EXISTS last_service_odometer NUMERIC(10, 1) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS next_service_odometer NUMERIC(10, 1) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS last_service_date DATE DEFAULT NULL;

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
  edit_history JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_vehicle_service_logs_vehicle_date
  ON public.vehicle_service_logs (vehicle_id, service_date DESC);

-- ------------------------------------------------------------------------------
-- 1. EXTEND EXISTING TABLES
-- ------------------------------------------------------------------------------

-- 1a. duty_sessions: separate Navy vs Uber odometer + entry source + edit history
ALTER TABLE public.duty_sessions
  ADD COLUMN IF NOT EXISTS odometer_start NUMERIC(10, 1) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS odometer_end NUMERIC(10, 1) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS entry_source TEXT NOT NULL DEFAULT 'manual' CHECK (entry_source IN ('ai_scan', 'manual')),
  ADD COLUMN IF NOT EXISTS edit_history JSONB NOT NULL DEFAULT '[]'::jsonb;

-- 1b. fuel_expenses (and fuel_logs if present): odometer at fill, station name, bill number, entry source, edit history
DO $$
BEGIN
  IF to_regclass('public.fuel_expenses') IS NOT NULL THEN
    ALTER TABLE public.fuel_expenses
      ADD COLUMN IF NOT EXISTS odometer_reading NUMERIC(10, 1) DEFAULT NULL,
      ADD COLUMN IF NOT EXISTS fuel_station_name TEXT DEFAULT NULL,
      ADD COLUMN IF NOT EXISTS bill_number TEXT DEFAULT NULL,
      ADD COLUMN IF NOT EXISTS entry_source TEXT NOT NULL DEFAULT 'manual',
      ADD COLUMN IF NOT EXISTS edit_history JSONB NOT NULL DEFAULT '[]'::jsonb;
  END IF;
  IF to_regclass('public.fuel_logs') IS NOT NULL THEN
    ALTER TABLE public.fuel_logs
      ADD COLUMN IF NOT EXISTS odometer_reading NUMERIC(10, 1) DEFAULT NULL,
      ADD COLUMN IF NOT EXISTS fuel_station_name TEXT DEFAULT NULL,
      ADD COLUMN IF NOT EXISTS bill_number TEXT DEFAULT NULL,
      ADD COLUMN IF NOT EXISTS entry_source TEXT NOT NULL DEFAULT 'manual',
      ADD COLUMN IF NOT EXISTS edit_history JSONB NOT NULL DEFAULT '[]'::jsonb;
  END IF;
  IF to_regclass('public.uber_earnings') IS NOT NULL THEN
    ALTER TABLE public.uber_earnings
      ADD COLUMN IF NOT EXISTS cash_collected NUMERIC(10, 2) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS no_trips_today BOOLEAN NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS entry_source TEXT NOT NULL DEFAULT 'manual',
      ADD COLUMN IF NOT EXISTS edit_history JSONB NOT NULL DEFAULT '[]'::jsonb;
  END IF;
  IF to_regclass('public.vehicle_odometer_logs') IS NOT NULL THEN
    ALTER TABLE public.vehicle_odometer_logs
      ADD COLUMN IF NOT EXISTS entry_source TEXT NOT NULL DEFAULT 'manual',
      ADD COLUMN IF NOT EXISTS edit_history JSONB NOT NULL DEFAULT '[]'::jsonb;
  END IF;
  IF to_regclass('public.trips') IS NOT NULL THEN
    ALTER TABLE public.trips
      ADD COLUMN IF NOT EXISTS entry_source TEXT NOT NULL DEFAULT 'manual',
      ADD COLUMN IF NOT EXISTS edit_history JSONB NOT NULL DEFAULT '[]'::jsonb;
  END IF;
END $$;

ALTER TABLE public.vehicle_service_logs
  ADD COLUMN IF NOT EXISTS entry_source TEXT NOT NULL DEFAULT 'manual',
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
  bill_number TEXT DEFAULT NULL,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
  reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  rejection_reason TEXT,
  entry_source TEXT NOT NULL DEFAULT 'manual' CHECK (entry_source IN ('ai_scan', 'manual')),
  edit_history JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- If driver_expenses already existed from an earlier draft, ensure bill_number & entry_source columns exist
ALTER TABLE public.driver_expenses
  ADD COLUMN IF NOT EXISTS bill_number TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS entry_source TEXT NOT NULL DEFAULT 'manual';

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
  status TEXT NOT NULL DEFAULT 'REPORTED' CHECK (status IN ('REPORTED', 'RESOLVED')),
  cost_amount NUMERIC(10, 2) DEFAULT NULL,
  linked_service_log_id UUID REFERENCES public.vehicle_service_logs(id) ON DELETE SET NULL,
  resolved_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  resolved_at TIMESTAMPTZ,
  entry_source TEXT NOT NULL DEFAULT 'manual' CHECK (entry_source IN ('ai_scan', 'manual')),
  edit_history JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.service_issues
  ADD COLUMN IF NOT EXISTS entry_source TEXT NOT NULL DEFAULT 'manual';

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
  SELECT auth.uid() = target_driver_id;
$$ LANGUAGE sql SECURITY DEFINER STABLE;

-- vehicle_service_logs RLS (ensure strict admin/driver policies if newly created)
ALTER TABLE public.vehicle_service_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow public full access on vehicle_service_logs" ON public.vehicle_service_logs;
DROP POLICY IF EXISTS "Admins full access on vehicle_service_logs" ON public.vehicle_service_logs;
CREATE POLICY "Admins full access on vehicle_service_logs"
  ON public.vehicle_service_logs FOR ALL
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Drivers read service_logs" ON public.vehicle_service_logs;
CREATE POLICY "Drivers read service_logs"
  ON public.vehicle_service_logs FOR SELECT
  USING (
    auth.uid() IS NOT NULL
    AND (driver_id IS NULL OR public.is_driver_owner(driver_id))
  );

DROP POLICY IF EXISTS "Drivers insert own service_logs" ON public.vehicle_service_logs;
CREATE POLICY "Drivers insert own service_logs"
  ON public.vehicle_service_logs FOR INSERT
  WITH CHECK (
    public.is_driver_owner(driver_id)
  );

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
