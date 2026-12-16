-- ==============================================================================
-- FleetPro Admin Accounts Ledger Foundation (Idempotent Migration + RLS + Auto-Post Triggers)
-- ==============================================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ------------------------------------------------------------------------------
-- 1. TABLE: public.money_accounts
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.money_accounts (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('cash', 'bank', 'upi', 'driver_cash', 'uber_wallet', 'navy_receivable')),
  driver_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  opening_balance NUMERIC(12, 2) NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_money_accounts_name_type
  ON public.money_accounts (LOWER(name), type);

-- Seed system money accounts
INSERT INTO public.money_accounts (name, type, opening_balance, is_active)
VALUES
  ('Company Bank', 'bank', 0, true),
  ('Cash Drawer', 'cash', 0, true),
  ('Fleet UPI', 'upi', 0, true),
  ('Uber Wallet', 'uber_wallet', 0, true),
  ('Navy Receivable', 'navy_receivable', 0, true)
ON CONFLICT DO NOTHING;

-- ------------------------------------------------------------------------------
-- 2. TABLE: public.account_categories
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.account_categories (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('income', 'expense')),
  "group" TEXT NOT NULL,
  is_system BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_account_categories_name_kind
  ON public.account_categories (name, kind);

-- Seed exact Income categories
INSERT INTO public.account_categories (name, kind, "group", is_system)
VALUES
  ('Navy Duty', 'income', 'Contract Revenue', true),
  ('Uber Earnings', 'income', 'Platform Trips', true),
  ('Uber Incentive', 'income', 'Platform Incentives', true),
  ('Other Trip', 'income', 'Private & Corporate', true),
  ('Other Income', 'income', 'Miscellaneous', true)
ON CONFLICT (name, kind) DO UPDATE
SET "group" = EXCLUDED."group", is_system = true;

-- Seed exact Expense categories
INSERT INTO public.account_categories (name, kind, "group", is_system)
VALUES
  ('CNG', 'expense', 'Fuel', true),
  ('Petrol', 'expense', 'Fuel', true),
  ('Toll/FASTag', 'expense', 'Trip Operations', true),
  ('Parking', 'expense', 'Trip Operations', true),
  ('Car Wash', 'expense', 'Trip Operations', true),
  ('Uber Rent/Fee', 'expense', 'Platform Fees', true),
  ('Driver Salary', 'expense', 'Driver Payroll', true),
  ('Driver Incentive', 'expense', 'Driver Payroll', true),
  ('Driver Bonus', 'expense', 'Driver Payroll', true),
  ('Driver Reimbursement', 'expense', 'Driver Payroll', true),
  ('Service', 'expense', 'Maintenance', true),
  ('Repairs', 'expense', 'Maintenance', true),
  ('Tyres', 'expense', 'Maintenance', true),
  ('Battery', 'expense', 'Maintenance', true),
  ('Loan EMI', 'expense', 'Vehicle Finance & Compliance', true),
  ('Insurance', 'expense', 'Vehicle Finance & Compliance', true),
  ('Road Tax', 'expense', 'Vehicle Finance & Compliance', true),
  ('Permit', 'expense', 'Vehicle Finance & Compliance', true),
  ('Fitness', 'expense', 'Vehicle Finance & Compliance', true),
  ('PUC', 'expense', 'Vehicle Finance & Compliance', true),
  ('Challan', 'expense', 'Compliance & Risk', true),
  ('Accident Damage', 'expense', 'Compliance & Risk', true),
  ('Phone/Data', 'expense', 'Admin & Overheads', true),
  ('GPS', 'expense', 'Admin & Overheads', true),
  ('Software', 'expense', 'Admin & Overheads', true),
  ('Bank Charges', 'expense', 'Admin & Overheads', true),
  ('Other', 'expense', 'Admin & Overheads', true)
ON CONFLICT (name, kind) DO UPDATE
SET "group" = EXCLUDED."group", is_system = true;

