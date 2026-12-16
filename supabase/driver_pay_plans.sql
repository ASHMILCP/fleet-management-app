-- ==============================================================================
-- FleetPro Driver Pay Plans, Leave Applications, Attendance Regularisation
-- & Server-Side Pay Calculation Engine (Idempotent)
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. TABLE: public.driver_pay_plans (per driver, effective_from)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.driver_pay_plans (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  driver_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  effective_from DATE NOT NULL,
  monthly_salary NUMERIC(10, 2) NOT NULL DEFAULT 15000 CHECK (monthly_salary >= 0),
  paid_leaves INTEGER NOT NULL DEFAULT 3 CHECK (paid_leaves >= 0),
  lop_per_day NUMERIC(10, 2) NOT NULL DEFAULT 500 CHECK (lop_per_day >= 0),
  carry_over_leave BOOLEAN NOT NULL DEFAULT false,
  monthly_reg_limit INTEGER NOT NULL DEFAULT 5 CHECK (monthly_reg_limit >= 0),
  uber_day_slabs JSONB NOT NULL DEFAULT '[{"from":2000,"to":2500,"pct":20},{"from":2500,"to":3000,"pct":30},{"from":3000,"to":null,"pct":40}]'::jsonb,
  navy_evening_rules JSONB NOT NULL DEFAULT '{"below_min":500,"mid_to":1000,"mid_pct":20,"high_from":1000,"high_first_cap":1250,"high_first_pct":25,"high_mid_to":1500,"high_mid_pct":40,"high_above_pct":50}'::jsonb,
  monthly_bonus NUMERIC(10, 2) NOT NULL DEFAULT 1000 CHECK (monthly_bonus >= 0),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Ensure columns exist if table was created earlier with extra_leave_deduction
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'driver_pay_plans' AND column_name = 'extra_leave_deduction'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'driver_pay_plans' AND column_name = 'lop_per_day'
  ) THEN
    ALTER TABLE public.driver_pay_plans RENAME COLUMN extra_leave_deduction TO lop_per_day;
  END IF;
END $$;

ALTER TABLE public.driver_pay_plans
  ADD COLUMN IF NOT EXISTS lop_per_day NUMERIC(10, 2) NOT NULL DEFAULT 500,
  ADD COLUMN IF NOT EXISTS carry_over_leave BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS monthly_reg_limit INTEGER NOT NULL DEFAULT 5;

CREATE UNIQUE INDEX IF NOT EXISTS idx_driver_pay_plans_driver_effective
  ON public.driver_pay_plans (driver_id, effective_from);

CREATE INDEX IF NOT EXISTS idx_driver_pay_plans_lookup
  ON public.driver_pay_plans (driver_id, effective_from DESC);

-- ------------------------------------------------------------------------------
-- 2. TABLE: public.payroll_month_settings (tracks month payroll approval + reg limit)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.payroll_month_settings (
  month TEXT PRIMARY KEY CHECK (month ~ '^\d{4}-\d{2}$'),
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'APPROVED')),
  monthly_reg_limit INTEGER NOT NULL DEFAULT 5 CHECK (monthly_reg_limit >= 0),
  approved_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ------------------------------------------------------------------------------
