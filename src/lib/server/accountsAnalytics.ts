import { fuelPerKmWindow } from '@/lib/fuelEfficiency';
import { renterPaysFuel, VehicleRental } from '@/lib/rentals/types';
import { normProfile, normVehicle } from '@/lib/server/rowNormalize';
import { createAdminClient } from '@/lib/supabase/admin';
import { getDateISTFromTimestamp, getTodayDateIST } from '@/lib/timezone';
import { fetchAndComputeDriverMonthlyPay } from '@/lib/server/payEngine';

export const PAYROLL_SOURCE_TABLES = new Set([
  'payroll_run_salary',
  'payroll_run_incentive',
  'payroll_run_bonus',
  'payroll_run_reimbursement',
]);

// driver_expenses are included via payEngine/payroll_runs reimbursements so exclude from ledger operatingExpense
export const ACCRUED_PAYROLL_EXPENSE_SOURCES = new Set([
  ...PAYROLL_SOURCE_TABLES,
  'driver_expenses',
]);

export type AccountsReportType =
  | 'monthly_pnl'
  | 'vehicle_pnl'
  | 'driver_pnl'
  | 'salary_register'
  | 'driver_statement'
  | 'expense_by_category'
  | 'cash_flow'
  | 'day_book';

export function round2(n: number): number {
  return parseFloat(Number(n || 0).toFixed(2));
}

export function getMonthDateBounds(month: string): {
  month: string;
  monthStart: string;
  monthEnd: string;
  daysInMonth: number;
  monthLabel: string;
} {
  const clean = /^\d{4}-\d{2}$/.test(month) ? month : getTodayDateIST().slice(0, 7);
  const [yStr, mStr] = clean.split('-');
  const year = Number(yStr);
  const mon = Number(mStr);
  const daysInMonth = new Date(Date.UTC(year, mon, 0)).getUTCDate();
  const monthStart = `${clean}-01`;
  const monthEnd = `${clean}-${String(daysInMonth).padStart(2, '0')}`;
  const monthLabel = new Intl.DateTimeFormat('en-IN', {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, mon - 1, 1)));
  return { month: clean, monthStart, monthEnd, daysInMonth, monthLabel };
}

export function getLastNMonths(endMonth: string, count: number): string[] {
  const [yStr, mStr] = endMonth.split('-');
  const baseYear = Number(yStr);
  const baseMon = Number(mStr) - 1;
  const result: string[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(baseYear, baseMon - i, 1));
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, '0');
    result.push(`${y}-${m}`);
  }
  return result;
}

export function addDaysYYYYMMDD(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split('-').map((x) => parseInt(x, 10));
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().split('T')[0];
}

function enumerateMonthDates(month: string, daysInMonth: number): string[] {
  const list: string[] = [];
  for (let d = 1; d <= daysInMonth; d++) {
    list.push(`${month}-${String(d).padStart(2, '0')}`);
  }
  return list;
}

function isMissingRelation(err: any): boolean {
  return Boolean(err && (err.code === '42P01' || err.code === 'PGRST205'));
}

interface DriverMonthPayrollBreakdown {
  driver_id: string;
  driver_name: string;
  plan_note: string;
  days_worked: number;
  paid_leave_days: number;
  lop_days: number;
  salary_base: number;
  lop_deduction: number;
  salary_net: number;
  incentives: number;
  bonus: number;
  reimbursements: number;
  advances_recovered: number;
  other_deductions: number;
  total_pay_cost: number; // salary_net + incentives + bonus + reimbursements
  net_payable: number;
  paid_amount: number;
  balance_due: number;
  status: 'paid' | 'approved' | 'draft' | 'estimated';
  day_incentives: Map<string, number>;
}

async function computeAllDriversMonthPayroll(params: {
  month: string;
  drivers: Array<{ id: string; full_name: string }>;
  todayIST: string;
}): Promise<DriverMonthPayrollBreakdown[]> {
  const { month, drivers, todayIST } = params;
  if (!drivers.length) return [];

  const admin = createAdminClient();
  const [runsRes, linesRes] = await Promise.all([
    admin.from('payroll_runs').select('*').eq('month', month),
    admin
      .from('payroll_runs')
      .select('id')
      .eq('month', month)
      .then(async (r) => {
        const ids = (r.data || []).map((x: any) => x.id);
        if (!ids.length) return { data: [] };
        return admin.from('payroll_lines').select('*').in('payroll_run_id', ids);
      }),
  ]);

  const runsByDriver = new Map<string, any>();
  for (const r of runsRes.data || []) {
    runsByDriver.set(r.driver_id, r);
  }
  const linesByRun = new Map<string, any[]>();
  for (const l of linesRes.data || []) {
    const arr = linesByRun.get(l.payroll_run_id) || [];
    arr.push(l);
    linesByRun.set(l.payroll_run_id, arr);
  }

  // Always compute payEngine summaries in parallel so we have daily incentive breakdown and fallback estimates
  const summaries = await Promise.all(
    drivers.map((d) =>
      fetchAndComputeDriverMonthlyPay({
        driverId: d.id,
        month,
        viewMode: 'admin',
        todayIST,
      }).catch(() => null)
    )
  );

  return drivers.map((drv, idx) => {
    const run = runsByDriver.get(drv.id);
    const summary = summaries[idx];
    const dayIncMap = new Map<string, number>();
    for (const dayRow of summary?.days || []) {
      if (dayRow.incentive > 0) {
        dayIncMap.set(dayRow.date, round2(dayRow.incentive));
      }
    }

    if (run && (run.status === 'approved' || run.status === 'paid')) {
      const rLines = linesByRun.get(run.id) || [];
      const lopDed = round2(
        rLines
          .filter((l: any) => l.type === 'deduction' && l.category_key === 'lop')
          .reduce((s: number, l: any) => s + Number(l.amount || 0), 0)
      );
      const advRec = round2(
        rLines
          .filter((l: any) => l.type === 'deduction' && l.category_key === 'advance_recovery')
          .reduce((s: number, l: any) => s + Number(l.amount || 0), 0)
      );
      const salaryBase = round2(Number(run.salary || 0));
      const salaryNet = Math.max(0, round2(salaryBase - lopDed));
      const incentives = round2(Number(run.incentives || 0));
      const bonus = round2(Number(run.bonus || 0));
      const reimbursements = round2(Number(run.reimbursements || 0));
      const deductions = round2(Number(run.deductions || 0));
      const otherDed = Math.max(0, round2(deductions - lopDed - advRec));
      const net = round2(Number(run.net || 0));
      const paidAmt = round2(Number(run.paid_amount || 0));

      return {
        driver_id: drv.id,
        driver_name: drv.full_name,
        plan_note: summary?.plan?.notes || 'Custom Pay Plan',
        days_worked: Number(run.days_worked || 0),
        paid_leave_days: Number(run.paid_leave_days || 0),
        lop_days: Number(run.lop_days || 0),
        salary_base: salaryBase,
        lop_deduction: lopDed,
        salary_net: salaryNet,
        incentives,
        bonus,
        reimbursements,
        advances_recovered: advRec,
        other_deductions: otherDed,
        total_pay_cost: round2(salaryNet + incentives + bonus + reimbursements),
        net_payable: net,
        paid_amount: paidAmt,
        balance_due: Math.max(0, round2(net - paidAmt)),
        status: run.status === 'paid' ? 'paid' : 'approved',
        day_incentives: dayIncMap,
      };
    }

    const t = summary?.totals;
    const salaryBase = round2(Number(t?.salary_base ?? 15000));
    const lopDed = round2(Number(t?.lop_deduction ?? 0));
    const salaryNet = round2(Number(t?.salary_earned ?? Math.max(0, salaryBase - lopDed)));
    const incentives = round2(Number(t?.incentives ?? 0));
    const bonus = round2(Number(t?.bonus_amount ?? 0));
    const reimbursements = round2(Number(t?.reimbursements ?? 0));
    const grossPay = round2(salaryNet + incentives + bonus + reimbursements);

    return {
      driver_id: drv.id,
      driver_name: drv.full_name,
      plan_note: summary?.plan?.notes || 'Standard Plan',
      days_worked: Number(t?.days_worked ?? 0),
      paid_leave_days: Number(t?.paid_leave_days ?? 0),
      lop_days: Number(t?.lop_days ?? 0),
      salary_base: salaryBase,
      lop_deduction: lopDed,
      salary_net: salaryNet,
      incentives,
      bonus,
      reimbursements,
      advances_recovered: 0,
      other_deductions: 0,
      total_pay_cost: grossPay,
      net_payable: grossPay,
      paid_amount: 0,
      balance_due: grossPay,
      status: run?.status === 'draft' ? 'draft' : 'estimated',
      day_incentives: dayIncMap,
    };
  });
}