-- ------------------------------------------------------------------------------
-- 3. TABLE: public.account_transactions
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.account_transactions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  txn_date DATE NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('income', 'expense', 'transfer')),
  category_id UUID REFERENCES public.account_categories(id) ON DELETE RESTRICT,
  amount NUMERIC(12, 2) NOT NULL CHECK (amount >= 0),
  from_account_id UUID REFERENCES public.money_accounts(id) ON DELETE SET NULL,
  to_account_id UUID REFERENCES public.money_accounts(id) ON DELETE SET NULL,
  vehicle_id UUID REFERENCES public.vehicles(id) ON DELETE SET NULL,
  driver_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  payment_method TEXT,
  reference_no TEXT,
  status TEXT NOT NULL DEFAULT 'posted' CHECK (status IN ('pending', 'posted', 'void')),
  void_reason TEXT,
  source_table TEXT,
  source_id TEXT,
  bill_ref TEXT,
  notes TEXT,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_account_transactions_source
  ON public.account_transactions (source_table, source_id)
  WHERE source_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_account_transactions_date_kind
  ON public.account_transactions (txn_date DESC, kind, status);

CREATE INDEX IF NOT EXISTS idx_account_transactions_driver_vehicle
  ON public.account_transactions (driver_id, vehicle_id);

-- ------------------------------------------------------------------------------
-- 4. TABLE: public.account_transaction_history
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.account_transaction_history (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  txn_id UUID NOT NULL REFERENCES public.account_transactions(id) ON DELETE CASCADE,
  changed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  old JSONB,
  "new" JSONB
);

CREATE INDEX IF NOT EXISTS idx_account_txn_history_txn
  ON public.account_transaction_history (txn_id, changed_at DESC);

-- Audit trigger for account_transaction_history
CREATE OR REPLACE FUNCTION public.fn_log_account_txn_history()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.account_transaction_history (txn_id, changed_by, old, "new")
    VALUES (NEW.id, COALESCE(auth.uid(), NEW.created_by), NULL, to_jsonb(NEW));
    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    IF to_jsonb(OLD) IS DISTINCT FROM to_jsonb(NEW) THEN
      INSERT INTO public.account_transaction_history (txn_id, changed_by, old, "new")
      VALUES (NEW.id, COALESCE(auth.uid(), NEW.created_by), to_jsonb(OLD), to_jsonb(NEW));
    END IF;
    RETURN NEW;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_account_transactions_history ON public.account_transactions;
CREATE TRIGGER trg_account_transactions_history
  AFTER INSERT OR UPDATE ON public.account_transactions
  FOR EACH ROW EXECUTE FUNCTION public.fn_log_account_txn_history();

-- ------------------------------------------------------------------------------
-- 5. STRICT ADMIN-ONLY RLS POLICIES
-- ------------------------------------------------------------------------------
ALTER TABLE public.money_accounts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins full access on money_accounts" ON public.money_accounts;
CREATE POLICY "Admins full access on money_accounts"
  ON public.money_accounts FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

ALTER TABLE public.account_categories ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins full access on account_categories" ON public.account_categories;
CREATE POLICY "Admins full access on account_categories"
  ON public.account_categories FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

ALTER TABLE public.account_transactions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins full access on account_transactions" ON public.account_transactions;
CREATE POLICY "Admins full access on account_transactions"
  ON public.account_transactions FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

ALTER TABLE public.account_transaction_history ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins full access on account_transaction_history" ON public.account_transaction_history;
CREATE POLICY "Admins full access on account_transaction_history"
  ON public.account_transaction_history FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- ------------------------------------------------------------------------------
-- 6. AUTO-POST HELPERS & TRIGGERS (Fuel, Uber Earnings, Navy Duty Day, Service, Driver Expenses)
-- ------------------------------------------------------------------------------

-- Helper to look up category UUID cleanly
CREATE OR REPLACE FUNCTION public.fn_ledger_category_id(p_name TEXT, p_kind TEXT)
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT id FROM public.account_categories WHERE name = p_name AND kind = p_kind LIMIT 1;
$$;

