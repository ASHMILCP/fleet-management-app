'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { FleetStore, canDriverModifyEntry } from '@/lib/store';
import { useDriverLang } from '@/lib/i18n/driver';
import { getOfflineQueue, isDeviceOnline } from '@/lib/offlineQueue';
import {
  Profile,
  FuelLog,
  UberEarning,
  Vehicle,
  VehicleOdometerLog,
  VehicleServiceLog,
  DriverExpense,
  ServiceIssueReport,
  DriverTodaySummary,
  DutySession,
} from '@/types';
import { computeVehicleServiceStatus } from '@/lib/service';
import {
  getTodayDateIST,
  getYesterdayDateIST,
  isTodayOrYesterdayIST,
  formatTimeIST,
  formatCurrencyINR,
} from '@/lib/timezone';
import { DutyToggle } from '@/components/driver/DutyToggle';
import { AddFuelDialog } from '@/components/driver/AddFuelDialog';
import { AddUberEarningsDialog } from '@/components/driver/AddUberEarningsDialog';
import { AddOdometerDialog } from '@/components/driver/AddOdometerDialog';
import { AddExpenseDialog } from '@/components/driver/AddExpenseDialog';
import { ReportServiceIssueDialog } from '@/components/driver/ReportServiceIssueDialog';
import { ApplyLeaveDialog } from '@/components/driver/ApplyLeaveDialog';
import { RegulariseDayDialog } from '@/components/driver/RegulariseDayDialog';
import { MonthEarningsBarCard } from '@/components/driver/MonthEarningsBarCard';
import type { DriverMonthlyPaySummary } from '@/lib/server/payEngine';
import { AddServiceDialog, SERVICE_TYPE_LABELS } from '@/components/shared/AddServiceDialog';
import { TodaySummaryCard } from '@/components/driver/TodaySummaryCard';
import { deleteTripAction } from '@/actions/trips';
import { deleteFuelLogAction } from '@/actions/fuel';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import {
  Fuel,
  PlusCircle,
  Car,
  Calendar,
  CalendarDays,
  ArrowRight,
  Trash2,
  Edit2,
  History,
  Gauge,
  Wrench,
  AlertTriangle,
  CheckCircle2,
  Receipt,
  Lock,
  WifiOff,
  RefreshCw,
  Languages,
  CalendarOff,
  Clock,
} from 'lucide-react';

