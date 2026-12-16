-- ==============================================================================
-- FleetPro Accounts Automation (Prompt 9)
-- Recurring bills, Navy invoices, month locks.
-- Safe to run more than once. Run AFTER accounts_ledger.sql and accounts_cashbook.sql.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. RECURRING EXPENSES (EMI, insurance, road tax, permit, fitness, PUC, recharge)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.recurring_expenses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  category_id UUID REFERENCES public.account_categories(id) ON DELETE SET NULL,
  vehicle_id UUID REFERENCES public.vehicles(id) ON DELETE SET NULL,
  amount NUMERIC(12, 2) CHECK (amount IS NULL OR amount >= 0),
  frequency TEXT NOT NULL DEFAULT 'monthly' CHECK (frequency IN ('monthly', 'quarterly', 'yearly')),
  next_due_date DATE,
  reminder_days INTEGER NOT NULL DEFAULT 15 CHECK (reminder_days BETWEEN 0 AND 90),
  is_active BOOLEAN NOT NULL DEFAULT false,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.recurring_expenses ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins full access on recurring_expenses" ON public.recurring_expenses;
CREATE POLICY "Admins full access on recurring_expenses"
  ON public.recurring_expenses FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Creates a "pending" bill in account_transactions for every due date that falls
-- within reminder_days from today, then moves next_due_date forward.
-- Called by the app each time the admin opens Accounts (no cron job needed).
CREATE OR REPLACE FUNCTION public.fn_generate_due_bills()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r RECORD;
  v_today DATE := (timezone('Asia/Kolkata', now()))::date;
  v_due DATE;
  v_count INTEGER := 0;
  v_guard INTEGER;
BEGIN
  FOR r IN
    SELECT * FROM public.recurring_expenses
    WHERE is_active = true
      AND amount IS NOT NULL AND amount > 0
      AND next_due_date IS NOT NULL
      AND next_due_date <= v_today + reminder_days
    FOR UPDATE
  LOOP
    v_due := r.next_due_date;
    v_guard := 0;
    WHILE v_due <= v_today + r.reminder_days AND v_guard < 24 LOOP
      INSERT INTO public.account_transactions (
        txn_date, kind, category_id, amount, vehicle_id, status,
        source_table, source_id, payment_method, notes
      )
      VALUES (
        v_due, 'expense', r.category_id, r.amount, r.vehicle_id, 'pending',
        'recurring_expense', r.id::text || '_' || to_char(v_due, 'YYYY-MM-DD'), NULL,
        r.title || ' (due ' || to_char(v_due, 'DD Mon YYYY') || ')'
      )
      ON CONFLICT (source_table, source_id) WHERE source_id IS NOT NULL DO NOTHING;
      v_count := v_count + 1;
      v_due := (v_due + CASE r.frequency
                          WHEN 'monthly' THEN interval '1 month'
                          WHEN 'quarterly' THEN interval '3 months'
                          ELSE interval '1 year'
                        END)::date;
      v_guard := v_guard + 1;
    END LOOP;
    UPDATE public.recurring_expenses SET next_due_date = v_due, updated_at = NOW() WHERE id = r.id;
  END LOOP;
  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_generate_due_bills() FROM PUBLIC, anon, authenticated;

-- Pre-fill the yearly / monthly bills for KL84F7331 with blank amounts (inactive until you fill them in)
DO $$
DECLARE
  v_vehicle UUID;
  rec RECORD;
BEGIN
  SELECT id INTO v_vehicle FROM public.vehicles
  WHERE UPPER(REPLACE(registration_number, ' ', '')) = 'KL84F7331' LIMIT 1;
  IF v_vehicle IS NULL THEN RETURN; END IF;

  FOR rec IN
    SELECT * FROM (VALUES
      ('Loan EMI', 'Loan EMI', 'monthly'),
      ('Insurance', 'Insurance', 'yearly'),
      ('Road tax', 'Road Tax', 'yearly'),
      ('Permit', 'Permit', 'yearly'),
      ('Fitness certificate', 'Fitness', 'yearly'),
      ('PUC certificate', 'PUC', 'yearly')
    ) AS t(title, cat_name, freq)
  LOOP
    INSERT INTO public.recurring_expenses (title, category_id, vehicle_id, amount, frequency, is_active, notes)
    SELECT rec.title || ' – KL84F7331', public.fn_ledger_category_id(rec.cat_name, 'expense'), v_vehicle, NULL, rec.freq, false,
           'Fill in the amount and next due date, then switch it on.'
    WHERE NOT EXISTS (
      SELECT 1 FROM public.recurring_expenses
      WHERE vehicle_id = v_vehicle AND title = rec.title || ' – KL84F7331'
    );
  END LOOP;
END $$;

-- ------------------------------------------------------------------------------
-- 2. NAVY INVOICES
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.navy_invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  month TEXT NOT NULL UNIQUE CHECK (month ~ '^\d{4}-\d{2}$'),
  invoice_no TEXT NOT NULL UNIQUE,
  duty_days INTEGER NOT NULL DEFAULT 0,
  total_minutes INTEGER NOT NULL DEFAULT 0,
  extra_minutes INTEGER NOT NULL DEFAULT 0,
  amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sent', 'received')),
  sent_date DATE,
  received_date DATE,
  received_account_id UUID REFERENCES public.money_accounts(id) ON DELETE SET NULL,
  reference_no TEXT,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.navy_invoices ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins full access on navy_invoices" ON public.navy_invoices;
CREATE POLICY "Admins full access on navy_invoices"
  ON public.navy_invoices FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- ------------------------------------------------------------------------------
-- 3. MONTH LOCKS
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.month_locks (
  month TEXT PRIMARY KEY CHECK (month ~ '^\d{4}-\d{2}$'),
  is_locked BOOLEAN NOT NULL DEFAULT true,
  locked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  locked_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  unlocked_at TIMESTAMPTZ,
  unlocked_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  unlock_reason TEXT,
  history JSONB NOT NULL DEFAULT '[]'::jsonb
);

ALTER TABLE public.month_locks ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins full access on month_locks" ON public.month_locks;
CREATE POLICY "Admins full access on month_locks"
  ON public.month_locks FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());