-- A. Fuel Logs Trigger
CREATE OR REPLACE FUNCTION public.fn_sync_fuel_to_ledger()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cat_id UUID;
  v_txn_date DATE;
  v_bill TEXT;
BEGIN
  IF TG_OP = 'DELETE' THEN
    UPDATE public.account_transactions
    SET status = 'void',
        void_reason = 'Source fuel log deleted',
        updated_at = NOW()
    WHERE source_table = 'fuel_expenses' AND source_id = OLD.id::text AND status <> 'void';
    RETURN OLD;
  END IF;

  v_cat_id := public.fn_ledger_category_id(
    CASE WHEN UPPER(COALESCE(NEW.fuel_type::text, 'CNG')) = 'PETROL' THEN 'Petrol' ELSE 'CNG' END,
    'expense'
  );
  v_txn_date := COALESCE(NEW.expense_date, (NEW.created_at AT TIME ZONE 'Asia/Kolkata')::date);
  v_bill := NULLIF(BTRIM(COALESCE(NEW.bill_number, '')), '');

  INSERT INTO public.account_transactions (
    txn_date, kind, category_id, amount, vehicle_id, driver_id,
    payment_method, bill_ref, status, source_table, source_id, notes, created_by
  )
  VALUES (
    v_txn_date, 'expense', v_cat_id, ROUND(COALESCE(NEW.amount, 0)::numeric, 2),
    NEW.vehicle_id, NEW.driver_id, 'Cash', v_bill, 'posted',
    'fuel_expenses', NEW.id::text, COALESCE(NEW.notes, 'Auto-posted fuel entry'), NEW.driver_id
  )
  ON CONFLICT (source_table, source_id) WHERE source_id IS NOT NULL
  DO UPDATE SET
    txn_date = EXCLUDED.txn_date,
    category_id = EXCLUDED.category_id,
    amount = EXCLUDED.amount,
    vehicle_id = EXCLUDED.vehicle_id,
    driver_id = EXCLUDED.driver_id,
    bill_ref = EXCLUDED.bill_ref,
    notes = EXCLUDED.notes,
    status = 'posted',
    void_reason = NULL,
    updated_at = NOW();

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_fuel_to_ledger ON public.fuel_expenses;
CREATE TRIGGER trg_fuel_to_ledger
  AFTER INSERT OR UPDATE OR DELETE ON public.fuel_expenses
  FOR EACH ROW EXECUTE FUNCTION public.fn_sync_fuel_to_ledger();

-- B. Uber Earnings / Rent Trigger
CREATE OR REPLACE FUNCTION public.fn_sync_uber_to_ledger()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cat TEXT;
  v_cat_id UUID;
  v_kind TEXT;
  v_txn_date DATE;
