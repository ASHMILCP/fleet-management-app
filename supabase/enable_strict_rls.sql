-- ==============================================================================
-- FleetPro Strict Row Level Security (RLS) & Odometer Sync Trigger Migration
-- Drops all permissive USING (true) policies and enforces strict role/owner RLS.
-- Safe to run multiple times (idempotent).
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Helper Functions (SECURITY DEFINER)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_is_admin BOOLEAN := false;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = auth.uid()
      AND p.role = 'ADMIN'
      AND COALESCE(to_jsonb(p)->>'status', 'ACTIVE') = 'ACTIVE'
      AND COALESCE((to_jsonb(p)->>'is_active')::boolean, true) = true
  )
  INTO v_is_admin;

  RETURN COALESCE(v_is_admin, false);
END;
$$;

CREATE OR REPLACE FUNCTION public.is_driver_owner(target_driver_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ok BOOLEAN := false;
BEGIN
  IF auth.uid() IS NULL OR target_driver_id IS NULL OR target_driver_id <> auth.uid() THEN
    RETURN false;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = auth.uid()
      AND COALESCE(to_jsonb(p)->>'status', 'ACTIVE') = 'ACTIVE'
      AND COALESCE((to_jsonb(p)->>'is_active')::boolean, true) = true
  )
  INTO v_ok;

  RETURN COALESCE(v_ok, false);
END;
$$;

-- ------------------------------------------------------------------------------
-- 2. Drop all legacy permissive "USING (true)" policies across tables
-- ------------------------------------------------------------------------------
DO $$
DECLARE
  pol RECORD;
BEGIN
  FOR pol IN
    SELECT schemaname, tablename, policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND (
        policyname ILIKE '%Allow public%'
        OR policyname ILIKE '%public full access%'
        OR policyname ILIKE '%allow_all%'
      )
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I.%I;', pol.policyname, pol.schemaname, pol.tablename);
  END LOOP;
END $$;

-- ------------------------------------------------------------------------------
-- 3. Strict RLS on core reference tables
-- ------------------------------------------------------------------------------
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins full access on profiles" ON public.profiles;
CREATE POLICY "Admins full access on profiles"
  ON public.profiles FOR ALL
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Users read own profile" ON public.profiles;
CREATE POLICY "Users read own profile"
  ON public.profiles FOR SELECT
  USING (auth.uid() = id);

DROP POLICY IF EXISTS "Drivers update own display preferences" ON public.profiles;
CREATE POLICY "Drivers update own display preferences"
  ON public.profiles FOR UPDATE
  USING (public.is_driver_owner(id))
  WITH CHECK (public.is_driver_owner(id) AND role = (SELECT p.role FROM public.profiles p WHERE p.id = auth.uid()));

-- Vehicles (authenticated active users can read; admins manage)
ALTER TABLE public.vehicles ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins full access on vehicles" ON public.vehicles;
CREATE POLICY "Admins full access on vehicles"
  ON public.vehicles FOR ALL
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Authenticated users read vehicles" ON public.vehicles;
CREATE POLICY "Authenticated users read vehicles"
  ON public.vehicles FOR SELECT
  USING (auth.uid() IS NOT NULL);

-- Companies (authenticated active users can read; admins manage)
ALTER TABLE public.companies ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins full access on companies" ON public.companies;
CREATE POLICY "Admins full access on companies"
  ON public.companies FOR ALL
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Authenticated users read companies" ON public.companies;
CREATE POLICY "Authenticated users read companies"
  ON public.companies FOR SELECT
  USING (auth.uid() IS NOT NULL);

-- Navy contract settings (authenticated read; admins manage)
DO $$
BEGIN
  IF to_regclass('public.navy_contract_settings') IS NOT NULL THEN
    ALTER TABLE public.navy_contract_settings ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS "Admins full access on navy_contract_settings" ON public.navy_contract_settings;
    CREATE POLICY "Admins full access on navy_contract_settings"
      ON public.navy_contract_settings FOR ALL
      USING (public.is_admin()) WITH CHECK (public.is_admin());

    DROP POLICY IF EXISTS "Authenticated users read navy_contract_settings" ON public.navy_contract_settings;
    CREATE POLICY "Authenticated users read navy_contract_settings"
      ON public.navy_contract_settings FOR SELECT
      USING (auth.uid() IS NOT NULL);
  END IF;
