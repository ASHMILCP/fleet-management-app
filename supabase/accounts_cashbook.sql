-- ==============================================================================
-- FleetPro Cashbook Migration: Seed Money Accounts, Driver Cash Accounts,
-- Reconciliations, and Uber Cash / Wallet + Navy Receivable Auto-Posting
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. SEED SYSTEM MONEY ACCOUNTS (Cash in hand, Bank, Uber wallet, Navy receivable)
-- ------------------------------------------------------------------------------
-- Normalize prior default account names cleanly if present and target names not yet created
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.money_accounts WHERE name = 'Cash Drawer' AND type = 'cash')
     AND NOT EXISTS (SELECT 1 FROM public.money_accounts WHERE name = 'Cash in hand') THEN
    UPDATE public.money_accounts SET name = 'Cash in hand', updated_at = NOW() WHERE name = 'Cash Drawer' AND type = 'cash';
  END IF;

  IF EXISTS (SELECT 1 FROM public.money_accounts WHERE name = 'Company Bank' AND type = 'bank')
     AND NOT EXISTS (SELECT 1 FROM public.money_accounts WHERE name = 'Bank') THEN
    UPDATE public.money_accounts SET name = 'Bank', updated_at = NOW() WHERE name = 'Company Bank' AND type = 'bank';
  END IF;

  IF EXISTS (SELECT 1 FROM public.money_accounts WHERE name = 'Uber Wallet' AND type = 'uber_wallet')
     AND NOT EXISTS (SELECT 1 FROM public.money_accounts WHERE name = 'Uber wallet') THEN
    UPDATE public.money_accounts SET name = 'Uber wallet', updated_at = NOW() WHERE name = 'Uber Wallet' AND type = 'uber_wallet';
  END IF;

  IF EXISTS (SELECT 1 FROM public.money_accounts WHERE name = 'Navy Receivable' AND type = 'navy_receivable')
     AND NOT EXISTS (SELECT 1 FROM public.money_accounts WHERE name = 'Navy receivable') THEN
    UPDATE public.money_accounts SET name = 'Navy receivable', updated_at = NOW() WHERE name = 'Navy Receivable' AND type = 'navy_receivable';
  END IF;
END $$;

INSERT INTO public.money_accounts (name, type, opening_balance, is_active)
SELECT 'Cash in hand', 'cash', 0, true
WHERE NOT EXISTS (SELECT 1 FROM public.money_accounts WHERE type = 'cash' AND name = 'Cash in hand');

INSERT INTO public.money_accounts (name, type, opening_balance, is_active)
SELECT 'Bank', 'bank', 0, true
WHERE NOT EXISTS (SELECT 1 FROM public.money_accounts WHERE type = 'bank' AND name = 'Bank');

INSERT INTO public.money_accounts (name, type, opening_balance, is_active)
SELECT 'Uber wallet', 'uber_wallet', 0, true
WHERE NOT EXISTS (SELECT 1 FROM public.money_accounts WHERE type = 'uber_wallet' AND name = 'Uber wallet');

INSERT INTO public.money_accounts (name, type, opening_balance, is_active)
SELECT 'Navy receivable', 'navy_receivable', 0, true
WHERE NOT EXISTS (SELECT 1 FROM public.money_accounts WHERE type = 'navy_receivable' AND name = 'Navy receivable');

-- Seed one "Driver cash – <name>" account per driver (rename legacy "Driver Wallet — ..." if present)
UPDATE public.money_accounts ma
SET name = 'Driver cash – ' || COALESCE(NULLIF(BTRIM(to_jsonb(p)->>'name'), ''), NULLIF(BTRIM(to_jsonb(p)->>'full_name'), ''), p.username, 'Driver'),
    updated_at = NOW()
FROM public.profiles p
WHERE ma.driver_id = p.id
  AND ma.type = 'driver_cash'
  AND ma.name NOT LIKE 'Driver cash – %';

