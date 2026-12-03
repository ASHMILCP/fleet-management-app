-- ==============================================================================
-- UPDATE: NAVY CONTRACT BILLING & REVENUE TRACKING
-- Default Navy Contract: 10 hours base = ₹1,800 minimum (even if < 10h),
-- Extra hours beyond 10h = ₹200 / hour.
-- All existing historical trips, companies, duty_sessions, and fuel logs are preserved.
-- Timezone: Asia/Kolkata
-- ==============================================================================

-- 1. Navy Contract Settings table (singleton config row id = 1)
CREATE TABLE IF NOT EXISTS public.navy_contract_settings (
    id INT PRIMARY KEY DEFAULT 1,
    base_hours NUMERIC(5, 2) NOT NULL DEFAULT 10.00,
    base_revenue NUMERIC(10, 2) NOT NULL DEFAULT 1800.00,
    extra_hour_rate NUMERIC(10, 2) NOT NULL DEFAULT 200.00,
    overtime_mode VARCHAR(20) NOT NULL DEFAULT 'PRO_RATA',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('Asia/Kolkata', now())
);

INSERT INTO public.navy_contract_settings (id, base_hours, base_revenue, extra_hour_rate, overtime_mode)
VALUES (1, 10.00, 1800.00, 200.00, 'PRO_RATA')
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.navy_contract_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow public full access navy_contract_settings" ON public.navy_contract_settings;
CREATE POLICY "Allow public full access navy_contract_settings"
    ON public.navy_contract_settings FOR ALL USING (true) WITH CHECK (true);

-- 2. Snapshot columns on duty_sessions for Navy Contract revenue
ALTER TABLE public.duty_sessions
ADD COLUMN IF NOT EXISTS base_revenue NUMERIC(10, 2);

ALTER TABLE public.duty_sessions
ADD COLUMN IF NOT EXISTS extra_minutes INT DEFAULT 0;

ALTER TABLE public.duty_sessions
ADD COLUMN IF NOT EXISTS extra_revenue NUMERIC(10, 2) DEFAULT 0.00;

ALTER TABLE public.duty_sessions
ADD COLUMN IF NOT EXISTS total_revenue NUMERIC(10, 2);