function buildDriverVehicleShares(params: {
  sessions: any[];
  odometerLogs: any[];
  monthStart: string;
  monthEnd: string;
}): Map<string, Map<string, number>> {
  const { sessions, odometerLogs, monthStart, monthEnd } = params;
  // driver_id -> vehicle_id -> count of working days
  const counts = new Map<string, Map<string, number>>();
  const seenDriverVehicleDay = new Set<string>();

  for (const s of sessions) {
    if (!s.driver_id || !s.vehicle_id) continue;
    const dateIST = getDateISTFromTimestamp(s.start_time);
    if (dateIST < monthStart || dateIST > monthEnd) continue;
    const key = `${s.driver_id}|${s.vehicle_id}|${dateIST}`;
    if (seenDriverVehicleDay.has(key)) continue;
    seenDriverVehicleDay.add(key);

    if (!counts.has(s.driver_id)) counts.set(s.driver_id, new Map());
    const vm = counts.get(s.driver_id)!;
    vm.set(s.vehicle_id, (vm.get(s.vehicle_id) || 0) + 1);
  }

  for (const o of odometerLogs) {
    if (!o.driver_id || !o.vehicle_id) continue;
    if (o.log_date < monthStart || o.log_date > monthEnd) continue;
    const key = `${o.driver_id}|${o.vehicle_id}|${o.log_date}`;
    if (seenDriverVehicleDay.has(key)) continue;
    seenDriverVehicleDay.add(key);

    if (!counts.has(o.driver_id)) counts.set(o.driver_id, new Map());
    const vm = counts.get(o.driver_id)!;
    vm.set(o.vehicle_id, (vm.get(o.vehicle_id) || 0) + 1);
  }

  const shares = new Map<string, Map<string, number>>();
  for (const [driverId, vm] of counts.entries()) {
    const total = Array.from(vm.values()).reduce((a, b) => a + b, 0);
    if (total <= 0) continue;
    const sm = new Map<string, number>();
    for (const [vehId, c] of vm.entries()) {
      sm.set(vehId, c / total);
    }
    shares.set(driverId, sm);
  }
  return shares;
}

function getOdometerKm(params: {
  odometerLogs: any[];
  sessions: any[];
  monthStart: string;
  monthEnd: string;
  vehicleId?: string;
  driverId?: string;
}): number {
  const { odometerLogs, sessions, monthStart, monthEnd, vehicleId, driverId } = params;
  const sessionDriverByVehDate = new Map<string, Set<string>>();
  for (const s of sessions) {
    if (!s.vehicle_id || !s.driver_id) continue;
    const d = getDateISTFromTimestamp(s.start_time);
    if (d < monthStart || d > monthEnd) continue;
    const k = `${s.vehicle_id}|${d}`;
    if (!sessionDriverByVehDate.has(k)) sessionDriverByVehDate.set(k, new Set());
    sessionDriverByVehDate.get(k)!.add(s.driver_id);
  }

  let sum = 0;
  for (const o of odometerLogs) {
    if (o.log_date < monthStart || o.log_date > monthEnd) continue;
    if (vehicleId && vehicleId !== 'ALL' && o.vehicle_id !== vehicleId) continue;
    if (driverId && driverId !== 'ALL') {
      const matchDirect = o.driver_id === driverId;
      const matchSession =
        !o.driver_id &&
        sessionDriverByVehDate.get(`${o.vehicle_id}|${o.log_date}`)?.has(driverId);
      if (!matchDirect && !matchSession) continue;
    }
    if (o.opening_odometer !== null && o.opening_odometer !== undefined) {
      const diff = Math.max(0, Number(o.closing_odometer || 0) - Number(o.opening_odometer));
      sum += diff;
    }
  }
  return round2(sum);
}

