'use client';

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { FleetStore, calculateNavyContractRevenue } from '@/lib/store';
import { DutySession, Profile, Vehicle, NavyContractSettings, DriverExpense } from '@/types';
import {
  getTodayDateIST,
  getDateISTFromTimestamp,
  formatTimeIST,
  formatDateIST,
  formatDurationMinutes,
  formatCurrencyINR,
  calculateWorkingHours,
  DEFAULT_TIMEZONE,
} from '@/lib/timezone';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { ApplyLeaveDialog } from '@/components/driver/ApplyLeaveDialog';
import { NightRentDialog } from '@/components/admin/NightRentDialog';
import { fetchRentals, VehicleRental, rentalDays, rentalTypeOf, sumRentals, RentalType } from '@/lib/rentals/types';
import { RegulariseDayDialog } from '@/components/driver/RegulariseDayDialog';
import { createClient } from '@/lib/supabase/client';
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock,
  ShieldCheck,
  PlusCircle,
  Edit2,
  Trash2,
  Car,
  AlertCircle,
  CheckCircle2,
  RefreshCw,
  Loader2,
} from 'lucide-react';

interface NavyDutyCalendarProps {
  mode: 'ADMIN' | 'DRIVER';
  driverId?: string;
  onUpdated?: () => void;
}

function getISTTime24FromIso(iso?: string | null): string {
  if (!iso) return '08:00';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '08:00';
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: DEFAULT_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d);
}

function addDaysToYYYYMMDD(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map((n) => parseInt(n, 10));
  const next = new Date(Date.UTC(y, m - 1, d + days));
  return next.toISOString().split('T')[0];
}

function buildISTIso(dateStr: string, time24: string): string {
  const cleanTime = time24.length === 5 ? `${time24}:00` : time24;
  return new Date(`${dateStr}T${cleanTime}+05:30`).toISOString();
}