INSERT INTO public.money_accounts (name, type, driver_id, opening_balance, is_active)
SELECT
  'Driver cash – ' || COALESCE(NULLIF(BTRIM(to_jsonb(p)->>'name'), ''), NULLIF(BTRIM(to_jsonb(p)->>'full_name'), ''), p.username, 'Driver'),
  'driver_cash',
  p.id,
  0,
  true
FROM public.profiles p
WHERE p.role::text = 'DRIVER'
  AND NOT EXISTS (
    SELECT 1 FROM public.money_accounts ma
    WHERE ma.driver_id = p.id AND ma.type = 'driver_cash'
  );

-- Auto-create "Driver cash – <name>" whenever a new driver profile is created
CREATE OR REPLACE FUNCTION public.fn_ensure_driver_cash_account()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.role::text = 'DRIVER' THEN
    INSERT INTO public.money_accounts (name, type, driver_id, opening_balance, is_active)
    SELECT
      'Driver cash – ' || COALESCE(NULLIF(BTRIM(to_jsonb(NEW)->>'name'), ''), NULLIF(BTRIM(to_jsonb(NEW)->>'full_name'), ''), NEW.username, 'Driver'),
      'driver_cash',
      NEW.id,
      0,
      true
    WHERE NOT EXISTS (
      SELECT 1 FROM public.money_accounts ma WHERE ma.driver_id = NEW.id AND ma.type = 'driver_cash'
    );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_profile_driver_cash_account ON public.profiles;
CREATE TRIGGER trg_profile_driver_cash_account
  AFTER INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.fn_ensure_driver_cash_account();

-- ------------------------------------------------------------------------------
-- 2. TABLE: public.money_account_reconciliations (Admin-Only RLS)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.money_account_reconciliations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.money_accounts(id) ON DELETE CASCADE,
  reconcile_date DATE NOT NULL DEFAULT (timezone('Asia/Kolkata', now()))::date,
  system_balance NUMERIC(12, 2) NOT NULL DEFAULT 0,
  real_balance NUMERIC(12, 2) NOT NULL DEFAULT 0,
  difference NUMERIC(12, 2) NOT NULL DEFAULT 0,
  notes TEXT,
  reconciled_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.money_account_reconciliations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins full access on money_account_reconciliations" ON public.money_account_reconciliations;
CREATE POLICY "Admins full access on money_account_reconciliations"
  ON public.money_account_reconciliations FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- ------------------------------------------------------------------------------
-- 3. UPDATED AUTO-POST TRIGGERS WITH ACCOUNT ROUTING
--    - Uber earnings: cash_collected -> Driver cash – <name>; rest -> Uber wallet
--    - Navy duty: -> Navy receivable
--    - Fuel logs: <- Cash in hand (unless manually edited)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_money_account_id(p_type TEXT, p_driver_id UUID DEFAULT NULL)
RETURNS UUID
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id UUID;
BEGIN
  IF p_type = 'driver_cash' AND p_driver_id IS NOT NULL THEN
    SELECT id INTO v_id FROM public.money_accounts WHERE type = 'driver_cash' AND driver_id = p_driver_id LIMIT 1;
    RETURN v_id;
  END IF;
  SELECT id INTO v_id FROM public.money_accounts WHERE type = p_type ORDER BY created_at ASC LIMIT 1;
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_sync_uber_to_ledger()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cat TEXT;
  v_cat_id UUID;
  v_txn_date DATE;
  v_total_amt NUMERIC(12, 2);
  v_cash_amt NUMERIC(12, 2);
  v_wallet_amt NUMERIC(12, 2);
  v_driver_cash_acc UUID;
  v_uber_wallet_acc UUID;