export async function computeAccountsDashboard(params: {
  month?: string;
  vehicleId?: string;
  driverId?: string;
}) {
  const todayIST = getTodayDateIST();
  const bounds = getMonthDateBounds(params.month || todayIST.slice(0, 7));
  const vehicleId = params.vehicleId && params.vehicleId !== 'ALL' ? params.vehicleId : 'ALL';
  const driverId = params.driverId && params.driverId !== 'ALL' ? params.driverId : 'ALL';

  const last6Months = getLastNMonths(bounds.month, 6);
  const sixMonthStart = `${last6Months[0]}-01`;
  const dueWindowEnd = addDaysYYYYMMDD(todayIST, 15);

  const admin = createAdminClient();
  const [
    catRes,
    accRes,
    allTxnRes,
    profRes,
    vehRes,
    odoRes,
    sessRes,
    advRes,
    allRunsRes,
  ] = await Promise.all([
    admin.from('account_categories').select('*'),
    admin.from('money_accounts').select('*').eq('is_active', true),
    admin
      .from('account_transactions')
      .select('*')
      .order('txn_date', { ascending: true })
      .order('created_at', { ascending: true }),
    admin.from('profiles').select('*'),
    admin.from('vehicles').select('*'),
    admin
      .from('vehicle_odometer_logs')
      .select('id, vehicle_id, driver_id, log_date, opening_odometer, closing_odometer, daily_km')
      .gte('log_date', sixMonthStart)
      .lte('log_date', bounds.monthEnd),
    admin
      .from('duty_sessions')
      .select('id, driver_id, vehicle_id, duty_type, start_time, end_time')
      .gte('start_time', `${sixMonthStart}T00:00:00+05:30`),
    admin.from('driver_advances').select('*'),
    admin.from('payroll_runs').select('*'),
  ]);
  // Night rent km (renter pays fuel): left out of our fuel cost per km
  const rentalsRes = await admin
    .from('vehicle_rentals')
    .select('vehicle_id, rental_date, km, status, rental_type, fuel_paid_by')
    .eq('status', 'approved')
    .gte('rental_date', bounds.monthStart)
    .lte('rental_date', bounds.monthEnd);
  // Only rentals where the renter paid the fuel (night / daily rent); a package runs on our fuel, so its km stay costed
  const monthRentals: Array<{ vehicle_id: string | null; rental_date: string; km: number | null }> =
    !rentalsRes.error && Array.isArray(rentalsRes.data)
      ? (rentalsRes.data as any[]).filter((r) => renterPaysFuel(r as VehicleRental))
      : [];

  if (isMissingRelation(catRes.error) || isMissingRelation(allTxnRes.error)) {
    return {
      tableMissing: true,
      month: bounds.month,
      monthLabel: bounds.monthLabel,
    };
  }

  const categories = catRes.data || [];
  const accounts = accRes.data || [];
  const allTxns = allTxnRes.data || [];
  const drivers = (profRes.data || [])
    .map((p: any) => normProfile(p))
    .filter((p: any) => String(p.role).toUpperCase() === 'DRIVER')
    .sort((a: any, b: any) => a.full_name.localeCompare(b.full_name));
  const vehicles = (vehRes.data || [])
    .map((v: any) => normVehicle(v))
    .sort((a: any, b: any) => String(a.registration_number || '').localeCompare(String(b.registration_number || '')));
  const odoLogs = odoRes.data || [];
  const sessions = sessRes.data || [];
  const advances = advRes.data || [];
  const allPayrollRuns = allRunsRes.data || [];

  const catMap = new Map(categories.map((c: any) => [c.id, c]));
  const vehMap = new Map(vehicles.map((v: any) => [v.id, v]));
  const driverMap = new Map(drivers.map((d: any) => [d.id, d]));

  // Include active drivers plus any inactive driver who has runs, sessions, or transactions in this month
  const driversWithMonthActivity = new Set<string>();
  for (const r of allPayrollRuns) {
    if (r.month === bounds.month && r.driver_id) driversWithMonthActivity.add(r.driver_id);
  }
  for (const s of sessions) {
    if (!s.driver_id) continue;
    const d = getDateISTFromTimestamp(s.start_time);
    if (d >= bounds.monthStart && d <= bounds.monthEnd) driversWithMonthActivity.add(s.driver_id);
  }
  for (const t of allTxns) {
    if (t.status === 'posted' && t.driver_id && t.txn_date >= bounds.monthStart && t.txn_date <= bounds.monthEnd) {
      driversWithMonthActivity.add(t.driver_id);
    }
  }

  const activeDriversForScope =
    driverId === 'ALL'
      ? drivers.filter((d: any) => d.is_active !== false || driversWithMonthActivity.has(d.id))
      : drivers.filter((d: any) => d.id === driverId);

  // Driver vehicle share for selected month (when filtering by vehicleId)
  const driverVehShares = buildDriverVehicleShares({
    sessions,
    odometerLogs: odoLogs,
    monthStart: bounds.monthStart,
    monthEnd: bounds.monthEnd,
  });

  // Selected month payroll breakdown
  const monthPayrolls = await computeAllDriversMonthPayroll({
    month: bounds.month,
    drivers: activeDriversForScope,
    todayIST,
  });

  // Compute scoped payroll totals (scaled by vehicle share if vehicleId filter active)
  let salaryExpense = 0;
  let incentiveExpense = 0;
  let bonusExpense = 0;
  let reimbursementExpense = 0;
  let totalWorkingDays = 0;

  const monthDriverPayrollById = new Map<string, DriverMonthPayrollBreakdown>();
  for (const p of monthPayrolls) {
    monthDriverPayrollById.set(p.driver_id, p);
    const share =
      vehicleId === 'ALL' ? 1 : driverVehShares.get(p.driver_id)?.get(vehicleId) ?? 0;
    salaryExpense = round2(salaryExpense + p.salary_net * share);
    incentiveExpense = round2(incentiveExpense + p.incentives * share);
    bonusExpense = round2(bonusExpense + p.bonus * share);
    reimbursementExpense = round2(reimbursementExpense + p.reimbursements * share);
    totalWorkingDays += Math.round(p.days_worked * share);
  }
  const payrollExpense = round2(
    salaryExpense + incentiveExpense + bonusExpense + reimbursementExpense
  );

  // Filter selected month posted transactions (excluding payroll_run_* rows because payroll is accrued via payroll_runs/payEngine)
  const monthTxns = allTxns.filter((t: any) => {
    if (t.status !== 'posted') return false;
    if (t.txn_date < bounds.monthStart || t.txn_date > bounds.monthEnd) return false;
    if (vehicleId !== 'ALL' && t.vehicle_id !== vehicleId) return false;
    if (driverId !== 'ALL' && t.driver_id !== driverId) return false;
    return true;
  });

  let totalIncome = 0;
  let operatingExpense = 0;
  let fuelExpense = 0;
  const fuelEntries: Array<{ date: string; amount: number }> = [];
  let actualServiceExpense = 0;
  let navyIncome = 0;
  let uberIncome = 0;
  let otherIncome = 0;
  let rentIncome = 0;
  let packageIncome = 0;

  const expenseCatTotals = new Map<
    string,
    { category: string; group: string; operating: number; payroll: number }
  >();

  const addCatExpense = (
    catName: string,
    groupName: string,
    amt: number,
    isPayroll: boolean
  ) => {
    const existing = expenseCatTotals.get(catName) || {
      category: catName,
      group: groupName,
      operating: 0,
      payroll: 0,
    };
    if (isPayroll) existing.payroll = round2(existing.payroll + amt);
    else existing.operating = round2(existing.operating + amt);
    expenseCatTotals.set(catName, existing);
  };

  // Daily buckets
  const monthDates = enumerateMonthDates(bounds.month, bounds.daysInMonth);
  const dailyIncomeMap = new Map<string, number>(monthDates.map((d) => [d, 0]));
  const dailyOpsExpenseMap = new Map<string, number>(monthDates.map((d) => [d, 0]));

  for (const t of monthTxns) {
    const amt = Number(t.amount || 0);
    const cat = t.category_id ? catMap.get(t.category_id) : null;
    const catName = cat?.name || 'Other';
    const catGroup = cat?.group || 'Other';

    if (t.kind === 'income') {
      totalIncome = round2(totalIncome + amt);
      dailyIncomeMap.set(t.txn_date, round2((dailyIncomeMap.get(t.txn_date) || 0) + amt));

      if (catName === 'Navy Duty') {
        navyIncome = round2(navyIncome + amt);
      } else if (catName === 'Uber Earnings' || catName === 'Uber Incentive') {
        uberIncome = round2(uberIncome + amt);
      } else if (catName === 'Vehicle Rent') {
        rentIncome = round2(rentIncome + amt);
      } else if (catName === 'Package Trip') {
        packageIncome = round2(packageIncome + amt);
      } else {
        otherIncome = round2(otherIncome + amt);
      }
    } else if (t.kind === 'expense') {
      if (t.source_table && ACCRUED_PAYROLL_EXPENSE_SOURCES.has(t.source_table)) {
        // Handled cleanly via monthPayrolls so salary/incentive/bonus/reimbursements match the month without double counting
        continue;
      }
      operatingExpense = round2(operatingExpense + amt);
      dailyOpsExpenseMap.set(t.txn_date, round2((dailyOpsExpenseMap.get(t.txn_date) || 0) + amt));

      if (catName === 'CNG' || catName === 'Petrol' || catGroup === 'Fuel') {
        fuelExpense = round2(fuelExpense + amt);
        fuelEntries.push({ date: t.txn_date, amount: amt });
      }
      if (
        catName === 'Service' ||
        catName === 'Repairs' ||
        catName === 'Tyres' ||
        catName === 'Battery' ||
        catGroup === 'Maintenance'
      ) {
        actualServiceExpense = round2(actualServiceExpense + amt);
      }
      addCatExpense(catName, catGroup, amt, false);
    }
  }

  // Merge Payroll into Expense By Category
  if (salaryExpense > 0) addCatExpense('Driver Salary', 'Driver Payroll', salaryExpense, true);
  if (incentiveExpense > 0) addCatExpense('Driver Incentive', 'Driver Payroll', incentiveExpense, true);
  if (bonusExpense > 0) addCatExpense('Driver Bonus', 'Driver Payroll', bonusExpense, true);
  if (reimbursementExpense > 0)
    addCatExpense('Driver Reimbursement', 'Driver Payroll', reimbursementExpense, true);

  const totalExpense = round2(operatingExpense + payrollExpense);
  const netProfit = round2(totalIncome - totalExpense);
  const marginPct = totalIncome > 0 ? round2((netProfit / totalIncome) * 100) : 0;

  const odometerKm = getOdometerKm({
    odometerLogs: odoLogs,
    sessions,
    monthStart: bounds.monthStart,
    monthEnd: bounds.monthEnd,
    vehicleId,
    driverId,
  });

  // Fuel per km: only fuel bought between the first and last odometer reading counts (see lib/fuelEfficiency)
  const periodReadings = (odoLogs as any[]).filter(
    (o) =>
      o.log_date >= bounds.monthStart &&
      o.log_date <= bounds.monthEnd &&
      (vehicleId === 'ALL' || o.vehicle_id === vehicleId)
  );
  const prevReading = (odoLogs as any[])
    .filter((o) => o.log_date < bounds.monthStart && (vehicleId === 'ALL' || o.vehicle_id === vehicleId))
    .sort((a, b) => (a.log_date < b.log_date ? 1 : -1))[0];
  const fuelWindow = fuelPerKmWindow({
    rentalKm: monthRentals
      .filter((r) => Number(r.km || 0) > 0 && (vehicleId === 'ALL' || r.vehicle_id === vehicleId))
      .map((r) => ({ date: r.rental_date, km: Number(r.km || 0) })),
    periodReadings: periodReadings.map((o) => ({
      log_date: o.log_date,
      opening_odometer: o.opening_odometer,
      daily_km:
        o.opening_odometer !== null && o.opening_odometer !== undefined
          ? Math.max(0, Number(o.closing_odometer || 0) - Number(o.opening_odometer))
          : 0,
    })),
    previousReadingDate: prevReading?.log_date || null,
    fuel: fuelEntries,
    periodStart: bounds.monthStart,
    periodEnd: bounds.monthEnd,
  });
  const fuelPerKm = fuelWindow.perKm;
  // Night rent: the renter pays, so renter km carry no cost. Every per-km figure uses OUR km only.
  const rentalKm = fuelWindow.rentalKm;
  const ourKm = round2(Math.max(0, odometerKm - rentalKm));
  const profitPerKm = ourKm > 0 ? round2(netProfit / ourKm) : 0;
  const incomePerKm = ourKm > 0 ? round2(totalIncome / ourKm) : 0;
  const serviceActualPerKm = ourKm > 0 ? round2(actualServiceExpense / ourKm) : 0;
  const driverCostPerWorkingDay =
    totalWorkingDays > 0 ? round2(payrollExpense / totalWorkingDays) : 0;

  // Compute daily driver cost allocation across worked days for realistic daily expense chart + Navy vs Uber day net
  const workedDayDriverType = new Map<string, { driver_id: string; date: string; type: 'NAVY' | 'UBER' }>();
  for (const s of sessions) {
    if (!s.driver_id) continue;
    if (vehicleId !== 'ALL' && s.vehicle_id !== vehicleId) continue;
    if (driverId !== 'ALL' && s.driver_id !== driverId) continue;
    const dIST = getDateISTFromTimestamp(s.start_time);
    if (dIST < bounds.monthStart || dIST > bounds.monthEnd) continue;
    // duty_sessions has no status column: a finished shift is one with an end time
    if (!s.end_time && s.duty_type !== 'NAVY') continue;
    const k = `${s.driver_id}|${dIST}`;
    const prev = workedDayDriverType.get(k);
    if (s.duty_type === 'NAVY' || prev?.type === 'NAVY') {
      workedDayDriverType.set(k, { driver_id: s.driver_id, date: dIST, type: 'NAVY' });
    } else {
      workedDayDriverType.set(k, { driver_id: s.driver_id, date: dIST, type: 'UBER' });
    }
  }
  for (const t of monthTxns) {
    if (t.kind !== 'income' || !t.driver_id) continue;
    const cat = t.category_id ? catMap.get(t.category_id) : null;
    const k = `${t.driver_id}|${t.txn_date}`;
    const prev = workedDayDriverType.get(k);
    if (cat?.name === 'Navy Duty' || prev?.type === 'NAVY') {
      workedDayDriverType.set(k, { driver_id: t.driver_id, date: t.txn_date, type: 'NAVY' });
    } else if (cat?.name === 'Uber Earnings' && !prev) {
      workedDayDriverType.set(k, { driver_id: t.driver_id, date: t.txn_date, type: 'UBER' });
    }
  }

  // Spread each driver's fixed pay (salary + bonus + reimbursements) evenly across their worked days + exact daily incentive
  const dailyPayrollAllocMap = new Map<string, number>(monthDates.map((d) => [d, 0]));
  const dayDriverCostMap = new Map<string, number>(); // driver_id|date -> cost

  for (const p of monthPayrolls) {
    const share =
      vehicleId === 'ALL' ? 1 : driverVehShares.get(p.driver_id)?.get(vehicleId) ?? 0;
    if (share <= 0) continue;
    const driverDates = Array.from(workedDayDriverType.values())
      .filter((x) => x.driver_id === p.driver_id)
      .map((x) => x.date);

    const fixedPay = round2((p.salary_net + p.bonus + p.reimbursements) * share);
    const divisor = driverDates.length > 0 ? driverDates.length : p.days_worked > 0 ? p.days_worked : 1;
    const dailyFixed = round2(fixedPay / divisor);

    for (const dIST of driverDates) {
      const dayInc = round2((p.day_incentives.get(dIST) || 0) * share);
      const dayTotal = round2(dailyFixed + dayInc);
      dayDriverCostMap.set(`${p.driver_id}|${dIST}`, dayTotal);
      dailyPayrollAllocMap.set(dIST, round2((dailyPayrollAllocMap.get(dIST) || 0) + dayTotal));
    }
  }

  // Net per Navy day vs Net per Uber day
  let navyDays = 0;
  let uberDays = 0;
  let navyTotalNet = 0;
  let uberTotalNet = 0;

  const dayIncomeByDriverDate = new Map<string, number>();
  const dayOpsExpByDriverDate = new Map<string, number>();
  for (const t of monthTxns) {
    if (!t.driver_id) continue;
    if (t.kind === 'expense' && t.source_table && PAYROLL_SOURCE_TABLES.has(t.source_table)) continue;
    const k = `${t.driver_id}|${t.txn_date}`;
    const amt = Number(t.amount || 0);
    if (t.kind === 'income') {
      dayIncomeByDriverDate.set(k, round2((dayIncomeByDriverDate.get(k) || 0) + amt));
    } else if (t.kind === 'expense') {
      dayOpsExpByDriverDate.set(k, round2((dayOpsExpByDriverDate.get(k) || 0) + amt));
    }
  }

  for (const entry of workedDayDriverType.values()) {
    const k = `${entry.driver_id}|${entry.date}`;
    const inc = dayIncomeByDriverDate.get(k) || 0;
    const ops = dayOpsExpByDriverDate.get(k) || 0;
    const drvPay = dayDriverCostMap.get(k) || 0;
    const dayNet = round2(inc - ops - drvPay);
    if (entry.type === 'NAVY') {
      navyDays += 1;
      navyTotalNet = round2(navyTotalNet + dayNet);
    } else {
      uberDays += 1;
      uberTotalNet = round2(uberTotalNet + dayNet);
    }
  }

  const netPerNavyDay = navyDays > 0 ? round2(navyTotalNet / navyDays) : 0;
  const netPerUberDay = uberDays > 0 ? round2(uberTotalNet / uberDays) : 0;

  // Daily chart series
  const dailySeries = monthDates.map((d) => {
    const inc = round2(dailyIncomeMap.get(d) || 0);
    const ops = round2(dailyOpsExpenseMap.get(d) || 0);
    const payAlloc = round2(dailyPayrollAllocMap.get(d) || 0);
    const exp = round2(ops + payAlloc);
    return {
      date: d,
      day: d.slice(8, 10),
      income: inc,
      expense: exp,
      opsExpense: ops,
      payrollAlloc: payAlloc,
      net: round2(inc - exp),
    };
  });

  // Expense by category sorted largest first
  const expenseByCategory = Array.from(expenseCatTotals.values())
    .map((x) => {
      const amount = round2(x.operating + x.payroll);
      return {
        category: x.category,
        group: x.group,
        amount,
        operatingAmount: round2(x.operating),
        payrollAmount: round2(x.payroll),
        pct: totalExpense > 0 ? round2((amount / totalExpense) * 100) : 0,
      };
    })
    .filter((x) => x.amount > 0)
    .sort((a, b) => b.amount - a.amount);

  // Money position (live running balances across active accounts)
  const accBalanceMap = new Map<string, number>();
  for (const a of accounts) {
    accBalanceMap.set(a.id, round2(Number(a.opening_balance || 0)));
  }
  for (const t of allTxns) {
    if (t.status !== 'posted') continue;
    const amt = Number(t.amount || 0);
    if (t.to_account_id && accBalanceMap.has(t.to_account_id)) {
      accBalanceMap.set(t.to_account_id, round2((accBalanceMap.get(t.to_account_id) || 0) + amt));
    }
    if (t.from_account_id && accBalanceMap.has(t.from_account_id)) {
      accBalanceMap.set(
        t.from_account_id,
        round2((accBalanceMap.get(t.from_account_id) || 0) - amt)
      );
    }
  }

  let cashInHand = 0;
  let bankBalance = 0;
  let cashWithDrivers = 0;
  let navyPending = 0;
  for (const a of accounts) {
    const bal = accBalanceMap.get(a.id) || 0;
    if (a.type === 'cash') cashInHand = round2(cashInHand + bal);
    else if (a.type === 'bank' || a.type === 'upi') bankBalance = round2(bankBalance + bal);
    else if (a.type === 'driver_cash') {
      if (driverId === 'ALL' || a.driver_id === driverId) {
        cashWithDrivers = round2(cashWithDrivers + bal);
      }
    } else if (a.type === 'navy_receivable') {
      navyPending = round2(navyPending + bal);
    }
  }

  // Advances outstanding
  const advancesOutstanding = round2(
    advances
      .filter(
        (adv: any) =>
          (adv.status === 'open' || adv.status === 'partial') &&
          (driverId === 'ALL' || adv.driver_id === driverId)
      )
      .reduce((s: number, adv: any) => s + Math.max(0, Number(adv.amount || 0) - Number(adv.recovered_amount || 0)), 0)
  );

  // Salary payable: unpaid runs across months + current month estimated accrued unpaid if no run exists
  const currentMonthIST = todayIST.slice(0, 7);
  const runDueDriversCurrentMonth = new Set<string>();
  let runsDue = 0;
  for (const r of allPayrollRuns) {
    if (driverId !== 'ALL' && r.driver_id !== driverId) continue;
    if (r.month === currentMonthIST) runDueDriversCurrentMonth.add(r.driver_id);
    if (r.status !== 'paid') {
      runsDue = round2(runsDue + Math.max(0, Number(r.net || 0) - Number(r.paid_amount || 0)));
    }
  }
  let currentMonthEstPayable = 0;
  const currentMonthPayrolls =
    bounds.month === currentMonthIST
      ? monthPayrolls
      : await computeAllDriversMonthPayroll({
          month: currentMonthIST,
          drivers: activeDriversForScope,
          todayIST,
        });
  for (const p of currentMonthPayrolls) {
    if (!runDueDriversCurrentMonth.has(p.driver_id)) {
      currentMonthEstPayable = round2(currentMonthEstPayable + p.total_pay_cost);
    }
  }
  const salaryPayable = round2(runsDue + currentMonthEstPayable);

  // Bills due in the next 15 days (pending expense transactions in [todayIST, todayIST + 15d], or overdue pending)
  const pendingBills = allTxns
    .filter(
      (t: any) =>
        t.status === 'pending' &&
        t.kind === 'expense' &&
        t.txn_date <= dueWindowEnd &&
        (vehicleId === 'ALL' || t.vehicle_id === vehicleId) &&
        (driverId === 'ALL' || t.driver_id === driverId)
    )
    .map((t: any) => {
      const cat = t.category_id ? catMap.get(t.category_id) : null;
      const veh = t.vehicle_id ? vehMap.get(t.vehicle_id) : null;
      return {
        id: t.id,
        due_date: t.txn_date,
        category: cat?.name || 'Bill',
        amount: round2(Number(t.amount || 0)),
        vehicle_reg: veh?.registration_number || null,
        notes: t.notes || t.bill_ref || null,
        is_overdue: t.txn_date < todayIST,
      };
    });
  const billsDue15Days = round2(pendingBills.reduce((s: number, b: any) => s + b.amount, 0));

  // Last 6 Months Net Profit comparison
  const last6MonthsSeries = await Promise.all(
    last6Months.map(async (m) => {
      const b = getMonthDateBounds(m);
      if (m === bounds.month) {
        return {
          month: m,
          label: b.monthLabel,
          income: totalIncome,
          expense: totalExpense,
          netProfit,
        };
      }

      const mTxns = allTxns.filter((t: any) => {
        if (t.status !== 'posted') return false;
        if (t.txn_date < b.monthStart || t.txn_date > b.monthEnd) return false;
        if (vehicleId !== 'ALL' && t.vehicle_id !== vehicleId) return false;
        if (driverId !== 'ALL' && t.driver_id !== driverId) return false;
        return true;
      });

      const mInc = round2(
        mTxns.filter((t: any) => t.kind === 'income').reduce((s: number, t: any) => s + Number(t.amount || 0), 0)
      );
      const mOpsExp = round2(
        mTxns
          .filter(
            (t: any) =>
              t.kind === 'expense' && (!t.source_table || !ACCRUED_PAYROLL_EXPENSE_SOURCES.has(t.source_table))
          )
          .reduce((s: number, t: any) => s + Number(t.amount || 0), 0)
      );

      // Payroll for historical month: check saved payroll_runs; if month had any operational txns/sessions, also include payEngine
      const mRuns = allPayrollRuns.filter(
        (r: any) => r.month === m && (driverId === 'ALL' || r.driver_id === driverId)
      );
      let mPayroll = 0;
      if (mRuns.length > 0) {
        const mShares =
          vehicleId === 'ALL'
            ? null
            : buildDriverVehicleShares({
                sessions,
                odometerLogs: odoLogs,
                monthStart: b.monthStart,
                monthEnd: b.monthEnd,
              });
        for (const r of mRuns) {
          const s = vehicleId === 'ALL' ? 1 : mShares?.get(r.driver_id)?.get(vehicleId) ?? 0;
          const runPay = round2(
            Number(r.salary || 0) +
              Number(r.incentives || 0) +
              Number(r.bonus || 0) +
              Number(r.reimbursements || 0)
          );
          mPayroll = round2(mPayroll + runPay * s);
        }
      } else if (mInc > 0 || mOpsExp > 0) {
        const mPaySummaries = await computeAllDriversMonthPayroll({
          month: m,
          drivers: activeDriversForScope,
          todayIST,
        });
        const mShares =
          vehicleId === 'ALL'
            ? null
            : buildDriverVehicleShares({
                sessions,
                odometerLogs: odoLogs,
                monthStart: b.monthStart,
                monthEnd: b.monthEnd,
              });
        for (const p of mPaySummaries) {
          const s = vehicleId === 'ALL' ? 1 : mShares?.get(p.driver_id)?.get(vehicleId) ?? 0;
          mPayroll = round2(mPayroll + p.total_pay_cost * s);
        }
      }

      const mExp = round2(mOpsExp + mPayroll);
      return {
        month: m,
        label: b.monthLabel,
        income: mInc,
        expense: mExp,
        netProfit: round2(mInc - mExp),
      };
    })
  );

  const shareTotal = round2(navyIncome + uberIncome + otherIncome + rentIncome + packageIncome);

  return {
    tableMissing: false,
    month: bounds.month,
    monthLabel: bounds.monthLabel,
    daysInMonth: bounds.daysInMonth,
    filters: {
      vehicles: vehicles.map((v: any) => ({
        id: v.id,
        registration_number: v.registration_number,
        model: v.model,
      })),
      drivers: drivers.map((d: any) => ({
        id: d.id,
        full_name: d.full_name,
        username: d.username,
      })),
    },
    topCards: {
      totalIncome,
      totalExpense,
      operatingExpense,
      payrollExpense,
      salaryExpense,
      incentiveExpense,
      bonusExpense,
      reimbursementExpense,
      netProfit,
      marginPct,
      odometerKm: ourKm,
      rentalKm,
      totalOdometerKm: odometerKm,
      profitPerKm,
    },
    moneyPosition: {
      cashInHand,
      bankBalance,
      cashWithDrivers,
      navyPending,
      salaryPayable,
      salaryPayableBreakdown: {
        runsDue,
        currentMonthEst: currentMonthEstPayable,
      },
      advancesOutstanding,
      billsDue15Days,
      billsDueCount: pendingBills.length,
      billsDueList: pendingBills.slice(0, 8),
    },
    perUnit: {
      incomePerKm,
      fuelPerKm,
      fuelExpense,
      fuelMeasured: fuelWindow.fuelInWindow,
      fuelOutsideReadings: fuelWindow.fuelOutside,
      serviceReservePerKm: 0.275, // ₹5,500 / 20,000 km
      serviceActualPerKm,
      actualServiceExpense,
      workingDays: totalWorkingDays,
      driverCostPerWorkingDay,
      navyDays,
      netPerNavyDay,
      navyTotalNet,
      uberDays,
      netPerUberDay,
      uberTotalNet,
    },
    charts: {
      dailySeries,
      expenseByCategory,
      last6Months: last6MonthsSeries,
      incomeShare: {
        navy: navyIncome,
        uber: uberIncome,
        other: otherIncome,
        rent: rentIncome,
        package: packageIncome,
        total: shareTotal,
        navyPct: shareTotal > 0 ? round2((navyIncome / shareTotal) * 100) : 0,
        uberPct: shareTotal > 0 ? round2((uberIncome / shareTotal) * 100) : 0,
        otherPct: shareTotal > 0 ? round2((otherIncome / shareTotal) * 100) : 0,
        rentPct: shareTotal > 0 ? round2((rentIncome / shareTotal) * 100) : 0,
        packagePct: shareTotal > 0 ? round2((packageIncome / shareTotal) * 100) : 0,
      },
    },
    contextHelpers: {
      driverCount: driverMap.size,
      vehicleCount: vehMap.size,
    },
  };
}