END $$;

-- Drivers extension table (if present)
DO $$
BEGIN
  IF to_regclass('public.drivers') IS NOT NULL THEN
    ALTER TABLE public.drivers ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS "Admins full access on drivers" ON public.drivers;
    CREATE POLICY "Admins full access on drivers"
      ON public.drivers FOR ALL
      USING (public.is_admin()) WITH CHECK (public.is_admin());

    DROP POLICY IF EXISTS "Drivers read own drivers row" ON public.drivers;
    CREATE POLICY "Drivers read own drivers row"
      ON public.drivers FOR SELECT
      USING (
        to_jsonb(drivers)->>'id' = auth.uid()::text
        OR to_jsonb(drivers)->>'user_id' = auth.uid()::text
      );
  END IF;
END $$;

-- ------------------------------------------------------------------------------
-- 4. Strict RLS on operational driver tables (Read/Insert own; 24h Edit/Delete)
-- ------------------------------------------------------------------------------
-- duty_sessions
ALTER TABLE public.duty_sessions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins full access on duty_sessions" ON public.duty_sessions;
CREATE POLICY "Admins full access on duty_sessions"
  ON public.duty_sessions FOR ALL
  USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Drivers read own duty_sessions" ON public.duty_sessions;
CREATE POLICY "Drivers read own duty_sessions"
  ON public.duty_sessions FOR SELECT
  USING (public.is_driver_owner(driver_id));

DROP POLICY IF EXISTS "Drivers insert own duty_sessions" ON public.duty_sessions;
CREATE POLICY "Drivers insert own duty_sessions"
  ON public.duty_sessions FOR INSERT
  WITH CHECK (public.is_driver_owner(driver_id));

DROP POLICY IF EXISTS "Drivers update own duty_sessions" ON public.duty_sessions;
CREATE POLICY "Drivers update own duty_sessions"
  ON public.duty_sessions FOR UPDATE
  USING (public.is_driver_owner(driver_id))
  WITH CHECK (public.is_driver_owner(driver_id));

-- trips
ALTER TABLE public.trips ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins full access on trips" ON public.trips;
CREATE POLICY "Admins full access on trips"
  ON public.trips FOR ALL
  USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Drivers read own trips" ON public.trips;
CREATE POLICY "Drivers read own trips"
  ON public.trips FOR SELECT
  USING (public.is_driver_owner(driver_id));

DROP POLICY IF EXISTS "Drivers insert own trips" ON public.trips;
CREATE POLICY "Drivers insert own trips"
  ON public.trips FOR INSERT
  WITH CHECK (public.is_driver_owner(driver_id));

DROP POLICY IF EXISTS "Drivers update own trips within 24h" ON public.trips;
CREATE POLICY "Drivers update own trips within 24h"
  ON public.trips FOR UPDATE
  USING (public.is_driver_owner(driver_id) AND created_at >= NOW() - INTERVAL '24 hours')
  WITH CHECK (public.is_driver_owner(driver_id));

DROP POLICY IF EXISTS "Drivers delete own trips within 24h" ON public.trips;
CREATE POLICY "Drivers delete own trips within 24h"
  ON public.trips FOR DELETE
  USING (public.is_driver_owner(driver_id) AND created_at >= NOW() - INTERVAL '24 hours');