BEGIN
  IF TG_OP = 'DELETE' THEN
    UPDATE public.account_transactions
    SET status = 'void',
        void_reason = 'Source Uber entry deleted',
        updated_at = NOW()
    WHERE source_table = 'uber_earnings' AND source_id = OLD.id::text AND status <> 'void';
    RETURN OLD;
  END IF;

  v_cat := UPPER(COALESCE(NEW.category::text, 'UBER_EARNINGS'));
  IF v_cat = 'CASH_COLLECTED' THEN
    -- Cash collected is already part of UBER_EARNINGS gross revenue
    RETURN NEW;
  END IF;

  IF v_cat = 'UBER_RENT' THEN
    v_kind := 'expense';
    v_cat_id := public.fn_ledger_category_id('Uber Rent/Fee', 'expense');
  ELSE
    v_kind := 'income';
    v_cat_id := public.fn_ledger_category_id('Uber Earnings', 'income');
  END IF;

  v_txn_date := COALESCE(NEW.earnings_date, (NEW.created_at AT TIME ZONE 'Asia/Kolkata')::date);

  INSERT INTO public.account_transactions (
    txn_date, kind, category_id, amount, vehicle_id, driver_id,
    payment_method, status, source_table, source_id, notes, created_by
  )
  VALUES (
    v_txn_date, v_kind, v_cat_id, ROUND(COALESCE(NEW.amount, 0)::numeric, 2),
    NEW.vehicle_id, NEW.driver_id, CASE WHEN v_kind = 'income' THEN 'Uber Wallet' ELSE 'Online' END,
    'posted', 'uber_earnings', NEW.id::text, COALESCE(NEW.notes, 'Auto-posted Uber entry'), NEW.driver_id
  )
  ON CONFLICT (source_table, source_id) WHERE source_id IS NOT NULL
  DO UPDATE SET
    txn_date = EXCLUDED.txn_date,
    kind = EXCLUDED.kind,
    category_id = EXCLUDED.category_id,
    amount = EXCLUDED.amount,
    vehicle_id = EXCLUDED.vehicle_id,
    driver_id = EXCLUDED.driver_id,
    notes = EXCLUDED.notes,
    status = 'posted',
    void_reason = NULL,
    updated_at = NOW();

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_uber_to_ledger ON public.uber_earnings;
CREATE TRIGGER trg_uber_to_ledger
  AFTER INSERT OR UPDATE OR DELETE ON public.uber_earnings
  FOR EACH ROW EXECUTE FUNCTION public.fn_sync_uber_to_ledger();

-- C. Navy Duty Day Aggregator Function & Trigger (recomputes a single (driver_id, ist_date) day cleanly)
CREATE OR REPLACE FUNCTION public.fn_recompute_navy_day_to_ledger(p_driver_id UUID, p_day_ist DATE)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_total_mins INTEGER := 0;
  v_sess_count INTEGER := 0;
  v_vehicle_id UUID;
  v_rev NUMERIC(12, 2);
  v_cat_id UUID;
  v_source_id TEXT;
BEGIN
  IF p_driver_id IS NULL OR p_day_ist IS NULL THEN
    RETURN;
  END IF;

  v_source_id := p_driver_id::text || '_' || to_char(p_day_ist, 'YYYY-MM-DD');

  SELECT
    COUNT(*),
    COALESCE(SUM(COALESCE(total_working_minutes, 0)), 0),
    (ARRAY_AGG(vehicle_id ORDER BY start_time DESC))[1]
  INTO v_sess_count, v_total_mins, v_vehicle_id
  FROM public.duty_sessions
  WHERE driver_id = p_driver_id
    AND COALESCE(duty_type::text, 'NAVY') = 'NAVY'
    AND (start_time AT TIME ZONE 'Asia/Kolkata')::date = p_day_ist;

  IF COALESCE(v_sess_count, 0) = 0 THEN
    UPDATE public.account_transactions
    SET status = 'void',
        void_reason = 'Navy duty session(s) removed for this date',
        updated_at = NOW()
    WHERE source_table = 'navy_duty_day' AND source_id = v_source_id AND status <> 'void';
    RETURN;
  END IF;

  -- Navy Contract billing rule: ₹1,800 base for up to 10h (600 min) + ₹200/hr overtime
  v_rev := ROUND((1800.0 + (GREATEST(0, v_total_mins - 600) / 60.0) * 200.0)::numeric, 2);
  v_cat_id := public.fn_ledger_category_id('Navy Duty', 'income');

  INSERT INTO public.account_transactions (
    txn_date, kind, category_id, amount, vehicle_id, driver_id,
    payment_method, status, source_table, source_id, notes, created_by
  )
  VALUES (
    p_day_ist, 'income', v_cat_id, v_rev, v_vehicle_id, p_driver_id,
    'Navy Contract', 'posted', 'navy_duty_day', v_source_id,
    'Auto-posted Navy contract day (' || v_sess_count || ' shift, ' || v_total_mins || ' min)',
    p_driver_id
  )
  ON CONFLICT (source_table, source_id) WHERE source_id IS NOT NULL
  DO UPDATE SET
    txn_date = EXCLUDED.txn_date,
    category_id = EXCLUDED.category_id,
    amount = EXCLUDED.amount,
    vehicle_id = COALESCE(EXCLUDED.vehicle_id, public.account_transactions.vehicle_id),
    notes = EXCLUDED.notes,
    status = 'posted',
    void_reason = NULL,
    updated_at = NOW();
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_sync_navy_session_to_ledger()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_old_date DATE;
  v_new_date DATE;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF COALESCE(OLD.duty_type::text, 'NAVY') = 'NAVY' AND OLD.start_time IS NOT NULL THEN
      v_old_date := (OLD.start_time AT TIME ZONE 'Asia/Kolkata')::date;
      PERFORM public.fn_recompute_navy_day_to_ledger(OLD.driver_id, v_old_date);
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'UPDATE' AND COALESCE(OLD.duty_type::text, 'NAVY') = 'NAVY' AND OLD.start_time IS NOT NULL THEN
    v_old_date := (OLD.start_time AT TIME ZONE 'Asia/Kolkata')::date;
    IF COALESCE(NEW.duty_type::text, 'NAVY') <> 'NAVY' OR NEW.driver_id <> OLD.driver_id OR
       (NEW.start_time AT TIME ZONE 'Asia/Kolkata')::date <> v_old_date THEN
      PERFORM public.fn_recompute_navy_day_to_ledger(OLD.driver_id, v_old_date);
    END IF;
  END IF;

  IF COALESCE(NEW.duty_type::text, 'NAVY') = 'NAVY' AND NEW.start_time IS NOT NULL THEN
    v_new_date := (NEW.start_time AT TIME ZONE 'Asia/Kolkata')::date;
    PERFORM public.fn_recompute_navy_day_to_ledger(NEW.driver_id, v_new_date);
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_navy_duty_to_ledger ON public.duty_sessions;
CREATE TRIGGER trg_navy_duty_to_ledger
  AFTER INSERT OR UPDATE OR DELETE ON public.duty_sessions
  FOR EACH ROW EXECUTE FUNCTION public.fn_sync_navy_session_to_ledger();

