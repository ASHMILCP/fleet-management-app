-- ==============================================================================
-- FleetPro December 2026 Backfill SQL (Run AFTER supabase/accounts_ledger.sql)
-- Wrapped in BEGIN / COMMIT. Groups Navy days & timestamps by Asia/Kolkata IST.
-- Expected Dec totals:
--   Income = ₹21,317.30 (Navy ₹9,000.00 + Uber ₹12,317.30)
--   Fuel   = ₹6,220.00
-- ==============================================================================

BEGIN;

-- 1. Backfill December 2026 Navy Duty Days (grouped by driver_id + IST shift START date)
WITH dec_navy_days AS (
  SELECT
    ds.driver_id,
    (ds.start_time AT TIME ZONE 'Asia/Kolkata')::date AS day_ist,
    (ARRAY_AGG(ds.vehicle_id ORDER BY ds.start_time DESC))[1] AS vehicle_id,
    COUNT(*) AS shift_count,
    COALESCE(SUM(COALESCE(ds.total_working_minutes, 0)), 0) AS total_mins
  FROM public.duty_sessions ds
  WHERE COALESCE(ds.duty_type::text, 'NAVY') = 'NAVY'
    AND (ds.start_time AT TIME ZONE 'Asia/Kolkata')::date BETWEEN DATE '2026-12-01' AND DATE '2026-12-31'
  GROUP BY ds.driver_id, (ds.start_time AT TIME ZONE 'Asia/Kolkata')::date
)
INSERT INTO public.account_transactions (
  txn_date, kind, category_id, amount, vehicle_id, driver_id,
  payment_method, status, source_table, source_id, notes, created_by
)
SELECT
  nd.day_ist,
  'income',
  (SELECT id FROM public.account_categories WHERE name = 'Navy Duty' AND kind = 'income' LIMIT 1),
  ROUND((1800.0 + (GREATEST(0, nd.total_mins - 600) / 60.0) * 200.0)::numeric, 2),
  nd.vehicle_id,
  nd.driver_id,
  'Navy Contract',
  'posted',
  'navy_duty_day',
  nd.driver_id::text || '_' || to_char(nd.day_ist, 'YYYY-MM-DD'),
  'Auto-posted Navy contract day (' || nd.shift_count || ' shift, ' || nd.total_mins || ' min)',
  nd.driver_id
FROM dec_navy_days nd
ON CONFLICT (source_table, source_id) WHERE source_id IS NOT NULL
DO UPDATE SET
  txn_date = EXCLUDED.txn_date,
  category_id = EXCLUDED.category_id,
  amount = EXCLUDED.amount,
  vehicle_id = EXCLUDED.vehicle_id,
  notes = EXCLUDED.notes,
  status = 'posted',
  void_reason = NULL,
  updated_at = NOW();

-- 2. Backfill December 2026 Uber Earnings & Rent
INSERT INTO public.account_transactions (
  txn_date, kind, category_id, amount, vehicle_id, driver_id,
  payment_method, status, source_table, source_id, notes, created_by
)
SELECT
  COALESCE(u.earnings_date, (u.created_at AT TIME ZONE 'Asia/Kolkata')::date),
  CASE WHEN UPPER(COALESCE(u.category::text, 'UBER_EARNINGS')) = 'UBER_RENT' THEN 'expense' ELSE 'income' END,
  CASE
    WHEN UPPER(COALESCE(u.category::text, 'UBER_EARNINGS')) = 'UBER_RENT'
      THEN (SELECT id FROM public.account_categories WHERE name = 'Uber Rent/Fee' AND kind = 'expense' LIMIT 1)
    ELSE (SELECT id FROM public.account_categories WHERE name = 'Uber Earnings' AND kind = 'income' LIMIT 1)
  END,
  ROUND(COALESCE(u.amount, 0)::numeric, 2),
  u.vehicle_id,
  u.driver_id,
  CASE WHEN UPPER(COALESCE(u.category::text, 'UBER_EARNINGS')) = 'UBER_RENT' THEN 'Online' ELSE 'Uber Wallet' END,
  'posted',
  'uber_earnings',
  u.id::text,
  COALESCE(u.notes, 'Auto-posted Uber entry'),
  u.driver_id
FROM public.uber_earnings u
WHERE UPPER(COALESCE(u.category::text, 'UBER_EARNINGS')) IN ('UBER_EARNINGS', 'UBER_RENT')
  AND COALESCE(u.earnings_date, (u.created_at AT TIME ZONE 'Asia/Kolkata')::date)
      BETWEEN DATE '2026-12-01' AND DATE '2026-12-31'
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

