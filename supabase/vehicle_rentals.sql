-- Night rent: the company rents a vehicle to another driver (usually overnight).
-- All rent is company income. The renter pays for fuel, so rental km are tracked
-- for distance / service but are left out of OUR fuel cost per km.
CREATE TABLE IF NOT EXISTS public.vehicle_rentals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id uuid REFERENCES public.vehicles(id) ON DELETE SET NULL,
  rental_date date NOT NULL,                -- the date the rental STARTS (evening)
  renter_name text,
  renter_phone text,
  amount numeric(10,2) NOT NULL CHECK (amount >= 0),
  start_odometer numeric(10,1),
  end_odometer numeric(10,1),
  km numeric(10,1) GENERATED ALWAYS AS (
    CASE WHEN start_odometer IS NOT NULL AND end_odometer IS NOT NULL AND end_odometer >= start_odometer
         THEN end_odometer - start_odometer ELSE NULL END
  ) STORED,
  payment_method text DEFAULT 'cash',       -- cash / upi / bank
  notes text,
  status text NOT NULL DEFAULT 'approved',  -- approved / pending / void (pending for future driver/renter entry)
  entered_by uuid,
  entered_by_role text DEFAULT 'admin',     -- admin / driver / renter (future)
  renter_user_id uuid,                      -- future: renter login
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS vehicle_rentals_date_idx ON public.vehicle_rentals (rental_date);
CREATE INDEX IF NOT EXISTS vehicle_rentals_vehicle_idx ON public.vehicle_rentals (vehicle_id, rental_date);

ALTER TABLE public.vehicle_rentals ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins full access on vehicle_rentals" ON public.vehicle_rentals;
CREATE POLICY "Admins full access on vehicle_rentals"
  ON public.vehicle_rentals FOR ALL
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

NOTIFY pgrst, 'reload schema';

-- Ledger category for night rent income (also created automatically on first save)
INSERT INTO public.account_categories (name, kind, "group", is_system)
VALUES ('Vehicle Rent', 'income', 'Vehicle Rental', true)
ON CONFLICT (name, kind) DO NOTHING;