-- fuel_expenses (primary runtime fuel table)
DO $$
BEGIN
  IF to_regclass('public.fuel_expenses') IS NOT NULL THEN
    ALTER TABLE public.fuel_expenses ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS "Admins full access on fuel_expenses" ON public.fuel_expenses;
    CREATE POLICY "Admins full access on fuel_expenses"
      ON public.fuel_expenses FOR ALL
      USING (public.is_admin()) WITH CHECK (public.is_admin());

    DROP POLICY IF EXISTS "Drivers read own fuel_expenses" ON public.fuel_expenses;
    CREATE POLICY "Drivers read own fuel_expenses"
      ON public.fuel_expenses FOR SELECT
      USING (public.is_driver_owner(driver_id));

    DROP POLICY IF EXISTS "Drivers insert own fuel_expenses" ON public.fuel_expenses;
    CREATE POLICY "Drivers insert own fuel_expenses"
      ON public.fuel_expenses FOR INSERT
      WITH CHECK (public.is_driver_owner(driver_id));

    DROP POLICY IF EXISTS "Drivers update own fuel_expenses within 24h" ON public.fuel_expenses;
    CREATE POLICY "Drivers update own fuel_expenses within 24h"
      ON public.fuel_expenses FOR UPDATE
      USING (public.is_driver_owner(driver_id) AND created_at >= NOW() - INTERVAL '24 hours')
      WITH CHECK (public.is_driver_owner(driver_id));

    DROP POLICY IF EXISTS "Drivers delete own fuel_expenses within 24h" ON public.fuel_expenses;
    CREATE POLICY "Drivers delete own fuel_expenses within 24h"
      ON public.fuel_expenses FOR DELETE
      USING (public.is_driver_owner(driver_id) AND created_at >= NOW() - INTERVAL '24 hours');
  END IF;
END $$;

-- fuel_logs (if present)
DO $$
BEGIN
  IF to_regclass('public.fuel_logs') IS NOT NULL THEN
    ALTER TABLE public.fuel_logs ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS "Admins full access on fuel_logs" ON public.fuel_logs;
    CREATE POLICY "Admins full access on fuel_logs"
      ON public.fuel_logs FOR ALL
      USING (public.is_admin()) WITH CHECK (public.is_admin());

    DROP POLICY IF EXISTS "Drivers read own fuel_logs" ON public.fuel_logs;
    CREATE POLICY "Drivers read own fuel_logs"
      ON public.fuel_logs FOR SELECT
      USING (public.is_driver_owner(driver_id));

    DROP POLICY IF EXISTS "Drivers insert own fuel_logs" ON public.fuel_logs;
    CREATE POLICY "Drivers insert own fuel_logs"
      ON public.fuel_logs FOR INSERT
      WITH CHECK (public.is_driver_owner(driver_id));
  END IF;
END $$;

-- uber_earnings
DO $$
BEGIN
  IF to_regclass('public.uber_earnings') IS NOT NULL THEN
    ALTER TABLE public.uber_earnings ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS "Admins full access on uber_earnings" ON public.uber_earnings;
    CREATE POLICY "Admins full access on uber_earnings"
      ON public.uber_earnings FOR ALL
      USING (public.is_admin()) WITH CHECK (public.is_admin());

    DROP POLICY IF EXISTS "Drivers read own uber_earnings" ON public.uber_earnings;
    CREATE POLICY "Drivers read own uber_earnings"
      ON public.uber_earnings FOR SELECT
      USING (public.is_driver_owner(driver_id));

    DROP POLICY IF EXISTS "Drivers insert own uber_earnings" ON public.uber_earnings;
    CREATE POLICY "Drivers insert own uber_earnings"
      ON public.uber_earnings FOR INSERT
      WITH CHECK (public.is_driver_owner(driver_id));

    DROP POLICY IF EXISTS "Drivers update own uber_earnings within 24h" ON public.uber_earnings;
    CREATE POLICY "Drivers update own uber_earnings within 24h"
      ON public.uber_earnings FOR UPDATE
      USING (public.is_driver_owner(driver_id) AND created_at >= NOW() - INTERVAL '24 hours')
      WITH CHECK (public.is_driver_owner(driver_id));

    DROP POLICY IF EXISTS "Drivers delete own uber_earnings within 24h" ON public.uber_earnings;
    CREATE POLICY "Drivers delete own uber_earnings within 24h"
      ON public.uber_earnings FOR DELETE
      USING (public.is_driver_owner(driver_id) AND created_at >= NOW() - INTERVAL '24 hours');
  END IF;
END $$;

