/**
 * Fuel cost per km, measured fairly.
 *
 * Odometer readings tell us the km driven BETWEEN two readings. Fuel bought before the first
 * reading (or after the last one) fed km we never measured, so it must not be divided by the
 * measured km. We therefore only count fuel bought inside the measured window:
 *   window start = the reading the first counted km start from (a baseline reading, or the
 *                  previous reading before the period)
 *   window end   = the last reading in the period
 *   fuel / km    = fuel bought in [start, end] ÷ km between those readings
 *
 * Example (Dec 2026): first reading 3 Dec (baseline 19,402 km), last 14 Dec (20,590 km) = 1,188 km.
 * Fuel bought 3–14 Dec = ₹5,263 → ₹4.43 / km. The ₹957 bought on 1 Dec is shown as "outside".
 */
export type ReadingLike = { log_date: string; daily_km?: number | null; opening_odometer?: number | null };
export type FuelLike = { date: string; amount: number };

/**
 * Night rent: when the car is rented out, the renter pays for fuel. Those km are still on the
 * odometer (they count for distance and service), but they are taken OUT of our fuel cost per km.
 * A rental that starts on day D shows up in the next reading, so it counts if D is inside
 * [windowStart, windowEnd).
 */
export type RentalKmLike = { date: string; km: number };

export function fuelPerKmWindow(params: {
  rentalKm?: RentalKmLike[];
  periodReadings: ReadingLike[];
  previousReadingDate?: string | null;
  fuel: FuelLike[];
  periodStart?: string;
  periodEnd?: string;
}) {
  const readings = [...params.periodReadings].sort((a, b) => (a.log_date < b.log_date ? -1 : a.log_date > b.log_date ? 1 : 0));
  const km = readings.reduce((sum, r) => sum + Number(r.daily_km || 0), 0);
  const inPeriod = (d: string) => (!params.periodStart || d >= params.periodStart) && (!params.periodEnd || d <= params.periodEnd);
  const totalFuel = params.fuel.filter((f) => inPeriod(f.date)).reduce((s, f) => s + Number(f.amount || 0), 0);

  if (!readings.length || km <= 0) {
    return { km: 0, rentalKm: 0, ourKm: 0, fuelInWindow: 0, fuelOutside: totalFuel, perKm: 0, windowStart: null as string | null, windowEnd: null as string | null };
  }

  const first = readings[0];
  const firstIsBaseline = first.opening_odometer === null || first.opening_odometer === undefined || Number(first.daily_km || 0) === 0;
  let windowStart = firstIsBaseline ? first.log_date : params.previousReadingDate || first.log_date;
  if (params.periodStart && windowStart < params.periodStart) windowStart = params.periodStart;
  const windowEnd = readings[readings.length - 1].log_date;

  const fuelInWindow = params.fuel
    .filter((f) => inPeriod(f.date) && f.date >= windowStart && f.date <= windowEnd)
    .reduce((s, f) => s + Number(f.amount || 0), 0);

  const rentalKm = (params.rentalKm || [])
    .filter((r) => r.date >= windowStart && r.date < windowEnd)
    .reduce((s, r) => s + Number(r.km || 0), 0);
  const ourKm = Math.max(0, km - rentalKm);

  return {
    km,
    rentalKm: Math.round(rentalKm * 10) / 10,
    ourKm: Math.round(ourKm * 10) / 10,
    fuelInWindow: Math.round(fuelInWindow * 100) / 100,
    fuelOutside: Math.round((totalFuel - fuelInWindow) * 100) / 100,
    perKm: ourKm > 0 ? Math.round((fuelInWindow / ourKm) * 100) / 100 : 0,
    windowStart,
    windowEnd,
  };
}