BEGIN
  IF TG_OP = 'DELETE' THEN
    UPDATE public.account_transactions
    SET status = 'void',
        void_reason = 'Source Uber entry deleted',
        updated_at = NOW()
    WHERE source_table IN ('uber_earnings', 'uber_earnings_cash')
      AND source_id = OLD.id::text
      AND status <> 'void';
    RETURN OLD;
  END IF;

  v_cat := UPPER(COALESCE(NEW.category::text, 'UBER_EARNINGS'));
  IF v_cat = 'CASH_COLLECTED' THEN
    RETURN NEW;
  END IF;

  v_txn_date := COALESCE(NEW.earnings_date, (NEW.created_at AT TIME ZONE 'Asia/Kolkata')::date);
  v_uber_wallet_acc := public.fn_money_account_id('uber_wallet', NULL);
  v_driver_cash_acc := public.fn_money_account_id('driver_cash', NEW.driver_id);

  IF v_cat = 'UBER_RENT' THEN
    v_cat_id := public.fn_ledger_category_id('Uber Rent/Fee', 'expense');
    INSERT INTO public.account_transactions (
      txn_date, kind, category_id, amount, from_account_id, vehicle_id, driver_id,
      payment_method, status, source_table, source_id, notes, created_by
    )
    VALUES (
      v_txn_date, 'expense', v_cat_id, ROUND(COALESCE(NEW.amount, 0)::numeric, 2),
      v_uber_wallet_acc, NEW.vehicle_id, NEW.driver_id, 'Uber Wallet',
      'posted', 'uber_earnings', NEW.id::text, COALESCE(NEW.notes, 'Auto-posted Uber rent/fee'), NEW.driver_id
    )
    ON CONFLICT (source_table, source_id) WHERE source_id IS NOT NULL
    DO UPDATE SET
      txn_date = EXCLUDED.txn_date,
      category_id = EXCLUDED.category_id,
      amount = EXCLUDED.amount,
      from_account_id = EXCLUDED.from_account_id,
      vehicle_id = EXCLUDED.vehicle_id,
      driver_id = EXCLUDED.driver_id,
      notes = EXCLUDED.notes,
      status = 'posted',
      void_reason = NULL,
      updated_at = NOW();
    RETURN NEW;
  END IF;

  -- UBER_EARNINGS: Split rider cash collected -> Driver cash, remainder -> Uber wallet
  v_cat_id := public.fn_ledger_category_id('Uber Earnings', 'income');
  v_total_amt := ROUND(GREATEST(0, COALESCE(NEW.amount, 0))::numeric, 2);
  v_cash_amt := ROUND(GREATEST(0, COALESCE(NEW.cash_collected, 0))::numeric, 2);
  v_wallet_amt := ROUND(GREATEST(0, v_total_amt - v_cash_amt)::numeric, 2);

  -- 1. Rider Cash Collected portion -> Driver cash account
  IF v_cash_amt > 0 THEN
    INSERT INTO public.account_transactions (
      txn_date, kind, category_id, amount, to_account_id, vehicle_id, driver_id,
      payment_method, status, source_table, source_id, notes, created_by
    )
    VALUES (
      v_txn_date, 'income', v_cat_id, v_cash_amt, v_driver_cash_acc, NEW.vehicle_id, NEW.driver_id,
      'Cash from Riders', 'posted', 'uber_earnings_cash', NEW.id::text,
      'Uber rider cash collected (' || COALESCE(NEW.notes, 'Shift Logout') || ')', NEW.driver_id
    )
    ON CONFLICT (source_table, source_id) WHERE source_id IS NOT NULL
    DO UPDATE SET
      txn_date = EXCLUDED.txn_date,
      amount = EXCLUDED.amount,
      to_account_id = EXCLUDED.to_account_id,
      vehicle_id = EXCLUDED.vehicle_id,
      driver_id = EXCLUDED.driver_id,
      notes = EXCLUDED.notes,
      status = 'posted',
      void_reason = NULL,
      updated_at = NOW();
  ELSE
    UPDATE public.account_transactions
    SET status = 'void', void_reason = 'Cash collected reduced to zero', updated_at = NOW()
    WHERE source_table = 'uber_earnings_cash' AND source_id = NEW.id::text AND status <> 'void';
  END IF;

  -- 2. Remainder of day's Uber earnings -> Uber wallet
  IF v_wallet_amt > 0 OR v_cash_amt = 0 THEN
    INSERT INTO public.account_transactions (
      txn_date, kind, category_id, amount, to_account_id, vehicle_id, driver_id,
      payment_method, status, source_table, source_id, notes, created_by
    )
    VALUES (
      v_txn_date, 'income', v_cat_id, v_wallet_amt, v_uber_wallet_acc, NEW.vehicle_id, NEW.driver_id,
      'Uber Wallet', 'posted', 'uber_earnings', NEW.id::text,
      COALESCE(NEW.notes, 'Auto-posted Uber wallet share'), NEW.driver_id
    )
    ON CONFLICT (source_table, source_id) WHERE source_id IS NOT NULL
    DO UPDATE SET
      txn_date = EXCLUDED.txn_date,
      amount = EXCLUDED.amount,
      to_account_id = EXCLUDED.to_account_id,
      vehicle_id = EXCLUDED.vehicle_id,
      driver_id = EXCLUDED.driver_id,
      notes = EXCLUDED.notes,
      status = 'posted',
      void_reason = NULL,
      updated_at = NOW();
  ELSE
    UPDATE public.account_transactions
    SET status = 'void', void_reason = 'Full earnings collected in rider cash', updated_at = NOW()
    WHERE source_table = 'uber_earnings' AND source_id = NEW.id::text AND status <> 'void';
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_sync_fuel_to_ledger()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cat TEXT;
  v_cat_id UUID;
  v_cash_acc UUID;
  v_txn_date DATE;
  v_bill TEXT;