-- 3. Backfill December 2026 Fuel Expenses (CNG & Petrol)
INSERT INTO public.account_transactions (
  txn_date, kind, category_id, amount, vehicle_id, driver_id,
  payment_method, bill_ref, status, source_table, source_id, notes, created_by
)
SELECT
  COALESCE(f.expense_date, (f.created_at AT TIME ZONE 'Asia/Kolkata')::date),
  'expense',
  (
    SELECT id FROM public.account_categories
    WHERE name = CASE WHEN UPPER(COALESCE(f.fuel_type::text, 'CNG')) = 'PETROL' THEN 'Petrol' ELSE 'CNG' END
      AND kind = 'expense'
    LIMIT 1
  ),
  ROUND(COALESCE(f.amount, 0)::numeric, 2),
  f.vehicle_id,
  f.driver_id,
  'Cash',
  NULLIF(BTRIM(COALESCE(f.bill_number, '')), ''),
  'posted',
  'fuel_expenses',
  f.id::text,
  COALESCE(f.notes, 'Auto-posted fuel entry'),
  f.driver_id
FROM public.fuel_expenses f
WHERE COALESCE(f.expense_date, (f.created_at AT TIME ZONE 'Asia/Kolkata')::date)
      BETWEEN DATE '2026-12-01' AND DATE '2026-12-31'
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

-- 4. Backfill December 2026 Service Logs & Approved Driver Expenses (if any)
INSERT INTO public.account_transactions (
  txn_date, kind, category_id, amount, vehicle_id, driver_id,
  payment_method, bill_ref, status, source_table, source_id, notes, created_by
)
SELECT
  COALESCE(s.service_date, (s.created_at AT TIME ZONE 'Asia/Kolkata')::date),
  'expense',
  (
    SELECT id FROM public.account_categories
    WHERE kind = 'expense' AND name = CASE
      WHEN UPPER(COALESCE(s.service_type::text, '')) LIKE '%TYRE%' THEN 'Tyres'
      WHEN UPPER(COALESCE(s.service_type::text, '')) LIKE '%BATTERY%' THEN 'Battery'
      WHEN UPPER(COALESCE(s.service_type::text, '')) LIKE '%REPAIR%' THEN 'Repairs'
      ELSE 'Service'
    END
    LIMIT 1
  ),
  ROUND(COALESCE(s.bill_amount, 0)::numeric, 2),
  s.vehicle_id,
  s.driver_id,
  'Cash',
  s.bill_number,
  'posted',
  'vehicle_service_logs',
  s.id::text,
  COALESCE(s.workshop_name, 'Vehicle service log'),
  s.driver_id
FROM public.vehicle_service_logs s
WHERE COALESCE(s.service_date, (s.created_at AT TIME ZONE 'Asia/Kolkata')::date)
      BETWEEN DATE '2026-12-01' AND DATE '2026-12-31'
ON CONFLICT (source_table, source_id) WHERE source_id IS NOT NULL
DO UPDATE SET
  txn_date = EXCLUDED.txn_date,
  category_id = EXCLUDED.category_id,
  amount = EXCLUDED.amount,
  status = 'posted',
  void_reason = NULL,
  updated_at = NOW();

INSERT INTO public.account_transactions (
  txn_date, kind, category_id, amount, vehicle_id, driver_id,
  payment_method, bill_ref, status, source_table, source_id, notes, created_by
)
SELECT
  COALESCE(e.expense_date, (e.created_at AT TIME ZONE 'Asia/Kolkata')::date),
  'expense',
  (
    SELECT id FROM public.account_categories
    WHERE kind = 'expense' AND name = CASE UPPER(COALESCE(e.expense_type::text, 'OTHER'))
      WHEN 'TOLL' THEN 'Toll/FASTag'
      WHEN 'PARKING' THEN 'Parking'
      WHEN 'CAR_WASH' THEN 'Car Wash'
      WHEN 'SMALL_REPAIR' THEN 'Repairs'
      ELSE 'Driver Reimbursement'
    END
    LIMIT 1
  ),
  ROUND(COALESCE(e.amount, 0)::numeric, 2),
  e.vehicle_id,
  e.driver_id,
  'Reimbursement',
  e.bill_number,
  'posted',
  'driver_expenses',
  e.id::text,
  COALESCE(e.note, 'Approved driver expense'),
  e.driver_id
FROM public.driver_expenses e
WHERE UPPER(COALESCE(e.status::text, 'PENDING')) = 'APPROVED'
  AND COALESCE(e.expense_date, (e.created_at AT TIME ZONE 'Asia/Kolkata')::date)
      BETWEEN DATE '2026-12-01' AND DATE '2026-12-31'
ON CONFLICT (source_table, source_id) WHERE source_id IS NOT NULL
DO UPDATE SET
  txn_date = EXCLUDED.txn_date,
  category_id = EXCLUDED.category_id,
  amount = EXCLUDED.amount,
  status = 'posted',
  void_reason = NULL,
  updated_at = NOW();

COMMIT;

-- Verification query for December 2026 totals:
SELECT
  ac.kind,
  ac.name AS category,
  COUNT(*) AS rows,
  SUM(atx.amount) AS total_amount
FROM public.account_transactions atx
JOIN public.account_categories ac ON ac.id = atx.category_id
WHERE atx.status = 'posted'
  AND atx.txn_date BETWEEN DATE '2026-12-01' AND DATE '2026-12-31'
GROUP BY ac.kind, ac.name
ORDER BY ac.kind, total_amount DESC;