-- D. Vehicle Service Logs Trigger
CREATE OR REPLACE FUNCTION public.fn_sync_service_to_ledger()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cat_id UUID;
BEGIN
  IF TG_OP = 'DELETE' THEN
    UPDATE public.account_transactions
    SET status = 'void',
        void_reason = 'Source service log deleted',
        updated_at = NOW()
    WHERE source_table = 'vehicle_service_logs' AND source_id = OLD.id::text AND status <> 'void';
    RETURN OLD;
  END IF;

  v_cat_id := public.fn_ledger_category_id(
    CASE
      WHEN UPPER(COALESCE(NEW.service_type::text, '')) LIKE '%TYRE%' THEN 'Tyres'
      WHEN UPPER(COALESCE(NEW.service_type::text, '')) LIKE '%BATTERY%' THEN 'Battery'
      WHEN UPPER(COALESCE(NEW.service_type::text, '')) LIKE '%REPAIR%' THEN 'Repairs'
      ELSE 'Service'
    END,
    'expense'
  );

  INSERT INTO public.account_transactions (
    txn_date, kind, category_id, amount, vehicle_id, driver_id,
    payment_method, bill_ref, status, source_table, source_id, notes, created_by
  )
  VALUES (
    COALESCE(NEW.service_date, (NEW.created_at AT TIME ZONE 'Asia/Kolkata')::date),
    'expense', v_cat_id, ROUND(COALESCE(NEW.bill_amount, 0)::numeric, 2),
    NEW.vehicle_id, NEW.driver_id, 'Cash', NEW.bill_number, 'posted',
    'vehicle_service_logs', NEW.id::text,
    COALESCE(NEW.workshop_name, 'Vehicle service log'), NEW.driver_id
  )
  ON CONFLICT (source_table, source_id) WHERE source_id IS NOT NULL
  DO UPDATE SET
    txn_date = EXCLUDED.txn_date,
    category_id = EXCLUDED.category_id,
    amount = EXCLUDED.amount,
    vehicle_id = EXCLUDED.vehicle_id,
    driver_id = EXCLUDED.driver_id,
    bill_ref = EXCLUDED.bill_ref,
    notes = EXCLUDED.notes,
    status = 'posted',
    void_reason = NULL,
    updated_at = NOW();

  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF to_regclass('public.vehicle_service_logs') IS NOT NULL THEN
    ALTER TABLE public.vehicle_service_logs
      ADD COLUMN IF NOT EXISTS bill_number TEXT DEFAULT NULL;
    DROP TRIGGER IF EXISTS trg_service_to_ledger ON public.vehicle_service_logs;
    CREATE TRIGGER trg_service_to_ledger
      AFTER INSERT OR UPDATE OR DELETE ON public.vehicle_service_logs
      FOR EACH ROW EXECUTE FUNCTION public.fn_sync_service_to_ledger();
  END IF;
