'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { FleetStore, groupDailyUberReportItems } from '@/lib/store';
import {
  DetailedReportItem,
  DutySessionReportItem,
  LoginAuditItem,
  VehicleOdometerLog,
  OdometerReportRow,
  VehicleServiceLog,
  ServiceLogType,
  ServiceReportRow,
  DriverExpense,
  ExpenseStatus,
  ServiceIssueReport,
  FuelLog,
  Vehicle,
  Profile,
  Company,
  ReportFilterCriteria,
} from '@/types';
import { getTodayDateIST, formatDateIST, formatTimeIST, formatDateTimeIST, formatCurrencyINR } from '@/lib/timezone';
import { computeVehicleServiceStatus, DEFAULT_20K_SERVICE_COST } from '@/lib/service';
import { fuelPerKmWindow } from '@/lib/fuelEfficiency';
import { NightRentDialog } from '@/components/admin/NightRentDialog';
import {
  fetchRentals,
  RENT_LABEL,
  DAILY_RENT_LABEL,
  PACKAGE_LABEL,
  RENTAL_LABELS,
  rentalDays,
  rentalLabel,
  rentalTypeOf,
  renterPaysFuel,
  sumRentals,
  VehicleRental,
} from '@/lib/rentals/types';
import {
  exportToExcel,
  exportWorkingHoursToExcel,
  exportLoginDetailsToExcel,
  exportOdometerLogsToExcel,
  exportServiceLogsToExcel,
  exportDriverExpensesToExcel,
} from '@/lib/export/excel';
import {
  exportToCSV,
  exportWorkingHoursToCSV,
  exportLoginDetailsToCSV,
  exportOdometerLogsToCSV,
  exportServiceLogsToCSV,
  exportDriverExpensesToCSV,
} from '@/lib/export/csv';
import {
  exportToPDF,
  exportWorkingHoursToPDF,
  exportLoginDetailsToPDF,
  exportOdometerLogsToPDF,
  exportServiceLogsToPDF,
  exportDriverExpensesToPDF,
} from '@/lib/export/pdf';
import { subscribeToDutyNotifications } from '@/lib/notifications';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';
import { AddUberEarningsDialog } from '@/components/driver/AddUberEarningsDialog';
import { AddOdometerDialog } from '@/components/driver/AddOdometerDialog';
import { AddServiceDialog, SERVICE_TYPE_LABELS } from '@/components/shared/AddServiceDialog';
import { ScanButton } from '@/components/shared/ScanButton';
import { AI_HIGHLIGHT_INPUT_CLASS, ServiceScanData } from '@/lib/scan';
import { EditTripModal } from '@/components/admin/EditTripModal';
import { EditDutySessionModal } from '@/components/admin/EditDutySessionModal';
import { ResetPasswordModal } from '@/components/admin/ResetPasswordModal';
import { NavyDutyCalendar } from '@/components/shared/NavyDutyCalendar';
import { deleteTripAction } from '@/actions/trips';
import { deleteFuelLogAction } from '@/actions/fuel';
import {
  FileSpreadsheet,
  Download,
  Filter,
  Users,
  Building2,
  TrendingUp,
  RotateCcw,
  FileText,
  RefreshCw,
  LayoutGrid,
  Table as TableIcon,
  Clock,
  KeyRound,
  Car,
  LogIn,
  CheckCircle2,
  Sparkles,
  ShieldCheck,
  Phone,
  Fuel,
  Edit2,
  Trash2,
  CalendarDays,
  Gauge,
  Wrench,
  Receipt,
  Check,
  X,
} from 'lucide-react';

