-- Create missing tables: public.uber_earnings and public.login_audits
-- Matches every column read/written by src/lib/store.ts

CREATE TABLE IF NOT EXISTS public.uber_earnings (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  driver_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  vehicle_id UUID REFERENCES public.vehicles(id) ON DELETE SET NULL,
  duty_session_id UUID REFERENCES public.duty_sessions(id) ON DELETE SET NULL,
  amount NUMERIC NOT NULL DEFAULT 0,
  rides_count INTEGER,
  category TEXT DEFAULT 'UBER_EARNING',
  earnings_date DATE NOT NULL DEFAULT CURRENT_DATE,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_uber_earnings_driver_date
  ON public.uber_earnings (driver_id, earnings_date DESC);

CREATE INDEX IF NOT EXISTS idx_uber_earnings_date
  ON public.uber_earnings (earnings_date DESC);

ALTER TABLE public.uber_earnings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow public full access uber_earnings" ON public.uber_earnings;
CREATE POLICY "Allow public full access uber_earnings"
  ON public.uber_earnings
  FOR ALL
  USING (true)
  WITH CHECK (true);

CREATE TABLE IF NOT EXISTS public.login_audits (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  username TEXT NOT NULL,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL,
  login_time TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  device_info TEXT,
  status TEXT NOT NULL DEFAULT 'SUCCESS',
  phone TEXT,
  ip_address TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_login_audits_login_time
  ON public.login_audits (login_time DESC);

CREATE INDEX IF NOT EXISTS idx_login_audits_user_id
  ON public.login_audits (user_id);

ALTER TABLE public.login_audits ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow public full access login_audits" ON public.login_audits;
CREATE POLICY "Allow public full access login_audits"
  ON public.login_audits
  FOR ALL
  USING (true)
  WITH CHECK (true);