-- 3. TABLE: public.driver_advances
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.driver_advances (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  driver_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  advance_date DATE NOT NULL DEFAULT (timezone('Asia/Kolkata', now()))::date,
  amount NUMERIC(10, 2) NOT NULL CHECK (amount > 0),
  note TEXT,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_driver_advances_driver_date
  ON public.driver_advances (driver_id, advance_date DESC);

-- ------------------------------------------------------------------------------
-- 4. TABLE: public.leave_requests
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.leave_requests (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  driver_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  from_date DATE NOT NULL,
  to_date DATE NOT NULL,
  days INTEGER NOT NULL CHECK (days >= 1),
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  leave_type TEXT NOT NULL DEFAULT 'paid' CHECK (leave_type IN ('paid', 'lop')),
  day_breakdown JSONB NOT NULL DEFAULT '[]'::jsonb,
  decided_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  decided_at TIMESTAMPTZ,
  admin_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_leave_requests_driver_dates
  ON public.leave_requests (driver_id, from_date DESC);

CREATE INDEX IF NOT EXISTS idx_leave_requests_status
  ON public.leave_requests (status, created_at DESC);

-- ------------------------------------------------------------------------------
-- 5. TABLE: public.day_leave_overrides (admin switch Paid <-> LOP with reason)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.day_leave_overrides (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  driver_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  leave_date DATE NOT NULL,
  leave_type TEXT NOT NULL CHECK (leave_type IN ('paid', 'lop')),
  reason TEXT NOT NULL,
  updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_day_leave_overrides_driver_date
  ON public.day_leave_overrides (driver_id, leave_date);

-- ------------------------------------------------------------------------------
-- 6. TABLE: public.regularisation_requests
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.regularisation_requests (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  driver_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  vehicle_id UUID REFERENCES public.vehicles(id) ON DELETE SET NULL,
  duty_session_id UUID REFERENCES public.duty_sessions(id) ON DELETE SET NULL,
  work_date DATE NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('forgot_start', 'forgot_logout', 'app_problem', 'other')),
  duty_type TEXT NOT NULL CHECK (duty_type IN ('navy', 'uber')),
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  start_odometer NUMERIC(10, 1) NOT NULL,
  end_odometer NUMERIC(10, 1) NOT NULL,
  uber_earnings NUMERIC(10, 2) DEFAULT NULL,
  cash_collected NUMERIC(10, 2) DEFAULT NULL,
  fuel_amount NUMERIC(10, 2) DEFAULT NULL,
  notes TEXT,
  entry_source TEXT NOT NULL DEFAULT 'manual' CHECK (entry_source IN ('ai_scan', 'manual')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  decided_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  decided_at TIMESTAMPTZ,
  admin_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_regularisation_requests_driver_date
  ON public.regularisation_requests (driver_id, work_date DESC);

CREATE INDEX IF NOT EXISTS idx_regularisation_requests_status
  ON public.regularisation_requests (status, created_at DESC);

-- ------------------------------------------------------------------------------
-- 7. LINK REGULARISATION SOURCE TO OPERATIONAL TABLES
-- ------------------------------------------------------------------------------
ALTER TABLE public.duty_sessions
  ADD COLUMN IF NOT EXISTS source TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS regularisation_request_id UUID DEFAULT NULL;

DO $$
BEGIN
  IF to_regclass('public.vehicle_odometer_logs') IS NOT NULL THEN
    ALTER TABLE public.vehicle_odometer_logs
      ADD COLUMN IF NOT EXISTS regularisation_request_id UUID DEFAULT NULL;
  END IF;
  IF to_regclass('public.uber_earnings') IS NOT NULL THEN
    ALTER TABLE public.uber_earnings
      ADD COLUMN IF NOT EXISTS source TEXT DEFAULT NULL,
      ADD COLUMN IF NOT EXISTS regularisation_request_id UUID DEFAULT NULL;
  END IF;
  IF to_regclass('public.trips') IS NOT NULL THEN
    ALTER TABLE public.trips
      ADD COLUMN IF NOT EXISTS source TEXT DEFAULT NULL,
      ADD COLUMN IF NOT EXISTS regularisation_request_id UUID DEFAULT NULL;
  END IF;
  IF to_regclass('public.profiles') IS NOT NULL THEN
    ALTER TABLE public.profiles
      ADD COLUMN IF NOT EXISTS earnings_layout TEXT NOT NULL DEFAULT 'minimal';
  END IF;
END $$;

-- Seed default pay plan (effective 2026-12-01) for existing drivers lacking any plan
INSERT INTO public.driver_pay_plans (
  driver_id,
  effective_from,
  monthly_salary,
  paid_leaves,
  lop_per_day,
  carry_over_leave,
  monthly_reg_limit,
  uber_day_slabs,
  navy_evening_rules,
  monthly_bonus,
  notes
)
SELECT
  p.id,
  DATE '2026-12-01',
  15000,
  3,
  500,
  false,
  5,
  '[{"from":2000,"to":2500,"pct":20},{"from":2500,"to":3000,"pct":30},{"from":3000,"to":null,"pct":40}]'::jsonb,
  '{"below_min":500,"mid_to":1000,"mid_pct":20,"high_from":1000,"high_first_cap":1250,"high_first_pct":25,"high_mid_to":1500,"high_mid_pct":40,"high_above_pct":50}'::jsonb,
  1000,
  'Default December 2026 pay plan'
FROM public.profiles p
WHERE p.role = 'DRIVER'
  AND NOT EXISTS (
    SELECT 1 FROM public.driver_pay_plans dp WHERE dp.driver_id = p.id
  );

-- ------------------------------------------------------------------------------
-- 8. STRICT RLS POLICIES
-- ------------------------------------------------------------------------------
ALTER TABLE public.driver_pay_plans ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins full access on driver_pay_plans" ON public.driver_pay_plans;
CREATE POLICY "Admins full access on driver_pay_plans"
  ON public.driver_pay_plans FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS "Drivers read own driver_pay_plans" ON public.driver_pay_plans;
CREATE POLICY "Drivers read own driver_pay_plans"
  ON public.driver_pay_plans FOR SELECT USING (public.is_driver_owner(driver_id));

ALTER TABLE public.payroll_month_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins full access on payroll_month_settings" ON public.payroll_month_settings;
CREATE POLICY "Admins full access on payroll_month_settings"
  ON public.payroll_month_settings FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS "Authenticated read payroll_month_settings" ON public.payroll_month_settings;
CREATE POLICY "Authenticated read payroll_month_settings"
  ON public.payroll_month_settings FOR SELECT USING (auth.uid() IS NOT NULL);

ALTER TABLE public.driver_advances ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins full access on driver_advances" ON public.driver_advances;
CREATE POLICY "Admins full access on driver_advances"
  ON public.driver_advances FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS "Drivers read own driver_advances" ON public.driver_advances;
CREATE POLICY "Drivers read own driver_advances"
  ON public.driver_advances FOR SELECT USING (public.is_driver_owner(driver_id));

ALTER TABLE public.leave_requests ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins full access on leave_requests" ON public.leave_requests;
CREATE POLICY "Admins full access on leave_requests"
  ON public.leave_requests FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS "Drivers read own leave_requests" ON public.leave_requests;
CREATE POLICY "Drivers read own leave_requests"
  ON public.leave_requests FOR SELECT USING (public.is_driver_owner(driver_id));
DROP POLICY IF EXISTS "Drivers insert own leave_requests" ON public.leave_requests;
CREATE POLICY "Drivers insert own leave_requests"
  ON public.leave_requests FOR INSERT
  WITH CHECK (public.is_driver_owner(driver_id) AND status = 'pending');
DROP POLICY IF EXISTS "Drivers cancel own pending leave_requests" ON public.leave_requests;
CREATE POLICY "Drivers cancel own pending leave_requests"
  ON public.leave_requests FOR UPDATE
  USING (public.is_driver_owner(driver_id) AND status = 'pending')
  WITH CHECK (public.is_driver_owner(driver_id) AND status IN ('pending', 'cancelled'));

ALTER TABLE public.day_leave_overrides ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins full access on day_leave_overrides" ON public.day_leave_overrides;
CREATE POLICY "Admins full access on day_leave_overrides"
  ON public.day_leave_overrides FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS "Drivers read own day_leave_overrides" ON public.day_leave_overrides;
CREATE POLICY "Drivers read own day_leave_overrides"
  ON public.day_leave_overrides FOR SELECT USING (public.is_driver_owner(driver_id));

ALTER TABLE public.regularisation_requests ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins full access on regularisation_requests" ON public.regularisation_requests;
CREATE POLICY "Admins full access on regularisation_requests"
  ON public.regularisation_requests FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS "Drivers read own regularisation_requests" ON public.regularisation_requests;
CREATE POLICY "Drivers read own regularisation_requests"
  ON public.regularisation_requests FOR SELECT USING (public.is_driver_owner(driver_id));
DROP POLICY IF EXISTS "Drivers insert own regularisation_requests" ON public.regularisation_requests;
CREATE POLICY "Drivers insert own regularisation_requests"
  ON public.regularisation_requests FOR INSERT
  WITH CHECK (public.is_driver_owner(driver_id) AND status = 'pending');

-- ------------------------------------------------------------------------------
-- 9. SERVER-SIDE SQL FUNCTION: public.calculate_driver_monthly_pay
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.calculate_driver_monthly_pay(
  p_driver_id UUID,
  p_month TEXT,
  p_view_mode TEXT DEFAULT 'admin'
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_month_start DATE;
  v_month_end DATE;
  v_today_ist DATE;
  v_eval_end DATE;
  v_days_in_month INTEGER;
  v_evaluated_days INTEGER;
  v_is_current_month BOOLEAN := false;

  v_plan RECORD;
  v_monthly_salary NUMERIC(10, 2) := 15000;
  v_paid_leaves INTEGER := 3;
  v_lop_per_day NUMERIC(10, 2) := 500;
  v_monthly_bonus NUMERIC(10, 2) := 1000;
  v_slabs JSONB := '[{"from":2000,"to":2500,"pct":20},{"from":2500,"to":3000,"pct":30},{"from":3000,"to":null,"pct":40}]'::jsonb;
  v_navy_rules JSONB := '{"below_min":500,"mid_to":1000,"mid_pct":20,"high_from":1000,"high_first_cap":1250,"high_first_pct":25,"high_mid_to":1500,"high_mid_pct":40,"high_above_pct":50}'::jsonb;

  v_day DATE;
  v_has_navy BOOLEAN;
  v_has_uber_session BOOLEAN;
  v_has_reg BOOLEAN;
  v_uber_amt NUMERIC(12, 2);
  v_incentive NUMERIC(12, 2);
  v_day_type TEXT;
  v_override_type TEXT;

  v_slab JSONB;
  v_s_from NUMERIC;
  v_s_to NUMERIC;
  v_s_pct NUMERIC;
  v_slice NUMERIC;

  v_below_min NUMERIC;
  v_mid_pct NUMERIC;
  v_high_from NUMERIC;
  v_high_first_cap NUMERIC;
  v_high_first_pct NUMERIC;
  v_high_mid_to NUMERIC;
  v_high_mid_pct NUMERIC;
  v_high_above_pct NUMERIC;

  v_days_json JSONB := '[]'::jsonb;
  v_days_worked INTEGER := 0;
  v_paid_leave_days INTEGER := 0;
  v_lop_days INTEGER := 0;
  v_lop_deduction NUMERIC(12, 2) := 0;
  v_salary_base NUMERIC(12, 2) := 0;
  v_salary_earned NUMERIC(12, 2) := 0;
  v_incentives_total NUMERIC(12, 2) := 0;
  v_bonus_eligible BOOLEAN := false;
  v_bonus_amount NUMERIC(12, 2) := 0;
  v_reimbursements NUMERIC(12, 2) := 0;
  v_advances NUMERIC(12, 2) := 0;
  v_total_pay NUMERIC(12, 2) := 0;
  v_is_approved_leave BOOLEAN;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_admin() AND NOT public.is_driver_owner(p_driver_id) THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  IF p_month !~ '^\d{4}-\d{2}$' THEN
    RAISE EXCEPTION 'Invalid month format: expected YYYY-MM';
  END IF;

  v_month_start := to_date(p_month || '-01', 'YYYY-MM-DD');
  v_month_end := (v_month_start + INTERVAL '1 month - 1 day')::date;
  v_today_ist := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_days_in_month := EXTRACT(DAY FROM v_month_end)::integer;

  IF v_today_ist < v_month_start THEN
    v_eval_end := (v_month_start - INTERVAL '1 day')::date;
    v_evaluated_days := 0;
  ELSIF v_today_ist >= v_month_start AND v_today_ist <= v_month_end THEN
    v_is_current_month := true;
    v_eval_end := v_today_ist;
    v_evaluated_days := EXTRACT(DAY FROM v_today_ist)::integer;
  ELSE
    v_eval_end := v_month_end;
    v_evaluated_days := v_days_in_month;
  END IF;

  SELECT *
  INTO v_plan
  FROM public.driver_pay_plans
  WHERE driver_id = p_driver_id AND effective_from <= v_month_end
  ORDER BY effective_from DESC
  LIMIT 1;

  IF FOUND THEN
    v_monthly_salary := v_plan.monthly_salary;
    v_paid_leaves := v_plan.paid_leaves;
    v_lop_per_day := v_plan.lop_per_day;
    v_monthly_bonus := v_plan.monthly_bonus;
    IF v_plan.uber_day_slabs IS NOT NULL THEN v_slabs := v_plan.uber_day_slabs; END IF;
    IF v_plan.navy_evening_rules IS NOT NULL THEN v_navy_rules := v_plan.navy_evening_rules; END IF;
  END IF;

  v_below_min := COALESCE((v_navy_rules->>'below_min')::numeric, 500);
  v_mid_pct := COALESCE((v_navy_rules->>'mid_pct')::numeric, 20);
  v_high_from := COALESCE((v_navy_rules->>'high_from')::numeric, 1000);
  v_high_first_cap := COALESCE((v_navy_rules->>'high_first_cap')::numeric, 1250);
  v_high_first_pct := COALESCE((v_navy_rules->>'high_first_pct')::numeric, 25);
  v_high_mid_to := COALESCE((v_navy_rules->>'high_mid_to')::numeric, 1500);
  v_high_mid_pct := COALESCE((v_navy_rules->>'high_mid_pct')::numeric, 40);
  v_high_above_pct := COALESCE((v_navy_rules->>'high_above_pct')::numeric, 50);

  CREATE TEMP TABLE IF NOT EXISTS _tmp_pay_uber_v2 (
    id UUID PRIMARY KEY,
    day_ist DATE NOT NULL,
    amount NUMERIC(12, 2) NOT NULL
  ) ON COMMIT DROP;
  TRUNCATE TABLE _tmp_pay_uber_v2;

  INSERT INTO _tmp_pay_uber_v2 (id, day_ist, amount)
  SELECT DISTINCT ON (src.id)
    src.id, src.day_ist, src.amount
  FROM (
    SELECT
      u.id,
      COALESCE(
        (SELECT (ds.start_time AT TIME ZONE 'Asia/Kolkata')::date FROM public.duty_sessions ds WHERE ds.id = u.duty_session_id),
        u.earnings_date,
        (u.created_at AT TIME ZONE 'Asia/Kolkata')::date
      ) AS day_ist,
      COALESCE(u.amount, 0)::numeric(12, 2) AS amount
    FROM public.uber_earnings u
    WHERE u.driver_id = p_driver_id
      AND COALESCE(u.category, 'UBER_EARNINGS') = 'UBER_EARNINGS'
    UNION ALL
    SELECT
      t.id,
      t.trip_date AS day_ist,
      COALESCE((substring(t.notes FROM '\[UBER_EARNINGS:(.*)\]')::jsonb ->> 'amount')::numeric, 0)::numeric(12, 2) AS amount
    FROM public.trips t
    WHERE t.driver_id = p_driver_id
      AND t.notes LIKE '%[UBER_EARNINGS:%'
      AND COALESCE(substring(t.notes FROM '\[UBER_EARNINGS:(.*)\]')::jsonb ->> 'category', 'UBER_EARNINGS') = 'UBER_EARNINGS'
  ) src
  WHERE src.day_ist BETWEEN v_month_start AND v_month_end;

  FOR v_day IN
    SELECT generate_series(v_month_start, v_eval_end, INTERVAL '1 day')::date
  LOOP
    SELECT
      BOOL_OR(COALESCE(ds.duty_type, 'NAVY') = 'NAVY'),
      BOOL_OR(ds.duty_type = 'UBER'),
      BOOL_OR(ds.source = 'regularised')
    INTO v_has_navy, v_has_uber_session, v_has_reg
    FROM public.duty_sessions ds
    WHERE ds.driver_id = p_driver_id
      AND ds.end_time IS NOT NULL
      AND (ds.start_time AT TIME ZONE 'Asia/Kolkata')::date = v_day;

    v_has_navy := COALESCE(v_has_navy, false);
    v_has_uber_session := COALESCE(v_has_uber_session, false);
    v_has_reg := COALESCE(v_has_reg, false);

    SELECT COALESCE(SUM(u.amount), 0) INTO v_uber_amt FROM _tmp_pay_uber_v2 u WHERE u.day_ist = v_day;

    IF v_has_navy THEN
      v_day_type := 'NAVY';
      v_days_worked := v_days_worked + 1;
    ELSIF v_has_uber_session OR v_uber_amt > 0 THEN
      v_day_type := 'UBER';
      v_days_worked := v_days_worked + 1;
    ELSIF v_day = v_today_ist THEN
      v_day_type := 'TODAY';
    ELSE
      SELECT o.leave_type INTO v_override_type
      FROM public.day_leave_overrides o
      WHERE o.driver_id = p_driver_id AND o.leave_date = v_day;

      IF v_override_type = 'paid' THEN
        v_day_type := 'PAID_LEAVE';
        v_paid_leave_days := v_paid_leave_days + 1;
      ELSIF v_override_type = 'lop' THEN
        v_day_type := 'LOP';
        v_lop_days := v_lop_days + 1;
      ELSE
        SELECT EXISTS (
          SELECT 1 FROM public.leave_requests lr
          WHERE lr.driver_id = p_driver_id
            AND lr.status = 'approved'
            AND v_day BETWEEN lr.from_date AND lr.to_date
        ) INTO v_is_approved_leave;

        IF v_is_approved_leave AND v_paid_leave_days < v_paid_leaves THEN
          v_day_type := 'PAID_LEAVE';
          v_paid_leave_days := v_paid_leave_days + 1;
        ELSE
          v_day_type := 'LOP';
          v_lop_days := v_lop_days + 1;
        END IF;
      END IF;
    END IF;

    v_incentive := 0;
    IF v_day_type = 'NAVY' THEN
      IF v_uber_amt < v_below_min THEN
        v_incentive := 0;
      ELSIF v_uber_amt < v_high_from THEN
        v_incentive := ROUND(v_uber_amt * (v_mid_pct / 100.0), 2);
      ELSE
        v_incentive := ROUND(
          (LEAST(v_uber_amt, v_high_first_cap) * (v_high_first_pct / 100.0)) +
          (GREATEST(0, LEAST(v_uber_amt, v_high_mid_to) - v_high_first_cap) * (v_high_mid_pct / 100.0)) +
          (GREATEST(0, v_uber_amt - v_high_mid_to) * (v_high_above_pct / 100.0)),
          2
        );
      END IF;
    ELSIF v_day_type = 'UBER' THEN
      FOR v_slab IN SELECT * FROM jsonb_array_elements(v_slabs)
      LOOP
        v_s_from := COALESCE((v_slab->>'from')::numeric, 0);
        v_s_to := CASE WHEN v_slab->>'to' IS NULL THEN NULL ELSE (v_slab->>'to')::numeric END;
        v_s_pct := COALESCE((v_slab->>'pct')::numeric, 0);
        IF v_uber_amt > v_s_from THEN
          v_slice := CASE
            WHEN v_s_to IS NULL THEN v_uber_amt - v_s_from
            ELSE GREATEST(0, LEAST(v_uber_amt, v_s_to) - v_s_from)
          END;
          v_incentive := v_incentive + (v_slice * (v_s_pct / 100.0));
        END IF;
      END LOOP;
      v_incentive := ROUND(v_incentive, 2);
    END IF;

    v_incentives_total := v_incentives_total + v_incentive;

    v_days_json := v_days_json || jsonb_build_object(
      'date', to_char(v_day, 'YYYY-MM-DD'),
      'day_type', v_day_type,
      'uber_earnings', ROUND(v_uber_amt, 2),
      'incentive', ROUND(v_incentive, 2),
      'is_regularised', v_has_reg
    );
  END LOOP;

  v_lop_deduction := ROUND(v_lop_days * v_lop_per_day, 2);

  IF p_view_mode = 'driver_mtd' AND v_is_current_month THEN
    v_salary_base := ROUND((v_monthly_salary / v_days_in_month) * v_evaluated_days, 2);
  ELSE
    v_salary_base := v_monthly_salary;
  END IF;

  v_salary_earned := GREATEST(0, ROUND(v_salary_base - v_lop_deduction, 2));
  v_bonus_eligible := (v_evaluated_days > 0 AND v_lop_days = 0);
  v_bonus_amount := CASE WHEN v_bonus_eligible THEN v_monthly_bonus ELSE 0 END;

  SELECT COALESCE(SUM(amount), 0) INTO v_reimbursements
  FROM public.driver_expenses
  WHERE driver_id = p_driver_id AND status = 'APPROVED' AND expense_date BETWEEN v_month_start AND v_month_end;

  SELECT COALESCE(SUM(amount), 0) INTO v_advances
  FROM public.driver_advances
  WHERE driver_id = p_driver_id AND advance_date BETWEEN v_month_start AND v_month_end;

  v_total_pay := ROUND(v_salary_earned + v_incentives_total + v_bonus_amount + v_reimbursements - v_advances, 2);

  RETURN jsonb_build_object(
    'driver_id', p_driver_id,
    'month', p_month,
    'days_in_month', v_days_in_month,
    'evaluated_days', v_evaluated_days,
    'days', v_days_json,
    'totals', jsonb_build_object(
      'days_worked', v_days_worked,
      'paid_leave_days', v_paid_leave_days,
      'lop_days', v_lop_days,
      'leave_days', v_paid_leave_days + v_lop_days,
      'paid_leaves_allowed', v_paid_leaves,
      'paid_leaves_remaining', GREATEST(0, v_paid_leaves - v_paid_leave_days),
      'lop_per_day', v_lop_per_day,
      'lop_deduction', v_lop_deduction,
      'salary_earned', v_salary_earned,
      'incentives', ROUND(v_incentives_total, 2),
      'bonus_status', CASE WHEN v_bonus_eligible THEN 'ELIGIBLE' ELSE 'FORFEITED' END,
      'bonus_amount', ROUND(v_bonus_amount, 2),
      'reimbursements', ROUND(v_reimbursements, 2),
      'advances', ROUND(v_advances, 2),
      'total', v_total_pay
    )
  );
END;
$$;
