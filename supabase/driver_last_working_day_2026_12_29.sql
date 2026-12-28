-- A driver who leaves: pay is counted only up to and including this day.
-- Days after it are not counted at all (no salary, no LOP), like the days before the driver joined.
ALTER TABLE public.drivers ADD COLUMN IF NOT EXISTS last_working_day date;
NOTIFY pgrst, 'reload schema';
