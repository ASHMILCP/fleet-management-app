-- FleetPro schema fixes found by the 19 Dec 2026 database audit. Safe to run more than once.

-- 1. Odometer readings were failing to save (trigger sets vehicles.updated_at, column was missing)
ALTER TABLE public.vehicles ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now();

-- 2. Payroll tables were never created (payroll_runs, payroll_lines) and driver_advances lacked its columns
-- ==============================================================================
-- FleetPro Payroll Runs, Payroll Lines & Driver Advances Migration (Idempotent)
-- RLS: Admin full access; Drivers read-only on own rows.
-- ==============================================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ------------------------------------------------------------------------------
-- 1. EXTEND public.driver_advances
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.driver_advances (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  driver_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  advance_date DATE NOT NULL DEFAULT (timezone('Asia/Kolkata', now()))::date,
  amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  note TEXT,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.driver_advances
  ADD COLUMN IF NOT EXISTS given_date DATE,
  ADD COLUMN IF NOT EXISTS method TEXT NOT NULL DEFAULT 'Cash',
  ADD COLUMN IF NOT EXISTS reason TEXT,
  ADD COLUMN IF NOT EXISTS recovered_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'open',
  ADD COLUMN IF NOT EXISTS from_account_id UUID DEFAULT NULL;

-- Backfill given_date & reason from advance_date / note
UPDATE public.driver_advances
SET given_date = COALESCE(given_date, advance_date),
    reason = COALESCE(reason, note)
WHERE given_date IS NULL OR reason IS NULL;

-- Add status check constraint safely
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_driver_advances_status' AND conrelid = 'public.driver_advances'::regclass
  ) THEN
    ALTER TABLE public.driver_advances
      ADD CONSTRAINT chk_driver_advances_status
      CHECK (status IN ('open', 'partial', 'recovered', 'void'));
  END IF;
END $$;

ALTER TABLE public.driver_advances ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins full access on driver_advances" ON public.driver_advances;
CREATE POLICY "Admins full access on driver_advances"
  ON public.driver_advances FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS "Drivers read own driver_advances" ON public.driver_advances;
CREATE POLICY "Drivers read own driver_advances"
  ON public.driver_advances FOR SELECT USING (public.is_driver_owner(driver_id));

-- ------------------------------------------------------------------------------
-- 2. TABLE: public.payroll_runs
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.payroll_runs (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  driver_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  month TEXT NOT NULL CHECK (month ~ '^\d{4}-\d{2}$'),
  days_worked INTEGER NOT NULL DEFAULT 0,
  leave_days INTEGER NOT NULL DEFAULT 0,
  paid_leave_days INTEGER NOT NULL DEFAULT 0,
  lop_days INTEGER NOT NULL DEFAULT 0,
  salary NUMERIC(12, 2) NOT NULL DEFAULT 0,
  incentives NUMERIC(12, 2) NOT NULL DEFAULT 0,
  bonus NUMERIC(12, 2) NOT NULL DEFAULT 0,
  reimbursements NUMERIC(12, 2) NOT NULL DEFAULT 0,
  deductions NUMERIC(12, 2) NOT NULL DEFAULT 0,
  net NUMERIC(12, 2) NOT NULL DEFAULT 0,
  paid_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'paid')),
  payment_history JSONB NOT NULL DEFAULT '[]'::jsonb,
  approved_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  paid_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  paid_at TIMESTAMPTZ,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_payroll_runs_driver_month
  ON public.payroll_runs (driver_id, month);

CREATE INDEX IF NOT EXISTS idx_payroll_runs_month_status
  ON public.payroll_runs (month DESC, status);

ALTER TABLE public.payroll_runs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins full access on payroll_runs" ON public.payroll_runs;
CREATE POLICY "Admins full access on payroll_runs"
  ON public.payroll_runs FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS "Drivers read own payroll_runs" ON public.payroll_runs;
CREATE POLICY "Drivers read own payroll_runs"
  ON public.payroll_runs FOR SELECT USING (public.is_driver_owner(driver_id));

-- ------------------------------------------------------------------------------
-- 3. TABLE: public.payroll_lines
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.payroll_lines (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  payroll_run_id UUID NOT NULL REFERENCES public.payroll_runs(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('earning', 'deduction')),
  category_key TEXT,
  label TEXT NOT NULL,
  quantity NUMERIC(10, 2) NOT NULL DEFAULT 1,
  rate NUMERIC(12, 2) NOT NULL DEFAULT 0,
  amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  note TEXT,
  edit_reason TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payroll_lines_run
  ON public.payroll_lines (payroll_run_id, sort_order, created_at);

ALTER TABLE public.payroll_lines ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins full access on payroll_lines" ON public.payroll_lines;
CREATE POLICY "Admins full access on payroll_lines"
  ON public.payroll_lines FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS "Drivers read own payroll_lines" ON public.payroll_lines;
CREATE POLICY "Drivers read own payroll_lines"
  ON public.payroll_lines FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.payroll_runs pr
      WHERE pr.id = payroll_run_id AND public.is_driver_owner(pr.driver_id)
    )
  );

NOTIFY pgrst, 'reload schema';