export const NavyDutyCalendar: React.FC<NavyDutyCalendarProps> = ({
  mode,
  driverId,
  onUpdated,
}) => {
  const isAdmin = mode === 'ADMIN';
  const todayIST = getTodayDateIST();

  const [viewMonth, setViewMonth] = useState<string>(todayIST.slice(0, 7)); // YYYY-MM
  const [sessions, setSessions] = useState<DutySession[]>([]);
  const [expenses, setExpenses] = useState<DriverExpense[]>([]);
  const [fuelLogs, setFuelLogs] = useState<any[]>([]);
  const [serviceLogs, setServiceLogs] = useState<any[]>([]);
  const [odoLogs, setOdoLogs] = useState<any[]>([]);
  const [drivers, setDrivers] = useState<Profile[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [navySettings, setNavySettings] = useState<NavyContractSettings>(
    FleetStore.getNavyContractSettings()
  );
  const [selectedDriverFilter, setSelectedDriverFilter] = useState<string>(
    driverId || 'ALL'
  );
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [hasLoadedOnce, setHasLoadedOnce] = useState<boolean>(false);

  // Day modal state
  const [activeDate, setActiveDate] = useState<string | null>(null);
  const [isDayModalOpen, setIsDayModalOpen] = useState<boolean>(false);
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [formDriverId, setFormDriverId] = useState<string>(driverId || '');
  const [formVehicleId, setFormVehicleId] = useState<string>('');
  const [formStartTime, setFormStartTime] = useState<string>('08:00');
  const [formEndTime, setFormEndTime] = useState<string>('18:00');
  const [formNextDayEnd, setFormNextDayEnd] = useState<boolean>(false);
  const [formNotes, setFormNotes] = useState<string>('');
  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  // Night rent (admin only): car rented to another driver, company income
  const [rentals, setRentals] = useState<VehicleRental[]>([]);
  const [rentDialogOpen, setRentDialogOpen] = useState(false);
  const [editingRental, setEditingRental] = useState<VehicleRental | null>(null);
  const [rentDefaultType, setRentDefaultType] = useState<RentalType | undefined>(undefined);
  const [rentTick, setRentTick] = useState(0);

  const loadCalendarData = useCallback(async () => {
    setIsLoading(true);
    try {
      await FleetStore.syncWithSupabase();
      const [allSessions, settings, allExpenses, allFuel, allService, allOdo] = await Promise.all([
        FleetStore.fetchDutySessionsAsync(),
        FleetStore.fetchNavyContractSettingsAsync(),
        FleetStore.fetchDriverExpensesAsync(),
        FleetStore.fetchFuelLogsAsync().catch(() => []),
        FleetStore.fetchServiceLogsAsync().catch(() => []),
        FleetStore.fetchOdometerLogsAsync().catch(() => []),
      ]);
      setSessions(allSessions);
      setExpenses(allExpenses);
      setFuelLogs(allFuel as any[]);
      setServiceLogs(allService as any[]);
      setOdoLogs(allOdo as any[]);
      setNavySettings(settings);
      const drvList = FleetStore.getDrivers();
      setDrivers(drvList);
      setVehicles(FleetStore.getActiveVehicles());

      if (driverId) {
        setSelectedDriverFilter(driverId);
        setFormDriverId(driverId);
      } else if (!formDriverId && drvList.length > 0) {
        setFormDriverId(drvList[0].id);
      }
    } catch (err) {
      console.error('Error loading calendar data:', err);
    } finally {
      setHasLoadedOnce(true);
      setIsLoading(false);
    }
  }, [driverId]);

  useEffect(() => {
    loadCalendarData();
  }, [loadCalendarData]);

  // ---------- Whole-day status (Navy / Uber / leave / LOP / pending) from the pay engine ----------
  type DayInfo = {
    type: 'NAVY' | 'UBER' | 'PACKAGE' | 'OFF_PAID' | 'PAID_LEAVE' | 'LOP' | 'TODAY' | null;
    uber: number;
    incentive: number;
    leaveApproved: boolean;
    leavePending: boolean;
    regPending: boolean;
    leaveIds: string[];
    regIds: string[];
    hasOverride: boolean;
  };
  const [statusData, setStatusData] = useState<{ days: any[]; leaves: any[]; regs: any[]; totals?: any } | null>(null);
  const [statusTick, setStatusTick] = useState(0);
  // Remember the last driver shown so the admin calendar can start loading before the driver list arrives
  const lastDriverKey = 'fp_cal_last_driver';
  const rememberedDriver = (() => {
    try {
      return typeof window !== 'undefined' ? window.localStorage.getItem(lastDriverKey) || '' : '';
    } catch {
      return '';
    }
  })();
  const statusDriverId = !isAdmin
    ? driverId || ''
    : selectedDriverFilter !== 'ALL'
    ? selectedDriverFilter
    : drivers.length === 1
    ? drivers[0].id
    : drivers.length === 0
    ? rememberedDriver
    : '';
  useEffect(() => {
    if (!statusDriverId) {
      setStatusData(null);
      return;
    }
    let alive = true;
    // Show the last saved figures straight away, then refresh them in the background
    const cacheKey = `fp_cal_status_${statusDriverId}_${viewMonth}`;
    try {
      const cached = window.localStorage.getItem(cacheKey);
      setStatusData(cached ? JSON.parse(cached) : null);
      if (isAdmin) window.localStorage.setItem(lastDriverKey, statusDriverId);
    } catch {
      // storage unavailable
    }
    fetch(
      `/api/accounts/pay-summary?driverId=${encodeURIComponent(statusDriverId)}&month=${encodeURIComponent(
        viewMonth
      )}&view=driver_mtd`
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!alive) return;
        const next = j ? { days: j.days || [], leaves: j.leave_requests || [], regs: j.regularisations || [], totals: j.totals } : null;
        if (next) {
          setStatusData(next);
          try {
            window.localStorage.setItem(cacheKey, JSON.stringify(next));
          } catch {
            // storage full: fine
          }
        }
      })
      .catch(() => {
        // keep the saved figures if the refresh fails
      });
    return () => {
      alive = false;
    };
  }, [statusDriverId, viewMonth, isAdmin, sessions, statusTick]);

  const dayInfoByDate = useMemo(() => {
    const map = new Map<string, DayInfo>();
    if (!statusData) return map;
    const get = (d: string): DayInfo => {
      let v = map.get(d);
      if (!v) {
        v = { type: null, uber: 0, incentive: 0, leaveApproved: false, leavePending: false, regPending: false, leaveIds: [], regIds: [], hasOverride: false };
        map.set(d, v);
      }
      return v;
    };
    for (const d of statusData.days) {
      const v = get(d.date);
      v.type = d.day_type;
      v.uber = Number(d.uber_earnings || 0);
      v.incentive = Number(d.incentive || 0);
      v.hasOverride = Boolean(d.has_override);
    }
    for (const lr of statusData.leaves) {
      if (!lr?.from_date || !lr?.to_date || (lr.status !== 'pending' && lr.status !== 'approved')) continue;
      const start = new Date(`${lr.from_date}T00:00:00Z`);
      const end = new Date(`${lr.to_date}T00:00:00Z`);
      for (let t = start.getTime(); t <= end.getTime(); t += 86400000) {
        const ds = new Date(t).toISOString().slice(0, 10);
        if (ds.slice(0, 7) !== viewMonth) continue;
        const v = get(ds);
        if (lr.status === 'pending') {
          v.leavePending = true;
          if (lr.id && !v.leaveIds.includes(lr.id)) v.leaveIds.push(lr.id);
        }
        else v.leaveApproved = true;
      }
    }
    for (const rg of statusData.regs) {
      if (rg?.status === 'pending' && rg.work_date) {
        const v = get(rg.work_date);
        v.regPending = true;
        if (rg.id) v.regIds.push(rg.id);
      }
    }
    return map;
  }, [statusData, viewMonth]);

  // ---------- Everything else that happened on each day (fuel, service, expense claims, odometer) ----------
  type DayExtras = { fuel: number; service: number; expensePending: number; expenseApproved: number; km: number; hasReading: boolean; kmDays: number };
  const extrasByDate = useMemo(() => {
    const map = new Map<string, DayExtras>();
    const who = !isAdmin ? driverId || '' : statusDriverId;
    const vehOfDriver = who ? (drivers.find((d) => d.id === who) as any)?.assigned_vehicle_id : null;
    const get = (d: string) => {
      let v = map.get(d);
      if (!v) {
        v = { fuel: 0, service: 0, expensePending: 0, expenseApproved: 0, km: 0, hasReading: false, kmDays: 1 };
        map.set(d, v);
      }
      return v;
    };
    const inMonth = (d?: string | null) => Boolean(d && d.slice(0, 7) === viewMonth);
    for (const f of fuelLogs) {
      const d = f.log_date || (f.created_at ? getDateISTFromTimestamp(f.created_at) : null);
      if (!inMonth(d)) continue;
      if (who && f.driver_id && f.driver_id !== who) continue;
      get(d).fuel += Number(f.amount || 0);
    }
    for (const sv of serviceLogs) {
      if (!inMonth(sv.service_date)) continue;
      if (vehOfDriver && sv.vehicle_id && sv.vehicle_id !== vehOfDriver) continue;
      get(sv.service_date).service += Number(sv.bill_amount || 0);
    }
    for (const e of expenses as any[]) {
      if (!inMonth(e.expense_date)) continue;
      if (who && e.driver_id !== who) continue;
      if (e.status === 'PENDING') get(e.expense_date).expensePending += Number(e.amount || 0);
      if (e.status === 'APPROVED') get(e.expense_date).expenseApproved += Number(e.amount || 0);
    }
    for (const o of odoLogs) {
      if (!inMonth(o.log_date)) continue;
      // Show only km this driver drove: a reading saved by another driver is not his,
      // even in the same car (and a driver with no car of his own must not see the fleet's km).
      if (who && o.driver_id && o.driver_id !== who) continue;
      if (who && !o.driver_id && (!vehOfDriver || (o.vehicle_id && o.vehicle_id !== vehOfDriver))) continue;
      if (!who && vehOfDriver && o.vehicle_id && o.vehicle_id !== vehOfDriver) continue;
      const v = get(o.log_date);
      v.km += Number(o.daily_km || 0);
      v.hasReading = true;
      // How many days this reading covers: since the car's previous reading (e.g. 14 Dec → 17 Dec = 3 days)
      const prevDate = (odoLogs as any[])
        .filter((x) => x.vehicle_id === o.vehicle_id && x.log_date < o.log_date)
        .reduce((m: string, x: any) => (x.log_date > m ? x.log_date : m), '');
      if (prevDate && Number(o.daily_km || 0) > 0) {
        const span = Math.round((Date.parse(o.log_date) - Date.parse(prevDate)) / 86400000);
        v.kmDays = Math.max(v.kmDays, span);
      }
    }
    return map;
  }, [fuelLogs, serviceLogs, expenses, odoLogs, viewMonth, isAdmin, driverId, statusDriverId, drivers]);

  const driverMap = useMemo(() => new Map(drivers.map((d) => [d.id, d])), [drivers]);
  const vehicleMap = useMemo(() => new Map(vehicles.map((v) => [v.id, v])), [vehicles]);

  // Filter sessions for calendar display
  const filteredSessions = useMemo(() => {
    return sessions.filter((s) => {
      if (!isAdmin && driverId) return s.driver_id === driverId;
      if (selectedDriverFilter !== 'ALL') return s.driver_id === selectedDriverFilter;
      return true;
    });
  }, [sessions, isAdmin, driverId, selectedDriverFilter]);

  // Group sessions by IST date
  const sessionsByDate = useMemo(() => {
    const map = new Map<string, DutySession[]>();
    for (const s of filteredSessions) {
      const sDate = s.session_date || getDateISTFromTimestamp(s.start_time);
      const list = map.get(sDate) || [];
      list.push(s);
      map.set(sDate, list);
    }
    return map;
  }, [filteredSessions]);

  // Build calendar cells for viewMonth
  const calendarMeta = useMemo(() => {
    const [yStr, mStr] = viewMonth.split('-');
    const year = parseInt(yStr, 10);
    const monthIndex = parseInt(mStr, 10) - 1;
    const firstDayWeekday = new Date(Date.UTC(year, monthIndex, 1)).getUTCDay(); // 0=Sun..6=Sat
    const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
    const monthLabel = new Intl.DateTimeFormat('en-IN', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(Date.UTC(year, monthIndex, 1)));

    const days: (string | null)[] = [];
    for (let i = 0; i < firstDayWeekday; i++) days.push(null);
    for (let d = 1; d <= daysInMonth; d++) {
      const dd = String(d).padStart(2, '0');
      days.push(`${yStr}-${mStr}-${dd}`);
    }
    while (days.length % 7 !== 0) days.push(null);

    return { year, monthIndex, monthLabel, days };
  }, [viewMonth]);

  // Month summary KPIs (consolidated by driver + date for accurate Navy revenue)
  const monthSummary = useMemo(() => {
    const navyMinutesByDriverDate = new Map<string, number>();
    const navyDatesSet = new Set<string>();

    for (const s of filteredSessions) {
      if ((s.duty_type || 'NAVY') !== 'NAVY') continue;
      const sDate = s.session_date || getDateISTFromTimestamp(s.start_time);
      if (!sDate.startsWith(viewMonth)) continue;

      navyDatesSet.add(sDate);
      const calc = calculateWorkingHours(s.start_time, s.end_time);
      const mins = s.total_working_minutes ? Number(s.total_working_minutes) : calc.totalMinutes;
      const key = `${s.driver_id}_${sDate}`;
      navyMinutesByDriverDate.set(key, (navyMinutesByDriverDate.get(key) || 0) + mins);
    }

    let totalMinutes = 0;
    let totalExtraMinutes = 0;
    let totalRevenue = 0;

    navyMinutesByDriverDate.forEach((mins) => {
      totalMinutes += mins;
      const rev = calculateNavyContractRevenue(mins, navySettings);
      totalExtraMinutes += rev.extraMinutes;
      totalRevenue += rev.totalRevenue;
    });

    const approvedReimbursement = parseFloat(
      expenses
        .filter((e) => {
          if (e.status !== 'APPROVED') return false;
          if (!e.expense_date || !e.expense_date.startsWith(viewMonth)) return false;
          if (!isAdmin && driverId && e.driver_id !== driverId) return false;
          if (isAdmin && selectedDriverFilter !== 'ALL' && e.driver_id !== selectedDriverFilter) return false;
          return true;
        })
        .reduce((sum, e) => sum + Number(e.amount || 0), 0)
        .toFixed(2)
    );

    return {
      navyDaysCount: navyDatesSet.size,
      navyDriverDaysCount: navyMinutesByDriverDate.size,
      totalMinutes,
      totalHoursText: formatDurationMinutes(totalMinutes),
      totalExtraMinutes,
      extraHoursText: formatDurationMinutes(totalExtraMinutes),
      totalRevenue: parseFloat(totalRevenue.toFixed(2)),
      approvedReimbursement,
      totalPayoutWithReimbursement: parseFloat((totalRevenue + approvedReimbursement).toFixed(2)),
    };
  }, [filteredSessions, expenses, isAdmin, driverId, selectedDriverFilter, viewMonth, navySettings]);

  const handleShiftMonth = (delta: number) => {
    const [y, m] = viewMonth.split('-').map((n) => parseInt(n, 10));
    const d = new Date(Date.UTC(y, m - 1 + delta, 1));
    const ny = d.getUTCFullYear();
    const nm = String(d.getUTCMonth() + 1).padStart(2, '0');
    setViewMonth(`${ny}-${nm}`);
  };

  const resetFormForDate = (dateStr: string) => {
    setEditingSessionId(null);
    const defaultDrvId =
      driverId ||
      (selectedDriverFilter !== 'ALL' ? selectedDriverFilter : drivers[0]?.id || '');
    setFormDriverId(defaultDrvId);
    const drv = driverMap.get(defaultDrvId);
    setFormVehicleId(drv?.assigned_vehicle_id || vehicles[0]?.id || '');
    setFormStartTime('08:00');
    setFormEndTime('18:00');
    setFormNextDayEnd(false);
    setFormNotes('');
    setFormError(null);
  };

  // ---------- Admin: fix a whole day (leave / LOP / Uber earnings / approve requests) ----------
  const [dayUberInput, setDayUberInput] = useState('');
  const [dayReasonInput, setDayReasonInput] = useState('');
  const [dayActionBusy, setDayActionBusy] = useState(false);
  const [dayActionMsg, setDayActionMsg] = useState<string | null>(null);
  const [showNavyForm, setShowNavyForm] = useState(false);

  const runDayAction = async (fn: () => Promise<Response | void>, okMsg: string) => {
    setDayActionBusy(true);
    setDayActionMsg(null);
    setFormError(null);
    try {
      const res = await fn();
      if (res && !res.ok) {
        const j = await res.json().catch(() => null);
        throw new Error(j?.error || 'Could not save');
      }
      setDayActionMsg(okMsg);
      FleetStore.markDataChanged();
      setStatusTick((n) => n + 1);
      window.dispatchEvent(new Event('fleetpro-pending-updated'));
      onUpdated?.();
    } catch (err: any) {
      setFormError(err?.message || 'Could not save');
    } finally {
      setDayActionBusy(false);
    }
  };

  const setDayLeaveType = (leaveType: 'paid' | 'lop') => {
    if (!activeDate || !statusDriverId) return;
    if (isLockedDate(activeDate)) {
      setFormError('This month is closed. Unlock it in Accounts → Bills & Automation to make changes.');
      return;
    }
    const label = formatDateIST(activeDate);
    const ok = window.confirm(
      leaveType === 'paid'
        ? `Mark ${label} as PAID LEAVE? It uses one of the driver's paid leaves this month. You can clear it later.`
        : `Mark ${label} as LOP? ₹${'500'} will be cut from the driver's salary. You can clear it later.`
    );
    if (!ok) return;
    const reason = dayReasonInput.trim() || (leaveType === 'paid' ? 'Marked as paid leave by admin' : 'Marked as LOP by admin');
    return runDayAction(
      () =>
        fetch('/api/accounts/day-leave-override', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ driver_id: statusDriverId, leave_date: activeDate, leave_type: leaveType, reason }),
        }),
      leaveType === 'paid' ? 'Marked as paid leave.' : 'Marked as LOP.'
    );
  };

  const clearDayLeaveMark = () => {
    if (!activeDate || !statusDriverId) return;
    if (isLockedDate(activeDate)) {
      setFormError('This month is closed. Unlock it in Accounts → Bills & Automation to make changes.');
      return;
    }
    if (!window.confirm(`Clear the leave / LOP mark on ${formatDateIST(activeDate)}? The day goes back to normal.`)) return;
    return runDayAction(
      () =>
        fetch(
          `/api/accounts/day-leave-override?driver_id=${encodeURIComponent(statusDriverId)}&leave_date=${encodeURIComponent(activeDate)}`,
          { method: 'DELETE' }
        ),
      'Leave / LOP mark cleared.'
    );
  };

  const reviewRequest = (kind: 'leave' | 'reg', id: string, action: 'approve' | 'reject') =>
    runDayAction(
      () =>
        fetch(kind === 'leave' ? '/api/accounts/leave-requests' : '/api/accounts/regularisations', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id, action }),
        }),
      action === 'approve' ? 'Request approved.' : 'Request rejected.'
    );

  const addDayUberEarnings = () => {
    if (!activeDate || !statusDriverId) return;
    const amount = Number(dayUberInput);
    if (!Number.isFinite(amount) || amount < 0) {
      setFormError('Enter the Uber earnings amount.');
      return;
    }
    if (isLockedDate(activeDate)) {
      setFormError('This month is closed. Unlock it in Accounts → Bills & Automation to make changes.');
      return;
    }
    const drv = drivers.find((d) => d.id === statusDriverId) as any;
    return runDayAction(async () => {
      // Change the existing entry for this day instead of adding a duplicate
      const all = await FleetStore.fetchUberEarningsAsync();
      const sameDay = (all || []).filter(
        (u: any) =>
          u.driver_id === statusDriverId &&
          u.earnings_date === activeDate &&
          (u.category || 'UBER_EARNINGS') === 'UBER_EARNINGS'
      );
      if (sameDay.length > 1) {
        throw new Error(`There are ${sameDay.length} Uber entries on this day. Change them in Reports → Day-by-day.`);
      }
      if (sameDay.length === 1) {
        await FleetStore.updateUberEarningAsync(sameDay[0].id, { amount, no_trips_today: amount === 0 } as any);
      } else {
        await FleetStore.addUberEarningAsync({
          driver_id: statusDriverId,
          vehicle_id: drv?.assigned_vehicle_id || undefined,
          amount,
          earnings_date: activeDate,
          category: 'UBER_EARNINGS',
          no_trips_today: amount === 0,
          notes: 'Added by admin from Calendar',
          entry_source: 'manual',
        } as any);
      }
      await loadCalendarData();
      setDayUberInput('');
    }, 'Uber earnings saved.');
  };

  // Drivers can't mark or change Navy days themselves: a tapped day offers leave / regularise requests
  const [driverDayDate, setDriverDayDate] = useState<string | null>(null);
  const [leaveDate, setLeaveDate] = useState<string | null>(null);
  const [regDate, setRegDate] = useState<string | null>(null);

  // Closed months (Accounts → Bills & Automation → Close month) can't be changed from the calendar
  const [lockedMonths, setLockedMonths] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (!isAdmin) return;
    let alive = true;
    (async () => {
      try {
        const { data } = await createClient().from('month_locks').select('month, is_locked').eq('is_locked', true);
        if (alive && Array.isArray(data)) setLockedMonths(new Set(data.map((r: any) => String(r.month).slice(0, 7))));
      } catch {
        // table may not exist yet
      }
    })();
    return () => {
      alive = false;
    };
  }, [isAdmin, viewMonth]);
  useEffect(() => {
    if (!isAdmin) return;
    const [y, m] = viewMonth.split('-').map(Number);
    const last = new Date(y, m, 0).getDate();
    let alive = true;
    fetchRentals(`${viewMonth}-01`, `${viewMonth}-${String(last).padStart(2, '0')}`).then((rows) => {
      if (alive) setRentals(rows);
    });
    return () => {
      alive = false;
    };
  }, [isAdmin, viewMonth, rentTick]);
  // Every day a rental covers (night rent = 1 day; package / daily rent = each day), with that day's income
  type RentDay = { rental: VehicleRental; type: RentalType; amount: number };
  const rentByDate = useMemo(() => {
    const m = new Map<string, RentDay[]>();
    for (const r of rentals) {
      if (r.status !== 'approved') continue;
      for (const d of rentalDays(r, todayIST)) {
        if (d.date.slice(0, 7) !== viewMonth) continue;
        m.set(d.date, [...(m.get(d.date) || []), { rental: r, type: rentalTypeOf(r), amount: d.amount }]);
      }
    }
    return m;
  }, [rentals, viewMonth, todayIST]);
  const monthRent = useMemo(() => {
    const [y, mo] = viewMonth.split('-').map(Number);
    const last = new Date(y, mo, 0).getDate();
    return sumRentals(rentals, todayIST, `${viewMonth}-01`, `${viewMonth}-${String(last).padStart(2, '0')}`);
  }, [rentals, viewMonth, todayIST]);
  const monthRentTotal = monthRent.amount;

  const isLockedDate = (d: string | null) => Boolean(d && lockedMonths.has(d.slice(0, 7)));

  const handleOpenDate = (dateStr: string) => {
    if (!isAdmin) {
      setDriverDayDate(dateStr);
      return;
    }
    setActiveDate(dateStr);
    resetFormForDate(dateStr);
    setDayActionMsg(null);
    setDayUberInput('');
    setDayReasonInput('');
    setShowNavyForm(false);
    setIsDayModalOpen(true);
  };

  const handleEditExistingSession = (s: DutySession) => {
    setShowNavyForm(true);
    const sDate = s.session_date || getDateISTFromTimestamp(s.start_time);
    const startT = getISTTime24FromIso(s.start_time);
    const endDate = s.end_time ? getDateISTFromTimestamp(s.end_time) : sDate;
    const endT = s.end_time ? getISTTime24FromIso(s.end_time) : '18:00';

    setEditingSessionId(s.id);
    setFormDriverId(s.driver_id);
    setFormVehicleId(s.vehicle_id || driverMap.get(s.driver_id)?.assigned_vehicle_id || vehicles[0]?.id || '');
    setFormStartTime(startT);
    setFormEndTime(endT);
    setFormNextDayEnd(endDate > sDate);
    setFormNotes(s.notes || '');
    setFormError(null);
  };

  const liveFormPreview = useMemo(() => {
    if (!activeDate || !formStartTime || !formEndTime) return null;
    const startIso = buildISTIso(activeDate, formStartTime);
    const endDateStr = formNextDayEnd ? addDaysToYYYYMMDD(activeDate, 1) : activeDate;
    const endIso = buildISTIso(endDateStr, formEndTime);

    const startMs = new Date(startIso).getTime();
    const endMs = new Date(endIso).getTime();
    if (isNaN(startMs) || isNaN(endMs) || endMs <= startMs) {
      return { valid: false as const };
    }

    const mins = Math.floor((endMs - startMs) / 60000);
    const rev = calculateNavyContractRevenue(mins, navySettings);
    return {
      valid: true as const,
      startIso,
      endIso,
      mins,
      durationText: formatDurationMinutes(mins),
      rev,
    };
  }, [activeDate, formStartTime, formEndTime, formNextDayEnd, navySettings]);

  const handleSaveNavyMark = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDate) return;
    setFormError(null);
    if (!isAdmin) {
      setFormError('Ask the admin to mark Navy duty, or send a regularisation request.');
      return;
    }
    if (isLockedDate(activeDate)) {
      setFormError('This month is closed. Unlock it in Accounts → Bills & Automation to make changes.');
      return;
    }

    const effectiveDriverId = driverId || formDriverId;
    if (!effectiveDriverId) {
      setFormError('Please select a driver.');
      return;
    }

    if (!liveFormPreview || !liveFormPreview.valid) {
      setFormError(
        'End time must be after Start time. Check "Ends next day" if the shift finishes after midnight.'
      );
      return;
    }

    setIsSaving(true);
    try {
      if (editingSessionId) {
        await FleetStore.updateDutySessionAsync(editingSessionId, {
          duty_type: 'NAVY',
          vehicle_id: formVehicleId || null,
          start_time: liveFormPreview.startIso,
          end_time: liveFormPreview.endIso,
          notes: formNotes.trim(),
        });
      } else {
        await FleetStore.createManualDutySessionAsync({
          driver_id: effectiveDriverId,
          vehicle_id: formVehicleId || null,
          duty_type: 'NAVY',
          session_date: activeDate,
          start_time: liveFormPreview.startIso,
          end_time: liveFormPreview.endIso,
          notes: formNotes.trim() || 'Navy Duty (Marked on Calendar)',
        });
      }

      resetFormForDate(activeDate);
      await loadCalendarData();
      if (onUpdated) onUpdated();
    } catch (err: any) {
      setFormError(err.message || 'Could not save Navy duty entry.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteSession = async (sessionId: string) => {
    if (!isAdmin) return;
    if (isLockedDate(activeDate)) {
      setFormError('This month is closed. Unlock it in Accounts → Bills & Automation to make changes.');
      return;
    }
    if (!window.confirm('Remove this Navy Duty entry from the calendar?')) return;
    setIsSaving(true);
    try {
      await FleetStore.deleteDutySessionAsync(sessionId);
      if (editingSessionId === sessionId && activeDate) {
        resetFormForDate(activeDate);
      }
      await loadCalendarData();
      if (onUpdated) onUpdated();
    } catch (err: any) {
      setFormError(err.message || 'Could not remove Navy duty entry.');
    } finally {
      setIsSaving(false);
    }
  };

  const activeDateSessions = activeDate ? sessionsByDate.get(activeDate) || [] : [];
  const activeDateNavySessions = activeDateSessions.filter((s) => (s.duty_type || 'NAVY') === 'NAVY');

  return (
    <div className="space-y-5">
      {/* HEADER & CONTROLS */}
      <Card
        title={
          <div className="flex items-center gap-2">
            <CalendarDays className="w-5 h-5 text-blue-600" />
            <span className="font-bold text-slate-900">Calendar</span>
          </div>
        }
        subtitle="Every day at a glance: shifts, leave, earnings, fuel and service (IST)."
        action={
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              FleetStore.markDataChanged();
              loadCalendarData();
            }}
            isLoading={isLoading}
            leftIcon={<RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />}
          >
            Sync
          </Button>
        }
      >
        <div className="space-y-4">
          {/* MONTH NAVIGATION & DRIVER SELECTOR */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50 p-3 rounded-2xl border border-slate-200/70">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handleShiftMonth(-1)}
                className="p-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 transition-colors"
                title="Previous month"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <div className="min-w-[150px] text-center font-black text-slate-900 text-sm sm:text-base">
                {calendarMeta.monthLabel}
              </div>
              <button
                type="button"
                onClick={() => handleShiftMonth(1)}
                className="p-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 transition-colors"
                title="Next month"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setViewMonth(todayIST.slice(0, 7))}
                className="ml-1 px-2.5 py-1.5 rounded-xl bg-blue-50 text-blue-700 hover:bg-blue-100 text-xs font-bold border border-blue-200 transition-colors"
              >
                This Month
              </button>
            </div>

            {isAdmin && (
              <div className="flex items-center gap-2">
                <label className="text-xs font-bold text-slate-600 uppercase whitespace-nowrap">
                  Driver:
                </label>
                <select
                  value={selectedDriverFilter}
                  onChange={(e) => setSelectedDriverFilter(e.target.value)}
                  disabled={!hasLoadedOnce && isLoading}
                  className="px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs sm:text-sm font-semibold text-slate-900 focus:ring-2 focus:ring-blue-500 focus:outline-none disabled:opacity-70"
                >
                  <option value="ALL">
                    {!hasLoadedOnce && isLoading ? 'Loading drivers...' : `All Drivers (${drivers.length})`}
                  </option>
                  {drivers.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.full_name} {d.username ? `(@${d.username})` : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {/* INITIAL LOADING SKELETON / SPINNER OR CALENDAR CONTENT */}
          {!hasLoadedOnce && isLoading ? (
            <div className="space-y-4 py-2">
              <div className={`grid grid-cols-2 ${isAdmin ? 'sm:grid-cols-4' : 'sm:grid-cols-3'} gap-3`}>
                {Array.from({ length: isAdmin ? 4 : 3 }).map((_, idx) => (
                  <div key={idx} className="p-3.5 rounded-2xl bg-slate-100 border border-slate-200 animate-pulse space-y-2">
                    <div className="h-3 w-24 bg-slate-200 rounded"></div>
                    <div className="h-6 w-20 bg-slate-200 rounded"></div>
                  </div>
                ))}
              </div>
              <div className="border border-slate-200 rounded-2xl bg-slate-50/70 py-16 flex flex-col items-center justify-center gap-3 text-slate-500">
                <Loader2 className="w-7 h-7 text-blue-600 animate-spin" />
                <span className="text-xs sm:text-sm font-semibold">Loading the calendar…</span>
              </div>
            </div>
          ) : (
            <>
          {/* MONTH SUMMARY: whole month, not just Navy */}
          {(() => {
            const days = statusData?.days || [];
            const navyDays = days.filter((d: any) => d.day_type === 'NAVY').length;
            const uberDays = days.filter((d: any) => d.day_type === 'UBER').length;
            const packageDays = days.filter((d: any) => d.day_type === 'PACKAGE').length;
            const offPaidDays = days.filter((d: any) => d.day_type === 'OFF_PAID').length;
            const leaveDays = days.filter((d: any) => d.day_type === 'PAID_LEAVE').length;
            const lopDays = days.filter((d: any) => d.day_type === 'LOP').length;
            const uberIncome = days.reduce((acc: number, d: any) => acc + Number(d.uber_earnings || 0), 0);
            const totals = statusData?.totals || {};
            const earnedSoFar = Number(totals.earned_so_far ?? Number(totals.salary_earned || 0) + Number(totals.incentives || 0));
            // Driver sees exactly his "earned so far"; admin also sees reimbursements owed to him
            const payToDate = isAdmin ? earnedSoFar + Number(totals.reimbursements || 0) : earnedSoFar;
            let pendingReq = 0;
            let missing = 0;
            dayInfoByDate.forEach((v, d) => {
              pendingReq += v.leaveIds.length + v.regIds.length;
              if (v.type === 'UBER' && v.uber === 0 && d < todayIST) missing += 1;
            });
            const pendingClaims = Array.from(extrasByDate.values()).filter((x) => x.expensePending > 0).length;
            const needs = pendingReq + missing + (isAdmin ? pendingClaims : 0);
            const Tile = (p: { label: string; value: React.ReactNode; note?: React.ReactNode; tone?: string }) => (
              <div className={`p-3.5 rounded-2xl border ${p.tone || 'bg-white border-slate-200'}`}>
                <div className="text-[11px] font-bold uppercase text-slate-500">{p.label}</div>
                <div className="text-xl font-extrabold text-slate-900 mt-0.5 tabular-nums">{p.value}</div>
                {p.note && <div className="text-[11px] font-semibold text-slate-500 mt-0.5">{p.note}</div>}
              </div>
            );
            if (!statusData) {
              return (
                <div className="p-3.5 rounded-2xl border border-amber-200 bg-amber-50 text-amber-900 text-sm font-semibold">
                  {isAdmin && !statusDriverId ? 'Pick a driver at the top to see the month summary.' : 'Loading the month summary…'}
                </div>
              );
            }
            return (
              <div className={`grid grid-cols-2 ${isAdmin ? 'lg:grid-cols-5' : 'lg:grid-cols-4'} gap-3`}>
                <Tile
                  label="Worked days"
                  value={navyDays + uberDays + packageDays}
                  note={`Navy ${navyDays} · Uber ${uberDays}${packageDays ? ` · Package ${packageDays}` : ''}`}
                  tone="bg-blue-50/70 border-blue-200"
                />
                <Tile
                  label="Leave / LOP"
                  value={`${leaveDays} / ${lopDays}`}
                  note={
                    (lopDays > 0 ? `₹${(lopDays * Number(totals.lop_per_day || 500)).toLocaleString('en-IN')} cut for LOP` : 'No LOP') +
                    (offPaidDays ? ` · ${offPaidDays} day${offPaidDays > 1 ? 's' : ''} off (car rented, paid)` : '')
                  }
                  tone={lopDays > 0 ? 'bg-rose-50/70 border-rose-200' : 'bg-white border-slate-200'}
                />
                {isAdmin && (
                  <Tile
                    label="Income"
                    value={formatCurrencyINR(monthSummary.totalRevenue + uberIncome + monthRentTotal).replace('.00', '')}
                    note={`Navy ${formatCurrencyINR(monthSummary.totalRevenue).replace('.00', '')} · Uber ${formatCurrencyINR(uberIncome).replace('.00', '')}${
                      monthRent.package > 0 ? ` · Package ${formatCurrencyINR(monthRent.package).replace('.00', '')}` : ''
                    }${monthRent.rent > 0 ? ` · Rent ${formatCurrencyINR(monthRent.rent).replace('.00', '')}` : ''}`}
                    tone="bg-emerald-50/70 border-emerald-200"
                  />
                )}
                <Tile
                  label={isAdmin ? 'Driver pay so far' : 'You earned so far'}
                  value={formatCurrencyINR(payToDate).replace('.00', '')}
                  note={`Salary ${formatCurrencyINR(Number(totals.salary_earned || 0)).replace('.00', '')} · Incentive ${formatCurrencyINR(Number(totals.incentives || 0)).replace('.00', '')}`}
                />
                <Tile
                  label="Needs action"
                  value={needs}
                  note={
                    needs === 0
                      ? 'All clear'
                      : [
                          pendingReq ? `${pendingReq} request${pendingReq > 1 ? 's' : ''}` : '',
                          missing ? `${missing} day${missing > 1 ? 's' : ''} missing earnings` : '',
                          isAdmin && pendingClaims ? `${pendingClaims} expense claim${pendingClaims > 1 ? 's' : ''}` : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')
                  }
                  tone={needs > 0 ? 'bg-amber-50/70 border-amber-200' : 'bg-white border-slate-200'}
                />
              </div>
            );
          })()}

          {/* LEGEND */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-600 px-1">
            {[
              ['bg-blue-600', 'Navy'],
              ['bg-emerald-500', 'Uber'],
              ['bg-violet-500', 'Leave'],
              ['bg-rose-500', 'LOP'],
              ['bg-amber-400', 'Request waiting'],
            ].map(([c, l]) => (
              <span key={l} className="inline-flex items-center gap-1.5">
                <span className={`w-3 h-3 rounded inline-block ${c}`}></span>
                <span>{l}</span>
              </span>
            ))}
            <span>⛽ Fuel</span>
            <span>🔧 Service</span>
            {isAdmin && <span>💸 Expense claim</span>}
            {isAdmin && <span>🌙 Night rent</span>}
            {isAdmin && <span>🧳 Package</span>}
            {isAdmin && <span>🚗 Rented out</span>}
            <span>⚠️ Something missing</span>
            <span className="text-[11px] text-slate-400 sm:ml-auto">
              {isAdmin ? 'Tap a day to see everything and make changes' : 'Tap a day to apply leave or regularise'}
            </span>
          </div>

          {/* 7-COLUMN CALENDAR GRID */}
          <div className="border border-slate-200 rounded-2xl overflow-hidden bg-white">
            <div className="grid grid-cols-7 bg-slate-100 border-b border-slate-200 text-center text-[11px] sm:text-xs font-extrabold text-slate-600 uppercase py-2.5">
              <div>Sun</div>
              <div>Mon</div>
              <div>Tue</div>
              <div>Wed</div>
              <div>Thu</div>
              <div>Fri</div>
              <div>Sat</div>
            </div>

            <div className="grid grid-cols-7 divide-x divide-y divide-slate-100">
              {calendarMeta.days.map((dateStr, idx) => {
                if (!dateStr) {
                  return <div key={`empty-${idx}`} className="min-h-[76px] sm:min-h-[98px] bg-slate-50/50" />;
                }

                const dayNum = parseInt(dateStr.split('-')[2], 10);
                const isToday = dateStr === todayIST;
                const daySessions = sessionsByDate.get(dateStr) || [];
                const navyList = daySessions.filter((s) => (s.duty_type || 'NAVY') === 'NAVY');
                const uberList = daySessions.filter((s) => s.duty_type === 'UBER');

                // Group Navy by driver on this day for accurate revenue/extra mins
                const dayNavyMinsByDriver = new Map<string, number>();
                for (const ns of navyList) {
                  const calc = calculateWorkingHours(ns.start_time, ns.end_time);
                  const mins = ns.total_working_minutes ? Number(ns.total_working_minutes) : calc.totalMinutes;
                  dayNavyMinsByDriver.set(ns.driver_id, (dayNavyMinsByDriver.get(ns.driver_id) || 0) + mins);
                }

                let dayTotalMins = 0;
                let dayExtraMins = 0;
                let dayNavyRevenue = 0;
                dayNavyMinsByDriver.forEach((mins) => {
                  dayTotalMins += mins;
                  const rev = calculateNavyContractRevenue(mins, navySettings);
                  dayExtraMins += rev.extraMinutes;
                  dayNavyRevenue += rev.totalRevenue;
                });

                const hasNavy = navyList.length > 0;
                const hasUber = uberList.length > 0;
                const singleNavy = navyList.length === 1 ? navyList[0] : null;
                const info = dayInfoByDate.get(dateStr);
                const ex = extrasByDate.get(dateStr);
                const isPast = dateStr < todayIST;
                const isLeave = info?.type === 'PAID_LEAVE' || (info?.leaveApproved && !hasNavy && info?.type !== 'UBER');
                const isUberDay = !hasNavy && (info?.type === 'UBER' || (!info && uberList.length > 0));
                const missingEarnings = isUberDay && info?.type === 'UBER' && info.uber === 0 && isPast;
                const missingReading = (hasNavy || isUberDay) && isPast && ex !== undefined && !ex.hasReading;
                const rs = (n: number) => formatCurrencyINR(n).replace('.00', '');

                return (
                  <button
                    key={dateStr}
                    type="button"
                    onClick={() => handleOpenDate(dateStr)}
                    className={`min-h-[84px] sm:min-h-[104px] p-1.5 sm:p-2 text-left flex flex-col gap-1 transition-colors relative hover:bg-blue-50/60 focus:outline-none ${
                      hasNavy
                        ? 'bg-blue-50/40'
                        : isUberDay
                        ? 'bg-emerald-50/50'
                        : info?.type === 'PACKAGE'
                        ? 'bg-sky-50/70'
                        : info?.type === 'OFF_PAID'
                        ? 'bg-slate-50'
                        : info?.type === 'LOP'
                        ? 'bg-rose-50/60'
                        : isLeave
                        ? 'bg-violet-50/60'
                        : 'bg-white'
                    } ${isToday ? 'ring-2 ring-inset ring-blue-500' : ''}`}
                  >
                    <span
                      className={`text-xs font-extrabold leading-none px-1.5 py-0.5 rounded-md w-fit ${
                        isToday ? 'bg-blue-600 text-white' : 'text-slate-700'
                      }`}
                    >
                      {dayNum}
                    </span>

                    {/* One label for the type of day, with its key number */}
                    {hasNavy ? (
                      <div className="px-1.5 py-0.5 rounded-md bg-blue-600 text-white text-[10px] font-bold flex items-center justify-between gap-1 truncate">
                        <span>NAVY</span>
                        <span className="font-mono">{formatDurationMinutes(dayTotalMins)}</span>
                      </div>
                    ) : isUberDay ? (
                      <div className="px-1.5 py-0.5 rounded-md bg-emerald-500 text-white text-[10px] font-bold flex items-center justify-between gap-1 truncate">
                        <span>UBER</span>
                        <span className="font-mono hidden sm:inline">{info ? rs(info.uber) : ''}</span>
                      </div>
                    ) : info?.type === 'PACKAGE' ? (
                      <div className="px-1.5 py-0.5 rounded-md bg-sky-600 text-white text-[10px] font-bold">PACKAGE</div>
                    ) : info?.type === 'OFF_PAID' ? (
                      <div className="px-1.5 py-0.5 rounded-md bg-slate-500 text-white text-[10px] font-bold truncate" title="Car rented out: off, paid (not LOP)">
                        OFF · CAR RENTED
                      </div>
                    ) : info?.type === 'LOP' ? (
                      <div className="px-1.5 py-0.5 rounded-md bg-rose-500 text-white text-[10px] font-bold">LOP</div>
                    ) : isLeave ? (
                      <div className="px-1.5 py-0.5 rounded-md bg-violet-500 text-white text-[10px] font-bold">LEAVE</div>
                    ) : null}

                    {/* Extra lines (desktop) */}
                    {hasNavy && info && info.uber > 0 && (
                      <div className="hidden sm:block px-1 rounded bg-emerald-100 text-emerald-800 text-[9px] font-extrabold font-mono truncate">
                        + Uber {rs(info.uber)}
                      </div>
                    )}
                    {hasNavy && dayExtraMins > 0 && (
                      <div className="hidden sm:block px-1 rounded bg-amber-100 text-amber-800 text-[9px] font-extrabold font-mono truncate">
                        +{formatDurationMinutes(dayExtraMins)} extra
                      </div>
                    )}
                    {info && info.incentive > 0 && (
                      <div className="hidden sm:block px-1 rounded bg-amber-100 text-amber-800 text-[9px] font-extrabold font-mono truncate">
                        +{rs(info.incentive)} incentive
                      </div>
                    )}
                    {(info?.leavePending || info?.regPending) && (
                      <div className="px-1 rounded bg-amber-400 text-amber-950 text-[9px] font-extrabold truncate">
                        {info?.leavePending ? 'Leave asked' : 'Reg. asked'}
                      </div>
                    )}

                    {/* Small icons: what else happened that day */}
                    {(ex?.fuel || ex?.service || (isAdmin && ex?.expensePending) || (isAdmin && rentByDate.has(dateStr)) || missingEarnings || missingReading) ? (
                      <div className="mt-auto flex flex-wrap items-center gap-1 text-[11px] leading-none">
                        {ex?.fuel ? <span title={`Fuel ${rs(ex.fuel)}`}>⛽</span> : null}
                        {ex?.service ? <span title={`Service ${rs(ex.service)}`}>🔧</span> : null}
                        {isAdmin && ex?.expensePending ? <span title={`Expense claim ${rs(ex.expensePending)} waiting`}>💸</span> : null}
                        {isAdmin && rentByDate.has(dateStr)
                          ? rentByDate.get(dateStr)!.map((rd) => {
                              const icon = rd.type === 'PACKAGE' ? '🧳' : rd.type === 'DAILY' ? '🚗' : '🌙';
                              const name = rd.type === 'PACKAGE' ? 'Package' : rd.type === 'DAILY' ? 'Rented out' : 'Night rent';
                              const tone =
                                rd.type === 'PACKAGE' ? 'bg-sky-50 text-sky-800' : rd.type === 'DAILY' ? 'bg-teal-50 text-teal-800' : 'bg-indigo-50 text-indigo-800';
                              const rkm = rd.type === 'NIGHT' ? Number(rd.rental.km || 0) : 0;
                              return (
                                <span
                                  key={`${rd.rental.id}-${dateStr}`}
                                  className={`inline-flex items-center gap-0.5 px-1 rounded text-[9px] font-bold ${tone}`}
                                  title={`${name} ${rs(rd.amount)}${rd.rental.renter_name ? ` · ${rd.rental.renter_name}` : ''}${
                                    rkm ? ` · renter drove ${rkm} km (not costed)` : ''
                                  }`}
                                >
                                  {icon} {rs(rd.amount)}
                                  {rkm ? <span className="hidden sm:inline font-mono font-normal"> · {Math.round(rkm)} km</span> : null}
                                </span>
                              );
                            })
                          : null}
                        {missingEarnings || missingReading ? (
                          <span title={missingEarnings ? 'Uber earnings missing' : 'No odometer reading'}>⚠️</span>
                        ) : null}
                        {ex?.km ? (
                          <span
                            className="hidden sm:inline text-[9px] font-mono text-slate-500"
                            title={ex.kmDays > 1 ? `Odometer reading covers ${ex.kmDays} days (no readings on the days before)` : 'Km from this day\'s odometer reading'}
                          >
                            {Math.round(ex.km)} km{ex.kmDays > 1 ? ` (${ex.kmDays} days)` : ''}
                          </span>
                        ) : null}
                      </div>
                    ) : ex?.km ? (
                      <div className="mt-auto hidden sm:block text-[9px] font-mono text-slate-500">
                        {Math.round(ex.km)} km{ex.kmDays > 1 ? ` (${ex.kmDays} days)` : ''}
                      </div>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>
            </>
          )}
        </div>
      </Card>

      {/* MARK / EDIT NAVY DUTY MODAL */}
      <Modal
        isOpen={isDayModalOpen && Boolean(activeDate)}
        onClose={() => setIsDayModalOpen(false)}
        title={activeDate ? formatDateIST(activeDate) : 'Day'}
        subtitle="Fix the whole day, or mark a Navy shift with start and end time (IST)"
      >
        <div className="space-y-4">
          {formError && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          {/* DAY SUMMARY FIRST, THEN ACTIONS (Navy form only opens when chosen) */}
          {isAdmin && activeDate && (() => {
            const info = statusDriverId ? dayInfoByDate.get(activeDate) : undefined;
            const isPastOrToday = activeDate <= todayIST;
            const worked = info?.type === 'NAVY' || info?.type === 'UBER' || info?.type === 'PACKAGE' || info?.type === 'OFF_PAID';
            const statusText = !statusDriverId
              ? 'Pick a driver at the top to see this day'
              : info?.type === 'NAVY'
              ? `Navy day${info.uber > 0 ? ` · evening Uber ${formatCurrencyINR(info.uber)}` : ''}`
              : info?.type === 'UBER'
              ? `Uber day · ${info.uber > 0 ? formatCurrencyINR(info.uber) : 'earnings missing'}`
              : info?.type === 'PACKAGE'
              ? 'Package trip · worked day'
              : info?.type === 'OFF_PAID'
              ? 'Off · car rented out (paid, not LOP)'
              : info?.type === 'PAID_LEAVE' || info?.leaveApproved
              ? 'Paid leave'
              : info?.type === 'LOP'
              ? 'LOP · no shift, no leave (₹500 cut)'
              : activeDate === todayIST
              ? 'Today · nothing logged yet'
              : activeDate > todayIST
              ? 'Upcoming day'
              : 'No record';
            const tone =
              info?.type === 'NAVY'
                ? 'bg-blue-50 border-blue-200 text-blue-900'
                : info?.type === 'UBER'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : info?.type === 'PACKAGE'
                ? 'bg-sky-50 border-sky-200 text-sky-900'
                : info?.type === 'OFF_PAID'
                ? 'bg-slate-50 border-slate-300 text-slate-800'
                : info?.type === 'LOP'
                ? 'bg-rose-50 border-rose-200 text-rose-900'
                : info?.type === 'PAID_LEAVE' || info?.leaveApproved
                ? 'bg-violet-50 border-violet-200 text-violet-900'
                : 'bg-slate-50 border-slate-200 text-slate-800';
            return (
              <div className="space-y-3">
                <div className={`p-4 rounded-2xl border ${tone}`}>
                  <div className="text-[11px] font-bold uppercase tracking-wider opacity-70">This day</div>
                  <div className="text-lg font-extrabold mt-0.5">{statusText}</div>
                  {info && info.incentive > 0 && (
                    <div className="text-xs font-semibold mt-0.5">Incentive earned: {formatCurrencyINR(info.incentive)}</div>
                  )}
                  {info?.hasOverride && (
                    <div className="text-xs font-semibold mt-1">Set by admin on the calendar.</div>
                  )}
                </div>

                {/* Rentals on this day: night rent, package, daily rent (company income, not driver pay) */}
                <div className="p-3 rounded-xl bg-indigo-50 border border-indigo-200 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-indigo-900">🚗 Rentals &amp; packages</span>
                    {activeDate <= todayIST && !isLockedDate(activeDate) && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setEditingRental(null);
                          setRentDefaultType(undefined);
                          setRentDialogOpen(true);
                        }}
                      >
                        + Add
                      </Button>
                    )}
                  </div>
                  {(rentByDate.get(activeDate) || []).length === 0 ? (
                    <p className="text-xs text-indigo-800/80">No rental or package on this day.</p>
                  ) : (
                    (rentByDate.get(activeDate) || []).map((rd) => {
                      const r = rd.rental;
                      const kind = rd.type === 'PACKAGE' ? '🧳 Package' : rd.type === 'DAILY' ? '🚗 Daily rent' : '🌙 Night rent';
                      const range =
                        rd.type === 'NIGHT'
                          ? ''
                          : ` · ${formatDateIST(r.rental_date)} → ${r.end_date ? formatDateIST(r.end_date) : 'still out'}`;
                      return (
                        <button
                          key={r.id}
                          type="button"
                          onClick={() => {
                            setEditingRental(r);
                            setRentDialogOpen(true);
                          }}
                          className="w-full text-left flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-white border border-indigo-100 hover:border-indigo-300"
                        >
                          <span className="text-xs font-semibold text-slate-700">
                            {kind}
                            {r.renter_name ? ` · ${r.renter_name}` : ''}
                            {range}
                            {rd.type === 'NIGHT' && r.km ? ` · ${r.km} km` : ''}
                          </span>
                          <span className="text-sm font-extrabold text-indigo-900 whitespace-nowrap">
                            {formatCurrencyINR(rd.amount)}
                            {rd.type !== 'NIGHT' && <span className="block text-[10px] font-semibold text-slate-500 text-right">this day</span>}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>

                {dayActionMsg && (
                  <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold">{dayActionMsg}</div>
                )}
                {isLockedDate(activeDate) && (
                  <p className="text-xs font-semibold text-rose-700">This month is closed. Unlock it in Accounts → Bills &amp; Automation to change it.</p>
                )}

                {info?.leaveIds.map((id) => (
                  <div key={id} className="flex items-center justify-between gap-2 p-3 rounded-xl bg-amber-50 border border-amber-200">
                    <span className="text-sm font-bold text-amber-900">Leave request waiting</span>
                    <div className="flex gap-1.5">
                      <Button type="button" size="sm" variant="primary" disabled={dayActionBusy} onClick={() => reviewRequest('leave', id, 'approve')}>Approve</Button>
                      <Button type="button" size="sm" variant="outline" disabled={dayActionBusy} onClick={() => reviewRequest('leave', id, 'reject')}>Reject</Button>
                    </div>
                  </div>
                ))}
                {info?.regIds.map((id) => (
                  <div key={id} className="flex items-center justify-between gap-2 p-3 rounded-xl bg-amber-50 border border-amber-200">
                    <span className="text-sm font-bold text-amber-900">Regularisation waiting</span>
                    <div className="flex gap-1.5">
                      <Button type="button" size="sm" variant="primary" disabled={dayActionBusy} onClick={() => reviewRequest('reg', id, 'approve')}>Approve</Button>
                      <Button type="button" size="sm" variant="outline" disabled={dayActionBusy} onClick={() => reviewRequest('reg', id, 'reject')}>Reject</Button>
                    </div>
                  </div>
                ))}

                {statusDriverId && !showNavyForm && (
                  <div className="space-y-2.5">
                    <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">What do you want to do?</div>

                    {info?.hasOverride && (
                      <button
                        type="button"
                        disabled={dayActionBusy}
                        onClick={clearDayLeaveMark}
                        className="w-full h-12 rounded-xl border-2 border-rose-300 bg-white text-rose-700 text-sm font-bold hover:bg-rose-50"
                      >
                        Clear this {info.type === 'LOP' ? 'LOP' : 'leave'} mark (undo)
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        if (activeDate) resetFormForDate(activeDate);
                        setShowNavyForm(true);
                      }}
                      className="w-full h-12 rounded-xl bg-blue-500 text-white text-sm font-bold hover:bg-blue-600"
                    >
                      {info?.type === 'NAVY' ? 'Add another Navy shift' : 'Mark a Navy shift'}
                    </button>

                    {isAdmin && activeDate && activeDate <= todayIST && !isLockedDate(activeDate) && (
                      <div className="grid grid-cols-3 gap-2">
                        {([
                          ['NIGHT', '🌙 Night rent'],
                          ['PACKAGE', '🧳 Package'],
                          ['DAILY', '🚗 Daily rent'],
                        ] as [RentalType, string][]).map(([t, label]) => (
                          <button
                            key={t}
                            type="button"
                            onClick={() => {
                              setEditingRental(null);
                              setRentDefaultType(t);
                              setRentDialogOpen(true);
                            }}
                            className="h-11 rounded-xl border-2 border-indigo-200 bg-indigo-50 text-indigo-900 text-xs sm:text-sm font-bold hover:bg-indigo-100"
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    )}

                    {isPastOrToday && info?.type !== 'NAVY' && (
                      <div className="flex gap-2">
                        <input
                          type="number"
                          inputMode="decimal"
                          min="0"
                          value={dayUberInput}
                          onChange={(e) => setDayUberInput(e.target.value)}
                          placeholder={info?.type === 'UBER' && info.uber > 0 ? `Uber earnings (now ${formatCurrencyINR(info.uber)})` : 'Uber earnings ₹'}
                          className="flex-1 min-w-0 h-12 px-3 rounded-xl border border-slate-300 bg-white text-sm font-mono"
                        />
                        <Button type="button" variant="outline" disabled={dayActionBusy || !dayUberInput} onClick={addDayUberEarnings}>
                          {info?.type === 'UBER' && info.uber > 0 ? 'Change' : 'Save Uber'}
                        </Button>
                      </div>
                    )}

                    {!worked && !info?.hasOverride && (
                      <>
                        <input
                          type="text"
                          value={dayReasonInput}
                          onChange={(e) => setDayReasonInput(e.target.value)}
                          placeholder="Reason for leave / LOP (optional)"
                          className="w-full h-11 px-3 rounded-xl border border-slate-300 bg-white text-sm"
                        />
                        <div className="grid grid-cols-2 gap-2">
                          <Button type="button" variant="outline" disabled={dayActionBusy || info?.type === 'PAID_LEAVE'} onClick={() => setDayLeaveType('paid')}>
                            Mark paid leave
                          </Button>
                          {isPastOrToday && (
                            <Button type="button" variant="outline" disabled={dayActionBusy || info?.type === 'LOP'} onClick={() => setDayLeaveType('lop')}>
                              Mark LOP
                            </Button>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })()}

          {/* EXISTING NAVY SHIFTS ON THIS DATE */}
          {activeDateNavySessions.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-600 uppercase tracking-wider">
                  Marked Navy Shifts ({activeDateNavySessions.length})
                </span>
                {editingSessionId && activeDate && (
                  <button
                    type="button"
                    onClick={() => resetFormForDate(activeDate)}
                    className="text-xs text-blue-600 font-bold hover:underline"
                  >
                    + Add New Shift Instead
                  </button>
                )}
              </div>

              <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden bg-slate-50/70">
                {activeDateNavySessions.map((s) => {
                  const drv = driverMap.get(s.driver_id);
                  const veh = s.vehicle_id ? vehicleMap.get(s.vehicle_id) : undefined;
                  const calc = calculateWorkingHours(s.start_time, s.end_time);
                  const mins = s.total_working_minutes ? Number(s.total_working_minutes) : calc.totalMinutes;
                  const rev = calculateNavyContractRevenue(mins, navySettings);

                  return (
                    <div
                      key={s.id}
                      className={`p-3 flex items-center justify-between gap-2 text-xs ${
                        editingSessionId === s.id ? 'bg-blue-50' : ''
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="font-bold text-slate-900 flex items-center gap-1.5 flex-wrap">
                          <ShieldCheck className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                          <span>{drv?.full_name || 'Driver'}</span>
                          <Badge variant="info" size="sm">
                            {formatDurationMinutes(mins)}
                          </Badge>
                          {rev.extraMinutes > 0 && (
                            <span className="text-[10px] font-bold bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded">
                              +{rev.extraHoursText} extra
                            </span>
                          )}
                        </div>
                        <div className="text-slate-500 font-mono mt-0.5">
                          {formatTimeIST(s.start_time)} &rarr; {s.end_time ? formatTimeIST(s.end_time) : 'Active'}
                          {veh ? ` • ${veh.registration_number}` : ''}
                        </div>
                        {isAdmin && (
                          <div className="text-emerald-700 font-mono font-bold mt-0.5">
                            Revenue: {formatCurrencyINR(rev.totalRevenue)}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleEditExistingSession(s)}
                          className="p-1.5 rounded-lg bg-white border border-slate-200 text-blue-600 hover:bg-blue-50 transition-colors"
                          title="Edit start/end time"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteSession(s.id)}
                          className="p-1.5 rounded-lg bg-white border border-slate-200 text-rose-600 hover:bg-rose-50 transition-colors"
                          title="Remove Navy duty"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* ADD / EDIT NAVY DUTY FORM */}
          {(showNavyForm || !statusDriverId) ? (
          <form onSubmit={handleSaveNavyMark} className="space-y-3.5 pt-2 border-t border-slate-200">
            <div className="text-xs font-extrabold text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
              <PlusCircle className="w-3.5 h-3.5 text-blue-600" />
              <span>{editingSessionId ? 'Edit Marked Navy Duty Time' : 'Mark Navy Duty'}</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {isAdmin && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1 uppercase tracking-wider">
                    Driver *
                  </label>
                  <select
                    value={formDriverId}
                    onChange={(e) => {
                      const id = e.target.value;
                      setFormDriverId(id);
                      const d = driverMap.get(id);
                      if (d?.assigned_vehicle_id) setFormVehicleId(d.assigned_vehicle_id);
                    }}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm text-slate-900 focus:ring-2 focus:ring-blue-500 focus:outline-none"
                    required
                  >
                    {drivers.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.full_name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className={isAdmin ? '' : 'sm:col-span-2'}>
                <label className="block text-xs font-semibold text-slate-700 mb-1 uppercase tracking-wider">
                  Vehicle
                </label>
                <select
                  value={formVehicleId}
                  onChange={(e) => setFormVehicleId(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm text-slate-900 focus:ring-2 focus:ring-blue-500 focus:outline-none"
                >
                  <option value="">Assigned Fleet Vehicle</option>
                  {vehicles.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.registration_number} — {v.model}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* START TIME & END TIME (IST) */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1 uppercase tracking-wider flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5 text-blue-600" />
                  <span>Start Time (IST) *</span>
                </label>
                <input
                  type="time"
                  value={formStartTime}
                  onChange={(e) => setFormStartTime(e.target.value)}
                  className="w-full px-3 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-sm font-mono font-bold text-slate-900 focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1 uppercase tracking-wider flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5 text-blue-600" />
                  <span>End Time (IST) *</span>
                </label>
                <input
                  type="time"
                  value={formEndTime}
                  onChange={(e) => {
                    const val = e.target.value;
                    setFormEndTime(val);
                    if (val && formStartTime && val <= formStartTime) {
                      setFormNextDayEnd(true);
                    }
                  }}
                  className="w-full px-3 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-sm font-mono font-bold text-slate-900 focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  required
                />
              </div>
            </div>

            <label className="inline-flex items-center gap-2 text-xs text-slate-600 font-medium cursor-pointer">
              <input
                type="checkbox"
                checked={formNextDayEnd}
                onChange={(e) => setFormNextDayEnd(e.target.checked)}
                className="rounded border-slate-300 text-blue-600"
              />
              <span>End time is next morning (+1 day overnight shift)</span>
            </label>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1 uppercase tracking-wider">
                Notes <span className="text-slate-400 font-normal lowercase">(optional)</span>
              </label>
              <input
                type="text"
                value={formNotes}
                onChange={(e) => setFormNotes(e.target.value)}
                placeholder="e.g. Navy Contract Duty"
                className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm text-slate-900 focus:ring-2 focus:ring-blue-500 focus:outline-none"
              />
            </div>

            {/* LIVE DURATION (AND ADMIN-ONLY REVENUE) PREVIEW */}
            {liveFormPreview && liveFormPreview.valid && (
              <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-xs space-y-1">
                <div className="flex items-center justify-between text-blue-900">
                  <span className="font-semibold">Shift Working Duration:</span>
                  <span className="font-mono font-black text-sm">{liveFormPreview.durationText}</span>
                </div>
                {liveFormPreview.rev.extraMinutes > 0 && (
                  <div className="flex items-center justify-between text-amber-800">
                    <span>Extra Hours (beyond {navySettings.baseHours}h):</span>
                    <span className="font-mono font-bold">+{liveFormPreview.rev.extraHoursText}</span>
                  </div>
                )}
                {isAdmin && (
                  <div className="pt-1 border-t border-blue-200 flex items-center justify-between text-emerald-800 font-black">
                    <span>Navy Contract Revenue:</span>
                    <span className="font-mono text-sm">
                      {formatCurrencyINR(liveFormPreview.rev.totalRevenue)}
                    </span>
                  </div>
                )}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
              <Button
                type="button"
                variant="outline"
                onClick={() => (statusDriverId ? setShowNavyForm(false) : setIsDayModalOpen(false))}
              >
                {statusDriverId ? 'Back' : 'Close'}
              </Button>
              <Button
                type="submit"
                variant="primary"
                isLoading={isSaving}
                leftIcon={<CheckCircle2 className="w-4 h-4" />}
              >
                {editingSessionId ? 'Update Navy Duty' : 'Mark Navy Duty'}
              </Button>
            </div>
          </form>
          ) : (
            <div className="flex justify-end pt-2 border-t border-slate-100">
              <Button type="button" variant="outline" onClick={() => setIsDayModalOpen(false)}>
                Close
              </Button>
            </div>
          )}
        </div>
      </Modal>

      {/* DRIVER: tapped day → status + leave / regularise requests (admin approves) */}
      {!isAdmin && driverDayDate && (() => {
        const info = dayInfoByDate.get(driverDayDate);
        const isPast = driverDayDate < todayIST;
        const statusText =
          info?.type === 'NAVY'
            ? 'Navy duty day'
            : info?.type === 'UBER'
            ? `Uber day · ${formatCurrencyINR(info.uber)}`
            : info?.type === 'PACKAGE'
            ? 'Package trip (worked day)'
            : info?.type === 'OFF_PAID'
            ? 'Off: car rented out. You are paid for this day.'
            : info?.type === 'PAID_LEAVE' || info?.leaveApproved
            ? 'Leave (approved)'
            : info?.type === 'LOP'
            ? 'LOP: no shift and no leave, ₹500 will be cut'
            : driverDayDate === todayIST
            ? 'Today'
            : 'Upcoming day';
        const worked = info?.type === 'NAVY' || info?.type === 'UBER' || info?.type === 'PACKAGE' || info?.type === 'OFF_PAID';
        return (
          <Modal isOpen onClose={() => setDriverDayDate(null)} title={formatDateIST(driverDayDate)} subtitle={statusText}>
            <div className="space-y-3">
              {(info?.leavePending || info?.regPending) && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-sm font-semibold">
                  {info?.leavePending ? 'Leave request is waiting for admin approval.' : 'Regularisation request is waiting for admin approval.'}
                </div>
              )}
              {isPast && !worked && (
                <button
                  type="button"
                  onClick={() => {
                    setRegDate(driverDayDate);
                    setDriverDayDate(null);
                  }}
                  className="w-full h-14 rounded-2xl bg-blue-500 text-white text-base font-bold"
                >
                  I worked this day (regularise)
                </button>
              )}
              {!worked && (
                <button
                  type="button"
                  onClick={() => {
                    setLeaveDate(driverDayDate);
                    setDriverDayDate(null);
                  }}
                  className="w-full h-14 rounded-2xl border border-slate-300 bg-white text-slate-800 text-base font-bold"
                >
                  Apply leave for this day
                </button>
              )}
              {worked && (
                <p className="text-sm text-slate-600">
                  This day is already counted as worked. If something is wrong, tell the admin.
                </p>
              )}
              <button
                type="button"
                onClick={() => setDriverDayDate(null)}
                className="w-full h-11 text-sm font-semibold text-slate-500"
              >
                Close
              </button>
            </div>
          </Modal>
        );
      })()}

      {!isAdmin && driverId && (
        <>
          <ApplyLeaveDialog
            driverId={driverId}
            isOpen={Boolean(leaveDate)}
            initialDate={leaveDate}
            onClose={() => setLeaveDate(null)}
            onSubmitted={() => loadCalendarData()}
          />
          <RegulariseDayDialog
            driverId={driverId}
            defaultVehicleId={(drivers.find((d) => d.id === driverId) as any)?.assigned_vehicle_id || null}
            isOpen={Boolean(regDate)}
            initialDate={regDate}
            onClose={() => setRegDate(null)}
            onSubmitted={() => loadCalendarData()}
          />
        </>
      )}
      {isAdmin && (
        <NightRentDialog
          isOpen={rentDialogOpen}
          editing={editingRental}
          defaultDate={activeDate || undefined}
          defaultType={rentDefaultType}
          onClose={() => {
            setRentDialogOpen(false);
            setEditingRental(null);
            setRentDefaultType(undefined);
          }}
          onSaved={() => setRentTick((t) => t + 1)}
        />
      )}
    </div>
  );
};

