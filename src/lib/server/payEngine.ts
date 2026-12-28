import { createAdminClient } from '@/lib/supabase/admin';
import {
  enumerateDatesInclusive,
  getDateISTFromTimestamp,
  getTodayDateIST,
} from '@/lib/timezone';
export { enumerateDatesInclusive };
import { rentalDays, VehicleRental } from '@/lib/rentals/types';

export interface UberDaySlab {
  from: number;
  to: number | null;
  pct: number;
}

export interface NavyEveningRules {
  below_min: number;
  mid_to: number;
  mid_pct: number;
  high_from: number;
  high_first_cap: number;
  high_first_pct: number;
  high_mid_to: number;
  high_mid_pct: number;
  high_above_pct: number;
}

export interface DriverPayPlan {
  id: string;
  driver_id: string;
  effective_from: string;
  monthly_salary: number;
  paid_leaves: number;
  lop_per_day: number;
  carry_over_leave: boolean;
  monthly_reg_limit: number;
  uber_day_slabs: UberDaySlab[];
  navy_evening_rules: NavyEveningRules;
  monthly_bonus: number;
  notes?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface DriverAdvance {
  id: string;
  driver_id: string;
  advance_date: string;
  amount: number;
  note?: string | null;
  created_by?: string | null;
  created_at?: string;
}

/**
 * PACKAGE  – the driver drove a trip package (company income): a worked day, no Uber/Navy incentive
 * OFF_PAID – the driver's car was rented out by the day: he is off but paid (not LOP, no leave used)
 */
export type PayDayType = 'NAVY' | 'UBER' | 'PACKAGE' | 'OFF_PAID' | 'PAID_LEAVE' | 'LOP' | 'TODAY';

export interface MonthlyPayDayRow {
  date: string;
  day_type: PayDayType;
  uber_earnings: number;
  incentive: number;
  has_uber_entry?: boolean;
  is_regularised?: boolean;
  has_override?: boolean;
  override_reason?: string | null;
  has_approved_leave?: boolean;
}

export interface MonthlyPayTotals {
  days_worked: number;
  working_days_target: number;
  paid_leave_days: number;
  lop_days: number;
  leave_days: number;
  package_days?: number;
  off_paid_days?: number; // car rented out: off, paid
  paid_leaves_allowed: number;
  paid_leaves_remaining: number;
  lop_per_day: number;
  lop_deduction: number;
  salary_base: number;
  salary_earned: number;
  incentives: number;
  earned_so_far: number;
  daily_average: number;
  projected_month_total: number;
  payroll_approved: boolean;
  bonus_status: 'ELIGIBLE' | 'FORFEITED';
  bonus_amount: number;
  reimbursements: number;
  advances: number;
  total: number;
}

export interface SlabMarker {
  at: number;
  pct: number;
}

export interface TodayEarningsInsight {
  date: string;
  day_type: 'NAVY' | 'UBER';
  is_on_shift: boolean;
  uber_earnings: number;
  incentive: number;
  current_pct: number;
  next_threshold: number | null;
  next_pct: number | null;
  amount_to_next: number;
  markers: SlabMarker[];
  max_marker: number;
}

export interface DriverPayInsights {
  best_day: {
    date: string;
    day_type: PayDayType;
    uber_earnings: number;
    incentive: number;
  } | null;
  logging_streak: number;
}

export interface DriverMonthlyPaySummary {
  driver_id: string;
  month: string;
  view_mode: 'admin' | 'driver_mtd';
  days_in_month: number;
  evaluated_days: number;
  plan: DriverPayPlan;
  days: MonthlyPayDayRow[];
  totals: MonthlyPayTotals;
  today: TodayEarningsInsight;
  insights: DriverPayInsights;
}

export const DEFAULT_UBER_DAY_SLABS: UberDaySlab[] = [
  { from: 2000, to: 2500, pct: 20 },
  { from: 2500, to: 3000, pct: 30 },
  { from: 3000, to: null, pct: 40 },
];

export const DEFAULT_NAVY_EVENING_RULES: NavyEveningRules = {
  below_min: 500,
  mid_to: 1000,
  mid_pct: 20,
  high_from: 1000,
  high_first_cap: 1250,
  high_first_pct: 25,
  high_mid_to: 1500,
  high_mid_pct: 40,
  high_above_pct: 50,
};

export function buildDefaultPayPlan(driverId: string, effectiveFrom = '2026-12-01'): DriverPayPlan {
  return {
    id: `default-${driverId}`,
    driver_id: driverId,
    effective_from: effectiveFrom,
    monthly_salary: 15000,
    paid_leaves: 3,
    lop_per_day: 500,
    carry_over_leave: false,
    monthly_reg_limit: 5,
    uber_day_slabs: DEFAULT_UBER_DAY_SLABS.map((s) => ({ ...s })),
    navy_evening_rules: { ...DEFAULT_NAVY_EVENING_RULES },
    monthly_bonus: 1000,
    notes: 'Default standard fleet pay plan',
  };
}

function round2(n: number): number {
  return parseFloat(n.toFixed(2));
}

/**
 * Pure Uber day incentive calculation (% only on the part inside each slab).
 */
export function computeUberDayIncentive(
  uberEarnings: number,
  slabs: UberDaySlab[] = DEFAULT_UBER_DAY_SLABS
): number {
  const amt = Number(uberEarnings || 0);
  if (!Number.isFinite(amt) || amt <= 0) return 0;

  let total = 0;
  for (const slab of slabs) {
    const fromVal = Number(slab.from ?? 0);
    const toVal = slab.to === null || slab.to === undefined ? null : Number(slab.to);
    const pct = Number(slab.pct ?? 0);
    if (amt > fromVal && pct > 0) {
      const slice = toVal === null ? amt - fromVal : Math.max(0, Math.min(amt, toVal) - fromVal);
      total += slice * (pct / 100);
    }
  }
  return round2(total);
}

/**
 * Navy evening Uber incentive rules:
 * - below 500 -> 0
 * - 500 to <1000 -> 20% of total
 * - 1000+ -> 25% of first 1250 + 40% of 1250-1500 + 50% above 1500
 */
export function computeNavyEveningIncentive(
  eveningUberEarnings: number,
  rules: NavyEveningRules = DEFAULT_NAVY_EVENING_RULES
): number {
  const amt = Number(eveningUberEarnings || 0);
  if (!Number.isFinite(amt) || amt < rules.below_min) return 0;

  if (amt < rules.high_from) {
    return round2(amt * (rules.mid_pct / 100));
  }

  const firstPart = Math.min(amt, rules.high_first_cap) * (rules.high_first_pct / 100);
  const midPart =
    Math.max(0, Math.min(amt, rules.high_mid_to) - rules.high_first_cap) *
    (rules.high_mid_pct / 100);
  const abovePart = Math.max(0, amt - rules.high_mid_to) * (rules.high_above_pct / 100);

  return round2(firstPart + midPart + abovePart);
}

/**
 * Computes today's slab markers, current active percentage, and next slab milestone.
 */
export function computeTodaySlabProgress(params: {
  isNavy: boolean;
  uberEarnings: number;
  slabs?: UberDaySlab[];
  navyRules?: NavyEveningRules;
}): {
  current_pct: number;
  next_threshold: number | null;
  next_pct: number | null;
  amount_to_next: number;
  markers: SlabMarker[];
  max_marker: number;
} {
  const amt = Math.max(0, Number(params.uberEarnings || 0));
  if (params.isNavy) {
    const r = params.navyRules || DEFAULT_NAVY_EVENING_RULES;
    const markers: SlabMarker[] = [
      { at: r.below_min, pct: r.mid_pct },
      { at: r.high_from, pct: r.high_first_pct },
      { at: r.high_first_cap, pct: r.high_mid_pct },
      { at: r.high_mid_to, pct: r.high_above_pct },
    ];
    let currentPct = 0;
    for (const m of markers) {
      if (amt >= m.at) currentPct = m.pct;
    }
    const nextMarker = markers.find((m) => amt < m.at) || null;
    return {
      current_pct: currentPct,
      next_threshold: nextMarker ? nextMarker.at : null,
      next_pct: nextMarker ? nextMarker.pct : null,
      amount_to_next: nextMarker ? round2(Math.max(0, nextMarker.at - amt)) : 0,
      markers,
      max_marker: r.high_mid_to,
    };
  }

  const slabs =
    Array.isArray(params.slabs) && params.slabs.length > 0
      ? [...params.slabs].sort((a, b) => Number(a.from) - Number(b.from))
      : DEFAULT_UBER_DAY_SLABS;
  const markers: SlabMarker[] = slabs.map((s) => ({
    at: Number(s.from),
    pct: Number(s.pct),
  }));
  let currentPct = 0;
  for (const m of markers) {
    if (amt >= m.at) currentPct = m.pct;
  }
  const nextMarker = markers.find((m) => amt < m.at) || null;
  const maxMarker = markers.length > 0 ? markers[markers.length - 1].at : 3000;
  return {
    current_pct: currentPct,
    next_threshold: nextMarker ? nextMarker.at : null,
    next_pct: nextMarker ? nextMarker.pct : null,
    amount_to_next: nextMarker ? round2(Math.max(0, nextMarker.at - amt)) : 0,
    markers,
    max_marker: maxMarker,
  };
}

export interface RawPayDutySession {
  id: string;
  driver_id: string;
  duty_type?: string | null;
  start_time: string;
  end_time?: string | null;
  source?: string | null;
}

export interface RawPayUberEarning {
  id: string;
  driver_id: string;
  duty_session_id?: string | null;
  earnings_date?: string | null;
  amount: number;
  category?: string | null;
  source?: string | null;
  created_at?: string | null;
}

export interface RawPayExpense {
  id: string;
  driver_id: string;
  expense_date: string;
  amount: number;
  status: string;
}

export interface RawPayAdvance {
  id: string;
  driver_id: string;
  advance_date: string;
  amount: number;
}

export interface RawPayLeaveRequest {
  id: string;
  driver_id: string;
  from_date: string;
  to_date: string;
  status: string;
}

export interface RawPayDayLeaveOverride {
  driver_id: string;
  leave_date: string;
  leave_type: 'paid' | 'lop';
  reason?: string | null;
}

export interface RawPayRegularisationRequest {
  id: string;
  driver_id: string;
  work_date: string;
  duty_type: 'navy' | 'uber';
  uber_earnings?: number | null;
  status: string;
}

/**
 * Pure server-side monthly pay & incentive calculator using shift START date in Asia/Kolkata.
 */
export function calculateMonthlyPayFromRows(params: {
  driverId: string;
  month: string; // YYYY-MM
  plan: DriverPayPlan;
  dutySessions: RawPayDutySession[];
  uberEarnings: RawPayUberEarning[];
  approvedExpenses: RawPayExpense[];
  advances: RawPayAdvance[];
  leaveRequests?: RawPayLeaveRequest[];
  dayLeaveOverrides?: RawPayDayLeaveOverride[];
  approvedRegularisations?: RawPayRegularisationRequest[];
  viewMode?: 'admin' | 'driver_mtd';
  payrollApproved?: boolean;
  todayIST?: string;
  /** Date the driver joined (YYYY-MM-DD, IST). Days before it are not counted at all: no LOP, no salary. */
  joinDateIST?: string | null;
  /** Last working day of a driver who left. Days after it are not counted at all: no LOP, no salary. */
  lastWorkingDayIST?: string | null;
  /** Days this driver drove a trip package (worked days). */
  packageDates?: string[];
  /** Days this driver's car was rented out by the day (off, paid). */
  carRentedDates?: string[];
}): DriverMonthlyPaySummary {
  const {
    driverId,
    month,
    plan,
    dutySessions,
    uberEarnings,
    approvedExpenses,
    advances,
    leaveRequests = [],
    dayLeaveOverrides = [],
    approvedRegularisations = [],
    viewMode = 'admin',
    payrollApproved = false,
  } = params;

  if (!/^\d{4}-\d{2}$/.test(month)) {
    throw new Error('Invalid month format (expected YYYY-MM)');
  }

  const [yearStr, monStr] = month.split('-');
  const year = Number(yearStr);
  const mon = Number(monStr);
  const daysInMonth = new Date(Date.UTC(year, mon, 0)).getUTCDate();
  const monthStart = `${month}-01`;
  const monthEnd = `${month}-${String(daysInMonth).padStart(2, '0')}`;
  const todayIST = params.todayIST || getTodayDateIST();

  const isCurrentMonth = todayIST >= monthStart && todayIST <= monthEnd;
  let evaluatedDays = daysInMonth;
  if (todayIST < monthStart) {
    evaluatedDays = 0;
  } else if (isCurrentMonth) {
    evaluatedDays = Number(todayIST.slice(8, 10));
  }

  // A driver who joins mid-month is paid only from the day he joined, and earlier days are never LOP.
  const joinDate = params.joinDateIST && /^\d{4}-\d{2}-\d{2}$/.test(params.joinDateIST) ? params.joinDateIST : null;
  const daysBeforeJoin = !joinDate || joinDate <= monthStart ? 0 : joinDate > monthEnd ? daysInMonth : Number(joinDate.slice(8, 10)) - 1;
  // A driver who left is paid only up to his last working day; later days are not counted.
  const lastDay =
    params.lastWorkingDayIST && /^\d{4}-\d{2}-\d{2}$/.test(params.lastWorkingDayIST) ? params.lastWorkingDayIST : null;
  const lastCountedDayNum = !lastDay || lastDay >= monthEnd ? daysInMonth : lastDay < monthStart ? 0 : Number(lastDay.slice(8, 10));
  const employedDaysInMonth = Math.max(0, lastCountedDayNum - daysBeforeJoin);
  const evaluatedEmployedDays = Math.max(0, Math.min(evaluatedDays, lastCountedDayNum) - daysBeforeJoin);

  // Index closed duty sessions by shift START date in Asia/Kolkata
  const sessionDateById = new Map<string, string>();
  const navyDates = new Set<string>();
  const uberSessionDates = new Set<string>();
  const regularisedDates = new Set<string>();
  let todayActiveType: 'NAVY' | 'UBER' | null = null;

  for (const s of dutySessions) {
    if (!s || s.driver_id !== driverId || !s.start_time) continue;
    const startIstDate = getDateISTFromTimestamp(s.start_time);
    sessionDateById.set(s.id, startIstDate);

    // Explicitly unclosed sessions (end_time === null) do not count as closed worked shifts,
    // but track today's active shift so the Today card shows "On shift" and active day type
    if (s.end_time === null) {
      if (startIstDate === todayIST) {
        todayActiveType = (s.duty_type || 'NAVY') === 'NAVY' ? 'NAVY' : 'UBER';
      }
      continue;
    }
    if (startIstDate < monthStart || startIstDate > monthEnd) continue;

    if ((s.duty_type || 'NAVY') === 'NAVY') {
      navyDates.add(startIstDate);
    } else if (s.duty_type === 'UBER') {
      uberSessionDates.add(startIstDate);
    }
    if (s.source === 'regularised') {
      regularisedDates.add(startIstDate);
    }
  }

  // Also include approved regularisations in case session record has not been synced/created yet in tests
  const regUberBonusByDate = new Map<string, number>();
  for (const reg of approvedRegularisations) {
    if (!reg || reg.driver_id !== driverId || reg.status !== 'approved') continue;
    if (reg.work_date < monthStart || reg.work_date > monthEnd) continue;
    regularisedDates.add(reg.work_date);
    if (reg.duty_type === 'navy') {
      navyDates.add(reg.work_date);
    } else {
      uberSessionDates.add(reg.work_date);
    }
    if (Number(reg.uber_earnings || 0) > 0) {
      regUberBonusByDate.set(reg.work_date, Number(reg.uber_earnings || 0));
    }
  }

  // Deduplicate Uber earnings by row id and anchor to shift START date IST
  const dedupUberById = new Map<string, { date: string; amount: number; regularised: boolean; noTripsToday: boolean }>();
  for (const u of uberEarnings) {
    if (!u || !u.id || u.driver_id !== driverId) continue;
    if ((u.category || 'UBER_EARNINGS') !== 'UBER_EARNINGS') continue;

    const linkedStartDate = u.duty_session_id ? sessionDateById.get(u.duty_session_id) : undefined;
    const istDate =
      linkedStartDate ||
      u.earnings_date ||
      (u.created_at ? getDateISTFromTimestamp(u.created_at) : '');

    if (!istDate || istDate < monthStart || istDate > monthEnd) continue;
    if (u.source === 'regularised') {
      regularisedDates.add(istDate);
    }
    dedupUberById.set(u.id, {
      date: istDate,
      amount: Number(u.amount || 0),
      regularised: u.source === 'regularised',
      noTripsToday: Boolean((u as any).no_trips_today),
    });
  }

  const uberByDate = new Map<string, number>();
  const uberEntryDates = new Set<string>();
  for (const row of dedupUberById.values()) {
    uberByDate.set(row.date, round2((uberByDate.get(row.date) || 0) + row.amount));
    if (row.amount > 0 || row.noTripsToday) {
      uberEntryDates.add(row.date);
    }
  }
  for (const [dateKey, regAmt] of regUberBonusByDate.entries()) {
    if ((uberByDate.get(dateKey) || 0) <= 0 && regAmt > 0) {
      uberByDate.set(dateKey, round2(regAmt));
    }
  }

  // Index approved leave dates and admin day overrides for this month
  const approvedLeaveDates = new Set<string>();
  for (const lr of leaveRequests) {
    if (!lr || lr.driver_id !== driverId || lr.status !== 'approved') continue;
    for (const dStr of enumerateDatesInclusive(lr.from_date, lr.to_date)) {
      if (dStr >= monthStart && dStr <= monthEnd) {
        approvedLeaveDates.add(dStr);
      }
    }
  }

  const overrideByDate = new Map<string, RawPayDayLeaveOverride>();
  for (const ov of dayLeaveOverrides) {
    if (!ov || ov.driver_id !== driverId) continue;
    if (ov.leave_date >= monthStart && ov.leave_date <= monthEnd) {
      overrideByDate.set(ov.leave_date, ov);
    }
  }

  const paidLeavesAllowed = Math.max(0, Math.round(Number(plan.paid_leaves ?? 3)));
  const monthlySalary = Math.max(0, Number(plan.monthly_salary ?? 15000));
  const lopPerDay = Math.max(0, Number(plan.lop_per_day ?? 500));
  const monthlyBonus = Math.max(0, Number(plan.monthly_bonus ?? 1000));

  const days: MonthlyPayDayRow[] = [];
  let daysWorked = 0;
  let paidLeaveDays = 0;
  let lopDays = 0;
  let packageDays = 0;
  let offPaidDays = 0;
  let totalIncentives = 0;
  const packageDateSet = new Set(params.packageDates || []);
  const carRentedDateSet = new Set(params.carRentedDates || []);

  for (let d = daysBeforeJoin + 1; d <= Math.min(evaluatedDays, lastCountedDayNum); d++) {
    const dateStr = `${month}-${String(d).padStart(2, '0')}`;
    const hasNavy = navyDates.has(dateStr);
    const hasUberSess = uberSessionDates.has(dateStr);
    const uberAmt = round2(uberByDate.get(dateStr) || 0);
    const isReg = regularisedDates.has(dateStr);
    const override = overrideByDate.get(dateStr);
    const hasApprovedLeave = approvedLeaveDates.has(dateStr);

    let dayType: PayDayType;
    if (hasNavy) {
      dayType = 'NAVY';
      daysWorked += 1;
    } else if (hasUberSess || uberAmt > 0) {
      dayType = 'UBER';
      daysWorked += 1;
    } else if (packageDateSet.has(dateStr)) {
      dayType = 'PACKAGE';
      daysWorked += 1;
      packageDays += 1;
    } else if (carRentedDateSet.has(dateStr) && !override) {
      dayType = 'OFF_PAID';
      offPaidDays += 1;
    } else if (dateStr === todayIST && !override && !hasApprovedLeave) {
      dayType = 'TODAY';
    } else if (override?.leave_type === 'paid') {
      dayType = 'PAID_LEAVE';
      paidLeaveDays += 1;
    } else if (override?.leave_type === 'lop') {
      dayType = 'LOP';
      lopDays += 1;
    } else if (hasApprovedLeave && paidLeaveDays < paidLeavesAllowed) {
      dayType = 'PAID_LEAVE';
      paidLeaveDays += 1;
    } else {
      // Past day with no closed shift, no approved leave (or beyond paid quota), no regularisation -> LOP
      dayType = 'LOP';
      lopDays += 1;
    }

    let incentive = 0;
    if (dayType === 'NAVY') {
      incentive = computeNavyEveningIncentive(uberAmt, plan.navy_evening_rules);
    } else if (dayType === 'UBER') {
      incentive = computeUberDayIncentive(uberAmt, plan.uber_day_slabs);
    }

    totalIncentives = round2(totalIncentives + incentive);

    days.push({
      date: dateStr,
      day_type: dayType,
      uber_earnings: uberAmt,
      incentive,
      has_uber_entry: uberEntryDates.has(dateStr) || regUberBonusByDate.has(dateStr),
      is_regularised: isReg,
      has_override: Boolean(override),
      override_reason: override?.reason || null,
      has_approved_leave: hasApprovedLeave,
    });
  }

  const lopDeduction = round2(lopDays * lopPerDay);

  // Driver MTD view: monthly_salary / days_in_month * days_passed - LOP so far
  // Admin / completed-month view: monthly_salary - (lop_days * lop_per_day)
  // Salary for the days he was employed this month (full month for a driver who joined earlier)
  const monthSalaryForEmployment = round2((monthlySalary / daysInMonth) * employedDaysInMonth);
  const salaryBase =
    viewMode === 'driver_mtd' && isCurrentMonth
      ? round2((monthlySalary / daysInMonth) * evaluatedEmployedDays)
      : monthSalaryForEmployment;

  const salaryEarned = Math.max(0, round2(salaryBase - lopDeduction));

  // Monthly bonus (₹1,000): only condition is zero LOP days in the month
  const bonusEligible = evaluatedEmployedDays > 0 && lopDays === 0;
  const bonusAmount = bonusEligible ? round2(monthlyBonus) : 0;

  const reimbursements = round2(
    approvedExpenses
      .filter(
        (e) =>
          e.driver_id === driverId &&
          e.status === 'APPROVED' &&
          e.expense_date >= monthStart &&
          e.expense_date <= monthEnd
      )
      .reduce((sum, e) => sum + Number(e.amount || 0), 0)
  );

  const totalAdvances = round2(
    advances
      .filter(
        (a) =>
          a.driver_id === driverId &&
          a.advance_date >= monthStart &&
          a.advance_date <= monthEnd
      )
      .reduce((sum, a) => sum + Number(a.amount || 0), 0)
  );

  const total = round2(
    salaryEarned + totalIncentives + bonusAmount + reimbursements - totalAdvances
  );

  // Big Month Hero Total: basic pay earned + incentives (+ bonus once month payroll is approved)
  const workingDaysTarget = Math.max(1, daysInMonth - paidLeavesAllowed);
  const earnedSoFar = round2(salaryEarned + totalIncentives + (payrollApproved ? bonusAmount : 0));
  const remainingWorkingDays = Math.max(0, workingDaysTarget - daysWorked);
  const dailyAverage = daysWorked > 0 ? round2(earnedSoFar / daysWorked) : 0;
  // Month-end estimate, by the pay rules: full salary minus the LOP already cut, plus incentives so far,
  // plus the average incentive per worked day for each day still left this month (if he works them all),
  // plus the bonus only if it is still possible (no LOP yet).
  // (The old formula spread salary over worked days only, which over-counted pay after LOP days.)
  const daysLeftInMonth = isCurrentMonth ? Math.max(0, lastCountedDayNum - evaluatedDays) : 0;
  const avgIncentivePerWorkedDay = daysWorked > 0 ? totalIncentives / daysWorked : 0;
  const projectedMonthTotal = round2(
    Math.max(0, monthSalaryForEmployment - lopDeduction) +
      totalIncentives +
      avgIncentivePerWorkedDay * daysLeftInMonth +
      (lopDays === 0 ? monthlyBonus : 0)
  );
  void remainingWorkingDays;

  // Today live insight
  const todayHasClosedNavy = navyDates.has(todayIST);
  const todayIsNavy = todayHasClosedNavy || todayActiveType === 'NAVY';
  const todayUberAmt = round2(uberByDate.get(todayIST) || 0);
  const todayIncentive = todayIsNavy
    ? computeNavyEveningIncentive(todayUberAmt, plan.navy_evening_rules)
    : computeUberDayIncentive(todayUberAmt, plan.uber_day_slabs);
  const slabProgress = computeTodaySlabProgress({
    isNavy: todayIsNavy,
    uberEarnings: todayUberAmt,
    slabs: plan.uber_day_slabs,
    navyRules: plan.navy_evening_rules,
  });

  // Best Day & Logging Streak
  const workedDaysList = days.filter((d) => d.day_type === 'NAVY' || d.day_type === 'UBER');
  let bestDay: DriverPayInsights['best_day'] = null;
  for (const wd of workedDaysList) {
    if (
      !bestDay ||
      wd.uber_earnings > bestDay.uber_earnings ||
      (wd.uber_earnings === bestDay.uber_earnings && wd.incentive > bestDay.incentive)
    ) {
      bestDay = {
        date: wd.date,
        day_type: wd.day_type,
        uber_earnings: wd.uber_earnings,
        incentive: wd.incentive,
      };
    }
  }

  let loggingStreak = 0;
  for (let i = days.length - 1; i >= 0; i--) {
    const row = days[i];
    if (row.day_type === 'TODAY') continue;
    if (row.day_type === 'NAVY' || row.day_type === 'UBER') {
      loggingStreak += 1;
    } else {
      break;
    }
  }

  return {
    driver_id: driverId,
    month,
    view_mode: viewMode,
    days_in_month: daysInMonth,
    evaluated_days: evaluatedDays,
    plan,
    days,
    totals: {
      days_worked: daysWorked,
      working_days_target: workingDaysTarget,
      paid_leave_days: paidLeaveDays,
      lop_days: lopDays,
      leave_days: paidLeaveDays + lopDays,
      package_days: packageDays,
      off_paid_days: offPaidDays,
      paid_leaves_allowed: paidLeavesAllowed,
      paid_leaves_remaining: Math.max(0, paidLeavesAllowed - paidLeaveDays),
      lop_per_day: lopPerDay,
      lop_deduction: lopDeduction,
      salary_base: salaryBase,
      salary_earned: salaryEarned,
      incentives: totalIncentives,
      earned_so_far: earnedSoFar,
      daily_average: dailyAverage,
      projected_month_total: projectedMonthTotal,
      payroll_approved: payrollApproved,
      bonus_status: bonusEligible ? 'ELIGIBLE' : 'FORFEITED',
      bonus_amount: bonusAmount,
      reimbursements,
      advances: totalAdvances,
      total,
    },
    today: {
      date: todayIST,
      day_type: todayIsNavy ? 'NAVY' : 'UBER',
      is_on_shift: todayActiveType !== null,
      uber_earnings: todayUberAmt,
      incentive: todayIncentive,
      ...slabProgress,
    },
    insights: {
      best_day: bestDay,
      logging_streak: loggingStreak,
    },
  };
}

/**
 * Computes how many paid days vs LOP days are currently committed in `month` for approved leaves,
 * used to warn drivers before submitting new leave applications.
 */
export function computePaidLeavesUsedInMonth(params: {
  month: string;
  paidLeavesAllowed: number;
  approvedLeaveRequests: RawPayLeaveRequest[];
  dayLeaveOverrides?: RawPayDayLeaveOverride[];
  includePendingRequests?: RawPayLeaveRequest[];
}): {
  approvedPaidDates: Set<string>;
  approvedLopDates: Set<string>;
  remainingPaidLeaves: number;
} {
  const { month, paidLeavesAllowed, approvedLeaveRequests, dayLeaveOverrides = [] } = params;
  const [yStr, mStr] = month.split('-');
  const daysInMonth = new Date(Date.UTC(Number(yStr), Number(mStr), 0)).getUTCDate();
  const monthStart = `${month}-01`;
  const monthEnd = `${month}-${String(daysInMonth).padStart(2, '0')}`;

  const overrideMap = new Map<string, 'paid' | 'lop'>();
  for (const ov of dayLeaveOverrides) {
    if (ov.leave_date >= monthStart && ov.leave_date <= monthEnd) {
      overrideMap.set(ov.leave_date, ov.leave_type);
    }
  }

  const uniqueApprovedDates = new Set<string>();
  for (const req of approvedLeaveRequests) {
    if (req.status !== 'approved') continue;
    for (const d of enumerateDatesInclusive(req.from_date, req.to_date)) {
      if (d >= monthStart && d <= monthEnd) {
        uniqueApprovedDates.add(d);
      }
    }
  }

  // Overrides can explicitly designate extra paid/lop dates
  for (const [d, typ] of overrideMap.entries()) {
    if (typ === 'paid') uniqueApprovedDates.add(d);
  }

  const sortedDates = Array.from(uniqueApprovedDates).sort();
  const approvedPaidDates = new Set<string>();
  const approvedLopDates = new Set<string>();

  for (const d of sortedDates) {
    const ov = overrideMap.get(d);
    if (ov === 'paid') {
      approvedPaidDates.add(d);
    } else if (ov === 'lop') {
      approvedLopDates.add(d);
    } else if (approvedPaidDates.size < paidLeavesAllowed) {
      approvedPaidDates.add(d);
    } else {
      approvedLopDates.add(d);
    }
  }

  return {
    approvedPaidDates,
    approvedLopDates,
    remainingPaidLeaves: Math.max(0, paidLeavesAllowed - approvedPaidDates.size),
  };
}

/**
 * Fetches all data on the Next.js server using Admin client and computes pay.
 */
export async function fetchAndComputeDriverMonthlyPay(params: {
  driverId: string;
  month: string;
  viewMode?: 'admin' | 'driver_mtd';
  todayIST?: string;
}): Promise<DriverMonthlyPaySummary> {
  const { driverId, month, viewMode = 'admin', todayIST } = params;
  const adminClient = createAdminClient();
  const [yearStr, monStr] = month.split('-');
  const daysInMonth = new Date(Date.UTC(Number(yearStr), Number(monStr), 0)).getUTCDate();
  const monthStart = `${month}-01`;
  const monthEnd = `${month}-${String(daysInMonth).padStart(2, '0')}`;

  const [
    plansRes,
    sessionsRes,
    uberRes,
    tripsRes,
    expRes,
    advRes,
    leaveRes,
    overrideRes,
    regRes,
    payrollMonthRes,
    payrollRunRes,
  ] = await Promise.all([
    adminClient
      .from('driver_pay_plans')
      .select('*')
      .eq('driver_id', driverId)
      .lte('effective_from', monthEnd)
      .order('effective_from', { ascending: false })
      .limit(1),
    adminClient
      .from('duty_sessions')
      .select('id, driver_id, duty_type, start_time, end_time, source')
      .eq('driver_id', driverId),
    adminClient
      .from('uber_earnings')
      .select('id, driver_id, duty_session_id, earnings_date, amount, no_trips_today, category, source, created_at')
      .eq('driver_id', driverId),
    adminClient
      .from('trips')
      .select('id, driver_id, trip_date, notes, source, created_at')
      .eq('driver_id', driverId)
      .gte('trip_date', monthStart)
      .lte('trip_date', monthEnd),
    adminClient
      .from('driver_expenses')
      .select('id, driver_id, expense_date, amount, status')
      .eq('driver_id', driverId)
      .eq('status', 'APPROVED')
      .gte('expense_date', monthStart)
      .lte('expense_date', monthEnd),
    adminClient
      .from('driver_advances')
      .select('id, driver_id, advance_date, amount, status')
      .eq('driver_id', driverId)
      .gte('advance_date', monthStart)
      .lte('advance_date', monthEnd),
    adminClient
      .from('leave_requests')
      .select('id, driver_id, from_date, to_date, status')
      .eq('driver_id', driverId)
      .eq('status', 'approved')
      .lte('from_date', monthEnd)
      .gte('to_date', monthStart),
    adminClient
      .from('day_leave_overrides')
      .select('driver_id, leave_date, leave_type, reason')
      .eq('driver_id', driverId)
      .gte('leave_date', monthStart)
      .lte('leave_date', monthEnd),
    adminClient
      .from('regularisation_requests')
      .select('id, driver_id, work_date, duty_type, uber_earnings, status')
      .eq('driver_id', driverId)
      .eq('status', 'approved')
      .gte('work_date', monthStart)
      .lte('work_date', monthEnd),
    adminClient
      .from('payroll_month_settings')
      .select('status')
      .eq('month', month)
      .maybeSingle(),
    adminClient
      .from('payroll_runs')
      .select('status')
      .eq('driver_id', driverId)
      .eq('month', month)
      .maybeSingle(),
  ]);

  const rawPlan = !plansRes.error && Array.isArray(plansRes.data) ? plansRes.data[0] : null;
  const plan: DriverPayPlan = rawPlan
    ? {
        id: rawPlan.id,
        driver_id: rawPlan.driver_id,
        effective_from: rawPlan.effective_from,
        monthly_salary: Number(rawPlan.monthly_salary ?? 15000),
        paid_leaves: Number(rawPlan.paid_leaves ?? 3),
        lop_per_day: Number(rawPlan.lop_per_day ?? rawPlan.extra_leave_deduction ?? 500),
        carry_over_leave: Boolean(rawPlan.carry_over_leave ?? false),
        monthly_reg_limit: Number(rawPlan.monthly_reg_limit ?? 5),
        uber_day_slabs: Array.isArray(rawPlan.uber_day_slabs)
          ? rawPlan.uber_day_slabs
          : DEFAULT_UBER_DAY_SLABS,
        navy_evening_rules:
          rawPlan.navy_evening_rules && typeof rawPlan.navy_evening_rules === 'object'
            ? rawPlan.navy_evening_rules
            : DEFAULT_NAVY_EVENING_RULES,
        monthly_bonus: Number(rawPlan.monthly_bonus ?? 1000),
        notes: rawPlan.notes || null,
        created_at: rawPlan.created_at,
        updated_at: rawPlan.updated_at,
      }
    : buildDefaultPayPlan(driverId);

  const mergedUber: RawPayUberEarning[] = [];
  const seenUberIds = new Set<string>();

  if (!uberRes.error && Array.isArray(uberRes.data)) {
    for (const u of uberRes.data) {
      if (!u || !u.id) continue;
      seenUberIds.add(u.id);
      mergedUber.push({
        id: u.id,
        driver_id: u.driver_id,
        duty_session_id: u.duty_session_id,
        earnings_date: u.earnings_date,
        amount: Number(u.amount || 0),
        category: u.category || 'UBER_EARNINGS',
        source: u.source || null,
        created_at: u.created_at,
      });
    }
  }

  if (!tripsRes.error && Array.isArray(tripsRes.data)) {
    for (const t of tripsRes.data) {
      if (!t || !t.id || seenUberIds.has(t.id)) continue;
      const notesStr = String(t.notes || '');
      const match = notesStr.match(/\[UBER_EARNINGS:(.*)\]/);
      if (!match || !match[1]) continue;
      try {
        const parsed = JSON.parse(match[1]);
        seenUberIds.add(t.id);
        mergedUber.push({
          id: t.id,
          driver_id: t.driver_id,
          earnings_date: t.trip_date,
          amount: Number(parsed.amount || 0),
          category: parsed.category || 'UBER_EARNINGS',
          source: t.source || null,
          created_at: t.created_at,
        });
      } catch {
        // ignore unparseable trip note
      }
    }
  }

  // Join date = when the driver's profile was created (IST)
  const { data: profRow } = await adminClient.from('profiles').select('created_at').eq('id', driverId).maybeSingle();
  const joinDateIST = profRow?.created_at ? getDateISTFromTimestamp(profRow.created_at) : null;

  // Rentals that change this driver's days:
  //   PACKAGE he drove -> worked days;  DAILY rent of his car -> off but paid
  const packageDates: string[] = [];
  const carRentedDates: string[] = [];
  let lastWorkingDayIST: string | null = null;
  try {
    const { data: drvRow } = await adminClient
      .from('drivers')
      .select('vehicle_id')
      .or(`id.eq.${driverId},user_id.eq.${driverId}`)
      .limit(1)
      .maybeSingle();
    const myVehicle = drvRow?.vehicle_id || null;
    const { data: lastRow, error: lastErr } = await adminClient
      .from('drivers')
      .select('last_working_day')
      .or(`id.eq.${driverId},user_id.eq.${driverId}`)
      .limit(1)
      .maybeSingle();
    if (!lastErr && lastRow?.last_working_day) lastWorkingDayIST = String(lastRow.last_working_day);
    const { data: rentRows, error: rentErr } = await adminClient
      .from('vehicle_rentals')
      .select('*')
      .eq('status', 'approved')
      .in('rental_type', ['PACKAGE', 'DAILY'])
      .lte('rental_date', monthEnd);
    if (!rentErr && Array.isArray(rentRows)) {
      for (const r of rentRows as VehicleRental[]) {
        const days = rentalDays(r, todayIST || getTodayDateIST()).map((d) => d.date).filter((d) => d >= monthStart && d <= monthEnd);
        if (r.rental_type === 'PACKAGE' && r.driver_id === driverId) packageDates.push(...days);
        if (r.rental_type === 'DAILY' && myVehicle && r.vehicle_id === myVehicle) carRentedDates.push(...days);
      }
    }
  } catch {
    // rentals table not set up yet: no effect on pay
  }

  const validAdvances =
    !advRes.error && Array.isArray(advRes.data)
      ? advRes.data.filter((a: any) => a.status !== 'void')
      : [];
  const runApproved =
    !payrollRunRes.error &&
    (payrollRunRes.data?.status === 'approved' || payrollRunRes.data?.status === 'paid');

  return calculateMonthlyPayFromRows({
    driverId,
    month,
    plan,
    dutySessions: Array.isArray(sessionsRes.data) ? sessionsRes.data : [],
    uberEarnings: mergedUber,
    approvedExpenses: !expRes.error && Array.isArray(expRes.data) ? expRes.data : [],
    advances: validAdvances,
    leaveRequests: !leaveRes.error && Array.isArray(leaveRes.data) ? leaveRes.data : [],
    dayLeaveOverrides: !overrideRes.error && Array.isArray(overrideRes.data) ? overrideRes.data : [],
    approvedRegularisations: !regRes.error && Array.isArray(regRes.data) ? regRes.data : [],
    viewMode,
    payrollApproved: payrollMonthRes.data?.status === 'APPROVED' || runApproved,
    todayIST,
    joinDateIST: joinDateIST,
    packageDates,
    carRentedDates,
    lastWorkingDayIST,
  });
}
