/** Night rent: the company rents a vehicle to another driver. All of it is company income. */
export interface VehicleRental {
  id: string;
  vehicle_id: string | null;
  rental_date: string; // YYYY-MM-DD, the date the rental starts
  renter_name: string | null;
  renter_phone: string | null;
  amount: number;
  start_odometer: number | null;
  end_odometer: number | null;
  km: number | null; // renter's km: counted for distance/service, NOT in our fuel cost per km
  payment_method: string | null;
  notes: string | null;
  status: 'approved' | 'pending' | 'void';
  entered_by_role?: string | null;
  created_at?: string;
}

export const RENT_LABEL = 'Night rent';

/** Fetch approved rentals for a date range (admin only). Returns [] if the table is not set up yet. */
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

export function sumRentals(rows: VehicleRental[]) {
  let amount = 0;
  let km = 0;
  for (const r of rows) {
    if (r.status !== 'approved') continue;
    amount += Number(r.amount || 0);
    km += Number(r.km || 0);
  }
  return { amount: Math.round(amount * 100) / 100, km: Math.round(km * 10) / 10, count: rows.filter((r) => r.status === 'approved').length };
}
