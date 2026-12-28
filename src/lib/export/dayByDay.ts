import { DetailedReportItem } from '@/types';

/** One shared layout for the Day-by-day export (CSV, Excel and PDF all use it). */
export const DAY_BY_DAY_HEADERS = [
  'Date',
  'Driver',
  'Vehicle',
  'Type',
  'Km',
  'Income (Rs)',
  'Fuel (Rs)',
  'Margin before driver pay (Rs)',
  'Notes',
];

const typeLabel = (item: DetailedReportItem): string => {
  if (item.company_name === 'Package') return 'Package trip (company income)';
  if (item.company_name === 'Daily rent') return 'Daily rent (company income)';
  if (item.company_name === 'Night rent' || String(item.id || '').startsWith('rent-')) return 'Night rent (company income)';
  if (item.duty_type === 'NAVY' || item.company_name === 'Navy Contract') return 'Navy';
  if (item.company_name === 'Fuel Log (Direct)' || String(item.id || '').startsWith('fuel-')) return 'Fuel';
  if (item.company_name === 'Uber Daily KM') return 'Uber daily km';
  if (item.duty_type === 'UBER' || item.uber_category || /uber/i.test(item.company_name || '')) return 'Uber';
  return 'Old trip';
};

export function buildDayByDayExport(items: DetailedReportItem[]) {
  const rows = items.map((item) => {
    const isRent = item.company_name === 'Uber Rent' || item.uber_category === 'UBER_RENT';
    const income = isRent ? 0 : Number(item.earnings || 0);
    const fuel = Number(item.fuel_amount || 0);
    return {
      date: item.trip_date,
      driver: item.driver_name || '',
      vehicle: item.vehicle_reg || '',
      type: typeLabel(item),
      km: Number(item.total_km || 0),
      income,
      fuel,
      margin: income - fuel,
      notes: (item.notes || '').replace(/\s+/g, ' ').trim(),
    };
  });
  const totals = rows.reduce(
    (acc, r) => ({ km: acc.km + r.km, income: acc.income + r.income, fuel: acc.fuel + r.fuel, margin: acc.margin + r.margin }),
    { km: 0, income: 0, fuel: 0, margin: 0 }
  );
  return { rows, totals };
}