-- vehicle_odometer_logs
DO $$
BEGIN
  IF to_regclass('public.vehicle_odometer_logs') IS NOT NULL THEN
    ALTER TABLE public.vehicle_odometer_logs ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS "Admins full access on vehicle_odometer_logs" ON public.vehicle_odometer_logs;
    CREATE POLICY "Admins full access on vehicle_odometer_logs"
      ON public.vehicle_odometer_logs FOR ALL
      USING (public.is_admin()) WITH CHECK (public.is_admin());

    -- Drivers need to see the vehicle's latest closing odometer even if logged by another driver on shared vehicles
    DROP POLICY IF EXISTS "Authenticated users read vehicle_odometer_logs" ON public.vehicle_odometer_logs;
    CREATE POLICY "Authenticated users read vehicle_odometer_logs"
      ON public.vehicle_odometer_logs FOR SELECT
      USING (auth.uid() IS NOT NULL);

    DROP POLICY IF EXISTS "Drivers insert own vehicle_odometer_logs" ON public.vehicle_odometer_logs;
    CREATE POLICY "Drivers insert own vehicle_odometer_logs"
      ON public.vehicle_odometer_logs FOR INSERT
      WITH CHECK (public.is_driver_owner(driver_id));

    DROP POLICY IF EXISTS "Drivers update own vehicle_odometer_logs within 24h" ON public.vehicle_odometer_logs;
    CREATE POLICY "Drivers update own vehicle_odometer_logs within 24h"
      ON public.vehicle_odometer_logs FOR UPDATE
      USING (public.is_driver_owner(driver_id) AND created_at >= NOW() - INTERVAL '24 hours')
      WITH CHECK (public.is_driver_owner(driver_id));

    DROP POLICY IF EXISTS "Drivers delete own vehicle_odometer_logs within 24h" ON public.vehicle_odometer_logs;
    CREATE POLICY "Drivers delete own vehicle_odometer_logs within 24h"
      ON public.vehicle_odometer_logs FOR DELETE
      USING (public.is_driver_owner(driver_id) AND created_at >= NOW() - INTERVAL '24 hours');
  END IF;
END $$;

-- vehicle_service_logs
DO $$
BEGIN
  IF to_regclass('public.vehicle_service_logs') IS NOT NULL THEN
    ALTER TABLE public.vehicle_service_logs ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS "Admins full access on vehicle_service_logs" ON public.vehicle_service_logs;
    CREATE POLICY "Admins full access on vehicle_service_logs"
      ON public.vehicle_service_logs FOR ALL
      USING (public.is_admin()) WITH CHECK (public.is_admin());

    DROP POLICY IF EXISTS "Drivers read own vehicle_service_logs" ON public.vehicle_service_logs;
    CREATE POLICY "Drivers read own vehicle_service_logs"
      ON public.vehicle_service_logs FOR SELECT
      USING (public.is_driver_owner(driver_id));

    DROP POLICY IF EXISTS "Drivers insert own vehicle_service_logs" ON public.vehicle_service_logs;
    CREATE POLICY "Drivers insert own vehicle_service_logs"
      ON public.vehicle_service_logs FOR INSERT
      WITH CHECK (public.is_driver_owner(driver_id));
  END IF;
END $$;

-- driver_expenses & service_issues delete policies within 24h (when still pending)
DO $$
BEGIN
  IF to_regclass('public.driver_expenses') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Drivers delete own pending driver_expenses within 24h" ON public.driver_expenses;
    CREATE POLICY "Drivers delete own pending driver_expenses within 24h"
      ON public.driver_expenses FOR DELETE
      USING (public.is_driver_owner(driver_id) AND status = 'PENDING' AND created_at >= NOW() - INTERVAL '24 hours');
  END IF;

  IF to_regclass('public.service_issues') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Drivers delete own open service_issues within 24h" ON public.service_issues;
    CREATE POLICY "Drivers delete own open service_issues within 24h"
      ON public.service_issues FOR DELETE
      USING (public.is_driver_owner(driver_id) AND status = 'OPEN' AND created_at >= NOW() - INTERVAL '24 hours');
  END IF;
END $$;

-- login_audits (authenticated users can insert their own login record; only admin reads/manages)
DO $$
BEGIN
  IF to_regclass('public.login_audits') IS NOT NULL THEN
    ALTER TABLE public.login_audits ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS "Admins full access on login_audits" ON public.login_audits;
    CREATE POLICY "Admins full access on login_audits"
      ON public.login_audits FOR ALL
      USING (public.is_admin()) WITH CHECK (public.is_admin());

    DROP POLICY IF EXISTS "Users insert own login_audit" ON public.login_audits;
    CREATE POLICY "Users insert own login_audit"
      ON public.login_audits FOR INSERT
      WITH CHECK (auth.uid() IS NOT NULL AND (user_id IS NULL OR user_id = auth.uid()));
  END IF;
