-- Rentals: three types
--   NIGHT   : car rented to another driver for a night (renter pays fuel)          -- existing rows
--   PACKAGE : trip package over several days, OUR driver drives, WE pay fuel       -- e.g. 23–25 Dec, ₹7,000
--   DAILY   : car rented to another driver by the day, renter pays fuel; open until "Car returned"
ALTER TABLE public.vehicle_rentals
  ADD COLUMN IF NOT EXISTS rental_type text NOT NULL DEFAULT 'NIGHT',
  ADD COLUMN IF NOT EXISTS end_date date,                 -- last day (inclusive); NULL = daily rent still running
  ADD COLUMN IF NOT EXISTS daily_rate numeric(10,2),      -- DAILY only
  ADD COLUMN IF NOT EXISTS driver_id uuid,                -- PACKAGE: our driver who drove
  ADD COLUMN IF NOT EXISTS fuel_paid_by text NOT NULL DEFAULT 'renter'; -- renter | company

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_vehicle_rentals_type') THEN
    ALTER TABLE public.vehicle_rentals
      ADD CONSTRAINT chk_vehicle_rentals_type CHECK (rental_type IN ('NIGHT', 'PACKAGE', 'DAILY'));
  END IF;
END $$;

-- amount: NIGHT and PACKAGE = total; DAILY = total so far (kept up to date by the app)
INSERT INTO public.account_categories (name, kind, "group", is_system)
VALUES ('Package Trip', 'income', 'Vehicle Rental', true)
ON CONFLICT (name, kind) DO NOTHING;

NOTIFY pgrst, 'reload schema';