export default function DriverDashboard() {
  const router = useRouter();
  const { lang, toggleLang, t } = useDriverLang();
  const [currentUser, setCurrentUser] = useState<Profile | null>(null);
  const [isFuelDialogOpen, setIsFuelDialogOpen] = useState(false);
  const [isUberDialogOpen, setIsUberDialogOpen] = useState(false);
  const [isOdometerDialogOpen, setIsOdometerDialogOpen] = useState(false);
  const [isServiceDialogOpen, setIsServiceDialogOpen] = useState(false);
  const [isExpenseDialogOpen, setIsExpenseDialogOpen] = useState(false);
  const [isIssueDialogOpen, setIsIssueDialogOpen] = useState(false);
  const [isLeaveDialogOpen, setIsLeaveDialogOpen] = useState(false);
  const [isRegulariseDialogOpen, setIsRegulariseDialogOpen] = useState(false);
  const [regularisePrefillSession, setRegularisePrefillSession] = useState<DutySession | null>(null);

  const [editingFuel, setEditingFuel] = useState<FuelLog | null>(null);
  const [editingUber, setEditingUber] = useState<UberEarning | null>(null);
  const [editingOdometer, setEditingOdometer] = useState<VehicleOdometerLog | null>(null);
  const [editingService, setEditingService] = useState<VehicleServiceLog | null>(null);
  const [editingExpense, setEditingExpense] = useState<DriverExpense | null>(null);

  const [online, setOnline] = useState<boolean>(true);
  const [pendingSyncCount, setPendingSyncCount] = useState<number>(0);
  const [isSyncingQueue, setIsSyncingQueue] = useState<boolean>(false);

  const [todaySummary, setTodaySummary] = useState<DriverTodaySummary>({
    dutySession: null,
    startTime: null,
    endTime: null,
    workingHoursText: '0h 00m',
    workingHoursDecimal: 0,
    totalTrips: 0,
    totalKm: 0,
    fuelExpense: 0,
    fuelCostPerKm: 0,
    uberEarnings: 0,
    uberRent: 0,
    tripEarnings: 0,
    totalEarnings: 0,
    netEarnings: 0,
  });
  const [todayFuelLogs, setTodayFuelLogs] = useState<FuelLog[]>([]);
  const [recentUberLogs, setRecentUberLogs] = useState<UberEarning[]>([]);
  const [recentOdometerLogs, setRecentOdometerLogs] = useState<VehicleOdometerLog[]>([]);
  const [recentExpenses, setRecentExpenses] = useState<DriverExpense[]>([]);
  const [recentIssues, setRecentIssues] = useState<ServiceIssueReport[]>([]);
  const [driverVehicle, setDriverVehicle] = useState<Vehicle | null>(null);
  const [vehicleServiceLogs, setVehicleServiceLogs] = useState<VehicleServiceLog[]>([]);
  const [paySummary, setPaySummary] = useState<DriverMonthlyPaySummary | null>(null);
  const [refreshIndex, setRefreshIndex] = useState(0);
  // Home layout: 'simple' (default), 'classic' (old layout, switch in Me), 'records' (history lists, from Log)
  const [homeView, setHomeView] = useState<'simple' | 'classic' | 'records'>('simple');
  const [isAddSheetOpen, setIsAddSheetOpen] = useState(false);
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('view') === 'records') setHomeView('records');
      else if (window.localStorage.getItem('fp_driver_home') === 'classic') setHomeView('classic');
      const open = params.get('open');
      if (open === 'leave') setIsLeaveDialogOpen(true);
      if (open === 'regularise') setIsRegulariseDialogOpen(true);
      if (open === 'fuel') setIsFuelDialogOpen(true);
      if (open === 'expense') setIsExpenseDialogOpen(true);
      if (open === 'issue') setIsIssueDialogOpen(true);
    } catch {
      // ignore
    }
  }, []);

  const refreshQueueStatus = useCallback(() => {
    setOnline(isDeviceOnline());
    setPendingSyncCount(getOfflineQueue().length);
  }, []);

  const refreshData = useCallback(async () => {
    refreshQueueStatus();
    await FleetStore.syncWithSupabase();
    refreshQueueStatus();

    const user = FleetStore.getCurrentUser();
    if (!user || !user.id) {
      router.push('/login');
      return;
    }
    setCurrentUser(user);

    try {
      const [summary, allFuel, allUber, allOdometer, allService, allExpenses, allIssues] = await Promise.all([
        FleetStore.fetchDriverTodaySummaryAsync(user.id),
        FleetStore.fetchFuelLogsAsync(),
        FleetStore.fetchUberEarningsAsync(),
        FleetStore.fetchOdometerLogsAsync(),
        FleetStore.fetchServiceLogsAsync(),
        FleetStore.fetchDriverExpensesAsync(),
        FleetStore.fetchServiceIssuesAsync(),
      ]);

      setTodaySummary(summary);

      const allVeh = FleetStore.getVehicles();
      const driverVehicleId = summary?.dutySession?.vehicle_id || user.assigned_vehicle_id || allVeh[0]?.id;
      const vehObj = allVeh.find((v) => v.id === driverVehicleId) || null;
      setDriverVehicle(vehObj);

      const vehServices = driverVehicleId
        ? allService.filter((s) => s.vehicle_id === driverVehicleId)
        : allService;
      setVehicleServiceLogs(vehServices);

      const today = getTodayDateIST();
      fetch(
        `/api/accounts/pay-summary?driverId=${encodeURIComponent(
          user.id
        )}&month=${encodeURIComponent(today.slice(0, 7))}&view=driver_mtd`
      )
        .then((r) => (r.ok ? r.json() : null))
        .then((ps) => {
          if (ps && ps.totals) {
            setPaySummary(ps);
            if (typeof window !== 'undefined' && typeof ps.today?.current_pct === 'number') {
              const key = `fleet_last_slab_pct_${user.id}_${today}`;
              if (!localStorage.getItem(key)) {
                localStorage.setItem(key, String(ps.today.current_pct));
              }
            }
          }
        })
        .catch(() => null);
      const userFuelToday = allFuel.filter(
        (f) => f.driver_id === user.id && isTodayOrYesterdayIST(f.log_date)
      );
      setTodayFuelLogs(userFuelToday);

      const userUberRecent = allUber
        .filter((u) => u.driver_id === user.id && isTodayOrYesterdayIST(u.earnings_date))
        .sort((a, b) => {
          if (a.earnings_date !== b.earnings_date) {
            return b.earnings_date > a.earnings_date ? 1 : -1;
          }
          return (b.created_at || '').localeCompare(a.created_at || '');
        });
      setRecentUberLogs(userUberRecent);

      const userOdoRecent = allOdometer
        .filter(
          (o) =>
            isTodayOrYesterdayIST(o.log_date) &&
            (o.driver_id === user.id || (driverVehicleId && o.vehicle_id === driverVehicleId))
        )
        .sort((a, b) => (b.log_date > a.log_date ? 1 : b.log_date < a.log_date ? -1 : 0));
      setRecentOdometerLogs(userOdoRecent);

      setRecentExpenses(allExpenses.filter((e) => e.driver_id === user.id).slice(0, 10));
      setRecentIssues(
        allIssues
          .filter((i) => i.driver_id === user.id || (driverVehicleId && i.vehicle_id === driverVehicleId))
          .slice(0, 10)
      );
      void today;
    } catch (err) {
      console.error('Error refreshing driver data:', err);
    }
  }, [router, refreshQueueStatus]);

  useEffect(() => {
    refreshData();
  }, [refreshData, refreshIndex]);

  useEffect(() => {
    const handleOnline = async () => {
      refreshQueueStatus();
      setIsSyncingQueue(true);
      try {
        await FleetStore.syncOfflineQueueAsync();
      } finally {
        setIsSyncingQueue(false);
        setRefreshIndex((prev) => prev + 1);
      }
    };
    const handleOffline = () => refreshQueueStatus();
    const handleQueueChange = () => refreshQueueStatus();

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('fleet-offline-queue-changed', handleQueueChange);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('fleet-offline-queue-changed', handleQueueChange);
    };
  }, [refreshQueueStatus]);

  const handleManualSync = async () => {
    setIsSyncingQueue(true);
    try {
      await FleetStore.syncOfflineQueueAsync();
      setRefreshIndex((prev) => prev + 1);
    } finally {
      setIsSyncingQueue(false);
    }
  };

  const handleStateChange = () => {
    setRefreshIndex((prev) => prev + 1);
  };

  const handleDeleteUber = async (uber: UberEarning) => {
    if (!canDriverModifyEntry(uber.created_at, uber.driver_id, currentUser?.id)) {
      alert(t.lockedAfter24h);
      return;
    }
    if (!window.confirm('Are you sure you want to delete this Uber entry?')) return;
    try {
      const cleanId = uber.id.startsWith('uber-') ? uber.id.replace('uber-', '') : uber.id;
      await Promise.all([
        FleetStore.deleteTripAsync(cleanId),
        FleetStore.deleteUberEarningAsync(cleanId),
        deleteTripAction(cleanId),
      ]);
      handleStateChange();
    } catch (err: any) {
      alert('Could not delete Uber entry: ' + (err.message || 'Error'));
    }
  };

  const handleDeleteFuel = async (fuel: FuelLog) => {
    if (!canDriverModifyEntry(fuel.created_at, fuel.driver_id, currentUser?.id)) {
      alert(t.lockedAfter24h);
      return;
    }
    if (!window.confirm('Are you sure you want to delete this fuel record?')) return;
    try {
      await Promise.all([
        FleetStore.deleteFuelLogAsync(fuel.id),
        deleteFuelLogAction(fuel.id),
      ]);
      handleStateChange();
    } catch (err: any) {
      alert('Could not delete fuel entry: ' + (err.message || 'Error'));
    }
  };

  const handleDeleteOdometer = async (odo: VehicleOdometerLog) => {
    if (!canDriverModifyEntry(odo.created_at, odo.driver_id, currentUser?.id)) {
      alert(t.lockedAfter24h);
      return;
    }
    if (!window.confirm('Delete this odometer reading?')) return;
    try {
      await FleetStore.deleteOdometerLogAsync(odo.id);
      handleStateChange();
    } catch (err: any) {
      alert('Could not delete odometer reading: ' + (err.message || 'Error'));
    }
  };

  const handleDeleteExpense = async (exp: DriverExpense) => {
    if (exp.status !== 'PENDING' || !canDriverModifyEntry(exp.created_at, exp.driver_id, currentUser?.id)) {
      alert(t.lockedAfter24h);
      return;
    }
    if (!window.confirm('Delete this expense entry?')) return;
    await FleetStore.deleteDriverExpenseAsync(exp.id);
    handleStateChange();
  };

  const handleDeleteService = async (svc: VehicleServiceLog) => {
    if (!canDriverModifyEntry(svc.created_at, svc.logged_by_id, currentUser?.id)) {
      alert(t.lockedAfter24h);
      return;
    }
    if (!window.confirm('Delete this service record?')) return;
    try {
      await FleetStore.deleteServiceLogAsync(svc.id);
      handleStateChange();
    } catch (err: any) {
      alert('Could not delete service record: ' + (err.message || 'Error'));
    }
  };

  const expenseTypeLabel = (type: DriverExpense['expense_type']): string => {
    switch (type) {
      case 'TOLL':
        return t.expToll;
      case 'PARKING':
        return t.expParking;
      case 'CAR_WASH':
        return t.expCarWash;
      case 'SMALL_REPAIR':
        return t.expSmallRepair;
      default:
        return t.expOther;
    }
  };

  const issueTypeLabel = (type: ServiceIssueReport['issue_type']): string => {
    switch (type) {
      case 'SERVICE_DONE':
        return t.issServiceDone;
      case 'TYRE':
        return t.issTyre;
      case 'BATTERY':
        return t.issBattery;
      case 'NOISE_PROBLEM':
        return t.issNoiseProblem;
      case 'ACCIDENT':
        return t.issAccident;
    }
  };

  const currentMonth = getTodayDateIST().slice(0, 7);
  const monthlyReimbursement = recentExpenses
    .filter((e) => e.expense_date.startsWith(currentMonth) && e.status === 'APPROVED')
    .reduce((sum, e) => sum + Number(e.amount || 0), 0);

  const serviceStatus = driverVehicle ? computeVehicleServiceStatus(driverVehicle) : null;

  // ---------- Simple home helpers ----------
  const L = (en: string, ml: string) => (lang === 'en' ? en : ml);
  const rs = (n: number | null | undefined) => `₹${Math.round(Number(n || 0)).toLocaleString('en-IN')}`;
  const firstName = (currentUser?.full_name || 'Driver').trim().split(/\s+/)[0] || 'Driver';
  const todayIST = getTodayDateIST();
  const yesterdayIST = new Date(Date.parse(`${todayIST}T00:00:00+05:30`) - 86400000)
    .toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const shortDate = (d: string) =>
    new Date(`${d}T00:00:00+05:30`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
  const todayInsight = paySummary?.today;
  const monthLabel = new Date(`${todayIST}T00:00:00+05:30`).toLocaleDateString('en-IN', { month: 'long', timeZone: 'Asia/Kolkata' });

  const todoItems: Array<{ key: string; text: string; action?: string; onClick?: () => void; tone: 'warn' | 'info' }> = [];
  const pastDays = (paySummary?.days || []).filter((d) => d.date < todayIST);
  const lopDays = pastDays.filter((d) => d.day_type === 'LOP');
  if (lopDays.length > 0) {
    todoItems.push({
      key: 'lop',
      text: L(
        `${lopDays.length} day(s) without shift or leave (${lopDays.map((d) => shortDate(d.date)).join(', ')}) — ₹${(lopDays.length * (paySummary?.totals.lop_per_day || 500)).toLocaleString('en-IN')} will be cut`,
        `${lopDays.length} ദിവസം ഷിഫ്റ്റോ ലീവോ ഇല്ല (${lopDays.map((d) => shortDate(d.date)).join(', ')}) — ശമ്പളം കുറയും`
      ),
      action: L('Fix', 'ശരിയാക്കുക'),
      onClick: () => router.push('/driver/profile#requests'),
      tone: 'warn',
    });
  }
  for (const d of pastDays.filter((x) => x.day_type === 'UBER' && Number(x.uber_earnings || 0) === 0).slice(-2)) {
    const canEdit = d.date === yesterdayIST;
    todoItems.push({
      key: `uber-${d.date}`,
      text: canEdit
        ? L(`${shortDate(d.date)}: Uber earnings missing`, `${shortDate(d.date)}: Uber വരുമാനം ചേർത്തിട്ടില്ല`)
        : L(`${shortDate(d.date)}: Uber earnings missing — tell admin`, `${shortDate(d.date)}: Uber വരുമാനം ഇല്ല — അഡ്മിനെ അറിയിക്കുക`),
      action: canEdit ? L('Fix', 'ശരിയാക്കുക') : undefined,
      onClick: canEdit ? () => router.push('/driver/history') : undefined,
      tone: 'warn',
    });
  }
  if (serviceStatus && serviceStatus.status !== 'OK') {
    todoItems.push({
      key: 'service',
      text:
        serviceStatus.status === 'OVERDUE'
          ? L('Car service is overdue — tell admin', 'സർവീസ് സമയം കഴിഞ്ഞു — അഡ്മിനെ അറിയിക്കുക')
          : L(
              `Car service due in ${Math.round(serviceStatus.kmRemaining).toLocaleString('en-IN')} km`,
              `${Math.round(serviceStatus.kmRemaining).toLocaleString('en-IN')} km-ൽ സർവീസ്`
            ),
      tone: 'info',
    });
  }

  return (
    <div className="space-y-5 pb-8">
      {/* OFFLINE / PENDING PWA SYNC BANNER */}
      {(!online || pendingSyncCount > 0) && (
        <div
          className={`p-3.5 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs font-bold ${
            !online
              ? 'bg-amber-50 border-amber-300 text-amber-950'
              : 'bg-blue-50 border-blue-200 text-blue-950'
          }`}
        >
          <div className="flex items-center gap-2">
            <WifiOff className="w-4 h-4 text-amber-600 shrink-0" />
            <span>
              {!online
                ? t.offlineBanner
                : `${pendingSyncCount} ${t.pendingSyncCount}`}
            </span>
          </div>
          {online && pendingSyncCount > 0 && (
            <Button
              type="button"
              size="sm"
              variant="primary"
              onClick={handleManualSync}
              isLoading={isSyncingQueue}
              leftIcon={<RefreshCw className={`w-3.5 h-3.5 ${isSyncingQueue ? 'animate-spin' : ''}`} />}
            >
              {isSyncingQueue ? t.syncing : t.syncNow}
            </Button>
          )}
        </div>
      )}

      {/* ================= SIMPLE HOME (default) ================= */}
      {homeView === 'simple' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex flex-col gap-0.5">
              <span className="text-[13px] text-fp-muted">
                {shortDate(todayIST)}
                {driverVehicle ? ` · ${driverVehicle.registration_number}` : ''}
              </span>
              <h1 className="text-[22px] font-bold text-fp-text">
                {L('Hi', 'ഹായ്')} {firstName}
              </h1>
            </div>
            <button
              type="button"
              onClick={toggleLang}
              className="h-11 px-4 rounded-full border border-slate-300 bg-white text-[13px] font-semibold text-slate-700"
            >
              {lang === 'en' ? 'മലയാളം' : 'English'}
            </button>
          </div>

          {currentUser && (
            <DutyToggle
              driverId={currentUser.id}
              onDutyChanged={handleStateChange}
              onCloseYesterdayShift={(sess) => {
                setRegularisePrefillSession(sess);
                setIsRegulariseDialogOpen(true);
              }}
            />
          )}

          <button
            type="button"
            onClick={() => router.push('/driver/earnings')}
            className="w-full bg-fp-card border border-fp-border rounded-fpCard p-4 grid grid-cols-3 gap-2 text-center"
          >
            <span className="flex flex-col gap-1">
              <span className="text-xs text-fp-muted">{L('Today', 'ഇന്ന്')}</span>
              <span className="text-lg font-bold text-fp-text">
                {rs(todayInsight ? todayInsight.uber_earnings : todaySummary.uberEarnings)}
              </span>
            </span>
            <span className="flex flex-col gap-1">
              <span className="text-xs text-fp-muted">{L('Incentive', 'ഇൻസെന്റീവ്')}</span>
              <span className="text-lg font-bold text-fp-incentiveText">+{rs(todayInsight?.incentive)}</span>
            </span>
            <span className="flex flex-col gap-1">
              <span className="text-xs text-fp-muted">{monthLabel}</span>
              <span className="text-lg font-bold text-fp-text">{rs(paySummary?.totals.earned_so_far)}</span>
            </span>
          </button>

          {todayInsight && todayInsight.day_type === 'UBER' && todayInsight.next_pct && todayInsight.amount_to_next > 0 && (
            <div className="rounded-2xl bg-fp-tipBg text-fp-tipText px-4 py-3 text-sm font-semibold">
              {L(
                `₹${Math.ceil(todayInsight.amount_to_next).toLocaleString('en-IN')} more to reach ${todayInsight.next_pct}%`,
                `${todayInsight.next_pct}% എത്താൻ ₹${Math.ceil(todayInsight.amount_to_next).toLocaleString('en-IN')} കൂടി`
              )}
            </div>
          )}

          {todoItems.map((item) =>
            item.onClick ? (
              <button
                key={item.key}
                type="button"
                onClick={item.onClick}
                className={`w-full min-h-[52px] rounded-2xl px-4 py-3 flex items-center justify-between gap-3 text-left text-sm font-semibold ${
                  item.tone === 'warn' ? 'bg-fp-tipBg text-fp-tipText' : 'bg-white border border-fp-border text-fp-text'
                }`}
              >
                <span>{item.text}</span>
                {item.action && <span className="font-extrabold shrink-0">{item.action} →</span>}
              </button>
            ) : (
              <div
                key={item.key}
                className={`w-full min-h-[52px] rounded-2xl px-4 py-3 flex items-center text-sm font-semibold ${
                  item.tone === 'warn' ? 'bg-fp-tipBg text-fp-tipText' : 'bg-white border border-fp-border text-fp-text'
                }`}
              >
                {item.text}
              </div>
            )
          )}

          {/* + ADD button and sheet */}
          <button
            type="button"
            onClick={() => setIsAddSheetOpen(true)}
            aria-label={L('Add fuel, expense or car problem', 'ഇന്ധനം, ചെലവ്, വണ്ടി പ്രശ്നം ചേർക്കുക')}
            className="fixed right-5 bottom-28 z-30 h-[60px] px-6 rounded-full bg-fp-basic text-white text-base font-extrabold flex items-center gap-2 shadow-lg active:scale-95"
          >
            <span className="text-2xl leading-none">+</span> {L('Add', 'ചേർക്കുക')}
          </button>

          {isAddSheetOpen && (
            <div className="fixed inset-0 z-50 flex flex-col justify-end">
              <button
                type="button"
                aria-label={L('Close', 'അടയ്ക്കുക')}
                className="absolute inset-0 bg-slate-900/45"
                onClick={() => setIsAddSheetOpen(false)}
              />
              <div className="relative bg-white rounded-t-3xl px-4 pt-5 pb-8 flex flex-col gap-2.5 max-w-xl w-full mx-auto">
                <div className="w-10 h-1 rounded bg-slate-300 self-center" />
                <h2 className="text-lg font-extrabold text-fp-text mt-1 mb-1.5">
                  {L('What do you want to add?', 'എന്താണ് ചേർക്കേണ്ടത്?')}
                </h2>
                {[
                  { label: L('Fuel', 'ഇന്ധനം'), open: () => setIsFuelDialogOpen(true) },
                  { label: L('Expense (toll, parking, wash)', 'ചെലവ് (ടോൾ, പാർക്കിംഗ്, വാഷ്)'), open: () => setIsExpenseDialogOpen(true) },
                  { label: L('Problem with the car', 'വണ്ടിക്ക് പ്രശ്നം'), open: () => setIsIssueDialogOpen(true) },
                ].map((o) => (
                  <button
                    key={o.label}
                    type="button"
                    onClick={() => {
                      setIsAddSheetOpen(false);
                      o.open();
                    }}
                    className="h-[60px] rounded-2xl border border-fp-border bg-white text-left px-5 text-base font-bold text-fp-text active:bg-slate-50"
                  >
                    {o.label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setIsAddSheetOpen(false)}
                  className="h-12 text-[15px] font-semibold text-fp-muted"
                >
                  {L('Cancel', 'റദ്ദാക്കുക')}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ================= RECORDS (opened from Log) ================= */}
      {homeView === 'records' && (
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-[22px] font-bold text-fp-text">{L('My records', 'എന്റെ രേഖകൾ')}</h1>
          <button
            type="button"
            onClick={() => router.push('/driver/history')}
            className="h-11 px-4 rounded-full border border-slate-300 bg-white text-[13px] font-semibold text-slate-700"
          >
            {L('Back to Log', 'ലോഗിലേക്ക്')}
          </button>
        </div>
      )}

      {/* ================= CLASSIC HOME (switch in Me) ================= */}
      {homeView === 'classic' && (
        <>
      {/* COMPACT MONTH EARNINGS BAR CARD */}
      {paySummary && (
        <MonthEarningsBarCard
          summary={paySummary}
          variant="compact"
          onClick={() => router.push('/driver/earnings')}
        />
      )}

      {/* 1. TOP WELCOME, LANGUAGE SWITCH & VEHICLE HEADER */}
      <div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200/80 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
                {t.welcome}, {currentUser?.full_name || 'Driver'}
              </h1>
              <span className="text-xs bg-emerald-100 text-emerald-800 font-semibold px-2 py-0.5 rounded-md">
                {t.activeDriver}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-1 flex flex-wrap items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-slate-400" />
              <span>{t.todayLabel}: {getTodayDateIST()} (Asia/Kolkata)</span>
              {currentUser?.license_number && (
                <>
                  <span className="text-slate-300">&bull;</span>
                  <span>{t.licenseLabel}: <strong className="font-mono text-slate-700">{currentUser.license_number}</strong></span>
                </>
              )}
            </p>
          </div>

          <button
            type="button"
            onClick={toggleLang}
            className="self-start sm:self-auto min-h-[42px] px-3.5 py-2 rounded-xl border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 text-xs font-extrabold flex items-center gap-2 transition-colors active:scale-95"
          >
            <Languages className="w-4 h-4 text-emerald-700" />
            <span>{lang === 'en' ? 'മലയാളം' : 'English'}</span>
          </button>
        </div>

        {/* MOBILE-FIRST BIG ACTION BUTTONS */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5">
          <button
            type="button"
            onClick={() => {
              setEditingFuel(null);
              setIsFuelDialogOpen(true);
            }}
            className="min-h-[54px] px-3 py-3 rounded-2xl bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 font-bold text-xs flex items-center justify-center gap-2 active:scale-95 transition-all"
          >
            <Fuel className="w-4 h-4 text-amber-600 shrink-0" />
            <span className="truncate">{t.addFuel}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setEditingExpense(null);
              setIsExpenseDialogOpen(true);
            }}
            className="min-h-[54px] px-3 py-3 rounded-2xl bg-purple-50 hover:bg-purple-100 border border-purple-200 text-purple-900 font-bold text-xs flex items-center justify-center gap-2 active:scale-95 transition-all"
          >
            <Receipt className="w-4 h-4 text-purple-600 shrink-0" />
            <span className="truncate">{t.addExpense}</span>
          </button>

          <button
            type="button"
            onClick={() => setIsIssueDialogOpen(true)}
            className="min-h-[54px] px-3 py-3 rounded-2xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-900 font-bold text-xs flex items-center justify-center gap-2 active:scale-95 transition-all"
          >
            <Wrench className="w-4 h-4 text-rose-600 shrink-0" />
            <span className="truncate">{t.reportIssue}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setEditingOdometer(null);
              setIsOdometerDialogOpen(true);
            }}
            className="min-h-[54px] px-3 py-3 rounded-2xl bg-blue-50 hover:bg-blue-100 border border-blue-200 text-blue-900 font-bold text-xs flex items-center justify-center gap-2 active:scale-95 transition-all"
          >
            <Gauge className="w-4 h-4 text-blue-600 shrink-0" />
            <span className="truncate">{t.addOdometer}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setEditingUber(null);
              setIsUberDialogOpen(true);
            }}
            className="min-h-[54px] px-3 py-3 rounded-2xl bg-slate-900 hover:bg-black text-white border border-slate-900 font-bold text-xs flex items-center justify-center gap-2 active:scale-95 transition-all"
          >
            <Car className="w-4 h-4 text-emerald-400 shrink-0" />
            <span className="truncate">{t.addUber}</span>
          </button>

          <button
            type="button"
            onClick={() => router.push('/driver/navy-calendar')}
            className="min-h-[54px] px-3 py-3 rounded-2xl bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-800 font-bold text-xs flex items-center justify-center gap-2 active:scale-95 transition-all"
          >
            <CalendarDays className="w-4 h-4 text-blue-600 shrink-0" />
            <span className="truncate">{t.navyCalendar}</span>
          </button>

          <button
            type="button"
            onClick={() => setIsLeaveDialogOpen(true)}
            className="min-h-[54px] px-3 py-3 rounded-2xl bg-orange-50 hover:bg-orange-100 border border-orange-200 text-orange-950 font-bold text-xs flex items-center justify-center gap-2 active:scale-95 transition-all"
          >
            <CalendarOff className="w-4 h-4 text-orange-600 shrink-0" />
            <span className="truncate">Apply leave</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setRegularisePrefillSession(null);
              setIsRegulariseDialogOpen(true);
            }}
            className="min-h-[54px] px-3 py-3 rounded-2xl bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-950 font-bold text-xs flex items-center justify-center gap-2 active:scale-95 transition-all"
          >
            <Clock className="w-4 h-4 text-indigo-600 shrink-0" />
            <span className="truncate">Regularise a day</span>
          </button>
        </div>
      </div>

      {/* 2. BIG START / END DUTY TOGGLE */}
      {currentUser && (
        <DutyToggle
          driverId={currentUser.id}
          onDutyChanged={handleStateChange}
          onCloseYesterdayShift={(sess) => {
            setRegularisePrefillSession(sess);
            setIsRegulariseDialogOpen(true);
          }}
        />
      )}

      {/* VEHICLE 20K SERVICE STATUS & DUE REMINDER */}
      {driverVehicle && serviceStatus && (
        <div
          className={`p-4 rounded-2xl border shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
            serviceStatus.status === 'OVERDUE'
              ? 'bg-rose-50 border-rose-300 text-rose-950'
              : serviceStatus.status === 'DUE_SOON'
              ? 'bg-amber-50 border-amber-300 text-amber-950'
              : 'bg-white border-slate-200/80 text-slate-900'
          }`}
        >
          <div className="flex items-start sm:items-center gap-3">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                serviceStatus.status === 'OVERDUE'
                  ? 'bg-rose-100 text-rose-600'
                  : serviceStatus.status === 'DUE_SOON'
                  ? 'bg-amber-100 text-amber-600'
                  : 'bg-emerald-50 text-emerald-600'
              }`}
            >
              {serviceStatus.status === 'OK' ? (
                <CheckCircle2 className="w-5 h-5" />
              ) : (
                <AlertTriangle className="w-5 h-5" />
              )}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-bold">
                  {driverVehicle.registration_number} — 20K Service Tracker
                </span>
                <Badge
                  variant={
                    serviceStatus.status === 'OVERDUE'
                      ? 'danger'
                      : serviceStatus.status === 'DUE_SOON'
                      ? 'warning'
                      : 'success'
                  }
                  size="sm"
                >
                  {serviceStatus.status === 'OVERDUE'
                    ? `Overdue by ${Math.abs(serviceStatus.kmRemaining).toLocaleString()} km`
                    : serviceStatus.status === 'DUE_SOON'
                    ? `Due in ${serviceStatus.kmRemaining.toLocaleString()} km`
                    : `${serviceStatus.kmRemaining.toLocaleString()} km left`}
                </Badge>
              </div>
              <p className="text-xs text-slate-600 mt-0.5 font-mono">
                Current: <strong>{serviceStatus.currentOdometer.toLocaleString()} km</strong> &bull; Last Service:{' '}
                <strong>{serviceStatus.lastServiceOdometer.toLocaleString()} km</strong> &bull; Next Service Due:{' '}
                <strong>{serviceStatus.nextDueOdometer.toLocaleString()} km</strong>
              </p>
            </div>
          </div>

          <Button
            variant={serviceStatus.status === 'OK' ? 'outline' : 'primary'}
            size="md"
            onClick={() => setIsIssueDialogOpen(true)}
            leftIcon={<Wrench className="w-4 h-4" />}
          >
            {t.reportIssue}
          </Button>
        </div>
      )}

      {/* 3. TODAY'S SUMMARY CARD */}
      <TodaySummaryCard summary={todaySummary} />

        </>
      )}

      {/* 4. ACTION TILES & ACTIVITY CARDS (classic + records) */}
      {homeView !== 'simple' && (
      <div className={`grid grid-cols-1 ${homeView === 'classic' ? 'lg:grid-cols-3' : ''} gap-6`}>
        {homeView === 'classic' && (
        <>
        {/* LEFT COLUMN: QUICK TILES */}
        <div className="space-y-4 lg:col-span-1">
          <div className="bg-gradient-to-br from-purple-700 via-indigo-700 to-blue-800 rounded-3xl p-6 text-white shadow-lg flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between mb-3">
                <div className="w-11 h-11 rounded-2xl bg-white/15 flex items-center justify-center">
                  <Receipt className="w-6 h-6 text-white" />
                </div>
                {monthlyReimbursement > 0 && (
                  <span className="text-xs bg-emerald-500/20 text-emerald-200 border border-emerald-400/30 font-mono font-bold px-2.5 py-1 rounded-lg">
                    +{formatCurrencyINR(monthlyReimbursement)} {t.reimbursementLabel}
                  </span>
                )}
              </div>
              <h3 className="text-lg font-bold">{t.addExpense}</h3>
              <p className="text-xs text-purple-100 mt-1 leading-relaxed">
                {t.expenseDialogSubtitle}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setEditingExpense(null);
                setIsExpenseDialogOpen(true);
              }}
              className="mt-5 w-full min-h-[48px] py-3 px-4 rounded-xl bg-white text-indigo-900 font-bold text-sm hover:bg-indigo-50 transition-colors shadow-sm flex items-center justify-center gap-2 group active:scale-95"
            >
              <span>{t.addExpense}</span>
              <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
            </button>
          </div>

          <div className="bg-gradient-to-br from-amber-500 to-orange-600 rounded-3xl p-6 text-white shadow-lg shadow-amber-500/20 flex flex-col justify-between">
            <div>
              <div className="w-11 h-11 rounded-2xl bg-white/15 flex items-center justify-center mb-3">
                <Fuel className="w-6 h-6 text-white" />
              </div>
              <h3 className="text-lg font-bold">{t.fuelDialogTitle}</h3>
              <p className="text-xs text-amber-100 mt-1 leading-relaxed">
                {t.fuelDialogSubtitle}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setEditingFuel(null);
                setIsFuelDialogOpen(true);
              }}
              className="mt-5 w-full min-h-[48px] py-3 px-4 rounded-xl bg-white text-amber-800 font-bold text-sm hover:bg-amber-50 transition-colors shadow-sm flex items-center justify-center gap-2 group active:scale-95"
            >
              <span>{t.addFuel}</span>
              <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
            </button>
          </div>

          <div className="bg-gradient-to-br from-rose-600 to-red-700 rounded-3xl p-6 text-white shadow-lg flex flex-col justify-between">
            <div>
              <div className="w-11 h-11 rounded-2xl bg-white/15 flex items-center justify-center mb-3">
                <Wrench className="w-6 h-6 text-white" />
              </div>
              <h3 className="text-lg font-bold">{t.reportIssue}</h3>
              <p className="text-xs text-rose-100 mt-1 leading-relaxed">
                {t.issueDialogSubtitle}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setIsIssueDialogOpen(true)}
              className="mt-5 w-full min-h-[48px] py-3 px-4 rounded-xl bg-white text-rose-800 font-bold text-sm hover:bg-rose-50 transition-colors shadow-sm flex items-center justify-center gap-2 group active:scale-95"
            >
              <span>{t.submitIssue}</span>
              <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
            </button>
          </div>
        </div>

        </>
        )}

        {/* RIGHT COLUMN: LOG CARDS (ALL WITH 24H DRIVER EDIT LOCK) */}
        <div className={`space-y-6 ${homeView === 'classic' ? 'lg:col-span-2' : ''}`}>
          {/* Expenses & Reimbursements */}
          <Card
            title={
              <div className="flex items-center gap-2">
                <Receipt className="w-4 h-4 text-purple-600" />
                <span>{t.recentExpensesTitle} ({recentExpenses.length})</span>
              </div>
            }
            subtitle={t.recentExpensesSubtitle}
            action={
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setEditingExpense(null);
                  setIsExpenseDialogOpen(true);
                }}
                className="h-9 px-3 text-xs text-purple-700 hover:bg-purple-50 border-purple-200"
                leftIcon={<PlusCircle className="w-3.5 h-3.5" />}
              >
                + {t.addExpense}
              </Button>
            }
          >
            {recentExpenses.length === 0 ? (
              <div className="text-center py-6 text-slate-400 text-xs font-medium">
                {t.noExpensesYet}
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {recentExpenses.map((exp) => {
                  const canEdit =
                    exp.status === 'PENDING' &&
                    canDriverModifyEntry(exp.created_at, exp.driver_id, currentUser?.id);
                  return (
                    <div
                      key={exp.id}
                      className="py-3 flex items-center justify-between hover:bg-slate-50/50 rounded-xl px-2 gap-2"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <Badge
                          variant={
                            exp.status === 'APPROVED'
                              ? 'success'
                              : exp.status === 'REJECTED'
                              ? 'danger'
                              : 'warning'
                          }
                          size="sm"
                        >
                          {exp.status === 'APPROVED'
                            ? t.statusApproved
                            : exp.status === 'REJECTED'
                            ? t.statusRejected
                            : t.statusPending}
                        </Badge>
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-slate-900 flex items-center gap-1.5 flex-wrap">
                            <span>{expenseTypeLabel(exp.expense_type)}</span>
                            {exp.bill_number && (
                              <span className="text-[11px] font-mono text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded">
                                #{exp.bill_number}
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-slate-400 flex items-center gap-2 flex-wrap">
                            <span>{exp.expense_date} &bull; {formatTimeIST(exp.created_at)}</span>
                            {exp.note && <span className="truncate">&bull; {exp.note}</span>}
                            {exp.status === 'REJECTED' && exp.rejection_reason && (
                              <span className="text-rose-600 font-semibold">&bull; {exp.rejection_reason}</span>
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <div className="text-right mr-1">
                          <span className="text-base font-extrabold font-mono text-slate-900">
                            {formatCurrencyINR(exp.amount)}
                          </span>
                          {exp.status === 'APPROVED' && (
                            <span className="block text-[10px] font-bold text-emerald-700">
                              +{t.reimbursementLabel}
                            </span>
                          )}
                        </div>
                        {canEdit ? (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingExpense(exp);
                                setIsExpenseDialogOpen(true);
                              }}
                              className="p-2 rounded-lg text-slate-400 hover:text-blue-600 hover:bg-blue-50"
                              title="Edit"
                            >
                              <Edit2 className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteExpense(exp)}
                              className="p-2 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                              title="Delete"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </>
                        ) : (
                          <span className="p-1.5 text-slate-300" title={t.lockedAfter24h}>
                            <Lock className="w-3.5 h-3.5" />
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>

          {/* Service & Vehicle Issue Reports */}
          <Card
            title={
              <div className="flex items-center gap-2">
                <Wrench className="w-4 h-4 text-rose-600" />
                <span>{t.recentIssuesTitle} ({recentIssues.length})</span>
              </div>
            }
            subtitle={t.recentIssuesSubtitle}
            action={
              <Button
                variant="outline"
                size="sm"
                onClick={() => setIsIssueDialogOpen(true)}
                className="h-9 px-3 text-xs text-rose-700 hover:bg-rose-50 border-rose-200"
                leftIcon={<PlusCircle className="w-3.5 h-3.5" />}
              >
                + {t.reportIssue}
              </Button>
            }
          >
            {recentIssues.length === 0 ? (
              <div className="text-center py-6 text-slate-400 text-xs font-medium">
                {t.noIssuesYet}
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {recentIssues.map((iss) => (
                  <div key={iss.id} className="py-3 flex items-center justify-between rounded-xl px-2 gap-2">
                    <div className="flex items-center gap-3 min-w-0">
                      <Badge variant={iss.status === 'RESOLVED' ? 'success' : 'warning'} size="sm">
                        {iss.status === 'RESOLVED' ? t.statusResolved : t.statusReported}
                      </Badge>
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-slate-900 flex items-center gap-1.5 flex-wrap">
                          <span>{issueTypeLabel(iss.issue_type)}</span>
                          <span className="font-mono text-xs text-slate-500">
                            ({iss.odometer.toLocaleString()} km)
                          </span>
                        </div>
                        <div className="text-xs text-slate-400 flex items-center gap-2 flex-wrap">
                          <span>{iss.report_date} &bull; {formatTimeIST(iss.created_at)}</span>
                          {iss.note && <span className="truncate">&bull; {iss.note}</span>}
                        </div>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      {iss.cost_amount != null ? (
                        <span className="text-base font-extrabold font-mono text-emerald-700">
                          {formatCurrencyINR(iss.cost_amount)}
                        </span>
                      ) : (
                        <span className="text-[11px] text-amber-700 font-semibold">Pending Admin Cost</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          {/* Recent Uber Shift Records (24-Hour Edit Window) */}
          <Card
            title={
              <div className="flex items-center gap-2">
                <Car className="w-4 h-4 text-emerald-600" />
                <span>Uber Shift Records ({recentUberLogs.length})</span>
              </div>
            }
            subtitle="Editable for 24 hours after logging; read-only after 24h"
            action={
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setEditingUber(null);
                  setIsUberDialogOpen(true);
                }}
                className="h-9 px-3 text-xs text-emerald-700 hover:bg-emerald-50 border-emerald-200"
                leftIcon={<PlusCircle className="w-3.5 h-3.5" />}
              >
                + {t.addUber}
              </Button>
            }
          >
            {recentUberLogs.length === 0 ? (
              <div className="text-center py-6 text-slate-400">
                <Car className="w-8 h-8 mx-auto mb-1 opacity-30 stroke-[1.5]" />
                <p className="text-xs font-semibold text-slate-600">No Uber records logged for today or yesterday</p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {recentUberLogs.map((uber) => {
                  const isRent = uber.category === 'UBER_RENT';
                  const isYesterday = uber.earnings_date === getYesterdayDateIST();
                  const canEdit = canDriverModifyEntry(uber.created_at, uber.driver_id, currentUser?.id);
                  return (
                    <div
                      key={uber.id}
                      className="py-3 flex items-center justify-between hover:bg-slate-50/50 rounded-xl px-2 transition-colors gap-2"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <Badge variant={isRent ? 'purple' : 'success'} size="sm">
                          {isRent ? 'UBER RENT' : 'UBER EARNINGS'}
                        </Badge>
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-slate-800 flex items-center gap-1.5 flex-wrap">
                            <span className="truncate">
                              {uber.notes || (isRent ? 'Uber Vehicle Rent' : 'Uber Partner Payout')}
                            </span>
                            <span
                              className={`text-[10px] px-1.5 py-0.5 rounded font-bold uppercase ${
                                isYesterday ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'
                              }`}
                            >
                              {isYesterday ? 'Yesterday' : 'Today'}
                            </span>
                          </div>
                          <div className="text-xs text-slate-400 flex items-center gap-2 flex-wrap">
                            <span>{uber.earnings_date} &bull; {formatTimeIST(uber.created_at)}</span>
                            {uber.cash_collected !== undefined && uber.cash_collected > 0 && (
                              <span className="text-amber-700 font-semibold">
                                &bull; Cash: {formatCurrencyINR(uber.cash_collected)}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="text-right flex items-center gap-1.5 shrink-0">
                        <div className="mr-1">
                          <span className={`text-base font-extrabold font-mono ${isRent ? 'text-indigo-900' : 'text-emerald-700'}`}>
                            {isRent ? '' : '+'}{formatCurrencyINR(uber.amount)}
                          </span>
                        </div>
                        {canEdit ? (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingUber(uber);
                                setIsUberDialogOpen(true);
                              }}
                              className="p-2 rounded-lg text-slate-400 hover:text-blue-600 hover:bg-blue-50"
                              title="Edit"
                            >
                              <Edit2 className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteUber(uber)}
                              className="p-2 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                              title="Delete"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </>
                        ) : (
                          <span className="p-1.5 text-slate-300" title={t.lockedAfter24h}>
                            <Lock className="w-3.5 h-3.5" />
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>

          {/* Odometer & Daily KM (24-Hour Edit Window) */}
          <Card
            title={
              <div className="flex items-center gap-2">
                <Gauge className="w-4 h-4 text-blue-600" />
                <span>Odometer &amp; Daily KM ({recentOdometerLogs.length})</span>
              </div>
            }
            subtitle="Auto-calculated from closing odometer; editable for 24h"
            action={
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setEditingOdometer(null);
                  setIsOdometerDialogOpen(true);
                }}
                className="h-9 px-3 text-xs text-blue-700 hover:bg-blue-50 border-blue-200"
                leftIcon={<PlusCircle className="w-3.5 h-3.5" />}
              >
                + {t.addOdometer}
              </Button>
            }
          >
            {recentOdometerLogs.length === 0 ? (
              <div className="text-center py-6 text-slate-400 text-xs font-medium">
                No odometer readings for today or yesterday
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {recentOdometerLogs.map((odo) => {
                  const isYesterday = odo.log_date === getYesterdayDateIST();
                  const vehicleObj = FleetStore.getVehicles().find((v) => v.id === odo.vehicle_id);
                  const canEdit = canDriverModifyEntry(odo.created_at, odo.driver_id, currentUser?.id);
                  return (
                    <div
                      key={odo.id}
                      className="py-3 flex items-center justify-between hover:bg-slate-50/50 rounded-xl px-2 gap-2"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <Badge variant={isYesterday ? 'warning' : 'info'} size="sm">
                          {isYesterday ? 'Yesterday' : 'Today'}
                        </Badge>
                        <div className="min-w-0">
                          <div className="text-sm font-bold text-slate-900 font-mono">
                            {odo.opening_odometer != null
                              ? `${odo.opening_odometer.toLocaleString()} → ${odo.closing_odometer.toLocaleString()} km`
                              : `${odo.closing_odometer.toLocaleString()} km (Baseline)`}
                          </div>
                          <div className="text-xs text-slate-400 flex items-center gap-2 flex-wrap">
                            <span>{odo.log_date}</span>
                            {vehicleObj && <span className="font-mono text-slate-600">&bull; {vehicleObj.registration_number}</span>}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="text-base font-extrabold text-emerald-700 font-mono mr-1">
                          {odo.opening_odometer != null ? `${odo.daily_km.toFixed(1)} KM` : 'Baseline'}
                        </span>
                        {canEdit ? (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingOdometer(odo);
                                setIsOdometerDialogOpen(true);
                              }}
                              className="p-2 rounded-lg text-slate-400 hover:text-blue-600 hover:bg-blue-50"
                              title="Edit"
                            >
                              <Edit2 className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteOdometer(odo)}
                              className="p-2 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                              title="Delete"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </>
                        ) : (
                          <span className="p-1.5 text-slate-300" title={t.lockedAfter24h}>
                            <Lock className="w-3.5 h-3.5" />
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>

          {/* Fuel Logs (24-Hour Edit Window) */}
          <Card
            title={
              <div className="flex items-center gap-2">
                <Fuel className="w-4 h-4 text-amber-600" />
                <span>Fuel Logs ({todayFuelLogs.length})</span>
              </div>
            }
            subtitle="CNG & Petrol receipts with meter reading & bill number"
            action={
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => router.push('/driver/fuel-history')}
                  className="h-9 px-2.5 text-xs text-amber-700 border-amber-200"
                  leftIcon={<History className="w-3.5 h-3.5" />}
                >
                  {t.fuelHistory}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setEditingFuel(null);
                    setIsFuelDialogOpen(true);
                  }}
                  className="h-9 px-2.5 text-xs text-amber-700 border-amber-200"
                  leftIcon={<PlusCircle className="w-3.5 h-3.5" />}
                >
                  + {t.addFuel}
                </Button>
              </div>
            }
          >
            {todayFuelLogs.length === 0 ? (
              <div className="text-center py-6 text-slate-400 text-xs font-medium">
                No fuel logs recorded for today or yesterday.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {todayFuelLogs.map((fuel) => {
                  const canEdit = canDriverModifyEntry(fuel.created_at, fuel.driver_id, currentUser?.id);
                  return (
                    <div
                      key={fuel.id}
                      className="py-3 flex items-center justify-between hover:bg-slate-50/50 rounded-xl px-2 gap-2"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <Badge variant={fuel.fuel_type === 'CNG' ? 'success' : 'warning'} size="sm">
                          {fuel.fuel_type}
                        </Badge>
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-slate-800 flex items-center gap-1.5 flex-wrap">
                            <span>{fuel.fuel_station_name || fuel.notes || `${fuel.fuel_type} Refuel`}</span>
                            {fuel.bill_number && (
                              <span className="text-[11px] font-mono text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded">
                                Bill #{fuel.bill_number}
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-slate-400">
                            {fuel.log_date} &bull; {formatTimeIST(fuel.created_at)}
                            {fuel.liters_or_kg ? ` • ${fuel.liters_or_kg} ${fuel.fuel_type === 'CNG' ? 'Kg' : 'L'}` : ''}
                            {fuel.odometer_reading ? ` • ${Number(fuel.odometer_reading).toLocaleString()} km` : ''}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="text-base font-bold text-slate-900 font-mono mr-1">
                          {formatCurrencyINR(fuel.amount)}
                        </span>
                        {canEdit ? (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingFuel(fuel);
                                setIsFuelDialogOpen(true);
                              }}
                              className="p-2 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg"
                              title="Edit Fuel Entry"
                            >
                              <Edit2 className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteFuel(fuel)}
                              title="Delete Fuel Entry"
                              className="p-2 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </>
                        ) : (
                          <span className="p-1.5 text-slate-300" title={t.lockedAfter24h}>
                            <Lock className="w-3.5 h-3.5" />
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>

          {/* Vehicle Service History & Bills */}
          <Card
            title={
              <div className="flex items-center gap-2">
                <Wrench className="w-4 h-4 text-emerald-600" />
                <span>Vehicle Service History ({vehicleServiceLogs.length})</span>
              </div>
            }
            subtitle={
              driverVehicle
                ? `${driverVehicle.registration_number} • Every ${(driverVehicle.service_interval_km || 20000).toLocaleString()} km (₹5,500/20K)`
                : 'Periodic 20K services & workshop bills'
            }
            action={
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setEditingService(null);
                  setIsServiceDialogOpen(true);
                }}
                className="h-9 px-2.5 text-xs text-emerald-700 border-emerald-200"
                leftIcon={<PlusCircle className="w-3.5 h-3.5" />}
              >
                + {t.logService}
              </Button>
            }
          >
            {vehicleServiceLogs.length === 0 ? (
              <div className="text-center py-6 text-slate-400 text-xs font-medium">
                No service bills recorded yet
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {vehicleServiceLogs.slice(0, 6).map((svc) => {
                  const canDriverModify = canDriverModifyEntry(svc.created_at, svc.logged_by_id, currentUser?.id);
                  return (
                    <div key={svc.id} className="py-3 flex items-center justify-between rounded-xl px-2 gap-2">
                      <div className="flex items-center gap-3 min-w-0">
                        <Badge variant={svc.reset_service_cycle ? 'success' : 'neutral'} size="sm">
                          {SERVICE_TYPE_LABELS[svc.service_type] || svc.service_type}
                        </Badge>
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-slate-900 truncate">
                            {svc.workshop_name || svc.notes || 'Vehicle Maintenance'}
                          </div>
                          <div className="text-xs text-slate-400 flex items-center gap-2 flex-wrap font-mono">
                            <span>{svc.service_date}</span>
                            <span>&bull;</span>
                            <span>At {svc.service_odometer.toLocaleString()} km</span>
                            {svc.next_due_odometer != null && (
                              <>
                                <span>&bull;</span>
                                <span className="text-emerald-700 font-semibold">
                                  Next: {svc.next_due_odometer.toLocaleString()} km
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <div className="text-right mr-1">
                          <span className="text-base font-extrabold text-slate-900 font-mono">
                            {formatCurrencyINR(svc.bill_amount)}
                          </span>
                          <span className="text-[10px] text-slate-400 block">
                            By {svc.logged_by_role || 'ADMIN'}
                          </span>
                        </div>
                        {canDriverModify ? (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingService(svc);
                                setIsServiceDialogOpen(true);
                              }}
                              className="p-2 rounded-lg text-slate-400 hover:text-blue-600 hover:bg-blue-50"
                              title="Edit"
                            >
                              <Edit2 className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteService(svc)}
                              className="p-2 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                              title="Delete"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </>
                        ) : (
                          <span className="p-1.5 text-slate-300" title={t.lockedAfter24h}>
                            <Lock className="w-3.5 h-3.5" />
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
        </div>
      </div>
      )}

      {/* DIALOGS */}
      {currentUser && (
        <>
          <AddFuelDialog
            driverId={currentUser.id}
            editingFuel={editingFuel}
            isOpen={isFuelDialogOpen}
            onClose={() => {
              setIsFuelDialogOpen(false);
              setEditingFuel(null);
            }}
            onFuelAdded={handleStateChange}
          />
          <AddExpenseDialog
            driverId={currentUser.id}
            editingExpense={editingExpense}
            isOpen={isExpenseDialogOpen}
            onClose={() => {
              setIsExpenseDialogOpen(false);
              setEditingExpense(null);
            }}
            onSaved={handleStateChange}
          />
          <ReportServiceIssueDialog
            driverId={currentUser.id}
            defaultVehicleId={driverVehicle?.id || todaySummary?.dutySession?.vehicle_id || currentUser.assigned_vehicle_id}
            isOpen={isIssueDialogOpen}
            onClose={() => setIsIssueDialogOpen(false)}
            onSaved={handleStateChange}
          />
          <AddUberEarningsDialog
            driverId={currentUser.id}
            editingUber={editingUber}
            isOpen={isUberDialogOpen}
            onClose={() => {
              setIsUberDialogOpen(false);
              setEditingUber(null);
            }}
            onUberEarningAdded={handleStateChange}
          />
          <AddOdometerDialog
            driverId={currentUser.id}
            defaultVehicleId={todaySummary?.dutySession?.vehicle_id || currentUser.assigned_vehicle_id}
            editingLog={editingOdometer}
            mode="DRIVER"
            isOpen={isOdometerDialogOpen}
            onClose={() => {
              setIsOdometerDialogOpen(false);
              setEditingOdometer(null);
            }}
            onSaved={handleStateChange}
          />
          <AddServiceDialog
            mode="DRIVER"
            driverId={currentUser.id}
            defaultVehicleId={driverVehicle?.id || todaySummary?.dutySession?.vehicle_id || currentUser.assigned_vehicle_id}
            editingLog={editingService}
            isOpen={isServiceDialogOpen}
            onClose={() => {
              setIsServiceDialogOpen(false);
              setEditingService(null);
            }}
            onSaved={handleStateChange}
          />
          <ApplyLeaveDialog
            driverId={currentUser.id}
            isOpen={isLeaveDialogOpen}
            onClose={() => setIsLeaveDialogOpen(false)}
            onSubmitted={handleStateChange}
          />
          <RegulariseDayDialog
            driverId={currentUser.id}
            prefillSession={regularisePrefillSession}
            defaultVehicleId={driverVehicle?.id || todaySummary?.dutySession?.vehicle_id || currentUser.assigned_vehicle_id}
            isOpen={isRegulariseDialogOpen}
            onClose={() => {
              setIsRegulariseDialogOpen(false);
              setRegularisePrefillSession(null);
            }}
            onSubmitted={handleStateChange}
          />
        </>
      )}
    </div>
  );
}