END $$;

-- E. Approved Driver Expenses Trigger
CREATE OR REPLACE FUNCTION public.fn_sync_driver_expense_to_ledger()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cat_id UUID;
BEGIN
  IF TG_OP = 'DELETE' THEN
    UPDATE public.account_transactions
    SET status = 'void',
        void_reason = 'Source driver expense deleted',
        updated_at = NOW()
    WHERE source_table = 'driver_expenses' AND source_id = OLD.id::text AND status <> 'void';
    RETURN OLD;
  END IF;

  IF UPPER(COALESCE(NEW.status::text, 'PENDING')) <> 'APPROVED' THEN
    UPDATE public.account_transactions
    SET status = 'void',
        void_reason = 'Driver expense not approved (' || COALESCE(NEW.status::text, 'PENDING') || ')',
        updated_at = NOW()
    WHERE source_table = 'driver_expenses' AND source_id = NEW.id::text AND status <> 'void';
    RETURN NEW;
  END IF;

  v_cat_id := public.fn_ledger_category_id(
    CASE UPPER(COALESCE(NEW.expense_type::text, 'OTHER'))
      WHEN 'TOLL' THEN 'Toll/FASTag'
      WHEN 'PARKING' THEN 'Parking'
      WHEN 'CAR_WASH' THEN 'Car Wash'
      WHEN 'SMALL_REPAIR' THEN 'Repairs'
      ELSE 'Driver Reimbursement'
    END,
    'expense'
  );

  INSERT INTO public.account_transactions (
    txn_date, kind, category_id, amount, vehicle_id, driver_id,
    payment_method, bill_ref, status, source_table, source_id, notes, created_by
  )
  VALUES (
    COALESCE(NEW.expense_date, (NEW.created_at AT TIME ZONE 'Asia/Kolkata')::date),
    'expense', v_cat_id, ROUND(COALESCE(NEW.amount, 0)::numeric, 2),
    NEW.vehicle_id, NEW.driver_id, 'Reimbursement', NEW.bill_number, 'posted',
    'driver_expenses', NEW.id::text, COALESCE(NEW.note, 'Approved driver expense'), NEW.driver_id
  )
  ON CONFLICT (source_table, source_id) WHERE source_id IS NOT NULL
  DO UPDATE SET
    txn_date = EXCLUDED.txn_date,
    category_id = EXCLUDED.category_id,
    amount = EXCLUDED.amount,
    vehicle_id = EXCLUDED.vehicle_id,
    driver_id = EXCLUDED.driver_id,
    bill_ref = EXCLUDED.bill_ref,
    notes = EXCLUDED.notes,
    status = 'posted',
    void_reason = NULL,
    updated_at = NOW();

  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF to_regclass('public.driver_expenses') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_driver_expense_to_ledger ON public.driver_expenses;
    CREATE TRIGGER trg_driver_expense_to_ledger
      AFTER INSERT OR UPDATE OR DELETE ON public.driver_expenses
      FOR EACH ROW EXECUTE FUNCTION public.fn_sync_driver_expense_to_ledger();
  END IF;
END $$;
