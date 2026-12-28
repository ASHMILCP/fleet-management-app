/**
 * Vehicle rentals: company income from the car other than Navy / Uber shifts.
 *
 *   NIGHT   – car rented to another driver for one night. Renter pays fuel.
 *   PACKAGE – trip package over one or more days. OUR driver drives, WE pay fuel.
 *             Those days count as worked days for that driver.
 *   DAILY   – car rented to another driver by the day. Renter pays fuel.
 *             Runs from rental_date until end_date (NULL = still out; counts up to today).
 *             Drivers of that car are "Off – car rented" (paid, not LOP) on those days.
 */
export type RentalType = 'NIGHT' | 'PACKAGE' | 'DAILY';

export interface VehicleRental {
  id: string;
  vehicle_id: string | null;
  rental_type?: RentalType | null; // older rows have no type = NIGHT
  rental_date: string; // YYYY-MM-DD, first day
  end_date?: string | null; // last day (inclusive). NIGHT: same as rental_date. DAILY: null while the car is still out
  daily_rate?: number | null; // DAILY
  driver_id?: string | null; // PACKAGE: our driver
  fuel_paid_by?: 'renter' | 'company' | null;
  renter_name: string | null;
  renter_phone: string | null;
  amount: number; // NIGHT / PACKAGE total. DAILY: worked out from the days (see rentalDays)
  start_odometer: number | null;
  end_odometer: number | null;
  km: number | null;
  payment_method: string | null;
  notes: string | null;
  status: 'approved' | 'pending' | 'void';
  entered_by_role?: string | null;
  created_at?: string;
}

export const RENT_LABEL = 'Night rent';
export const DAILY_RENT_LABEL = 'Daily rent';
export const PACKAGE_LABEL = 'Package';
export const RENTAL_LABELS = [RENT_LABEL, DAILY_RENT_LABEL, PACKAGE_LABEL];

export const rentalTypeOf = (r: Pick<VehicleRental, 'rental_type'>): RentalType =>
  (r.rental_type as RentalType) || 'NIGHT';

export const rentalLabel = (t: RentalType) =>
  t === 'PACKAGE' ? PACKAGE_LABEL : t === 'DAILY' ? DAILY_RENT_LABEL : RENT_LABEL;

/** Renter pays fuel → those km are not costed. A package is driven by us on our fuel → costed. */
export const renterPaysFuel = (r: VehicleRental) =>
  rentalTypeOf(r) === 'PACKAGE' ? (r.fuel_paid_by || 'company') === 'renter' : (r.fuel_paid_by || 'renter') === 'renter';

const addDays = (d: string, n: number) => {
  const t = new Date(`${d}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
};

export const daysBetweenInclusive = (from: string, to: string) =>
  Math.max(0, Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000) + 1);

/** Last day the rental covers. DAILY with no end date runs up to today. */
export function rentalEndDate(r: VehicleRental, todayIST: string): string {
  const t = rentalTypeOf(r);
  if (t === 'NIGHT') return r.rental_date;
  if (r.end_date) return r.end_date;
  return t === 'DAILY' ? (todayIST >= r.rental_date ? todayIST : r.rental_date) : r.rental_date;
}

/**
 * One row per day the rental earns money.
 * PACKAGE: total split evenly over its days (last day takes the rounding difference).
 * DAILY: daily_rate for each day.
 */
export function rentalDays(r: VehicleRental, todayIST: string): Array<{ date: string; amount: number }> {
  if (r.status && r.status !== 'approved') return [];
  const t = rentalTypeOf(r);
  if (t === 'NIGHT') return [{ date: r.rental_date, amount: Number(r.amount || 0) }];
  const end = rentalEndDate(r, todayIST);
  const n = daysBetweenInclusive(r.rental_date, end);
  if (n <= 0) return [];
  const out: Array<{ date: string; amount: number }> = [];
  if (t === 'DAILY') {
    const rate = Number(r.daily_rate || 0);
    for (let i = 0; i < n; i++) out.push({ date: addDays(r.rental_date, i), amount: rate });
    return out;
  }
  const total = Number(r.amount || 0);
  const each = Math.floor((total / n) * 100) / 100;
  let used = 0;
  for (let i = 0; i < n; i++) {
    const amt = i === n - 1 ? Math.round((total - used) * 100) / 100 : each;
    used += amt;
    out.push({ date: addDays(r.rental_date, i), amount: amt });
  }
  return out;
}

/** Total income of a rental (DAILY: so far, or for the whole period once returned). */
export const rentalTotal = (r: VehicleRental, todayIST: string) =>
  Math.round(rentalDays(r, todayIST).reduce((a, d) => a + d.amount, 0) * 100) / 100;

/** Fetch approved rentals overlapping a date range (admin only). Returns [] if the table is not set up yet. */
export async function fetchRentals(from: string, to: string): Promise<VehicleRental[]> {
  try {
    const res = await fetch(`/api/admin/rentals?from=${from}&to=${to}`, { cache: 'no-store' });
    if (!res.ok) return [];
    const json = await res.json();
    return Array.isArray(json.rentals) ? json.rentals : [];
  } catch {
    return [];
  }
}

/** Totals for a date range: income by type (only the days inside the range) and renter km not costed. */
export function sumRentals(rows: VehicleRental[], todayIST?: string, from?: string, to?: string) {
  const today = todayIST || new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
  let night = 0;
  let daily = 0;
  let pkg = 0;
  let km = 0;
  for (const r of rows) {
    if (r.status !== 'approved') continue;
    const t = rentalTypeOf(r);
    for (const d of rentalDays(r, today)) {
      if ((from && d.date < from) || (to && d.date > to)) continue;
      if (t === 'PACKAGE') pkg += d.amount;
      else if (t === 'DAILY') daily += d.amount;
      else night += d.amount;
    }
    if (renterPaysFuel(r)) km += Number(r.km || 0);
  }
  const r2 = (n: number) => Math.round(n * 100) / 100;
  return {
    amount: r2(night + daily + pkg),
    night: r2(night),
    daily: r2(daily),
    package: r2(pkg),
    rent: r2(night + daily), // "rent" = night + daily
    km: Math.round(km * 10) / 10,
    count: rows.filter((r) => r.status === 'approved').length,
  };
}