BEGIN
  IF TG_OP = 'DELETE' THEN
    UPDATE public.account_transactions
    SET status = 'void',
        void_reason = 'Source fuel log deleted',
        updated_at = NOW()
    WHERE source_table = 'fuel_expenses'
      AND source_id = OLD.id::text
      AND status <> 'void';
    RETURN OLD;
  END IF;

  v_cat := CASE WHEN UPPER(COALESCE(NEW.fuel_type::text, 'CNG')) = 'PETROL' THEN 'Petrol' ELSE 'CNG' END;
  v_cat_id := public.fn_ledger_category_id(v_cat, 'expense');
  v_cash_acc := public.fn_money_account_id('cash', NULL);
  v_txn_date := COALESCE(NEW.expense_date, (NEW.created_at AT TIME ZONE 'Asia/Kolkata')::date);
  v_bill := NULLIF(BTRIM(COALESCE(NEW.bill_number, '')), '');

  INSERT INTO public.account_transactions (
    txn_date, kind, category_id, amount, from_account_id, vehicle_id, driver_id,
    payment_method, bill_ref, status, source_table, source_id, notes, created_by
  )
  VALUES (
    v_txn_date, 'expense', v_cat_id, ROUND(COALESCE(NEW.amount, 0)::numeric, 2),
    v_cash_acc, NEW.vehicle_id, NEW.driver_id, 'Cash', v_bill, 'posted',
    'fuel_expenses', NEW.id::text, COALESCE(NEW.notes, 'Auto-posted fuel entry'), NEW.driver_id
  )
  ON CONFLICT (source_table, source_id) WHERE source_id IS NOT NULL
  DO UPDATE SET
    txn_date = EXCLUDED.txn_date,
    category_id = EXCLUDED.category_id,
    amount = EXCLUDED.amount,
    from_account_id = COALESCE(public.account_transactions.from_account_id, EXCLUDED.from_account_id),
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
  v_base_hours NUMERIC(5, 2) := 10.00;
  v_base_rev NUMERIC(10, 2) := 1800.00;
  v_extra_rate NUMERIC(10, 2) := 200.00;
  v_cat_id UUID;
  v_navy_acc UUID;
  v_source_id TEXT;
