-- ==============================================================================
-- UPDATE: DUTY SESSIONS TYPE, VEHICLE, NOTES & DAILY TOTAL KM EXTENSION
-- Adds duty_type ('NAVY' | 'UBER'), total_km, vehicle_id, and notes to duty_sessions
-- Timezone: Asia/Kolkata
-- ==============================================================================

-- 1. Add duty_type column to duty_sessions (default 'NAVY' for backward compatibility)
ALTER TABLE public.duty_sessions 
ADD COLUMN IF NOT EXISTS duty_type VARCHAR(20) NOT NULL DEFAULT 'NAVY';

-- 2. Add total_km column to duty_sessions to record daily total KM run upon logout
ALTER TABLE public.duty_sessions 
ADD COLUMN IF NOT EXISTS total_km NUMERIC(10, 2) DEFAULT 0.00;

-- 3. Add total_working_minutes, vehicle_id, and notes columns if not present
ALTER TABLE public.duty_sessions 
ADD COLUMN IF NOT EXISTS total_working_minutes INT DEFAULT 0;

ALTER TABLE public.duty_sessions 
ADD COLUMN IF NOT EXISTS vehicle_id UUID;

ALTER TABLE public.duty_sessions 
ADD COLUMN IF NOT EXISTS notes TEXT;

-- 4. Index for high-performance driver duty querying
CREATE INDEX IF NOT EXISTS idx_duty_sessions_driver_duty 
ON public.duty_sessions(driver_id, duty_type, end_time);