export async function computeAccountsReport(params: {
  reportType: AccountsReportType;
  month?: string;
  startDate?: string;
  endDate?: string;
  vehicleId?: string;
  driverId?: string;
}) {
  const todayIST = getTodayDateIST();
  const bounds = getMonthDateBounds(params.month || todayIST.slice(0, 7));
  const startDate =
    params.startDate && /^\d{4}-\d{2}-\d{2}$/.test(params.startDate)
      ? params.startDate
      : bounds.monthStart;
  const endDate =
    params.endDate && /^\d{4}-\d{2}-\d{2}$/.test(params.endDate)
      ? params.endDate
      : bounds.monthEnd;
  const vehicleId = params.vehicleId && params.vehicleId !== 'ALL' ? params.vehicleId : 'ALL';
  const driverId = params.driverId && params.driverId !== 'ALL' ? params.driverId : 'ALL';

  const admin = createAdminClient();
  const [catRes, accRes, txnRes, profRes, vehRes, odoRes, sessRes, advRes] = await Promise.all([
    admin.from('account_categories').select('*'),
    admin.from('money_accounts').select('*').eq('is_active', true).order('type').order('name'),
    admin
      .from('account_transactions')
      .select('*')
      .order('txn_date', { ascending: true })
      .order('created_at', { ascending: true }),
    admin.from('profiles').select('*'),
    admin.from('vehicles').select('*'),
    admin
      .from('vehicle_odometer_logs')
      .select('id, vehicle_id, driver_id, log_date, opening_odometer, closing_odometer, daily_km')
      .gte('log_date', startDate)
      .lte('log_date', endDate),
    admin
      .from('duty_sessions')
      .select('id, driver_id, vehicle_id, duty_type, start_time, end_time')
      .gte('start_time', `${startDate}T00:00:00+05:30`),
    admin.from('driver_advances').select('*').order('advance_date', { ascending: true }),
  ]);

  if (isMissingRelation(catRes.error) || isMissingRelation(txnRes.error)) {
    return { tableMissing: true, reportType: params.reportType };
  }

  const categories = catRes.data || [];
  const accounts = accRes.data || [];
  const allTxns = txnRes.data || [];
  const drivers = (profRes.data || [])
    .map((p: any) => normProfile(p))
    .filter((p: any) => String(p.role).toUpperCase() === 'DRIVER')
    .sort((a: any, b: any) => a.full_name.localeCompare(b.full_name));
  const vehicles = (vehRes.data || [])
    .map((v: any) => normVehicle(v))
    .sort((a: any, b: any) => String(a.registration_number || '').localeCompare(String(b.registration_number || '')));
  const odoLogs = odoRes.data || [];
  const sessions = sessRes.data || [];
  const advances = advRes.data || [];

  const catMap = new Map(categories.map((c: any) => [c.id, c]));
  const accMap = new Map(accounts.map((a: any) => [a.id, a]));
  const vehMap = new Map(vehicles.map((v: any) => [v.id, v]));
  const profMap = new Map(drivers.map((d: any) => [d.id, d]));

  const activeDrivers = drivers.filter((d: any) => d.is_active !== false);

  if (params.reportType === 'monthly_pnl') {
    const dash = await computeAccountsDashboard({
      month: bounds.month,
      vehicleId,
      driverId,
    });
    if ((dash as any).tableMissing) return { tableMissing: true, reportType: 'monthly_pnl' };

    // Build category rows (income + expense)
    const periodTxns = allTxns.filter(
      (t: any) =>
        t.status === 'posted' &&
        t.txn_date >= bounds.monthStart &&
        t.txn_date <= bounds.monthEnd &&
        (vehicleId === 'ALL' || t.vehicle_id === vehicleId) &&
        (driverId === 'ALL' || t.driver_id === driverId)
    );

    const incomeCats = new Map<string, { group: string; category: string; amount: number; count: number }>();
    for (const t of periodTxns) {
      if (t.kind !== 'income') continue;
      const cat = catMap.get(t.category_id);
      const name = cat?.name || 'Other Income';
      const cur = incomeCats.get(name) || { group: cat?.group || 'Income', category: name, amount: 0, count: 0 };
      cur.amount = round2(cur.amount + Number(t.amount || 0));
      cur.count += 1;
      incomeCats.set(name, cur);
    }

    const rows = [
      ...Array.from(incomeCats.values()).map((r) => ({
        section: 'Income',
        group: r.group,
        category: r.category,
        amount: r.amount,
        share_pct:
          (dash as any).topCards.totalIncome > 0
            ? round2((r.amount / (dash as any).topCards.totalIncome) * 100)
            : 0,
      })),
      ...(dash as any).charts.expenseByCategory.map((e: any) => ({
        section: 'Expense',
        group: e.group,
        category: e.category,
        amount: e.amount,
        share_pct: e.pct,
      })),
    ];

    return {
      tableMissing: false,
      reportType: 'monthly_pnl',
      title: `Monthly Profit & Loss — ${bounds.monthLabel}`,
      periodLabel: `${bounds.monthStart} to ${bounds.monthEnd}`,
      summary: (dash as any).topCards,
      rows,
      trend: (dash as any).charts.last6Months,
    };
  }

  if (params.reportType === 'vehicle_pnl') {
    const driverPayrolls = await computeAllDriversMonthPayroll({
      month: bounds.month,
      drivers: activeDrivers,
      todayIST,
    });
    const driverVehShares = buildDriverVehicleShares({
      sessions,
      odometerLogs: odoLogs,
      monthStart: bounds.monthStart,
      monthEnd: bounds.monthEnd,
    });

    const periodTxns = allTxns.filter(
      (t: any) =>
        t.status === 'posted' &&
        t.txn_date >= bounds.monthStart &&
        t.txn_date <= bounds.monthEnd
    );

    const rows: any[] = [];
    const vehicleIdsWithUnassigned = [...vehicles.map((v: any) => v.id), 'UNASSIGNED'];

    for (const vid of vehicleIdsWithUnassigned) {
      const vObj = vid === 'UNASSIGNED' ? null : vehMap.get(vid);
      const vTxns = periodTxns.filter((t: any) =>
        vid === 'UNASSIGNED' ? !t.vehicle_id : t.vehicle_id === vid
      );

      let navyInc = 0;
      let uberInc = 0;
      let otherInc = 0;
      let fuelExp = 0;
      let serviceExp = 0;
      let otherExp = 0;

      for (const t of vTxns) {
        const amt = Number(t.amount || 0);
        const cat = catMap.get(t.category_id);
        const cName = cat?.name || '';
        const cGroup = cat?.group || '';
        if (t.kind === 'income') {
          if (cName === 'Navy Duty') navyInc = round2(navyInc + amt);
          else if (cName === 'Uber Earnings' || cName === 'Uber Incentive')
            uberInc = round2(uberInc + amt);
          else otherInc = round2(otherInc + amt);
        } else if (t.kind === 'expense') {
          if (t.source_table && ACCRUED_PAYROLL_EXPENSE_SOURCES.has(t.source_table)) continue;
          if (cName === 'CNG' || cName === 'Petrol' || cGroup === 'Fuel') {
            fuelExp = round2(fuelExp + amt);
          } else if (cGroup === 'Maintenance') {
            serviceExp = round2(serviceExp + amt);
          } else {
            otherExp = round2(otherExp + amt);
          }
        }
      }

      let allocDriverPay = 0;
      if (vid !== 'UNASSIGNED') {
        for (const p of driverPayrolls) {
          const share = driverVehShares.get(p.driver_id)?.get(vid) ?? 0;
          allocDriverPay = round2(allocDriverPay + p.total_pay_cost * share);
        }
      } else {
        // Any driver payroll not tied to any vehicle shift
        for (const p of driverPayrolls) {
          const shares = driverVehShares.get(p.driver_id);
          if (!shares || shares.size === 0) {
            allocDriverPay = round2(allocDriverPay + p.total_pay_cost);
          }
        }
      }

      const totalInc = round2(navyInc + uberInc + otherInc);
      const totalExp = round2(fuelExp + serviceExp + otherExp + allocDriverPay);
      const odoKm =
        vid === 'UNASSIGNED'
          ? 0
          : getOdometerKm({
              odometerLogs: odoLogs,
              sessions,
              monthStart: bounds.monthStart,
              monthEnd: bounds.monthEnd,
              vehicleId: vid,
            });

      if (vid === 'UNASSIGNED' && totalInc === 0 && totalExp === 0) continue;

      const net = round2(totalInc - totalExp);
      rows.push({
        vehicle_id: vid,
        vehicle_reg: vObj ? vObj.registration_number : 'Fleet / Unassigned',
        model: vObj ? vObj.model || '-' : '-',
        odometer_km: odoKm,
        navy_income: navyInc,
        uber_income: uberInc,
        other_income: otherInc,
        total_income: totalInc,
        fuel_expense: fuelExp,
        service_expense: serviceExp,
        other_expense: otherExp,
        allocated_driver_pay: allocDriverPay,
        total_expense: totalExp,
        net_profit: net,
        margin_pct: totalInc > 0 ? round2((net / totalInc) * 100) : 0,
        profit_per_km: odoKm > 0 ? round2(net / odoKm) : 0,
      });
    }

    const totInc = round2(rows.reduce((s, r) => s + r.total_income, 0));
    const totExp = round2(rows.reduce((s, r) => s + r.total_expense, 0));
    const totNet = round2(totInc - totExp);
    const totKm = round2(rows.reduce((s, r) => s + r.odometer_km, 0));

    return {
      tableMissing: false,
      reportType: 'vehicle_pnl',
      title: `Vehicle Profit & Loss — ${bounds.monthLabel}`,
      periodLabel: `${bounds.monthStart} to ${bounds.monthEnd}`,
      rows,
      totals: {
        odometer_km: totKm,
        total_income: totInc,
        total_expense: totExp,
        net_profit: totNet,
        margin_pct: totInc > 0 ? round2((totNet / totInc) * 100) : 0,
      },
    };
  }

  if (params.reportType === 'driver_pnl') {
    const scopedDrivers = driverId === 'ALL' ? activeDrivers : activeDrivers.filter((d: any) => d.id === driverId);
    const driverPayrolls = await computeAllDriversMonthPayroll({
      month: bounds.month,
      drivers: scopedDrivers,
      todayIST,
    });

    const periodTxns = allTxns.filter(
      (t: any) =>
        t.status === 'posted' &&
        t.txn_date >= bounds.monthStart &&
        t.txn_date <= bounds.monthEnd &&
        (vehicleId === 'ALL' || t.vehicle_id === vehicleId)
    );

    const rows = driverPayrolls.map((p) => {
      const dTxns = periodTxns.filter((t: any) => t.driver_id === p.driver_id);
      let navyRev = 0;
      let uberRev = 0;
      let otherRev = 0;
      let fuelOnShifts = 0;
      let otherShiftExp = 0;

      for (const t of dTxns) {
        const amt = Number(t.amount || 0);
        const cat = catMap.get(t.category_id);
        const cName = cat?.name || '';
        const cGroup = cat?.group || '';
        if (t.kind === 'income') {
          if (cName === 'Navy Duty') navyRev = round2(navyRev + amt);
          else if (cName === 'Uber Earnings' || cName === 'Uber Incentive')
            uberRev = round2(uberRev + amt);
          else otherRev = round2(otherRev + amt);
        } else if (t.kind === 'expense') {
          if (t.source_table && ACCRUED_PAYROLL_EXPENSE_SOURCES.has(t.source_table)) continue;
          if (cName === 'CNG' || cName === 'Petrol' || cGroup === 'Fuel') {
            fuelOnShifts = round2(fuelOnShifts + amt);
          } else {
            otherShiftExp = round2(otherShiftExp + amt);
          }
        }
      }

      const revenueBroughtIn = round2(navyRev + uberRev + otherRev);
      const totalShiftCost = round2(p.total_pay_cost + fuelOnShifts + otherShiftExp);
      const netContribution = round2(revenueBroughtIn - totalShiftCost);
      const odoKm = getOdometerKm({
        odometerLogs: odoLogs,
        sessions,
        monthStart: bounds.monthStart,
        monthEnd: bounds.monthEnd,
        vehicleId,
        driverId: p.driver_id,
      });

      return {
        driver_id: p.driver_id,
        driver_name: p.driver_name,
        days_worked: p.days_worked,
        odometer_km: odoKm,
        navy_revenue: navyRev,
        uber_revenue: uberRev,
        other_revenue: otherRev,
        total_revenue: revenueBroughtIn,
        fuel_cost: fuelOnShifts,
        other_shift_cost: otherShiftExp,
        salary_net: p.salary_net,
        incentives: p.incentives,
        bonus: p.bonus,
        reimbursements: p.reimbursements,
        total_driver_pay: p.total_pay_cost,
        total_cost: totalShiftCost,
        net_contribution: netContribution,
        margin_pct: revenueBroughtIn > 0 ? round2((netContribution / revenueBroughtIn) * 100) : 0,
      };
    });

    const totRev = round2(rows.reduce((s, r) => s + r.total_revenue, 0));
    const totPay = round2(rows.reduce((s, r) => s + r.total_driver_pay, 0));
    const totFuel = round2(rows.reduce((s, r) => s + r.fuel_cost, 0));
    const totCost = round2(rows.reduce((s, r) => s + r.total_cost, 0));
    const totNet = round2(totRev - totCost);

    return {
      tableMissing: false,
      reportType: 'driver_pnl',
      title: `Driver Profit & Loss — ${bounds.monthLabel}`,
      periodLabel: `${bounds.monthStart} to ${bounds.monthEnd}`,
      rows,
      totals: {
        total_revenue: totRev,
        total_driver_pay: totPay,
        fuel_cost: totFuel,
        total_cost: totCost,
        net_contribution: totNet,
      },
    };
  }

  if (params.reportType === 'salary_register') {
    const scopedDrivers = driverId === 'ALL' ? activeDrivers : activeDrivers.filter((d: any) => d.id === driverId);
    const driverPayrolls = await computeAllDriversMonthPayroll({
      month: bounds.month,
      drivers: scopedDrivers,
      todayIST,
    });

    const totals = {
      salary_net: round2(driverPayrolls.reduce((s, r) => s + r.salary_net, 0)),
      incentives: round2(driverPayrolls.reduce((s, r) => s + r.incentives, 0)),
      bonus: round2(driverPayrolls.reduce((s, r) => s + r.bonus, 0)),
      reimbursements: round2(driverPayrolls.reduce((s, r) => s + r.reimbursements, 0)),
      advances_recovered: round2(driverPayrolls.reduce((s, r) => s + r.advances_recovered, 0)),
      net_payable: round2(driverPayrolls.reduce((s, r) => s + r.net_payable, 0)),
      paid_amount: round2(driverPayrolls.reduce((s, r) => s + r.paid_amount, 0)),
      balance_due: round2(driverPayrolls.reduce((s, r) => s + r.balance_due, 0)),
    };

    return {
      tableMissing: false,
      reportType: 'salary_register',
      title: `Salary Register — ${bounds.monthLabel}`,
      periodLabel: `${bounds.monthStart} to ${bounds.monthEnd}`,
      rows: driverPayrolls.map(({ day_incentives: _omit, ...rest }) => rest),
      totals,
    };
  }

  if (params.reportType === 'driver_statement') {
    const targetDriverId =
      driverId !== 'ALL' ? driverId : activeDrivers[0]?.id || drivers[0]?.id || '';
    const targetDriver = profMap.get(targetDriverId);

    if (!targetDriverId) {
      return {
        tableMissing: false,
        reportType: 'driver_statement',
        title: `Driver Statement — ${bounds.monthLabel}`,
        periodLabel: `${bounds.monthStart} to ${bounds.monthEnd}`,
        rows: [],
        totals: { earned: 0, paid: 0, advances: 0, rider_cash_balance: 0 },
      };
    }

    const [payrollArr] = await Promise.all([
      computeAllDriversMonthPayroll({
        month: bounds.month,
        drivers: [{ id: targetDriverId, full_name: targetDriver?.full_name || 'Driver' }],
        todayIST,
      }),
    ]);
    const payRow = payrollArr[0];

    const driverCashAcc = accounts.find(
      (a: any) => a.type === 'driver_cash' && a.driver_id === targetDriverId
    );
    const drvAdv = advances.filter(
      (a: any) =>
        a.driver_id === targetDriverId &&
        a.status !== 'void' &&
        (a.given_date || a.advance_date) >= startDate &&
        (a.given_date || a.advance_date) <= endDate
    );

    const drvTxns = allTxns.filter(
      (t: any) =>
        t.status === 'posted' &&
        t.txn_date >= startDate &&
        t.txn_date <= endDate &&
        (t.driver_id === targetDriverId ||
          (driverCashAcc &&
            (t.from_account_id === driverCashAcc.id || t.to_account_id === driverCashAcc.id)))
    );

    const entries: Array<{
      date: string;
      entry_type: string;
      description: string;
      credit_driver: number;
      debit_driver: number;
      reference: string;
    }> = [];

    for (const a of drvAdv) {
      entries.push({
        date: a.given_date || a.advance_date,
        entry_type: 'Advance Given',
        description: a.reason || a.note || `Salary advance (${a.method || 'Cash'})`,
        credit_driver: 0,
        debit_driver: round2(Number(a.amount || 0)),
        reference: a.method || 'Advance',
      });
    }

    for (const t of drvTxns) {
      if (t.source_table === 'driver_advances') continue; // Already shown above
      const amt = round2(Number(t.amount || 0));
      const cat = catMap.get(t.category_id);

      if (t.source_table === 'uber_earnings_cash') {
        entries.push({
          date: t.txn_date,
          entry_type: 'Rider Cash Held',
          description: t.notes || 'Cash collected from Uber riders',
          credit_driver: 0,
          debit_driver: amt,
          reference: t.payment_method || 'Uber Cash',
        });
      } else if (
        t.kind === 'transfer' &&
        driverCashAcc &&
        t.from_account_id === driverCashAcc.id
      ) {
        const toName = accMap.get(t.to_account_id)?.name || 'Company Account';
        entries.push({
          date: t.txn_date,
          entry_type: 'Cash Handover',
          description: `Handed over to ${toName}${t.notes ? ` · ${t.notes}` : ''}`,
          credit_driver: amt,
          debit_driver: 0,
          reference: t.reference_no || 'Transfer',
        });
      } else if (t.source_table === 'driver_expenses') {
        entries.push({
          date: t.txn_date,
          entry_type: 'Reimbursement',
          description: `${cat?.name || 'Expense'}${t.notes ? ` · ${t.notes}` : ''}`,
          credit_driver: amt,
          debit_driver: 0,
          reference: t.bill_ref || 'Approved Exp',
        });
      }
    }

    // Always show the month's pay earned (Salary + Incentives + Bonus) without double-crediting next-month payouts or reimbursements
    if (payRow && round2(payRow.salary_net + payRow.incentives + payRow.bonus) > 0) {
      entries.push({
        date: bounds.monthEnd,
        entry_type: `Monthly Pay (${payRow.status.toUpperCase()})`,
        description: `Salary ₹${payRow.salary_net} + Incentives ₹${payRow.incentives} + Bonus ₹${payRow.bonus}`,
        credit_driver: round2(payRow.salary_net + payRow.incentives + payRow.bonus),
        debit_driver: 0,
        reference: payRow.status === 'paid' ? `${bounds.month} (Paid)` : bounds.month,
      });
    }

    entries.sort((a, b) => (a.date > b.date ? 1 : a.date < b.date ? -1 : 0));

    let runningNet = 0;
    const rows = entries.map((e) => {
      runningNet = round2(runningNet + e.credit_driver - e.debit_driver);
      return { ...e, running_balance: runningNet };
    });

    const openAdvances = round2(
      advances
        .filter((a: any) => a.driver_id === targetDriverId && (a.status === 'open' || a.status === 'partial'))
        .reduce((s: number, a: any) => s + Math.max(0, Number(a.amount || 0) - Number(a.recovered_amount || 0)), 0)
    );

    let driverCashHeld = 0;
    if (driverCashAcc) {
      driverCashHeld = round2(Number(driverCashAcc.opening_balance || 0));
      for (const t of allTxns) {
        if (t.status !== 'posted') continue;
        const amt = Number(t.amount || 0);
        if (t.to_account_id === driverCashAcc.id) driverCashHeld = round2(driverCashHeld + amt);
        if (t.from_account_id === driverCashAcc.id) driverCashHeld = round2(driverCashHeld - amt);
      }
    }

    return {
      tableMissing: false,
      reportType: 'driver_statement',
      title: `Driver Statement — ${targetDriver?.full_name || 'Driver'} (${bounds.monthLabel})`,
      periodLabel: `${startDate} to ${endDate}`,
      driverName: targetDriver?.full_name || 'Driver',
      rows,
      totals: {
        credits_to_driver: round2(rows.reduce((s, r) => s + r.credit_driver, 0)),
        debits_from_driver: round2(rows.reduce((s, r) => s + r.debit_driver, 0)),
        net_statement_balance: runningNet,
        open_advances: openAdvances,
        rider_cash_held: driverCashHeld,
      },
    };
  }

  if (params.reportType === 'expense_by_category') {
    const dash = await computeAccountsDashboard({
      month: bounds.month,
      vehicleId,
      driverId,
    });
    if ((dash as any).tableMissing) return { tableMissing: true, reportType: 'expense_by_category' };

    return {
      tableMissing: false,
      reportType: 'expense_by_category',
      title: `Expense by Category — ${bounds.monthLabel}`,
      periodLabel: `${bounds.monthStart} to ${bounds.monthEnd}`,
      rows: (dash as any).charts.expenseByCategory,
      totals: {
        total_expense: (dash as any).topCards.totalExpense,
        operating_expense: (dash as any).topCards.operatingExpense,
        payroll_expense: (dash as any).topCards.payrollExpense,
      },
    };
  }

  if (params.reportType === 'cash_flow') {
    // Opening balance before startDate + period inflows/outflows + closing balance per money account
    const accStats = new Map<
      string,
      {
        account_id: string;
        account_name: string;
        account_type: string;
        opening_balance: number;
        inflows: number;
        outflows: number;
        net_change: number;
        closing_balance: number;
      }
    >();

    for (const a of accounts) {
      accStats.set(a.id, {
        account_id: a.id,
        account_name: a.name,
        account_type: a.type,
        opening_balance: round2(Number(a.opening_balance || 0)),
        inflows: 0,
        outflows: 0,
        net_change: 0,
        closing_balance: round2(Number(a.opening_balance || 0)),
      });
    }

    for (const t of allTxns) {
      if (t.status !== 'posted') continue;
      if (vehicleId !== 'ALL' && t.vehicle_id !== vehicleId) continue;
      if (driverId !== 'ALL' && t.driver_id !== driverId) continue;
      const amt = Number(t.amount || 0);

      if (t.txn_date < startDate) {
        if (t.to_account_id && accStats.has(t.to_account_id)) {
          const s = accStats.get(t.to_account_id)!;
          s.opening_balance = round2(s.opening_balance + amt);
          s.closing_balance = round2(s.closing_balance + amt);
        }
        if (t.from_account_id && accStats.has(t.from_account_id)) {
          const s = accStats.get(t.from_account_id)!;
          s.opening_balance = round2(s.opening_balance - amt);
          s.closing_balance = round2(s.closing_balance - amt);
        }
      } else if (t.txn_date <= endDate) {
        if (t.to_account_id && accStats.has(t.to_account_id)) {
          const s = accStats.get(t.to_account_id)!;
          s.inflows = round2(s.inflows + amt);
          s.net_change = round2(s.net_change + amt);
          s.closing_balance = round2(s.closing_balance + amt);
        }
        if (t.from_account_id && accStats.has(t.from_account_id)) {
          const s = accStats.get(t.from_account_id)!;
          s.outflows = round2(s.outflows + amt);
          s.net_change = round2(s.net_change - amt);
          s.closing_balance = round2(s.closing_balance - amt);
        }
      }
    }

    const rows = Array.from(accStats.values());
    return {
      tableMissing: false,
      reportType: 'cash_flow',
      title: `Cash Flow Statement — ${startDate} to ${endDate}`,
      periodLabel: `${startDate} to ${endDate}`,
      rows,
      totals: {
        opening_balance: round2(rows.reduce((s, r) => s + r.opening_balance, 0)),
        inflows: round2(rows.reduce((s, r) => s + r.inflows, 0)),
        outflows: round2(rows.reduce((s, r) => s + r.outflows, 0)),
        net_change: round2(rows.reduce((s, r) => s + r.net_change, 0)),
        closing_balance: round2(rows.reduce((s, r) => s + r.closing_balance, 0)),
      },
    };
  }

  // Default: day_book
  const periodTxns = allTxns
    .filter(
      (t: any) =>
        t.status === 'posted' &&
        t.txn_date >= startDate &&
        t.txn_date <= endDate &&
        (vehicleId === 'ALL' || t.vehicle_id === vehicleId) &&
        (driverId === 'ALL' || t.driver_id === driverId)
    )
    .map((t: any) => {
      const cat = catMap.get(t.category_id);
      const fromAcc = t.from_account_id ? accMap.get(t.from_account_id)?.name : null;
      const toAcc = t.to_account_id ? accMap.get(t.to_account_id)?.name : null;
      const veh = t.vehicle_id ? vehMap.get(t.vehicle_id)?.registration_number : null;
      const drv = t.driver_id ? profMap.get(t.driver_id)?.full_name : null;
      const amt = round2(Number(t.amount || 0));

      return {
        id: t.id,
        txn_date: t.txn_date,
        kind: t.kind,
        category: cat?.name || (t.kind === 'transfer' ? 'Transfer' : 'Adjustment'),
        account_flow:
          t.kind === 'transfer'
            ? `${fromAcc || '?'} -> ${toAcc || '?'}`
            : t.kind === 'income'
            ? `-> ${toAcc || 'Unassigned'}`
            : `${fromAcc || 'Unassigned'} ->`,
        vehicle_reg: veh || '-',
        driver_name: drv || '-',
        payment_method: t.payment_method || '-',
        bill_ref: t.bill_ref || t.reference_no || '-',
        inflow: t.kind === 'income' || t.kind === 'transfer' ? amt : 0,
        outflow: t.kind === 'expense' || t.kind === 'transfer' ? amt : 0,
        amount: amt,
        notes: t.notes || '',
      };
    });

  const totIncome = round2(
    periodTxns.filter((r) => r.kind === 'income').reduce((s, r) => s + r.amount, 0)
  );
  const totExpense = round2(
    periodTxns.filter((r) => r.kind === 'expense').reduce((s, r) => s + r.amount, 0)
  );
  const totTransfer = round2(
    periodTxns.filter((r) => r.kind === 'transfer').reduce((s, r) => s + r.amount, 0)
  );

  return {
    tableMissing: false,
    reportType: 'day_book',
    title: `Day Book — ${startDate} to ${endDate}`,
    periodLabel: `${startDate} to ${endDate}`,
    rows: periodTxns,
    totals: {
      count: periodTxns.length,
      income: totIncome,
      expense: totExpense,
      transfers: totTransfer,
      net: round2(totIncome - totExpense),
    },
  };
}