BEGIN
  IF p_driver_id IS NULL OR p_day_ist IS NULL THEN
    RETURN;
  END IF;

  v_source_id := p_driver_id::text || '_' || to_char(p_day_ist, 'YYYY-MM-DD');

  IF to_regclass('public.navy_contract_settings') IS NOT NULL THEN
    SELECT COALESCE(base_hours, 10.00), COALESCE(base_revenue, 1800.00), COALESCE(extra_hour_rate, 200.00)
    INTO v_base_hours, v_base_rev, v_extra_rate
    FROM public.navy_contract_settings
    WHERE id = 1
    LIMIT 1;
  END IF;

  SELECT
    COUNT(*),
    COALESCE(SUM(COALESCE(total_working_minutes, 0)), 0),
    (ARRAY_AGG(vehicle_id ORDER BY start_time DESC))[1]
  INTO v_sess_count, v_total_mins, v_vehicle_id
  FROM public.duty_sessions
  WHERE driver_id = p_driver_id
    AND COALESCE(duty_type::text, 'NAVY') = 'NAVY'
    AND end_time IS NOT NULL  -- duty_sessions has no status column (see fix_navy_start_2026_12_21.sql)
    AND (start_time AT TIME ZONE 'Asia/Kolkata')::date = p_day_ist;

  IF COALESCE(v_sess_count, 0) = 0 THEN
    UPDATE public.account_transactions
    SET status = 'void',
        void_reason = 'Navy duty session(s) removed or incomplete for this date',
        updated_at = NOW()
    WHERE source_table = 'navy_duty_day' AND source_id = v_source_id AND status <> 'void';
    RETURN;
  END IF;

  v_rev := ROUND((v_base_rev + (GREATEST(0, v_total_mins - ROUND(v_base_hours * 60.0)) / 60.0) * v_extra_rate)::numeric, 2);
  v_cat_id := public.fn_ledger_category_id('Navy Duty', 'income');
  v_navy_acc := public.fn_money_account_id('navy_receivable', NULL);

  INSERT INTO public.account_transactions (
    txn_date, kind, category_id, amount, to_account_id, vehicle_id, driver_id,
    payment_method, status, source_table, source_id, notes, created_by
  )
  VALUES (
    p_day_ist, 'income', v_cat_id, v_rev, v_navy_acc, v_vehicle_id, p_driver_id,
    'Navy Contract', 'posted', 'navy_duty_day', v_source_id,
    'Auto-posted Navy contract day (' || v_sess_count || ' shift, ' || v_total_mins || ' min)',
    p_driver_id
  )
  ON CONFLICT (source_table, source_id) WHERE source_id IS NOT NULL
  DO UPDATE SET
    txn_date = EXCLUDED.txn_date,
    category_id = EXCLUDED.category_id,
    amount = EXCLUDED.amount,
    to_account_id = EXCLUDED.to_account_id,
    vehicle_id = COALESCE(EXCLUDED.vehicle_id, public.account_transactions.vehicle_id),
    notes = EXCLUDED.notes,
    status = 'posted',
    void_reason = NULL,
    updated_at = NOW();
END;
$$;

-- Backfill account links on existing December / posted ledger rows cleanly
UPDATE public.account_transactions
SET to_account_id = public.fn_money_account_id('navy_receivable', NULL)
WHERE source_table = 'navy_duty_day' AND to_account_id IS NULL;

UPDATE public.account_transactions
SET to_account_id = public.fn_money_account_id('uber_wallet', NULL)
WHERE source_table = 'uber_earnings' AND kind = 'income' AND to_account_id IS NULL;

UPDATE public.account_transactions
SET from_account_id = public.fn_money_account_id('cash', NULL)
WHERE source_table = 'fuel_expenses' AND kind = 'expense' AND from_account_id IS NULL;
