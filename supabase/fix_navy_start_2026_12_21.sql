-- Navy duty could not be started or ended since the cashbook SQL ran (mid-Dec 2026).
-- Cause: fn_recompute_navy_day_to_ledger (runs on every Navy duty_sessions insert/update)
-- checked duty_sessions.status, a column that does not exist, so Postgres refused the save:
--   column "status" does not exist
-- Uber shifts skip this trigger, which is why only Navy was broken.
-- Fix: a finished shift is one with an end_time.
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
    AND end_time IS NOT NULL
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
