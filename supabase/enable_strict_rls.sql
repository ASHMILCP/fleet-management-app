-- ==============================================================================
-- FleetPro Strict Row Level Security & Plaintext Password Cleanup
-- IMPORTANT: Run this ONLY AFTER all existing users (admin + drivers) have
-- been migrated to Supabase Auth via scripts/migrate-users-to-auth.mjs and
-- login has been verified!
-- ==============================================================================

-- 1. Authoritative Admin role helper (SECURITY DEFINER avoids RLS recursion)
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = auth.uid()
      AND role = 'ADMIN'
      AND COALESCE(status, 'ACTIVE') = 'ACTIVE'
  );
$$;

-- 2. Sync vehicles.current_odometer when vehicle_odometer_logs changes so drivers
--    do not need direct UPDATE privileges on public.vehicles
CREATE OR REPLACE FUNCTION public.sync_vehicle_current_odometer()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.vehicles
  SET current_odometer = (
    SELECT closing_odometer
    FROM public.vehicle_odometer_logs
    WHERE vehicle_id = NEW.vehicle_id
    ORDER BY log_date DESC, created_at DESC
    LIMIT 1
  )
  WHERE id = NEW.vehicle_id;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_vehicle_current_odometer ON public.vehicle_odometer_logs;
CREATE TRIGGER trg_sync_vehicle_current_odometer
  AFTER INSERT OR UPDATE ON public.vehicle_odometer_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_vehicle_current_odometer();

-- 3. PROFILES (drivers read own profile only; admin full access)
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow public full access profiles" ON public.profiles;
DROP POLICY IF EXISTS "Admins have full access to profiles" ON public.profiles;
DROP POLICY IF EXISTS "Drivers can view their own profile" ON public.profiles;

CREATE POLICY "profiles_admin_all" ON public.profiles
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

CREATE POLICY "profiles_self_select" ON public.profiles
  FOR SELECT TO authenticated
  USING (auth.uid() = id);

-- 4. DRIVERS (drivers read own record; admin full access)
ALTER TABLE public.drivers ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow public full access drivers" ON public.drivers;

CREATE POLICY "drivers_admin_all" ON public.drivers
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

CREATE POLICY "drivers_self_select" ON public.drivers
  FOR SELECT TO authenticated
  USING (auth.uid() = id OR auth.uid() = user_id);

-- 5. VEHICLES & COMPANIES (authenticated read; admin full write)
ALTER TABLE public.vehicles ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow public full access vehicles" ON public.vehicles;
DROP POLICY IF EXISTS "Admins have full access to vehicles" ON public.vehicles;
DROP POLICY IF EXISTS "Authenticated users can view vehicles" ON public.vehicles;

CREATE POLICY "vehicles_auth_select" ON public.vehicles
  FOR SELECT TO authenticated
  USING (true);

CREATE POLICY "vehicles_admin_write" ON public.vehicles
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

ALTER TABLE public.companies ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow public full access companies" ON public.companies;
DROP POLICY IF EXISTS "Admins have full access to companies" ON public.companies;
DROP POLICY IF EXISTS "Authenticated users can view companies" ON public.companies;

CREATE POLICY "companies_auth_select" ON public.companies
  FOR SELECT TO authenticated
  USING (true);

CREATE POLICY "companies_admin_write" ON public.companies
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- 6. TRIPS, DUTY_SESSIONS, FUEL_EXPENSES (drivers own rows only; admin all)
ALTER TABLE public.trips ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow public full access trips" ON public.trips;
DROP POLICY IF EXISTS "Admins have full access to trips" ON public.trips;
DROP POLICY IF EXISTS "Drivers can view their own trips" ON public.trips;
DROP POLICY IF EXISTS "Drivers can insert their own trips" ON public.trips;

CREATE POLICY "trips_admin_all" ON public.trips
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

CREATE POLICY "trips_driver_own" ON public.trips
  FOR ALL TO authenticated
  USING (auth.uid() = driver_id)
  WITH CHECK (auth.uid() = driver_id);

ALTER TABLE public.duty_sessions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow public full access duty_sessions" ON public.duty_sessions;
DROP POLICY IF EXISTS "Admins have full access to duty_sessions" ON public.duty_sessions;
DROP POLICY IF EXISTS "Drivers can manage their own duty_sessions" ON public.duty_sessions;

CREATE POLICY "duty_sessions_admin_all" ON public.duty_sessions
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

CREATE POLICY "duty_sessions_driver_own" ON public.duty_sessions
  FOR ALL TO authenticated
  USING (auth.uid() = driver_id)
  WITH CHECK (auth.uid() = driver_id);

ALTER TABLE public.fuel_expenses ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow public full access fuel_expenses" ON public.fuel_expenses;

CREATE POLICY "fuel_expenses_admin_all" ON public.fuel_expenses
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

CREATE POLICY "fuel_expenses_driver_own" ON public.fuel_expenses
  FOR ALL TO authenticated
  USING (auth.uid() = driver_id)
  WITH CHECK (auth.uid() = driver_id);

-- 7. VEHICLE_ODOMETER_LOGS (drivers own rows only; admin all)
ALTER TABLE public.vehicle_odometer_logs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow public full access on vehicle_odometer_logs" ON public.vehicle_odometer_logs;

CREATE POLICY "odometer_admin_all" ON public.vehicle_odometer_logs
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

CREATE POLICY "odometer_driver_own" ON public.vehicle_odometer_logs
  FOR ALL TO authenticated
  USING (auth.uid() = driver_id)
  WITH CHECK (auth.uid() = driver_id);

-- 8. CONDITIONAL TABLES (uber_earnings, login_audits, vehicle_service_logs)
DO $$
BEGIN
  IF to_regclass('public.uber_earnings') IS NOT NULL THEN
    ALTER TABLE public.uber_earnings ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS "Allow public full access uber_earnings" ON public.uber_earnings;
    CREATE POLICY "uber_earnings_admin_all" ON public.uber_earnings
      FOR ALL TO authenticated
      USING (public.is_admin())
      WITH CHECK (public.is_admin());
    CREATE POLICY "uber_earnings_driver_own" ON public.uber_earnings
      FOR ALL TO authenticated
      USING (auth.uid() = driver_id)
      WITH CHECK (auth.uid() = driver_id);
  END IF;

  IF to_regclass('public.login_audits') IS NOT NULL THEN
    ALTER TABLE public.login_audits ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS "Allow public full access login_audits" ON public.login_audits;
    CREATE POLICY "login_audits_admin_select" ON public.login_audits
      FOR SELECT TO authenticated
      USING (public.is_admin());
    CREATE POLICY "login_audits_self_insert" ON public.login_audits
      FOR INSERT TO authenticated
      WITH CHECK (auth.uid() = user_id);
  END IF;

  IF to_regclass('public.vehicle_service_logs') IS NOT NULL THEN
    ALTER TABLE public.vehicle_service_logs ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS "Allow public full access on vehicle_service_logs" ON public.vehicle_service_logs;
    CREATE POLICY "service_logs_admin_all" ON public.vehicle_service_logs
      FOR ALL TO authenticated
      USING (public.is_admin())
      WITH CHECK (public.is_admin());
    CREATE POLICY "service_logs_driver_own" ON public.vehicle_service_logs
      FOR ALL TO authenticated
      USING (auth.uid() = driver_id)
      WITH CHECK (auth.uid() = driver_id);
  END IF;
END $$;

-- 9. Drop plaintext password column from public.profiles
ALTER TABLE public.profiles DROP COLUMN IF EXISTS password;