END $$;

-- ------------------------------------------------------------------------------
-- 5. Server-side trigger to keep vehicles.current_odometer synced safely under strict RLS
-- ------------------------------------------------------------------------------
-- vehicles needs updated_at for this trigger (see fix_vehicles_updated_at.sql)
ALTER TABLE public.vehicles ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now();

CREATE OR REPLACE FUNCTION public.fn_sync_vehicle_current_odometer()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_vehicle_id UUID;
  v_latest NUMERIC(10, 1);
BEGIN
  v_vehicle_id := COALESCE(NEW.vehicle_id, OLD.vehicle_id);
  IF v_vehicle_id IS NULL THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  SELECT closing_odometer
  INTO v_latest
  FROM public.vehicle_odometer_logs
  WHERE vehicle_id = v_vehicle_id
  ORDER BY log_date DESC, closing_odometer DESC
  LIMIT 1;

  UPDATE public.vehicles
  SET current_odometer = v_latest,
      updated_at = NOW()
  WHERE id = v_vehicle_id;

  RETURN COALESCE(NEW, OLD);
END;
$$;

DO $$
BEGIN
  IF to_regclass('public.vehicle_odometer_logs') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_sync_vehicle_current_odometer ON public.vehicle_odometer_logs;
    CREATE TRIGGER trg_sync_vehicle_current_odometer
      AFTER INSERT OR UPDATE OR DELETE ON public.vehicle_odometer_logs
      FOR EACH ROW EXECUTE FUNCTION public.fn_sync_vehicle_current_odometer();
  END IF;
END $$;


-- ------------------------------------------------------------------------------
-- 6. Relax over-strict legacy constraints that broke ₹0 "No trips today" & UTC defaults
-- ------------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'uber_earnings' AND column_name = 'amount'
  ) THEN
    ALTER TABLE public.uber_earnings DROP CONSTRAINT IF EXISTS uber_earnings_amount_check;
    ALTER TABLE public.uber_earnings ADD CONSTRAINT uber_earnings_amount_check CHECK (amount >= 0);
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'trips' AND column_name = 'total_km'
  ) THEN
    ALTER TABLE public.trips DROP CONSTRAINT IF EXISTS trips_total_km_check;
    ALTER TABLE public.trips ADD CONSTRAINT trips_total_km_check CHECK (total_km >= 0);
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'trips' AND column_name = 'one_side_km'
  ) THEN
    ALTER TABLE public.trips DROP CONSTRAINT IF EXISTS trips_one_side_km_check;
    ALTER TABLE public.trips ADD CONSTRAINT trips_one_side_km_check CHECK (one_side_km >= 0);
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'vehicles' AND column_name = 'updated_at'
  ) THEN
    ALTER TABLE public.vehicles ALTER COLUMN updated_at SET DEFAULT NOW();
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'companies' AND column_name = 'updated_at'
  ) THEN
    ALTER TABLE public.companies ALTER COLUMN updated_at SET DEFAULT NOW();
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'updated_at'
  ) THEN
    ALTER TABLE public.profiles ALTER COLUMN updated_at SET DEFAULT NOW();
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'duty_sessions' AND column_name = 'start_time'
  ) THEN
    ALTER TABLE public.duty_sessions ALTER COLUMN start_time SET DEFAULT NOW();
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'duty_sessions' AND column_name = 'updated_at'
  ) THEN
    ALTER TABLE public.duty_sessions ALTER COLUMN updated_at SET DEFAULT NOW();
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'fuel_logs' AND column_name = 'created_at'
  ) THEN
    ALTER TABLE public.fuel_logs ALTER COLUMN created_at SET DEFAULT NOW();
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'navy_contract_settings' AND column_name = 'updated_at'
  ) THEN
    ALTER TABLE public.navy_contract_settings ALTER COLUMN updated_at SET DEFAULT NOW();
  END IF;
END $$;