export default function AdminReportsPage() {
  const [drivers, setDrivers] = useState<Profile[]>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [displayMode, setDisplayMode] = useState<'auto' | 'cards' | 'table'>('auto');

  // Active Report Tab: 'trips' | 'hours' | 'odometer' | 'service' | 'expenses' | 'calendar' | 'logins'
  const [activeTab, setActiveTab] = useState<'trips' | 'hours' | 'odometer' | 'service' | 'expenses' | 'calendar' | 'logins'>('trips');
  const [expenseStatusFilter, setExpenseStatusFilter] = useState<'ALL' | ExpenseStatus>('ALL');
  const [resolvingIssue, setResolvingIssue] = useState<ServiceIssueReport | null>(null);
  const [resolveCostInput, setResolveCostInput] = useState<string>(String(DEFAULT_20K_SERVICE_COST));
  const [resolveWorkshopInput, setResolveWorkshopInput] = useState<string>('');
  const [resolveNotesInput, setResolveNotesInput] = useState<string>('');
  const [resolveAiFields, setResolveAiFields] = useState<Set<string>>(new Set());
  const [resolveEntrySource, setResolveEntrySource] = useState<'ai_scan' | 'manual'>('manual');
  const [isResolvingIssue, setIsResolvingIssue] = useState<boolean>(false);

  // Filter state
  const today = getTodayDateIST();
  const defaultStartDate = `${today.slice(0, 7)}-01`;
  const [startDate, setStartDate] = useState<string>(defaultStartDate);
  const [endDate, setEndDate] = useState<string>(today);
  const [selectedDriverId, setSelectedDriverId] = useState<string>('ALL');
  const [selectedCompanyId, setSelectedCompanyId] = useState<string>('ALL');
  const [selectedDutyType, setSelectedDutyType] = useState<'ALL' | 'NAVY' | 'UBER'>('ALL');
  const [selectedFuelType, setSelectedFuelType] = useState<'ALL' | 'CNG' | 'PETROL'>('ALL');
  const [selectedVehicleId, setSelectedVehicleId] = useState<string>('ALL');
  const [selectedServiceType, setSelectedServiceType] = useState<'ALL' | ServiceLogType>('ALL');

  // Driver password reset modal state
  const [resetPasswordDriver, setResetPasswordDriver] = useState<Profile | null>(null);
  const [showLegacyClients, setShowLegacyClients] = useState<boolean>(false);
  const [groupEditChildren, setGroupEditChildren] = useState<DetailedReportItem[] | null>(null);
  const [isUberDialogOpen, setIsUberDialogOpen] = useState<boolean>(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState<boolean>(false);
  const [editingItem, setEditingItem] = useState<DetailedReportItem | null>(null);
  const [editingDutySession, setEditingDutySession] = useState<DutySessionReportItem | null>(null);
  const [isEditDutyModalOpen, setIsEditDutyModalOpen] = useState<boolean>(false);
  const [isOdometerDialogOpen, setIsOdometerDialogOpen] = useState<boolean>(false);
  const [editingOdometerLog, setEditingOdometerLog] = useState<VehicleOdometerLog | null>(null);
  const [isServiceDialogOpen, setIsServiceDialogOpen] = useState<boolean>(false);
  const [editingServiceLog, setEditingServiceLog] = useState<VehicleServiceLog | null>(null);

  // Report datasets
  const [reportItems, setReportItems] = useState<DetailedReportItem[]>([]);
  // Night rent (car rented to another driver): company income, renter pays fuel
  const [rentals, setRentals] = useState<VehicleRental[]>([]);
  const [isRentDialogOpen, setIsRentDialogOpen] = useState(false);
  const [editingRental, setEditingRental] = useState<VehicleRental | null>(null);
  const [workingHoursItems, setWorkingHoursItems] = useState<DutySessionReportItem[]>([]);
  const [rawOdometerLogs, setRawOdometerLogs] = useState<VehicleOdometerLog[]>([]);
  const [rawFuelLogs, setRawFuelLogs] = useState<FuelLog[]>([]);
  const [rawServiceLogs, setRawServiceLogs] = useState<VehicleServiceLog[]>([]);
  const [rawExpenses, setRawExpenses] = useState<DriverExpense[]>([]);
  const [rawServiceIssues, setRawServiceIssues] = useState<ServiceIssueReport[]>([]);
  const [loginAuditItems, setLoginAuditItems] = useState<LoginAuditItem[]>([]);

  // Selected driver object if specific driver is selected
  const activeSelectedDriver = useMemo(() => {
    if (selectedDriverId === 'ALL') return null;
    return drivers.find((d) => d.id === selectedDriverId) || null;
  }, [drivers, selectedDriverId]);

  const filterCriteria: ReportFilterCriteria = useMemo(
    () => ({
      startDate,
      endDate,
      driverId: selectedDriverId,
      companyId: selectedCompanyId,
      dutyType: selectedDutyType,
    }),
    [startDate, endDate, selectedDriverId, selectedCompanyId, selectedDutyType]
  );

  const refreshReportData = async () => {
    setIsRefreshing(true);
    try {
      await FleetStore.syncWithSupabase();
      const currentDrivers = FleetStore.getDrivers();
      const currentCompanies = FleetStore.getCompanies();
      setDrivers(currentDrivers);
      setCompanies(currentCompanies);

      const [tripData, hoursData, loginsData, allOdoLogs, allFuelLogs, allServiceLogs, allExpenses, allIssues, periodRentals] = await Promise.all([
        FleetStore.fetchDetailedReportsAsync(filterCriteria),
        FleetStore.fetchWorkingHoursReportsAsync(filterCriteria),
        FleetStore.fetchLoginAuditsAsync(filterCriteria),
        FleetStore.fetchOdometerLogsAsync(),
        FleetStore.fetchFuelLogsAsync(),
        FleetStore.fetchServiceLogsAsync(),
        FleetStore.fetchDriverExpensesAsync(),
        FleetStore.fetchServiceIssuesAsync(),
        fetchRentals(startDate, endDate),
      ]);

      const currentVehicles = FleetStore.getVehicles();
      setVehicles(currentVehicles);
      setRentals(periodRentals);
      // Rentals and packages are company income, not a Navy/Uber shift: shown only when the view is not filtered
      // to one duty type or company. A package also shows when the view is filtered to the driver who drove it.
      const noTypeFilter = selectedDutyType === 'ALL' && selectedCompanyId === 'ALL';
      const vehRegById = new Map(currentVehicles.map((v) => [v.id, v.registration_number]));
      const todayStr = getTodayDateIST();
      const rentItems: DetailedReportItem[] = !noTypeFilter
        ? []
        : periodRentals.flatMap((r) => {
            const t = rentalTypeOf(r);
            if (selectedDriverId !== 'ALL' && !(t === 'PACKAGE' && r.driver_id === selectedDriverId)) return [];
            const drv = t === 'PACKAGE' ? currentDrivers.find((d) => d.id === r.driver_id) : undefined;
            const days = rentalDays(r, todayStr).filter((d) => (!startDate || d.date >= startDate) && (!endDate || d.date <= endDate));
            const n = rentalDays(r, todayStr).length;
            return days.map((d, i) => ({
            id: t === 'NIGHT' ? `rent-${r.id}` : `rent-${r.id}-${d.date}`,
            vehicle_id: r.vehicle_id || undefined,
            vehicle_reg: (r.vehicle_id && vehRegById.get(r.vehicle_id)) || undefined,
            trip_date: d.date,
            driver_name:
              t === 'PACKAGE'
                ? `${drv?.full_name || 'Driver'}${r.renter_name ? ` · customer ${r.renter_name}` : ''}`
                : r.renter_name
                ? `Renter: ${r.renter_name}`
                : 'Renter',
            driver_id: t === 'PACKAGE' ? r.driver_id || undefined : undefined,
            driver_phone: r.renter_phone || undefined,
            company_name: rentalLabel(t),
            trip_type: 'ONE_SIDE',
            one_side_km: 0,
            multiplier: 1,
            total_km: 0,
            billing_rate_per_km: 0,
            earnings: d.amount,
            uber_rent_amount: 0,
            fuel_amount: 0,
            net_profit: d.amount,
            created_at: r.created_at || `${d.date}T20:00:00+05:30`,
            notes: [
              t === 'PACKAGE'
                ? `Package day ${i + 1 + (rentalDays(r, todayStr).findIndex((x) => x.date === d.date) - i)} of ${n} · total ${formatCurrencyINR(Number(r.amount || 0))}`
                : t === 'DAILY'
                ? `Daily rent ${formatCurrencyINR(Number(r.daily_rate || 0))}/day${r.end_date ? '' : ' · car still out'}`
                : '',
              renterPaysFuel(r) ? (r.km ? `Renter drove ${r.km} km (renter paid fuel)` : 'Renter paid fuel') : 'Our fuel',
              r.payment_method ? `Paid by ${r.payment_method}` : '',
              r.notes || '',
            ]
              .filter(Boolean)
              .join(' · '),
          }));
          });
      const merged = [...groupDailyUberReportItems(tripData), ...rentItems].sort((a, b) =>
        a.trip_date !== b.trip_date ? (a.trip_date < b.trip_date ? 1 : -1) : String(b.created_at).localeCompare(String(a.created_at))
      );
      setReportItems(merged);
      setWorkingHoursItems(hoursData);
      setRawOdometerLogs(allOdoLogs);
      setRawFuelLogs(allFuelLogs);
      setRawServiceLogs(allServiceLogs);
      setRawExpenses(allExpenses);
      setRawServiceIssues(allIssues);
      setLoginAuditItems(loginsData);
    } catch (err) {
      console.error('Error refreshing report data:', err);
    } finally {
      setIsRefreshing(false);
      setPayRefreshTick((t) => t + 1);
    }
  };

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search);
      const tabParam = sp.get('tab');
      if (tabParam === 'calendar') {
        window.location.href = '/admin/calendar';
        return;
      }
      if (
        tabParam === 'trips' ||
        tabParam === 'hours' ||
        tabParam === 'odometer' ||
        tabParam === 'service' ||
        tabParam === 'expenses' ||
        tabParam === 'calendar' ||
        tabParam === 'logins'
      ) {
        setActiveTab(tabParam);
      }
    }
  }, []);

  useEffect(() => {
    refreshReportData();

    // Live refresh when a driver starts or ends session
    const unsubscribeDuty = subscribeToDutyNotifications(() => {
      FleetStore.markDataChanged();
      refreshReportData();
    });

    // No timed auto-refresh: data updates on Sync, on any change, and when a driver starts/ends a shift

    return () => {
      unsubscribeDuty();
    };
  }, [filterCriteria]);

  const openRentalFor = (item: DetailedReportItem) => {
    const r = rentals.find((x) => item.id === `rent-${x.id}` || item.id.startsWith(`rent-${x.id}-`)) || null;
    setEditingRental(r);
    setIsRentDialogOpen(true);
  };

  const handleOpenEditEntry = (item: DetailedReportItem) => {
    if (item.id.startsWith('rent-')) {
      openRentalFor(item);
      return;
    }
    if (item.child_items && item.child_items.length > 0) {
      if (item.child_items.length === 1) {
        setEditingItem(item.child_items[0]);
        setIsEditModalOpen(true);
      } else {
        setGroupEditChildren(item.child_items);
      }
      return;
    }
    if (item.company_name.includes('Fuel') || item.id.startsWith('fuel-')) {
      alert('Fuel expenses can be deleted here or logged from the Driver dashboard.');
      return;
    }
    if (item.duty_type === 'NAVY' || item.id.startsWith('navy-')) {
      setActiveTab('hours');
      setSelectedDutyType('NAVY');
      alert('Switched to Driver Working Hours tab — click "Edit" on the Navy shift row to adjust shift times or overtime.');
      return;
    }
    setEditingItem(item);
    setIsEditModalOpen(true);
  };

  const handleDeleteEntry = async (item: DetailedReportItem) => {
    if (item.id.startsWith('rent-')) {
      openRentalFor(item); // delete is inside the night rent dialog (with confirm)
      return;
    }
    if (item.child_items && item.child_items.length > 1) {
      if (
        !confirm(
          `Delete all ${item.child_items.length} grouped Uber entries for ${item.driver_name} on ${formatDateIST(item.trip_date)}?`
        )
      ) {
        return;
      }
      await Promise.all(
        item.child_items.flatMap((child) => {
          const cleanId = child.id.startsWith('uber-') ? child.id.replace('uber-', '') : child.id;
          return [
            FleetStore.deleteTripAsync(cleanId),
            FleetStore.deleteUberEarningAsync(cleanId),
            deleteTripAction(cleanId),
          ];
        })
      );
      refreshReportData();
      return;
    }
    if (item.duty_type === 'NAVY' || item.id.startsWith('navy-')) {
      setActiveTab('hours');
      setSelectedDutyType('NAVY');
      alert('Navy Contract entries are generated from Duty Sessions. Switched to Working Hours tab so you can edit or delete the session.');
      return;
    }
    const isFuel = item.company_name.includes('Fuel') || item.id.startsWith('fuel-');
    const isUber =
      item.company_name === 'Uber' ||
      item.company_name === 'Uber Platform' ||
      item.company_name === 'Uber Rent' ||
      item.id.startsWith('uber-');
    const label = isFuel ? 'Fuel Expense Entry' : (isUber ? 'Uber Platform Entry' : 'Trip Entry');
    const amountOrKm = isFuel
      ? `₹${item.fuel_amount}`
      : (item.total_km > 0 ? `${item.total_km} km` : `₹${item.earnings}`);

    if (confirm(`Are you sure you want to delete this ${label} for ${item.driver_name} (${amountOrKm})?\n\nThis will remove it from the database and recalculate report statistics.`)) {
      if (isFuel) {
        const cleanFuelId = item.id.startsWith('fuel-') ? item.id.replace('fuel-', '') : item.id;
        await Promise.all([
          FleetStore.deleteFuelLogAsync(cleanFuelId),
          deleteFuelLogAction(cleanFuelId),
        ]);
      } else {
        const targetItem = item.child_items?.[0] || item;
        const cleanId = targetItem.id.startsWith('uber-') ? targetItem.id.replace('uber-', '') : targetItem.id;
        await Promise.all([
          FleetStore.deleteTripAsync(cleanId),
          FleetStore.deleteUberEarningAsync(cleanId),
          deleteTripAction(cleanId),
        ]);
      }
      refreshReportData();
    }
  };

  // Aggregate metrics - Trips
  const totalKm = useMemo(
    () => reportItems.reduce((sum, item) => sum + item.total_km, 0),
    [reportItems]
  );
  const totalEarnings = useMemo(
    () => reportItems.reduce((sum, item) => sum + (item.earnings || 0), 0),
    [reportItems]
  );
  const navyRevenueTotal = useMemo(
    () =>
      reportItems
        .filter((i) => i.duty_type === 'NAVY' || i.id.startsWith('navy-'))
        .reduce((sum, item) => sum + (item.earnings || 0), 0),
    [reportItems]
  );
  const uberEarningsTotal = useMemo(
    () =>
      reportItems
        .filter(
          (i) =>
            i.duty_type === 'UBER' ||
            i.company_name === 'Uber' ||
            i.company_name === 'Uber Platform' ||
            i.uber_category === 'UBER_EARNINGS'
        )
        .reduce((sum, item) => sum + (item.earnings || 0), 0),
    [reportItems]
  );
  const uberRentTotal = useMemo(
    () =>
      reportItems.reduce((sum, item) => {
        if (item.uber_rent_amount !== undefined) {
          return sum + Number(item.uber_rent_amount || 0);
        }
        if (item.company_name === 'Uber Rent' || item.uber_category === 'UBER_RENT') {
          const fallback =
            item.net_profit !== undefined && item.net_profit < 0
              ? Math.abs(item.net_profit)
              : item.earnings || 0;
          return sum + Number(fallback || 0);
        }
        return sum;
      }, 0),
    [reportItems]
  );
  const rentTotals = useMemo(() => sumRentals(rentals, getTodayDateIST(), startDate, endDate), [rentals, startDate, endDate]);
  const packageIncomeTotal = useMemo(
    () => reportItems.filter((i) => i.company_name === PACKAGE_LABEL).reduce((s, i) => s + Number(i.earnings || 0), 0),
    [reportItems]
  );
  const rentIncomeTotal = useMemo(
    () =>
      reportItems
        .filter((i) => i.company_name === RENT_LABEL || i.company_name === DAILY_RENT_LABEL)
        .reduce((s, i) => s + Number(i.earnings || 0), 0),
    [reportItems]
  );
  const totalFuel = useMemo(
    () => reportItems.reduce((sum, item) => sum + (item.fuel_amount || 0), 0),
    [reportItems]
  );
  // Old corporate-trip columns (one-way km, multiplier, rate/km) are no longer shown
  const showRateAndMultiplierCols = false;
  const netProfit = parseFloat((totalEarnings - totalFuel - uberRentTotal).toFixed(2));

  // Driver pay for the period, from the same pay engine as the driver app and Accounts.
  // Only exact for a whole month (1st → today, or 1st → last day of a past month).
  const payMonth = startDate.slice(0, 7);
  const payMonthLastDay = useMemo(() => {
    const [y, m] = payMonth.split('-').map(Number);
    return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  }, [payMonth]);
  const isWholeMonth =
    startDate === `${payMonth}-01` &&
    endDate.slice(0, 7) === payMonth &&
    (endDate === payMonthLastDay || (payMonth === today.slice(0, 7) && endDate === today)) &&
    selectedCompanyId === 'ALL' &&
    selectedDutyType === 'ALL';
  const [periodDriverPay, setPeriodDriverPay] = useState<number | null>(null);
  const [payLoading, setPayLoading] = useState(false);
  const [payRefreshTick, setPayRefreshTick] = useState<number>(0);
  useEffect(() => {
    if (!isWholeMonth) {
      setPeriodDriverPay(null);
      return;
    }
    const scopedDrivers =
      selectedDriverId !== 'ALL'
        ? drivers.filter((d) => d.id === selectedDriverId)
        : drivers.filter((d) => d.is_active !== false);
    const ids = scopedDrivers.map((d) => d.id);
    if (!ids.length) return;
    let alive = true;
    setPayLoading(true);
    Promise.all(
      ids.map((id) =>
        fetch(`/api/accounts/pay-summary?driverId=${encodeURIComponent(id)}&month=${payMonth}&view=driver_mtd`)
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null)
      )
    ).then((rows) => {
      if (!alive) return;
      const vals = rows
        .filter((j: any) => j?.totals)
        // A pay plan that starts after this month didn't apply to it: don't invent pay for older months
        .filter((j: any) => !j?.plan?.effective_from || String(j.plan.effective_from) <= payMonthLastDay)
        .map(
          (j: any) =>
            Number(j.totals.earned_so_far ?? Number(j.totals.salary_earned || 0) + Number(j.totals.incentives || 0)) +
            Number(j.totals.reimbursements || 0)
        );
      setPeriodDriverPay(vals.length ? parseFloat(vals.reduce((x, y) => x + y, 0).toFixed(2)) : null);
      setPayLoading(false);
    });
    return () => {
      alive = false;
    };
  }, [isWholeMonth, payMonth, payMonthLastDay, selectedDriverId, drivers, payRefreshTick]);

  // Aggregate metrics - Working Hours
  const totalWorkingMinutes = useMemo(
    () => workingHoursItems.reduce((sum, item) => sum + item.total_minutes, 0),
    [workingHoursItems]
  );
  const totalHoursWorkedText = useMemo(() => {
    const hours = Math.floor(totalWorkingMinutes / 60);
    const mins = totalWorkingMinutes % 60;
    return `${hours}h ${mins.toString().padStart(2, '0')}m`;
  }, [totalWorkingMinutes]);

  const totalWorkingNavyRevenue = useMemo(
    () => workingHoursItems.reduce((sum, item) => sum + (item.navy_revenue || 0), 0),
    [workingHoursItems]
  );
  const totalWorkingExtraMinutes = useMemo(
    () => workingHoursItems.reduce((sum, item) => sum + (item.extra_minutes || 0), 0),
    [workingHoursItems]
  );

  const activeDutyCount = useMemo(
    () => workingHoursItems.filter((i) => i.status === 'ACTIVE').length,
    [workingHoursItems]
  );

  const avgShiftMinutes = useMemo(() => {
    if (workingHoursItems.length === 0) return 0;
    return Math.round(totalWorkingMinutes / workingHoursItems.length);
  }, [totalWorkingMinutes, workingHoursItems.length]);

  const avgShiftText = useMemo(() => {
    const hours = Math.floor(avgShiftMinutes / 60);
    const mins = avgShiftMinutes % 60;
    return `${hours}h ${mins.toString().padStart(2, '0')}m`;
  }, [avgShiftMinutes]);

  // Quick Preset Handlers
  const handleSetToday = () => {
    setStartDate(today);
    setEndDate(today);
  };

  const handleSetThisMonth = () => {
    setStartDate(`${today.slice(0, 7)}-01`);
    setEndDate(today);
  };

  const handleSetLastMonth = () => {
    const [y, m] = today.slice(0, 7).split('-').map(Number);
    const first = new Date(Date.UTC(y, m - 2, 1));
    const last = new Date(Date.UTC(y, m - 1, 0));
    setStartDate(first.toISOString().slice(0, 10));
    setEndDate(last.toISOString().slice(0, 10));
  };

  const handleSetLast7Days = () => {
    const [y, m, d] = today.split('-').map(Number);
    const start = new Date(Date.UTC(y, m - 1, d - 7)).toISOString().split('T')[0];
    setStartDate(start);
    setEndDate(today);
  };

  const handleResetFilters = () => {
    setStartDate(defaultStartDate);
    setEndDate(today);
    setSelectedDriverId('ALL');
    setSelectedCompanyId('ALL');
    setSelectedDutyType('ALL');
    setSelectedFuelType('ALL');
    setSelectedVehicleId('ALL');
    setSelectedServiceType('ALL');
  };

  // Fuel breakdown across date/driver/vehicle filter (always available as CNG vs Petrol split)
  const periodFuelLogsAllTypes = useMemo(() => {
    return rawFuelLogs
      .filter((f) => {
        if (startDate && f.log_date < startDate) return false;
        if (endDate && f.log_date > endDate) return false;
        if (selectedDriverId !== 'ALL' && f.driver_id !== selectedDriverId) return false;
        if (selectedVehicleId !== 'ALL' && f.vehicle_id !== selectedVehicleId) return false;
        return true;
      })
      .sort((a, b) => (b.log_date > a.log_date ? 1 : b.log_date < a.log_date ? -1 : (b.created_at || '').localeCompare(a.created_at || '')));
  }, [rawFuelLogs, startDate, endDate, selectedDriverId, selectedVehicleId]);

  const periodFuelBreakdown = useMemo(() => {
    let cngTotal = 0;
    let petrolTotal = 0;
    let cngKg = 0;
    let petrolLiters = 0;
    for (const f of periodFuelLogsAllTypes) {
      const amt = Number(f.amount || 0);
      const qty = Number(f.liters_or_kg || 0);
      if (f.fuel_type === 'PETROL') {
        petrolTotal += amt;
        petrolLiters += qty;
      } else {
        cngTotal += amt;
        cngKg += qty;
      }
    }
    return {
      cngTotal: parseFloat(cngTotal.toFixed(2)),
      petrolTotal: parseFloat(petrolTotal.toFixed(2)),
      combinedTotal: parseFloat((cngTotal + petrolTotal).toFixed(2)),
      cngKg: parseFloat(cngKg.toFixed(2)),
      petrolLiters: parseFloat(petrolLiters.toFixed(2)),
    };
  }, [periodFuelLogsAllTypes]);

  const filteredFuelSlips = useMemo(() => {
    if (selectedFuelType === 'ALL') return periodFuelLogsAllTypes;
    return periodFuelLogsAllTypes.filter((f) => (f.fuel_type || 'CNG') === selectedFuelType);
  }, [periodFuelLogsAllTypes, selectedFuelType]);

  const odometerRows: OdometerReportRow[] = useMemo(() => {
    const vehicleMap = new Map(vehicles.map((v) => [v.id, v]));
    const driverMap = new Map(drivers.map((d) => [d.id, d]));

    return rawOdometerLogs
      .filter((o) => {
        if (startDate && o.log_date < startDate) return false;
        if (endDate && o.log_date > endDate) return false;
        if (selectedDriverId !== 'ALL' && o.driver_id !== selectedDriverId) return false;
        if (selectedVehicleId !== 'ALL' && o.vehicle_id !== selectedVehicleId) return false;
        return true;
      })
      .sort((a, b) => (b.log_date > a.log_date ? 1 : b.log_date < a.log_date ? -1 : 0))
      .map((o) => {
        const v = vehicleMap.get(o.vehicle_id);
        const drv = o.driver_id ? driverMap.get(o.driver_id) : undefined;
        const matchedFuel = rawFuelLogs.filter(
          (f) =>
            f.log_date === o.log_date &&
            ((o.vehicle_id && f.vehicle_id === o.vehicle_id) || (o.driver_id && f.driver_id === o.driver_id))
        );
        const cngAmt = matchedFuel
          .filter((f) => (f.fuel_type || 'CNG') === 'CNG')
          .reduce((sum, f) => sum + Number(f.amount || 0), 0);
        const petrolAmt = matchedFuel
          .filter((f) => f.fuel_type === 'PETROL')
          .reduce((sum, f) => sum + Number(f.amount || 0), 0);
        const activeFuelAmt =
          selectedFuelType === 'CNG'
            ? cngAmt
            : selectedFuelType === 'PETROL'
            ? petrolAmt
            : cngAmt + petrolAmt;
        const dailyKm = Number(o.daily_km || 0);
        // Night rent km show up in the first reading after the rental; the renter paid for that fuel,
        // so take them out before working out the fuel cost per km for this row.
        const prevReadingDate = rawOdometerLogs
          .filter((x) => x.vehicle_id === o.vehicle_id && x.log_date < o.log_date)
          .reduce((m, x) => (x.log_date > m ? x.log_date : m), '');
        const renterKm = rentals
          .filter(
            (r) =>
              r.status === 'approved' &&
              renterPaysFuel(r) &&
              (!r.vehicle_id || r.vehicle_id === o.vehicle_id) &&
              r.rental_date < o.log_date &&
              (!prevReadingDate || r.rental_date >= prevReadingDate)
          )
          .reduce((a, r) => a + Number(r.km || 0), 0);
        const ourDailyKm = Math.max(0, dailyKm - renterKm);
        const costPerKm =
          ourDailyKm > 0 && activeFuelAmt > 0 ? parseFloat((activeFuelAmt / ourDailyKm).toFixed(2)) : 0;

        return {
          id: o.id,
          log_date: o.log_date,
          vehicle_id: o.vehicle_id,
          vehicle_reg: v?.registration_number || 'Unassigned',
          vehicle_model: v?.model,
          driver_id: o.driver_id,
          driver_name: drv?.full_name || 'Driver',
          opening_odometer: o.opening_odometer ?? null,
          closing_odometer: Number(o.closing_odometer || 0),
          daily_km: dailyKm,
          cng_amount: parseFloat(cngAmt.toFixed(2)),
          petrol_amount: parseFloat(petrolAmt.toFixed(2)),
          fuel_amount: parseFloat(activeFuelAmt.toFixed(2)),
          fuel_cost_per_km: costPerKm,
          renter_km: renterKm,
          source: o.source,
          entry_source: o.entry_source || 'manual',
          notes: o.notes,
          raw: o,
        };
      });
  }, [rawOdometerLogs, rawFuelLogs, vehicles, drivers, startDate, endDate, selectedDriverId, selectedVehicleId, selectedFuelType, rentals]);

  const odometerTotalKm = useMemo(
    () => odometerRows.reduce((sum, r) => sum + Number(r.daily_km || 0), 0),
    [odometerRows]
  );
  const useOdometerDistance =
    odometerTotalKm > 0 &&
    (selectedCompanyId === 'ALL' || selectedCompanyId === 'UBER') &&
    selectedDutyType !== 'NAVY';
  const displayTotalKm = useOdometerDistance ? odometerTotalKm : totalKm;
  const activePeriodFuelTotal =
    selectedFuelType === 'CNG'
      ? periodFuelBreakdown.cngTotal
      : selectedFuelType === 'PETROL'
      ? periodFuelBreakdown.petrolTotal
      : periodFuelBreakdown.combinedTotal;
  // Fuel per km, measured fairly: only fuel bought between the first and last odometer reading
  // counts (fuel bought before the first reading fed km that were never measured). See lib/fuelEfficiency.
  const fuelWindowFor = (fuelType: 'ALL' | 'CNG' | 'PETROL') => {
    const firstDate = odometerRows.length ? odometerRows.reduce((m, r) => (r.log_date < m ? r.log_date : m), odometerRows[0].log_date) : null;
    const prev = firstDate
      ? rawOdometerLogs
          .filter(
            (o) =>
              o.log_date < firstDate &&
              (selectedVehicleId === 'ALL' || o.vehicle_id === selectedVehicleId)
          )
          .sort((a, b) => (a.log_date < b.log_date ? 1 : -1))[0]
      : undefined;
    return fuelPerKmWindow({
      rentalKm: rentals
        .filter((r) => r.status === 'approved' && renterPaysFuel(r) && Number(r.km || 0) > 0 && (selectedVehicleId === 'ALL' || r.vehicle_id === selectedVehicleId))
        .map((r) => ({ date: r.rental_date, km: Number(r.km || 0) })),
      periodReadings: odometerRows.map((r) => ({ log_date: r.log_date, daily_km: r.daily_km, opening_odometer: r.opening_odometer })),
      previousReadingDate: prev?.log_date || null,
      fuel: periodFuelLogsAllTypes
        .filter((f) => fuelType === 'ALL' || f.fuel_type === fuelType)
        .map((f) => ({ date: f.log_date, amount: Number(f.amount || 0) })),
      periodStart: startDate,
      periodEnd: endDate,
    });
  };
  const fuelWindowAll = useMemo(
    () => fuelWindowFor('ALL'),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [odometerRows, rawOdometerLogs, periodFuelLogsAllTypes, startDate, endDate, selectedVehicleId, rentals]
  );
  const fuelWindowSelected = useMemo(
    () => (selectedFuelType === 'ALL' ? fuelWindowAll : fuelWindowFor(selectedFuelType)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selectedFuelType, fuelWindowAll, odometerRows, rawOdometerLogs, periodFuelLogsAllTypes, startDate, endDate, selectedVehicleId, rentals]
  );
  const odometerAvgCostPerKm = fuelWindowSelected.perKm;
  const avgCostPerKm = fuelWindowAll.perKm;

  const handleDeleteFuelSlip = async (fuelId: string) => {
    if (!window.confirm('Are you sure you want to delete this fuel entry?')) return;
    await Promise.all([
      FleetStore.deleteFuelLogAsync(fuelId),
      deleteFuelLogAction(fuelId),
    ]);
    await refreshReportData();
  };

  const handleDeleteOdometerRow = async (row: OdometerReportRow) => {
    if (!window.confirm(`Delete odometer reading for ${row.vehicle_reg} on ${row.log_date}?`)) return;
    await FleetStore.deleteOdometerLogAsync(row.id);
    await refreshReportData();
  };

  const serviceRows: ServiceReportRow[] = useMemo(() => {
    const vehicleMap = new Map(vehicles.map((v) => [v.id, v]));
    const driverMap = new Map(drivers.map((d) => [d.id, d]));

    return rawServiceLogs
      .filter((s) => {
        if (startDate && s.service_date < startDate) return false;
        if (endDate && s.service_date > endDate) return false;
        if (selectedVehicleId !== 'ALL' && s.vehicle_id !== selectedVehicleId) return false;
        if (selectedServiceType !== 'ALL' && s.service_type !== selectedServiceType) return false;
        if (selectedDriverId !== 'ALL' && s.driver_id !== selectedDriverId && s.logged_by_id !== selectedDriverId) {
          return false;
        }
        return true;
      })
      .sort((a, b) => (b.service_date > a.service_date ? 1 : b.service_date < a.service_date ? -1 : 0))
      .map((s) => {
        const v = vehicleMap.get(s.vehicle_id);
        const drv = s.driver_id ? driverMap.get(s.driver_id) : undefined;
        return {
          id: s.id,
          service_date: s.service_date,
          vehicle_id: s.vehicle_id,
          vehicle_reg: v?.registration_number || 'Unassigned',
          vehicle_model: v?.model,
          service_type: s.service_type,
          service_odometer: Number(s.service_odometer || 0),
          next_due_odometer: s.next_due_odometer ?? null,
          bill_amount: Number(s.bill_amount || 0),
          reset_service_cycle: s.reset_service_cycle !== false,
          logged_by_name: s.logged_by_name || drv?.full_name || 'Staff',
          logged_by_role: s.logged_by_role || 'ADMIN',
          workshop_name: s.workshop_name,
          notes: s.notes,
          entry_source: s.entry_source || 'manual',
          raw: s,
        };
      });
  }, [rawServiceLogs, vehicles, drivers, startDate, endDate, selectedVehicleId, selectedServiceType, selectedDriverId]);

  const totalServiceBills = useMemo(
    () => serviceRows.reduce((sum, r) => sum + Number(r.bill_amount || 0), 0),
    [serviceRows]
  );

  const periodic20kServiceSpend = useMemo(
    () =>
      serviceRows
        .filter((r) => r.reset_service_cycle)
        .reduce((sum, r) => sum + Number(r.bill_amount || 0), 0),
    [serviceRows]
  );

  const vehiclesDueForService = useMemo(
    () => vehicles.filter((v) => v.is_active && computeVehicleServiceStatus(v).status !== 'OK'),
    [vehicles]
  );

  const filteredExpenses = useMemo(() => {
    return rawExpenses.filter((e) => {
      if (startDate && e.expense_date < startDate) return false;
      if (endDate && e.expense_date > endDate) return false;
      if (selectedDriverId !== 'ALL' && e.driver_id !== selectedDriverId) return false;
      if (activeTab === 'odometer' && selectedVehicleId !== 'ALL' && e.vehicle_id !== selectedVehicleId) return false;
      if (expenseStatusFilter !== 'ALL' && e.status !== expenseStatusFilter) return false;
      return true;
    });
  }, [rawExpenses, startDate, endDate, selectedDriverId, selectedVehicleId, activeTab, expenseStatusFilter]);

  const expenseKpis = useMemo(() => {
    let pendingCount = 0;
    let pendingAmount = 0;
    let approvedAmount = 0;
    let rejectedCount = 0;
    for (const e of rawExpenses) {
      if (startDate && e.expense_date < startDate) continue;
      if (endDate && e.expense_date > endDate) continue;
      if (selectedDriverId !== 'ALL' && e.driver_id !== selectedDriverId) continue;
      if (activeTab === 'odometer' && selectedVehicleId !== 'ALL' && e.vehicle_id !== selectedVehicleId) continue;
      if (e.status === 'PENDING') {
        pendingCount += 1;
        pendingAmount += Number(e.amount || 0);
      } else if (e.status === 'APPROVED') {
        approvedAmount += Number(e.amount || 0);
      } else if (e.status === 'REJECTED') {
        rejectedCount += 1;
      }
    }
    return {
      pendingCount,
      pendingAmount: parseFloat(pendingAmount.toFixed(2)),
      approvedAmount: parseFloat(approvedAmount.toFixed(2)),
      rejectedCount,
    };
  }, [rawExpenses, startDate, endDate, selectedDriverId, selectedVehicleId, activeTab]);

  const driverMonthlyPayouts = useMemo(() => {
    const byDriver = new Map<
      string,
      { driverId: string; driverName: string; navyRevenue: number; reimbursement: number; totalPayout: number }
    >();
    const driverMap = new Map(drivers.map((d) => [d.id, d.full_name]));
    for (const h of workingHoursItems) {
      if (h.duty_type !== 'NAVY') continue;
      const cur = byDriver.get(h.driver_id) || {
        driverId: h.driver_id,
        driverName: h.driver_name || driverMap.get(h.driver_id) || 'Driver',
        navyRevenue: 0,
        reimbursement: 0,
        totalPayout: 0,
      };
      cur.navyRevenue = parseFloat((cur.navyRevenue + Number(h.navy_revenue || 0)).toFixed(2));
      cur.totalPayout = parseFloat((cur.navyRevenue + cur.reimbursement).toFixed(2));
      byDriver.set(h.driver_id, cur);
    }
    for (const e of rawExpenses) {
      if (e.status !== 'APPROVED') continue;
      if (startDate && e.expense_date < startDate) continue;
      if (endDate && e.expense_date > endDate) continue;
      if (selectedDriverId !== 'ALL' && e.driver_id !== selectedDriverId) continue;
      const cur = byDriver.get(e.driver_id) || {
        driverId: e.driver_id,
        driverName: driverMap.get(e.driver_id) || 'Driver',
        navyRevenue: 0,
        reimbursement: 0,
        totalPayout: 0,
      };
      cur.reimbursement = parseFloat((cur.reimbursement + Number(e.amount || 0)).toFixed(2));
      cur.totalPayout = parseFloat((cur.navyRevenue + cur.reimbursement).toFixed(2));
      byDriver.set(e.driver_id, cur);
    }
    return Array.from(byDriver.values());
  }, [workingHoursItems, rawExpenses, drivers, startDate, endDate, selectedDriverId]);

  const filteredIssues = useMemo(() => {
    return rawServiceIssues.filter((i) => {
      if (startDate && i.report_date < startDate) return false;
      if (endDate && i.report_date > endDate) return false;
      if (selectedDriverId !== 'ALL' && i.driver_id !== selectedDriverId) return false;
      if (activeTab === 'odometer' && selectedVehicleId !== 'ALL' && i.vehicle_id !== selectedVehicleId) return false;
      return true;
    });
  }, [rawServiceIssues, startDate, endDate, selectedDriverId, selectedVehicleId, activeTab]);

  const handleReviewExpense = async (expense: DriverExpense, decision: 'APPROVED' | 'REJECTED') => {
    let reason: string | undefined;
    if (decision === 'REJECTED') {
      const promptReason = window.prompt('Rejection reason (optional):', '');
      if (promptReason === null) return;
      reason = promptReason || undefined;
    }
    const admin = FleetStore.getCurrentUser() || FleetStore.getAdminProfile();
    await FleetStore.reviewDriverExpenseAsync(
      expense.id,
      decision,
      { id: admin.id, name: admin.full_name },
      reason
    );
    await refreshReportData();
  };

  const handleOpenResolveIssue = (issue: ServiceIssueReport) => {
    setResolvingIssue(issue);
    setResolveCostInput(
      issue.cost_amount != null
        ? String(issue.cost_amount)
        : issue.issue_type === 'SERVICE_DONE'
        ? String(DEFAULT_20K_SERVICE_COST)
        : ''
    );
    setResolveWorkshopInput('');
    setResolveNotesInput(issue.note || '');
    setResolveAiFields(new Set());
    setResolveEntrySource(issue.entry_source || 'manual');
  };

  const handleConfirmResolveIssue = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resolvingIssue) return;
    const costVal = parseFloat(resolveCostInput || '0');
    if (isNaN(costVal) || costVal < 0) {
      alert('Please enter a valid cost amount');
      return;
    }
    setIsResolvingIssue(true);
    try {
      const admin = FleetStore.getCurrentUser() || FleetStore.getAdminProfile();
      await FleetStore.resolveServiceIssueAsync({
        issueId: resolvingIssue.id,
        costAmount: costVal,
        workshopName: resolveWorkshopInput.trim() || undefined,
        notes: resolveNotesInput.trim() || undefined,
        adminId: admin.id,
        adminName: admin.full_name,
        entry_source: resolveEntrySource,
      });
      setResolvingIssue(null);
      await refreshReportData();
    } finally {
      setIsResolvingIssue(false);
    }
  };

  const handleDeleteServiceRow = async (row: ServiceReportRow) => {
    if (!window.confirm(`Delete service record (${row.vehicle_reg} on ${row.service_date})?`)) return;
    await FleetStore.deleteServiceLogAsync(row.id);
    await refreshReportData();
  };

  const driverFilePrefix = activeSelectedDriver
    ? `${activeSelectedDriver.username || activeSelectedDriver.full_name.toLowerCase().replace(/\s+/g, '-')}-`
    : '';

  const formatExpenseExportRows = () => {
    const drvMap = new Map(drivers.map((d) => [d.id, d.full_name]));
    const vehMap = new Map(vehicles.map((v) => [v.id, v.registration_number]));
    return filteredExpenses.map((e) => ({
      expense_date: e.expense_date,
      driver_name: drvMap.get(e.driver_id) || 'Driver',
      vehicle_reg: e.vehicle_id ? vehMap.get(e.vehicle_id) || '-' : '-',
      category: e.expense_type,
      amount: Number(e.amount || 0),
      status: e.status,
      bill_number: e.bill_number || null,
      notes: e.note || null,
    }));
  };

  // Context-Aware Export handlers
  const handleExportExcel = () => {
    if (activeTab === 'hours') {
      exportWorkingHoursToExcel(
        workingHoursItems,
        `working-hours-${driverFilePrefix}${startDate}-to-${endDate}.xlsx`
      );
    } else if (activeTab === 'odometer') {
      exportOdometerLogsToExcel(
        odometerRows,
        `odometer-daily-km-${driverFilePrefix}${startDate}-to-${endDate}.xlsx`
      );
    } else if (activeTab === 'service') {
      exportServiceLogsToExcel(
        serviceRows,
        `service-history-${driverFilePrefix}${startDate}-to-${endDate}.xlsx`
      );
    } else if (activeTab === 'expenses') {
      exportDriverExpensesToExcel(
        formatExpenseExportRows(),
        `driver-expenses-${driverFilePrefix}${startDate}-to-${endDate}.xlsx`
      );
    } else if (activeTab === 'logins') {
      exportLoginDetailsToExcel(
        loginAuditItems,
        `login-details-${driverFilePrefix}${startDate}-to-${endDate}.xlsx`
      );
    } else {
      exportToExcel(
        reportItems,
        `fleet-report-${driverFilePrefix}${startDate}-to-${endDate}.xlsx`
      );
    }
  };

  const handleExportCSV = () => {
    if (activeTab === 'hours') {
      exportWorkingHoursToCSV(
        workingHoursItems,
        `working-hours-${driverFilePrefix}${startDate}-to-${endDate}.csv`
      );
    } else if (activeTab === 'odometer') {
      exportOdometerLogsToCSV(
        odometerRows,
        `odometer-daily-km-${driverFilePrefix}${startDate}-to-${endDate}.csv`
      );
    } else if (activeTab === 'service') {
      exportServiceLogsToCSV(
        serviceRows,
        `service-history-${driverFilePrefix}${startDate}-to-${endDate}.csv`
      );
    } else if (activeTab === 'expenses') {
      exportDriverExpensesToCSV(
        formatExpenseExportRows(),
        `driver-expenses-${driverFilePrefix}${startDate}-to-${endDate}.csv`
      );
    } else if (activeTab === 'logins') {
      exportLoginDetailsToCSV(
        loginAuditItems,
        `login-details-${driverFilePrefix}${startDate}-to-${endDate}.csv`
      );
    } else {
      exportToCSV(
        reportItems,
        `fleet-report-${driverFilePrefix}${startDate}-to-${endDate}.csv`
      );
    }
  };

  const handleExportPDF = () => {
    if (activeTab === 'hours') {
      exportWorkingHoursToPDF(
        workingHoursItems,
        filterCriteria,
        `working-hours-${driverFilePrefix}${startDate}-to-${endDate}.pdf`
      );
    } else if (activeTab === 'odometer') {
      exportOdometerLogsToPDF(
        odometerRows,
        filterCriteria,
        `odometer-daily-km-${driverFilePrefix}${startDate}-to-${endDate}.pdf`
      );
    } else if (activeTab === 'service') {
      exportServiceLogsToPDF(
        serviceRows,
        filterCriteria,
        `service-history-${driverFilePrefix}${startDate}-to-${endDate}.pdf`
      );
    } else if (activeTab === 'expenses') {
      exportDriverExpensesToPDF(
        formatExpenseExportRows(),
        filterCriteria,
        `driver-expenses-${driverFilePrefix}${startDate}-to-${endDate}.pdf`
      );
    } else if (activeTab === 'logins') {
      exportLoginDetailsToPDF(
        loginAuditItems,
        filterCriteria,
        `login-details-${driverFilePrefix}${startDate}-to-${endDate}.pdf`
      );
    } else {
      exportToPDF(
        reportItems,
        filterCriteria,
        `fleet-report-${driverFilePrefix}${startDate}-to-${endDate}.pdf`
      );
    }
  };

  return (
    <div className="space-y-6">
      {/* 1. TOP HEADER & EXPORT ACTIONS */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2 mb-1">
            <h1 className="text-2xl sm:text-[26px] font-extrabold text-fp-text tracking-tight flex items-center gap-2">
              <FileSpreadsheet className="w-6 h-6 text-blue-500" />
              <span>Reports</span>
            </h1>
            {activeSelectedDriver && (
              <Badge variant="purple" size="md">
                👤 {activeSelectedDriver.full_name} Filtered
              </Badge>
            )}
          </div>
          <p className="text-xs text-slate-500">
            Day-by-day income, shifts, vehicle and expenses for any period. Export what you see.
          </p>
        </div>

        {/* SYNC · EXPORT · ADD */}
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              FleetStore.markDataChanged();
              refreshReportData();
            }}
            disabled={isRefreshing}
            leftIcon={<RefreshCw className={`w-4 h-4 text-slate-600 ${isRefreshing ? 'animate-spin' : ''}`} />}
          >
            {isRefreshing ? 'Syncing...' : 'Sync'}
          </Button>

          <details className="relative group">
            <summary className="list-none cursor-pointer h-9 px-3.5 rounded-xl border border-slate-300 bg-white text-sm font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-1.5 [&::-webkit-details-marker]:hidden">
              <Download className="w-4 h-4 text-slate-600" /> Export ▾
            </summary>
            <div className="absolute right-0 mt-1.5 z-30 w-44 bg-white border border-slate-200 rounded-xl shadow-lg p-1.5 flex flex-col">
              {(
                [
                  ['Excel', handleExportExcel],
                  ['PDF', handleExportPDF],
                  ['CSV', handleExportCSV],
                ] as const
              ).map(([label, fn]) => (
                <button
                  key={label}
                  type="button"
                  onClick={(e) => {
                    (e.currentTarget.closest('details') as HTMLDetailsElement | null)?.removeAttribute('open');
                    fn();
                  }}
                  className="h-9 px-3 rounded-lg text-left text-sm font-semibold text-slate-700 hover:bg-slate-100"
                >
                  {label} (this view)
                </button>
              ))}
            </div>
          </details>

          <details className="relative">
            <summary className="list-none cursor-pointer h-9 px-3.5 rounded-xl bg-blue-500 text-white text-sm font-semibold hover:bg-blue-600 flex items-center gap-1.5 [&::-webkit-details-marker]:hidden">
              + Add ▾
            </summary>
            <div className="absolute right-0 mt-1.5 z-30 w-48 bg-white border border-slate-200 rounded-xl shadow-lg p-1.5 flex flex-col">
              {(
                [
                  ['Uber earnings', () => setIsUberDialogOpen(true)],
                  [
                    'Rental / package',
                    () => {
                      setEditingRental(null);
                      setIsRentDialogOpen(true);
                    },
                  ],
                  [
                    'Odometer reading',
                    () => {
                      setEditingOdometerLog(null);
                      setIsOdometerDialogOpen(true);
                    },
                  ],
                  [
                    'Service',
                    () => {
                      setEditingServiceLog(null);
                      setIsServiceDialogOpen(true);
                    },
                  ],
                ] as const
              ).map(([label, fn]) => (
                <button
                  key={label}
                  type="button"
                  onClick={(e) => {
                    (e.currentTarget.closest('details') as HTMLDetailsElement | null)?.removeAttribute('open');
                    fn();
                  }}
                  className="h-9 px-3 rounded-lg text-left text-sm font-semibold text-slate-700 hover:bg-slate-100"
                >
                  {label}
                </button>
              ))}
            </div>
          </details>
        </div>
      </div>

      {/* 2. REPORT TABS: 4 main views (+ login history link) */}
      <div className="bg-white p-1.5 sm:p-2 rounded-2xl border border-slate-200/80 shadow-xs flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { key: 'trips', label: 'Day-by-day', Icon: Car, count: reportItems.length, match: ['trips'] },
              { key: 'hours', label: 'Shifts & hours', Icon: Clock, count: workingHoursItems.length, match: ['hours'] },
              { key: 'odometer', label: 'Vehicle', Icon: Gauge, count: null, match: ['odometer', 'service'] },
              { key: 'expenses', label: 'Expenses', Icon: Receipt, count: rawExpenses.filter((e) => e.status === 'PENDING').length || null, match: ['expenses'] },
            ] as const
          ).map((tab) => {
            const on = (tab.match as readonly string[]).includes(activeTab);
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setActiveTab(tab.key)}
                className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-bold transition-all ${
                  on ? 'bg-blue-500 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <tab.Icon className="w-4 h-4" />
                <span>{tab.label}</span>
                {tab.count !== null && tab.count !== undefined && (
                  <span className={`text-xs px-2 py-0.5 rounded-full ${on ? 'bg-blue-700 text-blue-100' : 'bg-slate-200/70 text-slate-600'}`}>
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
        <button
          type="button"
          onClick={() => setActiveTab('logins')}
          className={`px-3 py-2 rounded-xl text-xs font-semibold ${
            activeTab === 'logins' ? 'bg-slate-900 text-white' : 'text-slate-500 hover:bg-slate-100'
          }`}
        >
          Login history
        </button>
      </div>

      {/* Vehicle sub-views */}
      {(activeTab === 'odometer' || activeTab === 'service') && (
        <div className="flex items-center gap-1.5 bg-white p-1.5 rounded-2xl border border-slate-200/80 w-fit">
          {(
            [
              ['odometer', 'Odometer & fuel'],
              ['service', 'Service & car problems'],
            ] as const
          ).map(([k, l]) => (
            <button
              key={k}
              type="button"
              onClick={() => setActiveTab(k)}
              className={`h-9 px-3.5 rounded-xl text-xs sm:text-sm font-semibold ${
                activeTab === k ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {l}
            </button>
          ))}
        </div>
      )}

      {/* 3. DEDICATED DRIVER SPOTLIGHT CARD (When a driver is filtered) */}
      {activeSelectedDriver && (
        <div className="p-4 rounded-2xl bg-gradient-to-r from-blue-900 via-indigo-900 to-slate-900 text-white shadow-md border border-blue-800/50">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div className="w-12 h-12 rounded-2xl bg-blue-500/20 border border-blue-400/30 flex items-center justify-center text-xl font-bold text-blue-300">
                {activeSelectedDriver.full_name?.charAt(0).toUpperCase() || 'D'}
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-lg font-black tracking-tight">{activeSelectedDriver.full_name}</h2>
                  <Badge variant="purple" size="sm">
                    {activeSelectedDriver.role || 'DRIVER'}
                  </Badge>
                  {workingHoursItems.some((s) => s.status === 'ACTIVE') ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                      <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
                      On Duty Now
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-700 text-slate-300">
                      Off Duty
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-3 text-xs text-blue-200/80 mt-1">
                  <span className="font-mono">@{activeSelectedDriver.username || 'driver'}</span>
                  {activeSelectedDriver.phone && (
                    <span className="flex items-center gap-1">
                      <Phone className="w-3 h-3 text-blue-400" />
                      {activeSelectedDriver.phone}
                    </span>
                  )}
                  {activeSelectedDriver.license_number && (
                    <span>License: {activeSelectedDriver.license_number}</span>
                  )}
                </div>
              </div>
            </div>

            {/* CREDENTIALS ACTION */}
            <div className="flex flex-wrap items-center gap-3 bg-slate-800/80 p-3 rounded-xl border border-slate-700/80 text-xs">
              <div>
                <span className="text-[10px] uppercase font-bold text-slate-400 block">Account Security</span>
                <button
                  type="button"
                  onClick={() => setResetPasswordDriver(activeSelectedDriver)}
                  className="inline-flex items-center gap-1.5 mt-1 px-2.5 py-1 rounded-lg bg-blue-600/20 hover:bg-blue-600/30 text-blue-200 border border-blue-500/40 font-semibold transition-colors"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>Reset Password</span>
                </button>
              </div>

              <div className="h-6 w-px bg-slate-700"></div>

              <div>
                <span className="text-[10px] uppercase font-bold text-slate-400 block">Total Shift Hours</span>
                <span className="font-mono font-bold text-blue-300 text-sm">{totalHoursWorkedText}</span>
              </div>

              <div className="h-6 w-px bg-slate-700"></div>

              <div>
                <span className="text-[10px] uppercase font-bold text-slate-400 block">Trips (Range)</span>
                <span className="font-mono font-bold text-emerald-300 text-sm">
                  {reportItems.length} ({totalKm.toFixed(1)} km)
                </span>
              </div>

              <div className="h-6 w-px bg-slate-700"></div>

              <div>
                <span className="text-[10px] uppercase font-bold text-slate-400 block">Avg KM Cost</span>
                <span className="font-mono font-bold text-amber-300 text-sm">
                  ₹{avgCostPerKm.toFixed(2)}/km
                </span>
              </div>

              <button
                onClick={() => setSelectedDriverId('ALL')}
                className="ml-auto px-2.5 py-1 text-[11px] rounded-lg bg-slate-700 text-slate-300 hover:text-white hover:bg-slate-600 transition-colors"
              >
                Clear Focus
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 4. FILTER CONTROLS BAR */}
      {activeTab !== 'calendar' && (
      <Card
        title={
          <div className="flex items-center gap-2 text-xs font-bold text-slate-700 uppercase tracking-wider">
            <Filter className="w-4 h-4 text-blue-600" />
            <span>Filter Criteria</span>
          </div>
        }
        action={
          <button
            onClick={handleResetFilters}
            className="text-xs font-semibold text-slate-500 hover:text-blue-600 flex items-center gap-1 transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset Filters</span>
          </button>
        }
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          {/* Start Date */}
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1.5 uppercase">
              Start Date
            </label>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs sm:text-sm text-slate-900 focus:ring-2 focus:ring-blue-500 focus:outline-none"
            />
          </div>

          {/* End Date */}
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1.5 uppercase">
              End Date
            </label>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs sm:text-sm text-slate-900 focus:ring-2 focus:ring-blue-500 focus:outline-none"
            />
          </div>

          {/* Driver Filter */}
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1.5 uppercase">
              Driver
            </label>
            <select
              value={selectedDriverId}
              onChange={(e) => setSelectedDriverId(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs sm:text-sm text-slate-900 focus:ring-2 focus:ring-blue-500 focus:outline-none"
            >
              <option value="ALL">All Drivers ({drivers.length})</option>
              {drivers.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.full_name} {d.username ? `(@${d.username})` : ''}
                </option>
              ))}
            </select>
          </div>

          {/* Company, Duty Type, or Fuel Type Filter */}
          {activeTab === 'hours' ? (
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5 uppercase">
                Duty Shift Type
              </label>
              <select
                value={selectedDutyType}
                onChange={(e) => setSelectedDutyType(e.target.value as any)}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs sm:text-sm text-slate-900 focus:ring-2 focus:ring-blue-500 focus:outline-none font-semibold"
              >
                <option value="ALL">All Duty Shifts (Navy &amp; Uber)</option>
                <option value="NAVY">🛡️ Navy Duty Only</option>
                <option value="UBER">🚕 Uber Duty Only</option>
              </select>
            </div>
          ) : activeTab === 'odometer' ? (
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5 uppercase">
                Fuel Expense Filter
              </label>
              <select
                value={selectedFuelType}
                onChange={(e) => setSelectedFuelType(e.target.value as 'ALL' | 'CNG' | 'PETROL')}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs sm:text-sm text-slate-900 focus:ring-2 focus:ring-blue-500 focus:outline-none font-semibold"
              >
                <option value="ALL">All Fuels (CNG + Petrol)</option>
                <option value="CNG">CNG Only</option>
                <option value="PETROL">Petrol Only</option>
              </select>
            </div>
          ) : activeTab === 'service' ? (
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5 uppercase">
                Service Type
              </label>
              <select
                value={selectedServiceType}
                onChange={(e) => setSelectedServiceType(e.target.value as 'ALL' | ServiceLogType)}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs sm:text-sm text-slate-900 focus:ring-2 focus:ring-blue-500 focus:outline-none font-semibold"
              >
                <option value="ALL">All Service Types</option>
                {(Object.keys(SERVICE_TYPE_LABELS) as ServiceLogType[]).map((k) => (
                  <option key={k} value={k}>
                    {SERVICE_TYPE_LABELS[k]}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5 uppercase">
                Show
              </label>
              <select
                value={selectedCompanyId}
                onChange={(e) => setSelectedCompanyId(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs sm:text-sm text-slate-900 focus:ring-2 focus:ring-blue-500 focus:outline-none"
              >
                <option value="ALL">Navy and Uber</option>
                <option value="NAVY">Navy only</option>
                <option value="UBER">Uber only</option>
              </select>
            </div>
          )}
        </div>

        {/* Quick Date Presets */}
        <div className="mt-4 pt-3 border-t border-slate-100 flex flex-wrap items-center gap-2">
          <span className="text-xs text-slate-400 font-medium">Period:</span>
          {(
            [
              ['This month', handleSetThisMonth, startDate === `${today.slice(0, 7)}-01` && endDate === today],
              ['Last month', handleSetLastMonth, false],
              ['Today', handleSetToday, startDate === today && endDate === today],
            ] as const
          ).map(([label, fn, on]) => (
            <button
              key={label}
              type="button"
              onClick={fn}
              className={`px-2.5 py-1 text-xs rounded-lg transition-colors ${
                on ? 'bg-blue-500 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </Card>
      )}

      {/* 5. TOTALS: same numbers as Overview and Accounts */}
      {activeTab === 'trips' && (() => {
        const showsAll = selectedCompanyId === 'ALL' && selectedDutyType === 'ALL';
        // Service bills in the period count as running costs (same as Overview and Accounts)
        const periodService = showsAll
          ? rawServiceLogs
              .filter(
                (sv) =>
                  (!startDate || sv.service_date >= startDate) &&
                  (!endDate || sv.service_date <= endDate) &&
                  (selectedVehicleId === 'ALL' || sv.vehicle_id === selectedVehicleId)
              )
              .reduce((acc, sv) => acc + Number(sv.bill_amount || 0), 0)
          : 0;
        const runningCosts = totalFuel + uberRentTotal + periodService;
        const net = periodDriverPay !== null ? totalEarnings - runningCosts - periodDriverPay : null;
        const otherIncome = totalEarnings - navyRevenueTotal - uberEarningsTotal - rentIncomeTotal - packageIncomeTotal;
        const odoKm = selectedDutyType === 'NAVY' || selectedCompanyId === 'NAVY' ? 0 : odometerTotalKm;
        const tiles: Array<{ label: string; value: string; note: string; tone?: string }> = [
          {
            label: 'Income',
            value: formatCurrencyINR(totalEarnings),
            note:
              `Navy ${formatCurrencyINR(navyRevenueTotal)} · Uber ${formatCurrencyINR(uberEarningsTotal)}` +
              (packageIncomeTotal > 0 ? ` · Package ${formatCurrencyINR(packageIncomeTotal)}` : '') +
              (rentIncomeTotal > 0 ? ` · Rent ${formatCurrencyINR(rentIncomeTotal)}` : '') +
              (otherIncome > 0.5 ? ` · Old trips ${formatCurrencyINR(otherIncome)}` : ''),
          },
          {
            label: 'Fuel & running costs',
            value: formatCurrencyINR(runningCosts),
            note:
              `Fuel ${formatCurrencyINR(totalFuel)}` +
              (periodService > 0 ? ` · Service ${formatCurrencyINR(periodService)}` : '') +
              (!showsAll ? ' · mixed days split by hours' : ''),
          },
          {
            label: 'Driver pay',
            value: periodDriverPay !== null ? formatCurrencyINR(periodDriverPay) : '—',
            note:
              periodDriverPay !== null
                ? 'Same as driver app (salary + incentive) + reimbursements'
                : !showsAll
                ? 'Shown for Navy and Uber together'
                : isWholeMonth && payLoading
                ? 'Loading…'
                : isWholeMonth
                ? 'No pay plan for this month'
                : 'Pick This month or Last month',
          },
          {
            label: 'Net profit',
            value: net !== null ? formatCurrencyINR(net) : '—',
            note: net !== null ? 'Income − running costs − driver pay' : `Before driver pay: ${formatCurrencyINR(totalEarnings - runningCosts)}`,
            tone: net !== null && net < 0 ? 'text-rose-700' : 'text-fp-text',
          },
          {
            label: 'Distance',
            value: odoKm > 0 ? `${Math.max(0, odoKm - fuelWindowAll.rentalKm).toFixed(0)} km` : '—',
            note:
              odoKm > 0
                ? fuelWindowAll.rentalKm > 0
                  ? `Our km from odometer · + ${fuelWindowAll.rentalKm.toFixed(0)} km by renters (not costed)`
                  : rentTotals.km > 0
                  ? `From odometer readings · ${rentTotals.km.toFixed(0)} renter km counted after the next reading`
                  : 'From odometer readings'
                : selectedDutyType === 'NAVY' || selectedCompanyId === 'NAVY'
                ? 'Navy shifts have no odometer readings'
                : 'No odometer readings in this period',
          },
          {
            label: 'Fuel cost per km',
            value: odoKm > 0 && fuelWindowAll.perKm > 0 ? formatCurrencyINR(fuelWindowAll.perKm) : '—',
            note:
              odoKm > 0
                ? `${formatCurrencyINR(fuelWindowAll.fuelInWindow)} fuel between readings ÷ ${fuelWindowAll.ourKm.toFixed(0)} km` +
                  (fuelWindowAll.rentalKm > 0 ? ` (renter km ${fuelWindowAll.rentalKm.toFixed(0)} left out)` : '') +
                  (fuelWindowAll.fuelOutside > 0 ? ` · ${formatCurrencyINR(fuelWindowAll.fuelOutside)} outside not counted` : '')
                : 'Needs odometer readings',
          },
        ];
        return (
          <div
            className={`grid grid-cols-2 sm:grid-cols-3 2xl:grid-cols-6 gap-2.5 sm:gap-4 transition-opacity ${
              isRefreshing ? 'opacity-40 pointer-events-none' : ''
            }`}
            aria-busy={isRefreshing}
          >
            {tiles.map((t) => (
              <div key={t.label} className="bg-white p-3.5 sm:p-4 rounded-2xl border border-fp-border">
                <div className="text-[11px] sm:text-xs font-bold text-slate-500 uppercase">{t.label}</div>
                <div className={`text-xl sm:text-2xl font-extrabold mt-1 break-words tabular-nums ${t.tone || 'text-fp-text'}`}>
                  {t.value}
                </div>
                <div className="text-[11px] text-slate-500 mt-1">{t.note}</div>
              </div>
            ))}
          </div>
        );
      })()}

      {activeTab === 'hours' && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 sm:gap-4">
          <div className="bg-white p-3.5 sm:p-4 rounded-2xl border border-blue-200 shadow-xs bg-blue-50/20">
            <div className="text-[11px] sm:text-xs font-bold text-blue-700 uppercase flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-blue-600" />
              <span>Total Hours Worked</span>
            </div>
            <div className="text-xl sm:text-2xl font-black text-blue-950 font-mono mt-1 break-words">
              {totalHoursWorkedText}
            </div>
            <div className="text-[10px] sm:text-[11px] text-blue-600/80 mt-0.5 sm:mt-1 truncate">
              {totalWorkingMinutes} logged minutes
            </div>
          </div>

          <div className="bg-white p-3.5 sm:p-4 rounded-2xl border border-emerald-200 shadow-xs bg-emerald-50/30">
            <div className="text-[11px] sm:text-xs font-bold text-emerald-700 uppercase flex items-center gap-1.5">
              <TrendingUp className="w-3.5 h-3.5 text-emerald-600" />
              <span>Navy Contract Revenue</span>
            </div>
            <div className="text-xl sm:text-2xl font-black text-emerald-950 font-mono mt-1 break-words">
              {formatCurrencyINR(totalWorkingNavyRevenue)}
            </div>
            <div className="text-[10px] sm:text-[11px] text-emerald-700/80 mt-0.5 sm:mt-1 truncate">
              Extra hrs: {Math.floor(totalWorkingExtraMinutes / 60)}h {(totalWorkingExtraMinutes % 60).toString().padStart(2, '0')}m
            </div>
          </div>

          <div className="bg-white p-3.5 sm:p-4 rounded-2xl border border-slate-200 shadow-xs">
            <div className="text-[11px] sm:text-xs font-bold text-slate-500 uppercase">Total Shifts / Sessions</div>
            <div className="text-xl sm:text-2xl font-black text-slate-900 font-mono mt-1">
              {workingHoursItems.length}
            </div>
            <div className="text-[10px] sm:text-[11px] text-slate-400 mt-0.5 sm:mt-1 truncate">Duty records in period</div>
          </div>

          <div className="bg-white p-3.5 sm:p-4 rounded-2xl border border-slate-200 shadow-xs">
            <div className="text-[11px] sm:text-xs font-bold text-slate-500 uppercase">Avg Shift Length</div>
            <div className="text-xl sm:text-2xl font-black text-slate-900 font-mono mt-1">
              {avgShiftText}
            </div>
            <div className="text-[10px] sm:text-[11px] text-slate-400 mt-0.5 sm:mt-1 truncate">Average session duration</div>
          </div>

          <div className="bg-white p-3.5 sm:p-4 rounded-2xl border border-emerald-200 shadow-xs bg-emerald-50/20 col-span-2 sm:col-span-1">
            <div className="text-[11px] sm:text-xs font-bold text-emerald-700 uppercase flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
              <span>Currently On Duty</span>
            </div>
            <div className="text-xl sm:text-2xl font-black text-emerald-950 font-mono mt-1">
              {activeDutyCount} <span className="text-xs sm:text-sm font-semibold text-emerald-700">active</span>
            </div>
            <div className="text-[10px] sm:text-[11px] text-emerald-600 mt-0.5 sm:mt-1 truncate">Live active shifts</div>
          </div>
        </div>
      )}

      {activeTab === 'logins' && (
        <div className="grid grid-cols-2 sm:grid-cols-2 md:grid-cols-3 gap-2.5 sm:gap-4">
          <div className="bg-white p-3.5 sm:p-4 rounded-2xl border border-indigo-200 shadow-xs bg-indigo-50/20">
            <div className="text-[11px] sm:text-xs font-bold text-indigo-700 uppercase flex items-center gap-1.5">
              <LogIn className="w-3.5 h-3.5 text-indigo-600" />
              <span>Login Events Logged</span>
            </div>
            <div className="text-xl sm:text-2xl font-black text-indigo-950 font-mono mt-1">
              {loginAuditItems.length}
            </div>
            <div className="text-[10px] sm:text-[11px] text-indigo-600/80 mt-0.5 sm:mt-1 truncate">Audit trail entries</div>
          </div>

          <div className="bg-white p-3.5 sm:p-4 rounded-2xl border border-slate-200 shadow-xs">
            <div className="text-[11px] sm:text-xs font-bold text-slate-500 uppercase">Active Accounts</div>
            <div className="text-xl sm:text-2xl font-black text-slate-900 font-mono mt-1">
              {drivers.filter((d) => d.is_active).length}
            </div>
            <div className="text-[10px] sm:text-[11px] text-slate-400 mt-0.5 sm:mt-1 truncate">Registered drivers</div>
          </div>

          <div className="bg-white p-3.5 sm:p-4 rounded-2xl border border-emerald-200 shadow-xs bg-emerald-50/20 col-span-2 md:col-span-1">
            <div className="text-[11px] sm:text-xs font-bold text-emerald-700 uppercase flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
              <span>Auth Security Status</span>
            </div>
            <div className="text-xl sm:text-2xl font-black text-emerald-950 font-mono mt-1">
              Protected
            </div>
            <div className="text-[10px] sm:text-[11px] text-emerald-600 mt-0.5 sm:mt-1 truncate">Credentials &amp; sessions sync</div>
          </div>
        </div>
      )}

      {/* 6. TAB CONTENT: 1. TRIPS & FINANCIALS LEDGER */}
      {activeTab === 'trips' && (
        <Card
          title={
            <div className="flex items-center gap-2">
              <Car className="w-4 h-4 text-purple-600" />
              <span className="font-bold text-slate-800 text-sm sm:text-base">Trip &amp; Expense Ledger</span>
              <span className="text-xs text-slate-400 font-normal">({reportItems.length})</span>
            </div>
          }
          action={
            <div className="flex items-center gap-1 bg-slate-100 p-0.5 rounded-xl border border-slate-200/80">
              <button
                onClick={() => setDisplayMode('auto')}
                className={`px-2 py-1 text-xs font-semibold rounded-lg transition-all ${
                  displayMode === 'auto'
                    ? 'bg-white text-blue-600 shadow-xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                Auto
              </button>
              <button
                onClick={() => setDisplayMode('cards')}
                className={`flex items-center gap-1 px-2 py-1 text-xs font-semibold rounded-lg transition-all ${
                  displayMode === 'cards'
                    ? 'bg-white text-blue-600 shadow-xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <LayoutGrid className="w-3 h-3" />
                <span>Cards</span>
              </button>
              <button
                onClick={() => setDisplayMode('table')}
                className={`flex items-center gap-1 px-2 py-1 text-xs font-semibold rounded-lg transition-all ${
                  displayMode === 'table'
                    ? 'bg-white text-blue-600 shadow-xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <TableIcon className="w-3 h-3" />
                <span>Table</span>
              </button>
            </div>
          }
        >
          {reportItems.length === 0 ? (
            <div className="text-center py-12 text-slate-400">
              <FileSpreadsheet className="w-12 h-12 mx-auto mb-2 opacity-30 stroke-[1.5]" />
              <p className="text-base font-semibold text-slate-600">No trip records match the current filters</p>
              <p className="text-xs text-slate-400 mt-1">
                Try adjusting the date range, or selecting &ldquo;All Drivers&rdquo; or &ldquo;All Companies&rdquo;.
              </p>
            </div>
          ) : (
            <>
              {/* DESKTOP TABLE VIEW */}
              <div
                className={`${
                  displayMode === 'auto' ? 'hidden md:block' : displayMode === 'cards' ? 'hidden' : 'block'
                } overflow-x-auto`}
              >
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 text-slate-600 text-xs uppercase font-bold tracking-wider border-b border-slate-200">
                    <tr>
                      <th className="py-3.5 px-4">Trip Date</th>
                      <th className="py-3.5 px-4">Driver</th>
                      <th className="py-3.5 px-4">Vehicle Plate</th>
                      <th className="py-3.5 px-4">Mode / Client</th>
                      <th className="py-3.5 px-4">Type</th>
                      {showRateAndMultiplierCols && (
                        <>
                          <th className="py-3.5 px-4 text-right">1-Way KM</th>
                          <th className="py-3.5 px-4 text-center">Multi</th>
                        </>
                      )}
                      <th className="py-3.5 px-4 text-right">Total KM</th>
                      {showRateAndMultiplierCols && <th className="py-3.5 px-4 text-right">Rate/KM</th>}
                      <th className="py-3.5 px-4 text-right">Earnings</th>
                      <th className="py-3.5 px-4 text-right">Fuel (₹)</th>
                      <th className="py-3.5 px-4 text-right">Rent (₹)</th>
                      <th className="py-3.5 px-4 text-right">KM Cost</th>
                      <th className="py-3.5 px-4 text-right">Margin (before driver pay)</th>
                      <th className="py-3.5 px-4">Notes</th>
                      <th className="py-3.5 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {reportItems.map((item) => {
                      const rentAmt =
                        item.uber_rent_amount ??
                        (item.company_name === 'Uber Rent' || item.uber_category === 'UBER_RENT'
                          ? item.net_profit !== undefined && item.net_profit < 0
                            ? Math.abs(item.net_profit)
                            : item.earnings || 0
                          : 0);
                      const isGroupedUber = item.company_name === 'Uber' && (item.child_items?.length || 0) > 1;
                      return (
                      <tr key={item.id} className="hover:bg-slate-50/60 transition-colors">
                        <td className="py-3.5 px-4 whitespace-nowrap font-medium text-slate-900">
                          {formatDateIST(item.trip_date)}
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="font-bold text-slate-900">{item.driver_name}</div>
                          {item.driver_phone && (
                            <div className="text-xs text-slate-400 font-mono">{item.driver_phone}</div>
                          )}
                        </td>
                        <td className="py-3.5 px-4 font-mono text-xs font-semibold text-slate-700">
                          {item.vehicle_reg || <span className="text-slate-400">-</span>}
                        </td>
                        <td className="py-3.5 px-4 text-slate-800 font-medium">
                          {RENTAL_LABELS.includes(item.company_name) ? (
                            <span
                              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg text-white text-xs font-bold ${
                                item.company_name === PACKAGE_LABEL ? 'bg-sky-700' : item.company_name === DAILY_RENT_LABEL ? 'bg-teal-700' : 'bg-indigo-700'
                              }`}
                            >
                              <span>{item.company_name.toUpperCase()}</span>
                            </span>
                          ) : item.duty_type === 'NAVY' || item.id.startsWith('navy-') ? (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg bg-blue-700 text-white text-xs font-bold">
                              <span>NAVY</span>
                              <span className="font-normal text-[10px] text-blue-200">
                                {item.working_hours_text || 'Contract'}
                              </span>
                            </span>
                          ) : isGroupedUber ? (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg bg-slate-900 text-white text-xs font-bold">
                              <span>UBER</span>
                              <span className="font-normal text-[10px] text-emerald-300">Daily Summary</span>
                            </span>
                          ) : item.uber_category === 'UBER_RENT' || item.company_name === 'Uber Rent' ? (
                            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg bg-indigo-950 text-white text-xs font-bold">
                              <span>UBER</span>
                              <span className="font-normal text-[10px] text-indigo-300">Rent</span>
                            </span>
                          ) : item.company_name === 'Uber Platform' || item.uber_category === 'UBER_EARNINGS' ? (
                            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg bg-black text-white text-xs font-bold">
                              <span>UBER</span>
                              <span className="font-normal text-[10px] text-emerald-400">Earnings</span>
                            </span>
                          ) : item.company_name === 'Uber Daily KM' ? (
                            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg bg-emerald-900 text-white text-xs font-bold">
                              <span>UBER</span>
                              <span className="font-normal text-[10px] text-emerald-200">Daily KM</span>
                            </span>
                          ) : (
                            item.company_name
                          )}
                          {item.entry_source === 'ai_scan' && (
                            <span className="ml-1.5 inline-flex items-center px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-300 text-[10px] font-bold">
                              AI Scan
                            </span>
                          )}
                          {item.is_regularised && (
                            <span className="ml-1.5 inline-flex items-center px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 border border-indigo-200 text-[10px] font-bold">
                              Regularised
                            </span>
                          )}
                        </td>
                        <td className="py-3.5 px-4">
                          {RENTAL_LABELS.includes(item.company_name) ? (
                            <Badge variant="purple" size="sm">
                              COMPANY INCOME
                            </Badge>
                          ) : item.duty_type === 'NAVY' || item.id.startsWith('navy-') ? (
                            <div className="flex flex-col gap-1 items-start">
                              <Badge variant="info" size="sm">
                                NAVY CONTRACT
                              </Badge>
                              {(item.extra_minutes || 0) > 0 && (
                                <span className="text-[10px] font-bold bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded">
                                  +{item.extra_hours_text} extra
                                </span>
                              )}
                            </div>
                          ) : isGroupedUber ? (
                            <Badge variant="success" size="sm">
                              UBER DAILY
                            </Badge>
                          ) : item.uber_category === 'UBER_RENT' || item.company_name === 'Uber Rent' ? (
                            <Badge variant="purple" size="sm">
                              UBER RENT
                            </Badge>
                          ) : item.company_name === 'Uber Platform' || item.uber_category === 'UBER_EARNINGS' ? (
                            <Badge variant="success" size="sm">
                              UBER EARNINGS
                            </Badge>
                          ) : item.company_name === 'Uber Daily KM' ? (
                            <Badge variant="success" size="sm">
                              UBER DAILY KM
                            </Badge>
                          ) : (
                            <Badge variant={item.trip_type === 'TWO_SIDE' ? 'purple' : 'info'} size="sm">
                              {item.trip_type === 'TWO_SIDE' ? '2-SIDE' : '1-SIDE'}
                            </Badge>
                          )}
                        </td>
                        {showRateAndMultiplierCols && (
                          <>
                            <td className="py-3.5 px-4 text-right font-mono text-slate-600">
                              {item.multiplier > 1 && item.one_side_km > 0 ? `${item.one_side_km} km` : ''}
                            </td>
                            <td className="py-3.5 px-4 text-center font-mono font-bold text-slate-400">
                              {item.multiplier > 1 ? `x${item.multiplier}` : ''}
                            </td>
                          </>
                        )}
                        <td className="py-3.5 px-4 text-right font-mono font-extrabold text-slate-900">
                          {item.total_km > 0 ? `${item.total_km} km` : ''}
                        </td>
                        {showRateAndMultiplierCols && (
                          <td className="py-3.5 px-4 text-right font-mono text-slate-600">
                            {item.billing_rate_per_km > 0 ? `₹${item.billing_rate_per_km}` : ''}
                          </td>
                        )}
                        <td className="py-3.5 px-4 text-right font-mono font-bold text-emerald-700">
                          {item.earnings > 0 ? formatCurrencyINR(item.earnings) : ''}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono font-semibold text-amber-700">
                          {item.fuel_amount > 0 ? formatCurrencyINR(item.fuel_amount) : ''}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono font-semibold text-indigo-700">
                          {rentAmt > 0 ? formatCurrencyINR(rentAmt) : ''}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono font-bold text-amber-800">
                          {item.total_km > 0 && item.fuel_amount > 0
                            ? `₹${(item.fuel_amount / item.total_km).toFixed(2)}/km`
                            : ''}
                        </td>
                        <td
                          className={`py-3.5 px-4 text-right font-mono font-bold ${
                            (item.net_profit ?? (item.earnings - item.fuel_amount - rentAmt)) >= 0
                              ? 'text-emerald-800'
                              : 'text-rose-600'
                          }`}
                        >
                          {formatCurrencyINR(item.net_profit ?? (item.earnings - item.fuel_amount - rentAmt))}
                        </td>
                        <td className="py-3.5 px-4 text-xs text-slate-500 max-w-xs truncate">
                          {item.notes || ''}
                        </td>
                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          {item.company_name !== 'Fuel Log (Direct)' ? (
                            <div className="flex items-center justify-end gap-1.5">
                              <button
                                onClick={() => handleOpenEditEntry(item)}
                                title="Change Driver or Edit Entry"
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-50 text-blue-700 hover:bg-blue-100 font-semibold text-xs transition-colors"
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                                <span>Edit</span>
                              </button>
                              <button
                                onClick={() => handleDeleteEntry(item)}
                                title="Delete Entry"
                                className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <span className="text-slate-300 text-xs italic">-</span>
                          )}
                        </td>
                      </tr>
                    );
                    })}
                  </tbody>
                  <tfoot className="bg-slate-100 border-t-2 border-slate-300 font-bold text-slate-900">
                    <tr>
                      <td className="py-3.5 px-4 uppercase text-xs">Total Summary</td>
                      <td colSpan={showRateAndMultiplierCols ? 6 : 4} className="py-3.5 px-4 text-xs text-slate-500">
                        {reportItems.length} records &bull; Fleet Avg Fuel Cost: ₹{avgCostPerKm.toFixed(2)}/KM
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono text-sm font-black">
                        {displayTotalKm.toFixed(1)} km
                      </td>
                      {showRateAndMultiplierCols && <td></td>}
                      <td className="py-3.5 px-4 text-right font-mono text-sm font-black text-emerald-700">
                        {formatCurrencyINR(totalEarnings)}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono text-sm font-black text-amber-700">
                        {formatCurrencyINR(totalFuel)}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono text-sm font-black text-indigo-700">
                        {formatCurrencyINR(uberRentTotal)}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono text-sm font-black text-amber-800">
                        ₹{avgCostPerKm.toFixed(2)}/km
                      </td>
                      <td
                        className={`py-3.5 px-4 text-right font-mono text-sm font-black ${
                          netProfit >= 0 ? 'text-emerald-800' : 'text-rose-600'
                        }`}
                      >
                        {formatCurrencyINR(netProfit)}
                      </td>
                      <td></td>
                      <td></td>
                    </tr>
                  </tfoot>
                </table>
              </div>

              {/* MOBILE CARDS VIEW */}
              <div
                className={`${
                  displayMode === 'auto' ? 'block md:hidden' : displayMode === 'table' ? 'hidden' : 'block'
                } space-y-3 divide-y divide-slate-100`}
              >
                {reportItems.map((item) => {
                  const rentAmt =
                    item.uber_rent_amount ??
                    (item.company_name === 'Uber Rent' || item.uber_category === 'UBER_RENT'
                      ? item.net_profit !== undefined && item.net_profit < 0
                        ? Math.abs(item.net_profit)
                        : item.earnings || 0
                      : 0);
                  const isGroupedUber = item.company_name === 'Uber' && (item.child_items?.length || 0) > 1;
                  return (
                  <div key={item.id} className="py-3.5 first:pt-0 last:pb-0 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 flex flex-wrap items-center gap-1.5">
                          <span>{formatDateIST(item.trip_date)}</span>
                          <span className="text-slate-300">&bull;</span>
                          <span className="text-blue-700 truncate">{item.driver_name}</span>
                          {item.is_regularised && (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 border border-indigo-200 text-[10px] font-bold">
                              Regularised
                            </span>
                          )}
                        </div>
                        {item.driver_phone && (
                          <div className="text-[11px] text-slate-400 font-mono">{item.driver_phone}</div>
                        )}
                      </div>
                      {RENTAL_LABELS.includes(item.company_name) ? (
                            <span
                              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg text-white text-xs font-bold ${
                                item.company_name === PACKAGE_LABEL ? 'bg-sky-700' : item.company_name === DAILY_RENT_LABEL ? 'bg-teal-700' : 'bg-indigo-700'
                              }`}
                            >
                              <span>{item.company_name.toUpperCase()}</span>
                            </span>
                          ) : item.duty_type === 'NAVY' || item.id.startsWith('navy-') ? (
                        <Badge variant="info" size="sm">
                          NAVY CONTRACT
                        </Badge>
                      ) : isGroupedUber ? (
                        <Badge variant="success" size="sm">
                          UBER DAILY
                        </Badge>
                      ) : item.uber_category === 'UBER_RENT' || item.company_name === 'Uber Rent' ? (
                        <Badge variant="purple" size="sm">
                          UBER RENT
                        </Badge>
                      ) : item.company_name === 'Uber Platform' || item.uber_category === 'UBER_EARNINGS' ? (
                        <Badge variant="success" size="sm">
                          UBER EARNINGS
                        </Badge>
                      ) : item.company_name === 'Uber Daily KM' ? (
                        <Badge variant="success" size="sm">
                          UBER DAILY KM
                        </Badge>
                      ) : (
                        <Badge variant={item.trip_type === 'TWO_SIDE' ? 'purple' : 'info'} size="sm">
                          {item.trip_type === 'TWO_SIDE' ? '2-SIDE' : '1-SIDE'}
                        </Badge>
                      )}
                    </div>

                    <div className="flex items-center justify-between text-xs text-slate-600 bg-slate-50 p-2.5 rounded-xl border border-slate-200/60">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {RENTAL_LABELS.includes(item.company_name) ? (
                            <Badge variant="purple" size="sm">
                              COMPANY INCOME
                            </Badge>
                          ) : item.duty_type === 'NAVY' || item.id.startsWith('navy-') ? (
                          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg bg-blue-700 text-white text-xs font-bold">
                            <span>NAVY</span>
                            <span className="font-normal text-[10px] text-blue-200">
                              {item.working_hours_text || 'Contract'}
                            </span>
                          </span>
                        ) : isGroupedUber ? (
                          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg bg-slate-900 text-white text-xs font-bold">
                            <span>UBER</span>
                            <span className="font-normal text-[10px] text-emerald-300">Daily Summary</span>
                          </span>
                        ) : item.uber_category === 'UBER_RENT' || item.company_name === 'Uber Rent' ? (
                          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg bg-indigo-950 text-white text-xs font-bold">
                            <span>UBER</span>
                            <span className="font-normal text-[10px] text-indigo-300">Rent</span>
                          </span>
                        ) : item.company_name === 'Uber Platform' || item.uber_category === 'UBER_EARNINGS' ? (
                          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg bg-black text-white text-xs font-bold">
                            <span>UBER</span>
                            <span className="font-normal text-[10px] text-emerald-400">Earnings</span>
                          </span>
                        ) : (
                          <>
                            <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            <span className="font-semibold text-slate-800 truncate">{item.company_name}</span>
                          </>
                        )}
                      </div>
                      {item.vehicle_reg && (
                        <div className="font-mono text-slate-700 font-semibold px-2 py-0.5 rounded bg-white border border-slate-200 text-[11px]">
                          {item.vehicle_reg}
                        </div>
                      )}
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                      {item.total_km > 0 && (
                        <div className="bg-slate-50 p-2 rounded-xl text-center border border-slate-100">
                          <span className="text-[10px] uppercase font-bold text-slate-400 block">Distance</span>
                          <span className="font-mono font-bold text-slate-800">{item.total_km} km</span>
                          {item.multiplier > 1 && (
                            <span className="text-[10px] text-slate-400 block">
                              ({item.one_side_km} × {item.multiplier})
                            </span>
                          )}
                        </div>
                      )}
                      {item.billing_rate_per_km > 0 && (
                        <div className="bg-slate-50 p-2 rounded-xl text-center border border-slate-100">
                          <span className="text-[10px] uppercase font-bold text-slate-400 block">Rate / KM</span>
                          <span className="font-mono font-bold text-slate-700">
                            ₹{item.billing_rate_per_km}
                          </span>
                        </div>
                      )}
                      {item.fuel_amount > 0 && (
                        <div className="bg-slate-50 p-2 rounded-xl text-center border border-slate-100">
                          <span className="text-[10px] uppercase font-bold text-slate-400 block">Fuel Spent</span>
                          <span className="font-mono font-bold text-amber-700">
                            {formatCurrencyINR(item.fuel_amount)}
                          </span>
                        </div>
                      )}
                      {rentAmt > 0 && (
                        <div className="bg-indigo-50/50 p-2 rounded-xl text-center border border-indigo-200/60">
                          <span className="text-[10px] uppercase font-bold text-indigo-700 block">Uber Rent</span>
                          <span className="font-mono font-bold text-indigo-900">
                            {formatCurrencyINR(rentAmt)}
                          </span>
                        </div>
                      )}
                      {item.total_km > 0 && item.fuel_amount > 0 && (
                        <div className="bg-amber-50/50 p-2 rounded-xl text-center border border-amber-200/60">
                          <span className="text-[10px] uppercase font-bold text-amber-700 block">KM Cost</span>
                          <span className="font-mono font-bold text-amber-800">
                            ₹{(item.fuel_amount / item.total_km).toFixed(2)}/km
                          </span>
                        </div>
                      )}
                    </div>

                    <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-slate-100/70 border border-slate-200/80 text-xs">
                      <div>
                        <span className="text-[10px] uppercase font-bold text-slate-500 block">Gross Earnings</span>
                        <span className="font-mono font-bold text-emerald-700 text-sm">
                          {item.earnings > 0 ? formatCurrencyINR(item.earnings) : '₹0'}
                        </span>
                      </div>
                      <div className="text-right">
                        <span className="text-[10px] uppercase font-bold text-slate-500 block">Net Margin</span>
                        <span
                          className={`font-mono font-extrabold text-sm ${
                            (item.net_profit ?? (item.earnings - item.fuel_amount - rentAmt)) >= 0
                              ? 'text-indigo-800'
                              : 'text-rose-600'
                          }`}
                        >
                          {formatCurrencyINR(item.net_profit ?? (item.earnings - item.fuel_amount - rentAmt))}
                        </span>
                      </div>
                    </div>

                    {item.notes && (
                      <div className="text-[11px] text-slate-500 italic bg-amber-50/50 p-2 rounded-lg border border-amber-100">
                        Note: {item.notes}
                      </div>
                    )}

                    {item.company_name !== 'Fuel Log (Direct)' && (
                      <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => handleOpenEditEntry(item)}
                          leftIcon={<Edit2 className="w-3.5 h-3.5 text-blue-600" />}
                        >
                          Edit Entry
                        </Button>
                        <button
                          onClick={() => handleDeleteEntry(item)}
                          title="Delete Entry"
                          className="p-2 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-xl transition-colors border border-slate-200 hover:border-rose-200"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                  </div>
                );
                })}
              </div>
            </>
          )}
        </Card>
      )}

      {/* 7. TAB CONTENT: 2. WORKING HOURS & DUTY SESSIONS */}
      {activeTab === 'hours' && (
        <Card
          title={
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-blue-600" />
              <span className="font-bold text-slate-800 text-sm sm:text-base">
                {activeSelectedDriver
                  ? `${activeSelectedDriver.full_name}'s Working Hours & Shift Logs`
                  : 'Driver Working Hours & Shift Logs'}
              </span>
              <span className="text-xs text-slate-400 font-normal">({workingHoursItems.length})</span>
            </div>
          }
          action={
            <div className="flex items-center gap-1 bg-slate-100 p-0.5 rounded-xl border border-slate-200/80">
              <button
                onClick={() => setDisplayMode('auto')}
                className={`px-2 py-1 text-xs font-semibold rounded-lg transition-all ${
                  displayMode === 'auto'
                    ? 'bg-white text-blue-600 shadow-xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                Auto
              </button>
              <button
                onClick={() => setDisplayMode('cards')}
                className={`flex items-center gap-1 px-2 py-1 text-xs font-semibold rounded-lg transition-all ${
                  displayMode === 'cards'
                    ? 'bg-white text-blue-600 shadow-xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <LayoutGrid className="w-3 h-3" />
                <span>Cards</span>
              </button>
              <button
                onClick={() => setDisplayMode('table')}
                className={`flex items-center gap-1 px-2 py-1 text-xs font-semibold rounded-lg transition-all ${
                  displayMode === 'table'
                    ? 'bg-white text-blue-600 shadow-xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <TableIcon className="w-3 h-3" />
                <span>Table</span>
              </button>
            </div>
          }
        >
          {workingHoursItems.length === 0 ? (
            <div className="text-center py-12 text-slate-400">
              <Clock className="w-12 h-12 mx-auto mb-2 opacity-30 stroke-[1.5]" />
              <p className="text-base font-semibold text-slate-600">No shift hours recorded for current filter</p>
              <p className="text-xs text-slate-400 mt-1">
                Duty sessions are automatically logged whenever drivers click &ldquo;Start Duty&rdquo; and &ldquo;End Duty&rdquo;.
              </p>
            </div>
          ) : (
            <>
              {/* DESKTOP TABLE VIEW */}
              <div
                className={`${
                  displayMode === 'auto' ? 'hidden lg:block' : displayMode === 'cards' ? 'hidden' : 'block'
                } overflow-x-auto`}
              >
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 text-slate-600 text-xs uppercase font-bold tracking-wider border-b border-slate-200">
                    <tr>
                      <th className="py-3.5 px-4">Shift Date</th>
                      <th className="py-3.5 px-4">Duty Type</th>
                      <th className="py-3.5 px-4">Driver Name</th>
                      <th className="py-3.5 px-4">Vehicle Plate</th>
                      <th className="py-3.5 px-4">Shift Start (IST)</th>
                      <th className="py-3.5 px-4">Shift End (IST)</th>
                      <th className="py-3.5 px-4 text-center">Working Duration</th>
                      <th className="py-3.5 px-4 text-center">Extra Hrs (&gt;10h)</th>
                      <th className="py-3.5 px-4 text-right">Navy Revenue (₹)</th>
                      <th className="py-3.5 px-4 text-right">Distance (KM)</th>
                      <th className="py-3.5 px-4 text-center">Status</th>
                      <th className="py-3.5 px-4">Notes</th>
                      <th className="py-3.5 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {workingHoursItems.map((item) => (
                      <tr key={item.id} className="hover:bg-slate-50/60 transition-colors">
                        <td className="py-3.5 px-4 font-semibold text-slate-900 whitespace-nowrap">
                          {formatDateIST(item.session_date)}
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <Badge variant={item.duty_type === 'UBER' ? 'success' : 'info'} size="sm">
                            {item.duty_type === 'UBER' ? 'UBER DUTY' : 'NAVY DUTY'}
                          </Badge>
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="font-bold text-slate-900">{item.driver_name}</div>
                          {item.driver_username && (
                            <div className="text-xs text-slate-400 font-mono">@{item.driver_username}</div>
                          )}
                        </td>
                        <td className="py-3.5 px-4 font-mono text-xs font-semibold text-slate-700">
                          {item.vehicle_reg ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 border border-slate-200">
                              <Car className="w-3 h-3 text-slate-500" />
                              {item.vehicle_reg}
                            </span>
                          ) : (
                            <span className="text-slate-400 italic">Unassigned</span>
                          )}
                        </td>
                        <td className="py-3.5 px-4 font-mono text-xs text-slate-700 whitespace-nowrap">
                          {formatDateTimeIST(item.start_time)}
                        </td>
                        <td className="py-3.5 px-4 font-mono text-xs text-slate-700 whitespace-nowrap">
                          {item.end_time ? (
                            formatDateTimeIST(item.end_time)
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 animate-pulse"></span>
                              Active Shift
                            </span>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-center">
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-blue-50 text-blue-800 font-mono font-bold text-xs border border-blue-200/80">
                            <Clock className="w-3 h-3 text-blue-500" />
                            {item.formatted_duration}
                          </span>
                        </td>
                        <td className="py-3.5 px-4 text-center font-mono text-xs">
                          {item.duty_type === 'NAVY' ? (
                            item.is_combined_split_shift ? (
                              <span className="text-[11px] text-slate-400 italic">Split shift</span>
                            ) : (item.extra_minutes || 0) > 0 ? (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-lg bg-amber-100 text-amber-800 font-bold border border-amber-200">
                                +{item.extra_hours_text}
                              </span>
                            ) : (
                              <span className="text-slate-400">0h 00m</span>
                            )
                          ) : (
                            <span className="text-slate-300">-</span>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono font-bold whitespace-nowrap">
                          {item.duty_type === 'NAVY' ? (
                            item.is_combined_split_shift ? (
                              <span className="text-[11px] text-slate-400 font-normal">Merged w/ day</span>
                            ) : (
                              <div>
                                <span className="text-emerald-700 font-black">
                                  {formatCurrencyINR(item.navy_revenue || 0)}
                                </span>
                                {(item.extra_revenue || 0) > 0 && (
                                  <span className="block text-[10px] text-amber-700 font-normal">
                                    ₹{item.base_revenue} + ₹{item.extra_revenue}
                                  </span>
                                )}
                              </div>
                            )
                          ) : (
                            <span className="text-slate-300">-</span>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono font-extrabold text-slate-900">
                          {(item.total_km || 0).toFixed(1)} km
                        </td>
                        <td className="py-3.5 px-4 text-center">
                          <Badge variant={item.status === 'ACTIVE' ? 'success' : 'neutral'} size="sm">
                            {item.status === 'ACTIVE' ? 'On Duty' : 'Completed'}
                          </Badge>
                        </td>
                        <td className="py-3.5 px-4 text-xs text-slate-500 max-w-xs truncate">
                          {item.notes || '-'}
                        </td>
                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingDutySession(item);
                              setIsEditDutyModalOpen(true);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-50 text-blue-700 hover:bg-blue-100 font-semibold text-xs transition-colors"
                            title="Edit Shift Start/End or Close Active Shift"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                            <span>Edit</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-slate-100 border-t-2 border-slate-300 font-bold text-slate-900">
                    <tr>
                      <td className="py-3.5 px-4 uppercase text-xs">Total Shift Hours</td>
                      <td colSpan={5} className="py-3.5 px-4 text-xs text-slate-500">
                        {workingHoursItems.length} recorded shifts &bull; Average shift: {avgShiftText}
                      </td>
                      <td className="py-3.5 px-4 text-center font-mono text-sm font-black text-blue-900">
                        {totalHoursWorkedText}
                      </td>
                      <td className="py-3.5 px-4 text-center font-mono text-xs font-bold text-amber-800">
                        +{Math.floor(totalWorkingExtraMinutes / 60)}h {(totalWorkingExtraMinutes % 60).toString().padStart(2, '0')}m
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono text-sm font-black text-emerald-700">
                        {formatCurrencyINR(totalWorkingNavyRevenue)}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono text-sm font-black text-slate-900">
                        {workingHoursItems.reduce((s, i) => s + (i.total_km || 0), 0).toFixed(1)} km
                      </td>
                      <td colSpan={3}></td>
                    </tr>
                  </tfoot>
                </table>
              </div>

              {/* MOBILE CARDS VIEW */}
              <div
                className={`${
                  displayMode === 'auto' ? 'block lg:hidden' : displayMode === 'table' ? 'hidden' : 'block'
                } space-y-3 divide-y divide-slate-100`}
              >
                {workingHoursItems.map((item) => (
                  <div key={item.id} className="py-3.5 first:pt-0 last:pb-0 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                          <span>{formatDateIST(item.session_date)}</span>
                          <span className="text-slate-300">&bull;</span>
                          <span className="text-blue-700">{item.driver_name}</span>
                        </div>
                        {item.driver_username && (
                          <div className="text-[11px] text-slate-400 font-mono">@{item.driver_username}</div>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Badge variant={item.duty_type === 'UBER' ? 'success' : 'info'} size="sm">
                          {item.duty_type === 'UBER' ? 'UBER' : 'NAVY'}
                        </Badge>
                        <Badge variant={item.status === 'ACTIVE' ? 'success' : 'neutral'} size="sm">
                          {item.status === 'ACTIVE' ? 'Active' : 'Ended'}
                        </Badge>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-xs bg-slate-50 p-2.5 rounded-xl border border-slate-200/60 font-mono">
                      <div>
                        <span className="text-[10px] uppercase font-bold text-slate-400 block font-sans">Start Time</span>
                        <span className="text-slate-800 font-semibold">{formatDateTimeIST(item.start_time)}</span>
                      </div>
                      <div>
                        <span className="text-[10px] uppercase font-bold text-slate-400 block font-sans">End Time</span>
                        <span className="text-slate-800 font-semibold">
                          {item.end_time ? formatDateTimeIST(item.end_time) : 'Active / On Duty'}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-blue-50/60 border border-blue-200/80 text-xs">
                      <div>
                        <span className="text-[10px] uppercase font-bold text-blue-700 block">Total Working Duration</span>
                        <span className="font-mono font-black text-blue-950 text-sm">
                          {item.formatted_duration}
                        </span>
                        {item.duty_type === 'NAVY' && (item.extra_minutes || 0) > 0 && !item.is_combined_split_shift && (
                          <span className="ml-1.5 text-[10px] font-bold bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded">
                            +{item.extra_hours_text} extra
                          </span>
                        )}
                      </div>
                      <div className="text-right">
                        {item.duty_type === 'NAVY' ? (
                          <>
                            <span className="text-[10px] uppercase font-bold text-emerald-700 block">Navy Revenue</span>
                            <span className="font-mono font-black text-emerald-800 text-sm">
                              {item.is_combined_split_shift ? 'Merged w/ day' : formatCurrencyINR(item.navy_revenue || 0)}
                            </span>
                          </>
                        ) : (
                          <>
                            <span className="text-[10px] uppercase font-bold text-slate-500 block">Total KM</span>
                            <span className="font-mono font-bold text-slate-800">
                              {(item.total_km || 0).toFixed(1)} km
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center justify-between pt-1">
                      {item.vehicle_reg ? (
                        <div className="text-xs text-slate-600 flex items-center gap-1.5">
                          <Car className="w-3.5 h-3.5 text-slate-400" />
                          <span>Vehicle: <strong className="font-mono text-slate-800">{item.vehicle_reg}</strong></span>
                        </div>
                      ) : (
                        <span />
                      )}
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setEditingDutySession(item);
                          setIsEditDutyModalOpen(true);
                        }}
                        className="h-7 px-2.5 text-xs text-blue-600 hover:bg-blue-50"
                        leftIcon={<Edit2 className="w-3 h-3" />}
                      >
                        Edit Shift
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </Card>
      )}

      {activeTab === 'odometer' && (
        <div className="space-y-6">
          {/* QUICK FUEL & VEHICLE FILTER BAR */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-3.5 sm:p-4 rounded-2xl border border-slate-200/80 shadow-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold text-slate-500 uppercase tracking-wider mr-1">
                Filter Fuel:
              </span>
              {(['ALL', 'CNG', 'PETROL'] as const).map((fType) => (
                <button
                  key={fType}
                  type="button"
                  onClick={() => setSelectedFuelType(fType)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all ${
                    selectedFuelType === fType
                      ? fType === 'CNG'
                        ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                        : fType === 'PETROL'
                        ? 'bg-amber-600 text-white border-amber-600 shadow-xs'
                        : 'bg-slate-900 text-white border-slate-900 shadow-xs'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {fType === 'ALL'
                    ? `All Fuels (${formatCurrencyINR(periodFuelBreakdown.combinedTotal)})`
                    : fType === 'CNG'
                    ? `CNG (${formatCurrencyINR(periodFuelBreakdown.cngTotal)})`
                    : `Petrol (${formatCurrencyINR(periodFuelBreakdown.petrolTotal)})`}
                </button>
              ))}
            </div>

            {vehicles.length > 0 && (
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Vehicle:</span>
                <select
                  value={selectedVehicleId}
                  onChange={(e) => setSelectedVehicleId(e.target.value)}
                  className="px-3 py-1.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-800 focus:ring-2 focus:ring-blue-500 focus:outline-none"
                >
                  <option value="ALL">All Vehicles ({vehicles.length})</option>
                  {vehicles.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.registration_number} ({v.fuel_type})
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <div className="bg-gradient-to-br from-emerald-600 to-teal-700 p-4 sm:p-5 rounded-2xl text-white shadow-md">
              <span className="text-xs font-semibold text-emerald-100 uppercase tracking-wider">
                Total Vehicle Running KM
              </span>
              <div className="text-xl sm:text-2xl font-black mt-1 font-mono">
                {odometerTotalKm.toFixed(1)} km
              </div>
              <span className="text-[11px] text-emerald-100">
                {odometerRows.length} {odometerRows.length === 1 ? 'reading' : 'readings'} &bull;{' '}
                {formatDateIST(startDate)} – {formatDateIST(endDate)}
              </span>
            </div>

            <button
              type="button"
              onClick={() => setSelectedFuelType((prev) => (prev === 'CNG' ? 'ALL' : 'CNG'))}
              className={`text-left p-4 sm:p-5 rounded-2xl border shadow-xs transition-all ${
                selectedFuelType === 'CNG'
                  ? 'bg-emerald-50 border-emerald-400 ring-2 ring-emerald-500/20'
                  : 'bg-white border-slate-200/80 hover:border-emerald-300'
              }`}
            >
              <span className="text-xs font-semibold text-emerald-700 uppercase tracking-wider flex items-center justify-between">
                <span>CNG Expense</span>
                <Fuel className="w-3.5 h-3.5 text-emerald-600" />
              </span>
              <div className="text-xl sm:text-2xl font-black text-emerald-950 mt-1 font-mono">
                {formatCurrencyINR(periodFuelBreakdown.cngTotal)}
              </div>
              <span className="text-[11px] text-slate-500">
                {periodFuelBreakdown.cngKg > 0 ? `${periodFuelBreakdown.cngKg.toFixed(1)} Kg` : 'Click to filter CNG'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setSelectedFuelType((prev) => (prev === 'PETROL' ? 'ALL' : 'PETROL'))}
              className={`text-left p-4 sm:p-5 rounded-2xl border shadow-xs transition-all ${
                selectedFuelType === 'PETROL'
                  ? 'bg-amber-50 border-amber-400 ring-2 ring-amber-500/20'
                  : 'bg-white border-slate-200/80 hover:border-amber-300'
              }`}
            >
              <span className="text-xs font-semibold text-amber-700 uppercase tracking-wider flex items-center justify-between">
                <span>Petrol Expense</span>
                <Fuel className="w-3.5 h-3.5 text-amber-600" />
              </span>
              <div className="text-xl sm:text-2xl font-black text-amber-950 mt-1 font-mono">
                {formatCurrencyINR(periodFuelBreakdown.petrolTotal)}
              </div>
              <span className="text-[11px] text-slate-500">
                {periodFuelBreakdown.petrolLiters > 0 ? `${periodFuelBreakdown.petrolLiters.toFixed(1)} L` : 'Click to filter Petrol'}
              </span>
            </button>

            <div className="bg-white p-4 sm:p-5 rounded-2xl border border-blue-200 shadow-xs bg-blue-50/20">
              <span className="text-xs font-semibold text-blue-700 uppercase tracking-wider">
                {selectedFuelType === 'ALL' ? 'Fuel Cost / KM (Total)' : `${selectedFuelType} Cost / KM`}
              </span>
              <div className="text-xl sm:text-2xl font-black text-blue-900 mt-1 font-mono">
                ₹{odometerAvgCostPerKm.toFixed(2)} <span className="text-xs font-bold text-slate-500">/KM</span>
              </div>
              <span className="text-[11px] text-slate-500">
                {formatCurrencyINR(fuelWindowSelected.fuelInWindow)} bought between readings &divide; {fuelWindowSelected.ourKm.toFixed(1)} km
                {fuelWindowSelected.rentalKm > 0 ? ` (renter km ${fuelWindowSelected.rentalKm.toFixed(0)} not costed)` : ''}
                {fuelWindowSelected.fuelOutside > 0 ? ` · ${formatCurrencyINR(fuelWindowSelected.fuelOutside)} bought outside readings not counted` : ''}
              </span>
            </div>
          </div>

          <Card
            title={
              <div className="flex items-center gap-2">
                <Gauge className="w-5 h-5 text-emerald-600" />
                <span className="font-bold text-slate-800 text-sm sm:text-base">
                  Vehicle Odometer &amp; Daily Fuel Cost Ledger ({odometerRows.length})
                </span>
              </div>
            }
            subtitle="Daily Vehicle KM = Today Closing Odometer - Previous Closing Odometer | Cost/KM calculated from fuel vs daily KM"
            action={
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setEditingOdometerLog(null);
                  setIsOdometerDialogOpen(true);
                }}
                className="text-blue-700 border-blue-200 bg-blue-50/70 hover:bg-blue-100"
                leftIcon={<Gauge className="w-4 h-4" />}
              >
                + Add / Fix Reading
              </Button>
            }
          >
            {odometerRows.length === 0 ? (
              <div className="text-center py-12 text-slate-400">
                <Gauge className="w-12 h-12 mx-auto mb-2 opacity-30 stroke-[1.5]" />
                <p className="text-base font-semibold text-slate-600">No odometer readings found in date range</p>
                <p className="text-xs text-slate-400 mt-1">
                  Odometer readings are recorded on driver final logout or manually via &ldquo;+ Add Odometer&rdquo;.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 text-slate-600 text-xs uppercase font-bold tracking-wider border-b border-slate-200">
                    <tr>
                      <th className="py-3.5 px-4">Date</th>
                      <th className="py-3.5 px-4">Vehicle</th>
                      <th className="py-3.5 px-4">Driver</th>
                      <th className="py-3.5 px-4 text-right">Prev Odometer</th>
                      <th className="py-3.5 px-4 text-right">Closing Odometer</th>
                      <th className="py-3.5 px-4 text-right">Daily KM</th>
                      {selectedFuelType !== 'PETROL' && (
                        <th className="py-3.5 px-4 text-right text-emerald-700">CNG (₹)</th>
                      )}
                      {selectedFuelType !== 'CNG' && (
                        <th className="py-3.5 px-4 text-right text-amber-700">Petrol (₹)</th>
                      )}
                      <th className="py-3.5 px-4 text-right">
                        {selectedFuelType === 'ALL' ? 'Total Fuel' : `${selectedFuelType} Fuel`}
                      </th>
                      <th className="py-3.5 px-4 text-right">Cost/KM</th>
                      <th className="py-3.5 px-4 text-center">Source</th>
                      <th className="py-3.5 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {odometerRows.map((row) => (
                      <tr key={row.id} className="hover:bg-slate-50/60 transition-colors">
                        <td className="py-3.5 px-4 font-mono text-xs font-bold text-slate-900 whitespace-nowrap">
                          {row.log_date}
                        </td>
                        <td className="py-3.5 px-4 font-mono text-xs font-semibold text-slate-800 whitespace-nowrap">
                          {row.vehicle_reg}
                        </td>
                        <td className="py-3.5 px-4 font-semibold text-slate-800 whitespace-nowrap">
                          {row.driver_name}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono text-xs text-slate-600">
                          {row.opening_odometer !== null && row.opening_odometer !== undefined
                            ? `${row.opening_odometer.toLocaleString()} km`
                            : <span className="italic text-slate-400">Baseline</span>}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono text-xs font-bold text-slate-900">
                          {row.closing_odometer.toLocaleString()} km
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono text-sm font-black text-emerald-700">
                          {row.opening_odometer !== null && row.opening_odometer !== undefined
                            ? `${row.daily_km.toFixed(1)} km`
                            : '0.0 km'}
                        </td>
                        {selectedFuelType !== 'PETROL' && (
                          <td className="py-3.5 px-4 text-right font-mono text-xs text-emerald-700 font-semibold">
                            {row.cng_amount > 0 ? formatCurrencyINR(row.cng_amount) : '-'}
                          </td>
                        )}
                        {selectedFuelType !== 'CNG' && (
                          <td className="py-3.5 px-4 text-right font-mono text-xs text-amber-700 font-semibold">
                            {row.petrol_amount > 0 ? formatCurrencyINR(row.petrol_amount) : '-'}
                          </td>
                        )}
                        <td className="py-3.5 px-4 text-right font-mono text-xs text-slate-900 font-bold">
                          {row.fuel_amount > 0 ? formatCurrencyINR(row.fuel_amount) : '-'}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono text-xs text-blue-700 font-bold">
                          {row.fuel_cost_per_km > 0 ? formatCurrencyINR(row.fuel_cost_per_km) : '-'}
                        </td>
                        <td className="py-3.5 px-4 text-center">
                          <Badge
                            variant={
                              row.source === 'LOGOUT'
                                ? 'success'
                                : row.source === 'ADMIN'
                                ? 'purple'
                                : 'info'
                            }
                            size="sm"
                          >
                            {row.source || 'LOGOUT'}
                          </Badge>
                          {row.entry_source === 'ai_scan' && (
                            <span className="ml-1 inline-flex items-center px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-300 text-[10px] font-bold">
                              AI Scan
                            </span>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingOdometerLog(row.raw);
                                setIsOdometerDialogOpen(true);
                              }}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-blue-600 hover:bg-blue-50 transition-colors"
                              title="Edit Odometer Reading"
                            >
                              <Edit2 className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteOdometerRow(row)}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                              title="Delete Odometer Reading"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-slate-100 border-t-2 border-slate-300 font-bold text-slate-900">
                    <tr>
                      <td className="py-3.5 px-4 text-xs uppercase">Total ({odometerRows.length})</td>
                      <td colSpan={4} className="py-3.5 px-4 text-xs text-slate-500">
                        Includes matched-day fuel on odometer rows; full period fuel in summary cards above
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono text-sm font-black text-emerald-800">
                        {odometerTotalKm.toFixed(1)} km
                      </td>
                      {selectedFuelType !== 'PETROL' && (
                        <td className="py-3.5 px-4 text-right font-mono text-xs text-emerald-800">
                          {formatCurrencyINR(odometerRows.reduce((s, r) => s + r.cng_amount, 0))}
                        </td>
                      )}
                      {selectedFuelType !== 'CNG' && (
                        <td className="py-3.5 px-4 text-right font-mono text-xs text-amber-800">
                          {formatCurrencyINR(odometerRows.reduce((s, r) => s + r.petrol_amount, 0))}
                        </td>
                      )}
                      <td className="py-3.5 px-4 text-right font-mono text-xs font-black text-slate-900">
                        {formatCurrencyINR(odometerRows.reduce((s, r) => s + r.fuel_amount, 0))}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono text-xs font-black text-blue-800">
                        {formatCurrencyINR(odometerAvgCostPerKm)}
                      </td>
                      <td colSpan={2}></td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </Card>

          {/* INDIVIDUAL FUEL SLIPS LEDGER (CNG & PETROL FILTERABLE) */}
          <Card
            title={
              <div className="flex items-center gap-2">
                <Fuel className="w-5 h-5 text-amber-600" />
                <span className="font-bold text-slate-800 text-sm sm:text-base">
                  Fuel Expense Slips — {selectedFuelType === 'ALL' ? 'CNG & Petrol' : selectedFuelType} ({filteredFuelSlips.length})
                </span>
              </div>
            }
            subtitle={`Total in Filter: ${formatCurrencyINR(activePeriodFuelTotal)} (CNG: ${formatCurrencyINR(periodFuelBreakdown.cngTotal)} | Petrol: ${formatCurrencyINR(periodFuelBreakdown.petrolTotal)})`}
          >
            {filteredFuelSlips.length === 0 ? (
              <div className="text-center py-8 text-slate-400">
                <Fuel className="w-10 h-10 mx-auto mb-2 opacity-30 stroke-[1.5]" />
                <p className="text-sm font-semibold text-slate-600">
                  No {selectedFuelType === 'ALL' ? '' : `${selectedFuelType} `}fuel slips logged in selected period
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 text-slate-600 text-xs uppercase font-bold tracking-wider border-b border-slate-200">
                    <tr>
                      <th className="py-3 px-4">Date &amp; Time</th>
                      <th className="py-3 px-4">Fuel Type</th>
                      <th className="py-3 px-4">Driver</th>
                      <th className="py-3 px-4">Vehicle</th>
                      <th className="py-3 px-4 text-right">Quantity</th>
                      <th className="py-3 px-4 text-right">Amount (₹)</th>
                      <th className="py-3 px-4">Notes</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredFuelSlips.map((slip) => {
                      const drv = drivers.find((d) => d.id === slip.driver_id);
                      const veh = vehicles.find((v) => v.id === slip.vehicle_id);
                      const isPetrol = slip.fuel_type === 'PETROL';
                      return (
                        <tr key={slip.id} className="hover:bg-slate-50/60 transition-colors">
                          <td className="py-3 px-4 font-mono text-xs text-slate-800 whitespace-nowrap">
                            <span className="font-bold">{slip.log_date}</span>{' '}
                            <span className="text-slate-400">{formatTimeIST(slip.created_at)}</span>
                          </td>
                          <td className="py-3 px-4">
                            <Badge variant={isPetrol ? 'warning' : 'success'} size="sm">
                              {slip.fuel_type}
                            </Badge>
                            {slip.entry_source === 'ai_scan' && (
                              <span className="ml-1 inline-flex items-center px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-300 text-[10px] font-bold">
                                AI Scan
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4 font-semibold text-slate-800 whitespace-nowrap">
                            {drv?.full_name || 'Driver'}
                          </td>
                          <td className="py-3 px-4 font-mono text-xs text-slate-700 whitespace-nowrap">
                            {veh?.registration_number || 'Assigned Car'}
                          </td>
                          <td className="py-3 px-4 text-right font-mono text-xs text-slate-600">
                            {slip.liters_or_kg ? `${slip.liters_or_kg} ${isPetrol ? 'L' : 'Kg'}` : '-'}
                          </td>
                          <td className="py-3 px-4 text-right font-mono text-sm font-bold text-slate-900">
                            {formatCurrencyINR(slip.amount)}
                          </td>
                          <td className="py-3 px-4 text-xs text-slate-500 max-w-xs truncate">
                            {slip.notes || '-'}
                          </td>
                          <td className="py-3 px-4 text-right">
                            <button
                              type="button"
                              onClick={() => handleDeleteFuelSlip(slip.id)}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                              title="Delete Fuel Slip"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}

      {activeTab === 'service' && (
        <div className="space-y-6">
          {/* DRIVER REPORTED ISSUES & 20K SERVICE SUBMISSIONS */}
          {filteredIssues.length > 0 && (
            <Card
              title={
                <div className="flex items-center gap-2">
                  <Wrench className="w-5 h-5 text-rose-600" />
                  <span className="font-bold text-slate-800 text-sm sm:text-base">
                    Driver Reported Service &amp; Issues ({filteredIssues.length})
                  </span>
                </div>
              }
              subtitle="Add repair / 20K service cost (₹5,500 per 20,000 km service) to automatically update vehicle service history"
            >
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 text-slate-600 text-xs uppercase font-bold tracking-wider border-b border-slate-200">
                    <tr>
                      <th className="py-3 px-4">Date</th>
                      <th className="py-3 px-4">Vehicle / Driver</th>
                      <th className="py-3 px-4">Issue / Type</th>
                      <th className="py-3 px-4 text-right">Odometer</th>
                      <th className="py-3 px-4">Note</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Cost / Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredIssues.map((iss) => {
                      const v = vehicles.find((vh) => vh.id === iss.vehicle_id);
                      const d = drivers.find((dr) => dr.id === iss.driver_id);
                      return (
                        <tr key={iss.id} className="hover:bg-slate-50/60">
                          <td className="py-3 px-4 font-mono text-xs font-bold text-slate-900 whitespace-nowrap">
                            {iss.report_date}
                          </td>
                          <td className="py-3 px-4 text-xs">
                            <div className="font-mono font-bold text-slate-900">{v?.registration_number || 'Vehicle'}</div>
                            <div className="text-slate-500">{d?.full_name || 'Driver'}</div>
                          </td>
                          <td className="py-3 px-4">
                            <Badge variant={iss.issue_type === 'ACCIDENT' ? 'danger' : iss.issue_type === 'SERVICE_DONE' ? 'success' : 'warning'} size="sm">
                              {iss.issue_type.replace('_', ' ')}
                            </Badge>
                          </td>
                          <td className="py-3 px-4 text-right font-mono text-xs font-bold text-slate-800">
                            {iss.odometer.toLocaleString()} km
                          </td>
                          <td className="py-3 px-4 text-xs text-slate-600 max-w-xs">
                            <div className="truncate">{iss.note || '-'}</div>
                          </td>
                          <td className="py-3 px-4">
                            <Badge variant={iss.status === 'RESOLVED' ? 'success' : 'warning'} size="sm">
                              {iss.status}
                            </Badge>
                            {iss.entry_source === 'ai_scan' && (
                              <span className="ml-1 inline-flex items-center px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-300 text-[10px] font-bold">
                                AI Scan
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            {iss.status === 'RESOLVED' && iss.cost_amount != null ? (
                              <span className="font-mono font-black text-emerald-700">
                                {formatCurrencyINR(iss.cost_amount)}
                              </span>
                            ) : (
                              <Button
                                type="button"
                                size="sm"
                                variant="primary"
                                onClick={() => handleOpenResolveIssue(iss)}
                              >
                                Add Cost &amp; Log
                              </Button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Card>
          )}

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <div className="bg-gradient-to-br from-teal-600 to-emerald-700 p-4 sm:p-5 rounded-2xl text-white shadow-md">
              <span className="text-xs font-semibold text-emerald-100 uppercase tracking-wider">
                Total Service Bills
              </span>
              <div className="text-xl sm:text-2xl font-black mt-1 font-mono">
                {formatCurrencyINR(totalServiceBills)}
              </div>
              <span className="text-[11px] text-emerald-100">
                {serviceRows.length} service record(s)
              </span>
            </div>

            <div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200/80 shadow-xs">
              <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
                20K Periodic Service Bills
              </span>
              <div className="text-xl sm:text-2xl font-black text-slate-900 mt-1 font-mono">
                {formatCurrencyINR(periodic20kServiceSpend)}
              </div>
              <span className="text-[11px] text-slate-400">Cycle-resetting services</span>
            </div>

            <div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200/80 shadow-xs">
              <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
                Repairs / Other Bills
              </span>
              <div className="text-xl sm:text-2xl font-black text-amber-700 mt-1 font-mono">
                {formatCurrencyINR(Math.max(0, totalServiceBills - periodic20kServiceSpend))}
              </div>
              <span className="text-[11px] text-slate-400">Minor repairs &amp; spares</span>
            </div>

            <div
              className={`p-4 sm:p-5 rounded-2xl border shadow-xs ${
                vehiclesDueForService.length > 0
                  ? 'bg-rose-50 border-rose-200'
                  : 'bg-emerald-50/40 border-emerald-200'
              }`}
            >
              <span className="text-xs font-semibold text-slate-600 uppercase tracking-wider">
                Vehicles Due (20K)
              </span>
              <div
                className={`text-xl sm:text-2xl font-black mt-1 font-mono ${
                  vehiclesDueForService.length > 0 ? 'text-rose-700' : 'text-emerald-700'
                }`}
              >
                {vehiclesDueForService.length}
              </div>
              <span className="text-[11px] text-slate-500">
                {vehiclesDueForService.length > 0
                  ? vehiclesDueForService.map((v) => v.registration_number).join(', ')
                  : 'All vehicles on schedule'}
              </span>
            </div>
          </div>

          <Card
            title={
              <div className="flex items-center gap-2">
                <Wrench className="w-5 h-5 text-teal-600" />
                <span className="font-bold text-slate-800 text-sm sm:text-base">
                  Vehicle Service History &amp; Maintenance Bills ({serviceRows.length})
                </span>
              </div>
            }
            subtitle="Periodic 20,000 KM service records & repair bills logged by Admin or Driver"
            action={
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setEditingServiceLog(null);
                  setIsServiceDialogOpen(true);
                }}
                className="text-emerald-700 border-emerald-200 bg-emerald-50/70 hover:bg-emerald-100"
                leftIcon={<Wrench className="w-4 h-4" />}
              >
                + Mark Service Done
              </Button>
            }
          >
            {serviceRows.length === 0 ? (
              <div className="text-center py-12 text-slate-400">
                <Wrench className="w-12 h-12 mx-auto mb-2 opacity-30 stroke-[1.5]" />
                <p className="text-base font-semibold text-slate-600">No service bills recorded in date range</p>
                <p className="text-xs text-slate-400 mt-1">
                  Click &ldquo;+ Mark Service Done&rdquo; to record a 20K service or repair bill.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 text-slate-600 text-xs uppercase font-bold tracking-wider border-b border-slate-200">
                    <tr>
                      <th className="py-3.5 px-4">Service Date</th>
                      <th className="py-3.5 px-4">Vehicle</th>
                      <th className="py-3.5 px-4">Type</th>
                      <th className="py-3.5 px-4 text-right">Service Odo</th>
                      <th className="py-3.5 px-4 text-right">Next Due</th>
                      <th className="py-3.5 px-4 text-right">Bill Amount</th>
                      <th className="py-3.5 px-4">Workshop / Notes</th>
                      <th className="py-3.5 px-4">Logged By</th>
                      <th className="py-3.5 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {serviceRows.map((row) => (
                      <tr key={row.id} className="hover:bg-slate-50/60 transition-colors">
                        <td className="py-3.5 px-4 font-mono text-xs font-bold text-slate-900 whitespace-nowrap">
                          {row.service_date}
                        </td>
                        <td className="py-3.5 px-4 font-mono text-xs font-semibold text-slate-800 whitespace-nowrap">
                          {row.vehicle_reg}
                        </td>
                        <td className="py-3.5 px-4">
                          <Badge variant={row.reset_service_cycle ? 'success' : 'neutral'} size="sm">
                            {SERVICE_TYPE_LABELS[row.service_type] || row.service_type}
                          </Badge>
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono text-xs font-bold text-slate-900">
                          {row.service_odometer.toLocaleString()} km
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono text-xs font-semibold text-emerald-700">
                          {row.next_due_odometer != null ? `${row.next_due_odometer.toLocaleString()} km` : '-'}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono text-sm font-black text-slate-900">
                          {formatCurrencyINR(row.bill_amount)}
                        </td>
                        <td className="py-3.5 px-4 text-xs text-slate-600 max-w-xs">
                          <div className="font-semibold text-slate-800 truncate">{row.workshop_name || '-'}</div>
                          {row.notes && <div className="text-slate-400 truncate">{row.notes}</div>}
                        </td>
                        <td className="py-3.5 px-4 text-xs whitespace-nowrap">
                          <span className="font-semibold text-slate-800">{row.logged_by_name}</span>{' '}
                          <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                            {row.logged_by_role}
                          </span>
                          {row.entry_source === 'ai_scan' && (
                            <span className="ml-1 inline-flex items-center px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-300 text-[10px] font-bold">
                              AI Scan
                            </span>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingServiceLog(row.raw);
                                setIsServiceDialogOpen(true);
                              }}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-blue-600 hover:bg-blue-50 transition-colors"
                              title="Edit Service Record"
                            >
                              <Edit2 className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteServiceRow(row)}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                              title="Delete Service Record"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-slate-100 border-t-2 border-slate-300 font-bold text-slate-900">
                    <tr>
                      <td className="py-3.5 px-4 text-xs uppercase">Total ({serviceRows.length})</td>
                      <td colSpan={4} className="py-3.5 px-4 text-xs text-slate-500">
                        Total vehicle maintenance &amp; 20K periodic service expenditure
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono text-sm font-black text-emerald-800">
                        {formatCurrencyINR(totalServiceBills)}
                      </td>
                      <td colSpan={3}></td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}

      {activeTab === 'expenses' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <div className="bg-amber-50 border border-amber-200 p-4 rounded-2xl">
              <span className="text-xs font-bold text-amber-800 uppercase">Pending Approval</span>
              <div className="text-2xl font-black text-amber-950 font-mono mt-1">
                {formatCurrencyINR(expenseKpis.pendingAmount)}
              </div>
              <span className="text-[11px] text-amber-700">{expenseKpis.pendingCount} item(s)</span>
            </div>

            <div className="bg-emerald-50 border border-emerald-200 p-4 rounded-2xl">
              <span className="text-xs font-bold text-emerald-800 uppercase">Approved Reimbursement</span>
              <div className="text-2xl font-black text-emerald-950 font-mono mt-1">
                {formatCurrencyINR(expenseKpis.approvedAmount)}
              </div>
              <span className="text-[11px] text-emerald-700">Added to driver monthly payout</span>
            </div>

            <div className="bg-white border border-slate-200 p-4 rounded-2xl">
              <span className="text-xs font-bold text-slate-600 uppercase">Rejected Expenses</span>
              <div className="text-2xl font-black text-rose-700 font-mono mt-1">
                {expenseKpis.rejectedCount}
              </div>
              <span className="text-[11px] text-slate-400">Excluded from payout</span>
            </div>

            <div className="bg-fp-hero text-white p-4 rounded-2xl shadow-md">
              <span className="text-xs font-bold text-fp-heroLabel uppercase">Reimbursements to pay driver</span>
              <div className="text-2xl font-black font-mono mt-1">
                {formatCurrencyINR(driverMonthlyPayouts.reduce((s, d) => s + d.reimbursement, 0))}
              </div>
              <span className="text-[11px] text-fp-heroLabel">Approved expenses in period · salary &amp; incentives are in Accounts → Driver Salary</span>
            </div>
          </div>

          {/* REIMBURSEMENT SUMMARY (driver salary & incentives live in Accounts → Driver Salary) */}
          {driverMonthlyPayouts.some((r) => r.reimbursement > 0) && (
            <Card
              title="Reimbursements by driver"
              subtitle="Approved driver expenses in this period. These are added to the driver's payslip."
            >
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 text-slate-600 text-xs uppercase font-bold border-b border-slate-200">
                    <tr>
                      <th className="py-3 px-4">Driver</th>
                      <th className="py-3 px-4 text-right">Approved reimbursement</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {driverMonthlyPayouts
                      .filter((row) => row.reimbursement > 0)
                      .map((row) => (
                        <tr key={row.driverId} className="hover:bg-slate-50/50">
                          <td className="py-3 px-4 font-bold text-slate-900">{row.driverName}</td>
                          <td className="py-3 px-4 text-right font-mono font-bold text-emerald-700">
                            {formatCurrencyINR(row.reimbursement)}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}

          {/* EXPENSE APPROVAL QUEUE & LEDGER */}
          <Card
            title={`Driver Expenses & Receipts (${filteredExpenses.length})`}
            subtitle="Approve or reject driver Toll, Parking, Car Wash, Small Repair & Other claims"
            action={
              <div className="flex items-center gap-1.5">
                {(['ALL', 'PENDING', 'APPROVED', 'REJECTED'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setExpenseStatusFilter(st)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all ${
                      expenseStatusFilter === st
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            }
          >
            {filteredExpenses.length === 0 ? (
              <div className="text-center py-10 text-slate-400 text-sm font-medium">
                No driver expense claims match the selected filters
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 text-slate-600 text-xs uppercase font-bold border-b border-slate-200">
                    <tr>
                      <th className="py-3 px-4">Date</th>
                      <th className="py-3 px-4">Driver</th>
                      <th className="py-3 px-4">Type</th>
                      <th className="py-3 px-4 text-right">Amount</th>
                      <th className="py-3 px-4">Note / Receipt</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Approval</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredExpenses.map((exp) => {
                      const d = drivers.find((dr) => dr.id === exp.driver_id);
                      return (
                        <tr key={exp.id} className="hover:bg-slate-50/50">
                          <td className="py-3 px-4 font-mono text-xs font-bold text-slate-900 whitespace-nowrap">
                            <div>{exp.expense_date}</div>
                            <div className="text-[11px] font-normal text-slate-400">{formatTimeIST(exp.created_at)}</div>
                          </td>
                          <td className="py-3 px-4 font-semibold text-slate-900">{d?.full_name || 'Driver'}</td>
                          <td className="py-3 px-4">
                            <Badge variant="neutral" size="sm">
                              {exp.expense_type.replace('_', ' ')}
                            </Badge>
                          </td>
                          <td className="py-3 px-4 text-right font-mono font-black text-slate-900">
                            {formatCurrencyINR(exp.amount)}
                          </td>
                          <td className="py-3 px-4 text-xs text-slate-600 max-w-xs">
                            <div className="truncate">{exp.note || '-'}</div>
                            {exp.bill_number && (
                              <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                                Bill #{exp.bill_number}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4">
                            <Badge
                              variant={exp.status === 'APPROVED' ? 'success' : exp.status === 'REJECTED' ? 'danger' : 'warning'}
                              size="sm"
                            >
                              {exp.status}
                            </Badge>
                            {exp.status === 'APPROVED' && (
                              <span className="block text-[10px] font-bold text-emerald-700 mt-0.5">
                                Reimbursement
                              </span>
                            )}
                            {exp.entry_source === 'ai_scan' && (
                              <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-300 text-[10px] font-bold mt-0.5">
                                AI Scan
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            {exp.status === 'PENDING' ? (
                              <div className="flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => handleReviewExpense(exp, 'APPROVED')}
                                  className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                  <span>Approve</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleReviewExpense(exp, 'REJECTED')}
                                  className="px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold inline-flex items-center gap-1"
                                >
                                  <X className="w-3.5 h-3.5" />
                                  <span>Reject</span>
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleReviewExpense(exp, exp.status === 'APPROVED' ? 'REJECTED' : 'APPROVED')}
                                className="text-xs font-semibold text-slate-500 hover:text-slate-800 underline"
                              >
                                Change
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}

      {activeTab === 'calendar' && (
        <NavyDutyCalendar
          mode="ADMIN"
          onUpdated={refreshReportData}
        />
      )}

      {/* 8. TAB CONTENT: 3. LOGIN DETAILS & AUDIT */}
      {activeTab === 'logins' && (
        <div className="space-y-6">
          {/* DRIVER CREDENTIALS SUMMARY LIST */}
          <Card
            title={
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-indigo-600" />
                <span className="font-bold text-slate-800 text-sm sm:text-base">
                  {activeSelectedDriver
                    ? `${activeSelectedDriver.full_name}'s Login Credentials & Account`
                    : 'Driver Logins & Access Credentials'}
                </span>
              </div>
            }
          >
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 text-slate-600 text-xs uppercase font-bold tracking-wider border-b border-slate-200">
                  <tr>
                    <th className="py-3 px-4">Driver Name</th>
                    <th className="py-3 px-4">Username</th>
                    <th className="py-3 px-4">Phone</th>
                    <th className="py-3 px-4">Assigned Vehicle</th>
                    <th className="py-3 px-4 text-center">Status</th>
                    <th className="py-3 px-4 text-right">Created Date</th>
                    <th className="py-3 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {drivers
                    .filter((d) => (selectedDriverId === 'ALL' ? true : d.id === selectedDriverId))
                    .map((d) => (
                      <tr key={d.id} className="hover:bg-slate-50/60 transition-colors">
                        <td className="py-3.5 px-4 font-bold text-slate-900 flex items-center gap-2">
                          <div className="w-7 h-7 rounded-lg bg-indigo-50 text-indigo-700 font-bold flex items-center justify-center text-xs">
                            {d.full_name?.charAt(0).toUpperCase() || 'D'}
                          </div>
                          <span>{d.full_name}</span>
                        </td>
                        <td className="py-3.5 px-4 font-mono text-xs font-semibold text-blue-700">
                          @{d.username || 'driver'}
                        </td>
                        <td className="py-3.5 px-4 font-mono text-xs text-slate-600">
                          {d.phone || 'N/A'}
                        </td>
                        <td className="py-3.5 px-4 text-xs font-mono">
                          {d.assigned_vehicle_id ? (
                            <span className="text-slate-700 font-semibold">Assigned</span>
                          ) : (
                            <span className="text-slate-400 italic">Unassigned</span>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-center">
                          <Badge variant={d.is_active ? 'success' : 'neutral'} size="sm">
                            {d.is_active ? 'Active' : 'Disabled'}
                          </Badge>
                        </td>
                        <td className="py-3.5 px-4 text-right text-xs text-slate-500 font-mono">
                          {formatDateIST(d.created_at)}
                        </td>
                        <td className="py-3.5 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => setResetPasswordDriver(d)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-700 hover:bg-indigo-100 font-semibold text-xs transition-colors"
                          >
                            <KeyRound className="w-3.5 h-3.5" />
                            <span>Reset Password</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </Card>

          {/* CHRONOLOGICAL LOGIN ACTIVITY AUDIT */}
          <Card
            title={
              <div className="flex items-center gap-2">
                <LogIn className="w-4 h-4 text-blue-600" />
                <span className="font-bold text-slate-800 text-sm sm:text-base">
                  Chronological Login Activity &amp; Session Records
                </span>
                <span className="text-xs text-slate-400 font-normal">({loginAuditItems.length})</span>
              </div>
            }
          >
            {loginAuditItems.length === 0 ? (
              <div className="text-center py-12 text-slate-400">
                <LogIn className="w-12 h-12 mx-auto mb-2 opacity-30 stroke-[1.5]" />
                <p className="text-base font-semibold text-slate-600">No login records found</p>
                <p className="text-xs text-slate-400 mt-1">
                  Logins are tracked whenever drivers authenticate into the fleet portal.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 text-slate-600 text-xs uppercase font-bold tracking-wider border-b border-slate-200">
                    <tr>
                      <th className="py-3.5 px-4">Login Time (IST)</th>
                      <th className="py-3.5 px-4">User / Driver</th>
                      <th className="py-3.5 px-4">Username</th>
                      <th className="py-3.5 px-4">Role</th>
                      <th className="py-3.5 px-4">Device &amp; Platform</th>
                      <th className="py-3.5 px-4 text-center">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {loginAuditItems.map((item) => (
                      <tr key={item.id} className="hover:bg-slate-50/60 transition-colors">
                        <td className="py-3.5 px-4 font-mono text-xs font-semibold text-slate-900 whitespace-nowrap">
                          {formatDateTimeIST(item.login_time)}
                        </td>
                        <td className="py-3.5 px-4 font-bold text-slate-900">
                          {item.full_name}
                        </td>
                        <td className="py-3.5 px-4 font-mono text-xs text-blue-600">
                          @{item.username}
                        </td>
                        <td className="py-3.5 px-4">
                          <Badge variant={item.role === 'ADMIN' ? 'purple' : 'info'} size="sm">
                            {item.role}
                          </Badge>
                        </td>
                        <td className="py-3.5 px-4 text-xs text-slate-600 font-mono">
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200">
                            {item.device_info}
                          </span>
                        </td>
                        <td className="py-3.5 px-4 text-center">
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                            Success
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}

      {/* UBER EARNINGS LOGGING MODAL FOR ADMIN */}
      <NightRentDialog
        isOpen={isRentDialogOpen}
        editing={editingRental}
        onClose={() => {
          setIsRentDialogOpen(false);
          setEditingRental(null);
        }}
        onSaved={() => refreshReportData()}
      />
      <AddUberEarningsDialog
        mode="ADMIN"
        isOpen={isUberDialogOpen}
        onClose={() => setIsUberDialogOpen(false)}
        driverId={selectedDriverId !== 'ALL' ? selectedDriverId : undefined}
        initialDate={endDate || today}
        onUberEarningAdded={() => {
          refreshReportData();
        }}
      />

      {/* EDIT DRIVER TRIP ENTRY MODAL */}
      <EditTripModal
        isOpen={isEditModalOpen}
        onClose={() => setIsEditModalOpen(false)}
        item={editingItem}
        onSaved={refreshReportData}
      />

      {/* EDIT DUTY SHIFT MODAL */}
      <EditDutySessionModal
        isOpen={isEditDutyModalOpen}
        onClose={() => {
          setIsEditDutyModalOpen(false);
          setEditingDutySession(null);
        }}
        session={editingDutySession}
        onSaved={refreshReportData}
      />

      {/* ADD / EDIT VEHICLE ODOMETER MODAL */}
      <AddOdometerDialog
        mode="ADMIN"
        driverId={selectedDriverId !== 'ALL' ? selectedDriverId : undefined}
        editingLog={editingOdometerLog}
        isOpen={isOdometerDialogOpen}
        onClose={() => {
          setIsOdometerDialogOpen(false);
          setEditingOdometerLog(null);
        }}
        onSaved={refreshReportData}
      />

      {/* ADD / EDIT VEHICLE SERVICE MODAL */}
      <AddServiceDialog
        mode="ADMIN"
        defaultVehicleId={selectedVehicleId !== 'ALL' ? selectedVehicleId : undefined}
        editingLog={editingServiceLog}
        isOpen={isServiceDialogOpen}
        onClose={() => {
          setIsServiceDialogOpen(false);
          setEditingServiceLog(null);
        }}
        onSaved={refreshReportData}
      />

      {/* RESOLVE DRIVER REPORTED SERVICE / ISSUE MODAL */}
      <Modal
        isOpen={Boolean(resolvingIssue)}
        onClose={() => {
          setResolvingIssue(null);
          setResolveAiFields(new Set());
          setResolveEntrySource('manual');
        }}
        title="Add Cost & Update Vehicle Service Log"
        subtitle={
          resolvingIssue
            ? `${resolvingIssue.issue_type.replace('_', ' ')} at ${resolvingIssue.odometer.toLocaleString()} km`
            : ''
        }
      >
        <form onSubmit={handleConfirmResolveIssue} className="space-y-4">
          <ScanButton
            formType="service"
            onScanned={(data: ServiceScanData) => {
              const filled = new Set<string>();
              if (data.amount !== null) {
                setResolveCostInput(String(data.amount));
                filled.add('amount');
              }
              if (data.workshop !== null) {
                setResolveWorkshopInput(data.workshop);
                filled.add('workshop');
              }
              const extraNotes = [data.bill_no ? `Bill#: ${data.bill_no}` : '', data.notes || '']
                .filter(Boolean)
                .join(' | ');
              if (extraNotes) {
                setResolveNotesInput(extraNotes);
                filled.add('notes');
              }
              if (filled.size > 0) {
                setResolveAiFields(filled);
                setResolveEntrySource('ai_scan');
              }
            }}
            hasScannedValues={resolveAiFields.size > 0}
            resetKey={resolvingIssue?.id || 'closed'}
          />
          {resolvingIssue?.issue_type === 'SERVICE_DONE' && (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 font-semibold">
              20,000 km periodic service standard cost is pre-filled at ₹{DEFAULT_20K_SERVICE_COST.toLocaleString()}.
            </div>
          )}
          <div>
            <label className="block text-xs font-bold text-slate-700 uppercase mb-1.5">
              Service / Repair Cost (₹) *
            </label>
            <input
              type="number"
              inputMode="decimal"
              step="0.01"
              min="0"
              value={resolveCostInput}
              onChange={(e) => setResolveCostInput(e.target.value)}
              placeholder="e.g. 5500"
              className={`w-full px-4 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 font-mono font-bold text-lg focus:ring-2 focus:ring-emerald-500 focus:outline-none ${resolveAiFields.has('amount') ? AI_HIGHLIGHT_INPUT_CLASS : ''}`}
              required
              autoFocus
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase mb-1.5">
              Workshop / Garage Name (Optional)
            </label>
            <input
              type="text"
              value={resolveWorkshopInput}
              onChange={(e) => setResolveWorkshopInput(e.target.value)}
              placeholder="e.g. Authorized Maruti Service"
              className={`w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none ${resolveAiFields.has('workshop') ? AI_HIGHLIGHT_INPUT_CLASS : ''}`}
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase mb-1.5">
              Service Log Notes
            </label>
            <textarea
              rows={2}
              value={resolveNotesInput}
              onChange={(e) => setResolveNotesInput(e.target.value)}
              className={`w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none ${resolveAiFields.has('notes') ? AI_HIGHLIGHT_INPUT_CLASS : ''}`}
            />
          </div>
          <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100">
            <Button type="button" variant="outline" onClick={() => setResolvingIssue(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" isLoading={isResolvingIssue}>
              Save Cost &amp; Log Service
            </Button>
          </div>
        </form>
      </Modal>

      {/* RESET DRIVER PASSWORD MODAL */}
      <ResetPasswordModal
        isOpen={Boolean(resetPasswordDriver)}
        onClose={() => setResetPasswordDriver(null)}
        driver={resetPasswordDriver}
        onSuccess={refreshReportData}
      />

      {/* GROUPED UBER ENTRY PICKER MODAL */}
      <Modal
        isOpen={Boolean(groupEditChildren)}
        onClose={() => setGroupEditChildren(null)}
        title="Select Uber Record to Edit"
        subtitle="Choose which part of this day's grouped Uber summary you want to edit"
      >
        <div className="space-y-2.5">
          {(groupEditChildren || []).map((child) => (
            <button
              key={child.id}
              type="button"
              onClick={() => {
                setGroupEditChildren(null);
                setEditingItem(child);
                setIsEditModalOpen(true);
              }}
              className="w-full p-3 rounded-xl border border-slate-200 hover:border-blue-400 hover:bg-blue-50/60 flex items-center justify-between text-left transition-colors"
            >
              <div>
                <div className="text-xs font-bold text-slate-900">{child.company_name}</div>
                <div className="text-[11px] text-slate-500 mt-0.5 truncate max-w-xs">
                  {child.notes || formatDateIST(child.trip_date)}
                </div>
              </div>
              <div className="font-mono font-bold text-xs text-slate-800">
                {child.total_km > 0
                  ? `${child.total_km} km`
                  : child.uber_rent_amount
                  ? `-₹${child.uber_rent_amount}`
                  : `₹${child.earnings}`}
              </div>
            </button>
          ))}
        </div>
      </Modal>
    </div>
  );
}
