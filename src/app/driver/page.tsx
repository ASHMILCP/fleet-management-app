'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { FleetStore } from '@/lib/store';
import {
  Profile,
  FuelLog,
  UberEarning,
  Vehicle,
  VehicleOdometerLog,
  VehicleServiceLog,
  DriverTodaySummary,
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
} from 'lucide-react';

export default function DriverDashboard() {
  const router = useRouter();
  const [currentUser, setCurrentUser] = useState<Profile | null>(null);
  const [isFuelDialogOpen, setIsFuelDialogOpen] = useState(false);
  const [isUberDialogOpen, setIsUberDialogOpen] = useState(false);
  const [isOdometerDialogOpen, setIsOdometerDialogOpen] = useState(false);
  const [isServiceDialogOpen, setIsServiceDialogOpen] = useState(false);
  const [editingUber, setEditingUber] = useState<UberEarning | null>(null);
  const [editingOdometer, setEditingOdometer] = useState<VehicleOdometerLog | null>(null);
  const [editingService, setEditingService] = useState<VehicleServiceLog | null>(null);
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
  const [driverVehicle, setDriverVehicle] = useState<Vehicle | null>(null);
  const [vehicleServiceLogs, setVehicleServiceLogs] = useState<VehicleServiceLog[]>([]);
  const [refreshIndex, setRefreshIndex] = useState(0);

  const refreshData = useCallback(async () => {
    await FleetStore.syncWithSupabase();
    const user = FleetStore.getCurrentUser();
    if (!user || !user.id) {
      router.push('/login');
      return;
    }
    setCurrentUser(user);

    try {
      const [summary, allFuel, allUber, allOdometer, allService] = await Promise.all([
        FleetStore.fetchDriverTodaySummaryAsync(user.id),
        FleetStore.fetchFuelLogsAsync(),
        FleetStore.fetchUberEarningsAsync(),
        FleetStore.fetchOdometerLogsAsync(),
        FleetStore.fetchServiceLogsAsync(),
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
      const userFuelToday = allFuel.filter(
        (f) => f.driver_id === user.id && f.log_date === today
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
    } catch (err) {
      console.error('Error refreshing driver data:', err);
    }
  }, [router]);

  useEffect(() => {
    refreshData();
  }, [refreshData, refreshIndex]);

  const handleStateChange = () => {
    setRefreshIndex((prev) => prev + 1);
  };

  const handleDeleteUber = async (uberId: string) => {
    if (!window.confirm('Are you sure you want to delete this Uber entry?')) return;
    try {
      const cleanId = uberId.startsWith('uber-') ? uberId.replace('uber-', '') : uberId;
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

  const handleDeleteFuel = async (fuelId: string) => {
    if (!window.confirm('Are you sure you want to delete this fuel record?')) return;
    try {
      await Promise.all([
        FleetStore.deleteFuelLogAsync(fuelId),
        deleteFuelLogAction(fuelId),
      ]);
      handleStateChange();
    } catch (err: any) {
      alert('Could not delete fuel entry: ' + (err.message || 'Error'));
    }
  };

  const handleDeleteOdometer = async (odoId: string) => {
    if (!window.confirm('Delete this odometer reading?')) return;
    try {
      await FleetStore.deleteOdometerLogAsync(odoId);
      handleStateChange();
    } catch (err: any) {
      alert('Could not delete odometer reading: ' + (err.message || 'Error'));
    }
  };

  const handleDeleteService = async (serviceId: string) => {
    if (!window.confirm('Delete this service record?')) return;
    try {
      await FleetStore.deleteServiceLogAsync(serviceId);
      handleStateChange();
    } catch (err: any) {
      alert('Could not delete service record: ' + (err.message || 'Error'));
    }
  };

  const serviceStatus = driverVehicle ? computeVehicleServiceStatus(driverVehicle) : null;

  return (
    <div className="space-y-6">
      {/* 1. TOP WELCOME & VEHICLE HEADER */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
              Welcome, {currentUser?.full_name || 'Driver'}
            </h1>
            <span className="text-xs bg-emerald-100 text-emerald-800 font-semibold px-2 py-0.5 rounded-md">
              Active Driver
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-1 flex items-center gap-1.5">
            <Calendar className="w-3.5 h-3.5 text-slate-400" />
            <span>Today: {getTodayDateIST()} (Asia/Kolkata)</span>
            {currentUser?.license_number && (
              <>
                <span className="text-slate-300">&bull;</span>
                <span>License: <strong className="font-mono text-slate-700">{currentUser.license_number}</strong></span>
              </>
            )}
          </p>
        </div>

        {/* QUICK ACTION SHORTCUTS */}
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="md"
            onClick={() => router.push('/driver/navy-calendar')}
            className="border-blue-200 bg-blue-50/70 hover:bg-blue-100 text-blue-800"
            leftIcon={<CalendarDays className="w-4 h-4 text-blue-600" />}
          >
            Navy Calendar
          </Button>
          <Button
            variant="secondary"
            size="md"
            onClick={() => router.push('/driver/fuel-history')}
            className="border-slate-200 hover:bg-slate-50 text-slate-700"
            leftIcon={<History className="w-4 h-4 text-amber-600" />}
          >
            Fuel History
          </Button>
          <Button
            variant="secondary"
            size="md"
            onClick={() => setIsFuelDialogOpen(true)}
            leftIcon={<Fuel className="w-4 h-4 text-amber-600" />}
          >
            Add Fuel
          </Button>
          <Button
            variant="secondary"
            size="md"
            onClick={() => {
              setEditingOdometer(null);
              setIsOdometerDialogOpen(true);
            }}
            className="border-blue-200 bg-blue-50/70 hover:bg-blue-100 text-blue-800"
            leftIcon={<Gauge className="w-4 h-4 text-blue-600" />}
          >
            Add Odometer
          </Button>
          <Button
            variant="secondary"
            size="md"
            onClick={() => {
              setEditingService(null);
              setIsServiceDialogOpen(true);
            }}
            className="border-emerald-200 bg-emerald-50/70 hover:bg-emerald-100 text-emerald-800"
            leftIcon={<Wrench className="w-4 h-4 text-emerald-600" />}
          >
            Log Service
          </Button>
          <Button
            variant="secondary"
            size="md"
            onClick={() => {
              setEditingUber(null);
              setIsUberDialogOpen(true);
            }}
            className="bg-slate-900 hover:bg-black text-white border-slate-900 shadow-sm"
            leftIcon={<Car className="w-4 h-4 text-emerald-400" />}
          >
            Add Uber
          </Button>
        </div>
      </div>

      {/* 2. BIG START / END DUTY TOGGLE */}
      {currentUser && (
        <DutyToggle
          driverId={currentUser.id}
          onDutyChanged={handleStateChange}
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
            size="sm"
            onClick={() => {
              setEditingService(null);
              setIsServiceDialogOpen(true);
            }}
            leftIcon={<Wrench className="w-4 h-4" />}
          >
            Mark Service Done
          </Button>
        </div>
      )}

      {/* 3. TODAY'S SUMMARY CARD */}
      <TodaySummaryCard summary={todaySummary} />

      {/* 4. ACTION BUTTONS & TODAY'S ACTIVITY SECTION */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* ACTION TILES */}
        <div className="space-y-4 lg:col-span-1">
          {/* Tile 1: Log Uber Earnings / Rent */}
          <div className="bg-gradient-to-br from-slate-900 via-slate-800 to-emerald-950 rounded-3xl p-6 text-white shadow-lg shadow-emerald-950/20 flex flex-col justify-between border border-slate-700/60">
            <div>
              <div className="w-12 h-12 rounded-2xl bg-white/10 flex items-center justify-center mb-4">
                <Car className="w-6 h-6 text-emerald-400" />
              </div>
              <div className="flex items-center gap-2">
                <h3 className="text-lg font-bold">Log Uber Shift</h3>
                <span className="text-[10px] bg-emerald-500/20 text-emerald-300 font-bold px-2 py-0.5 rounded-md border border-emerald-500/30 uppercase">
                  Payout &amp; Rent
                </span>
              </div>
              <p className="text-xs text-slate-300 mt-1 leading-relaxed">
                Record daily completed Uber rides, platform payout, or vehicle rent to sync directly with fleet administration.
              </p>
            </div>
            <button
              onClick={() => {
                setEditingUber(null);
                setIsUberDialogOpen(true);
              }}
              className="mt-6 w-full py-3 px-4 rounded-xl bg-white text-slate-900 font-bold text-sm hover:bg-emerald-50 hover:text-emerald-900 transition-colors shadow-sm flex items-center justify-center gap-2 group"
            >
              <span>Add Uber Record</span>
              <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
            </button>
          </div>

          {/* Tile 2: Log Fuel */}
          <div className="bg-gradient-to-br from-amber-500 to-orange-600 rounded-3xl p-6 text-white shadow-lg shadow-amber-500/20 flex flex-col justify-between">
            <div>
              <div className="w-12 h-12 rounded-2xl bg-white/10 flex items-center justify-center mb-4">
                <Fuel className="w-6 h-6 text-white" />
              </div>
              <h3 className="text-lg font-bold">Log Fuel Expense</h3>
              <p className="text-xs text-amber-100 mt-1 leading-relaxed">
                Log CNG or Petrol refuel receipts. Record quantity and amount to track shift expenses.
              </p>
            </div>
            <button
              onClick={() => setIsFuelDialogOpen(true)}
              className="mt-6 w-full py-3 px-4 rounded-xl bg-white text-amber-700 font-bold text-sm hover:bg-amber-50 transition-colors shadow-sm flex items-center justify-center gap-2 group"
            >
              <span>Record Fuel Slip</span>
              <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
            </button>
          </div>

          {/* Tile 3: Manual Odometer Fallback */}
          <div className="bg-gradient-to-br from-blue-600 to-indigo-700 rounded-3xl p-6 text-white shadow-lg shadow-blue-600/20 flex flex-col justify-between">
            <div>
              <div className="w-12 h-12 rounded-2xl bg-white/10 flex items-center justify-center mb-4">
                <Gauge className="w-6 h-6 text-white" />
              </div>
              <h3 className="text-lg font-bold">Manual Odometer Entry</h3>
              <p className="text-xs text-blue-100 mt-1 leading-relaxed">
                Missed the logout popup or need to fix today/yesterday&apos;s meter reading? Enter closing KM manually here.
              </p>
            </div>
            <button
              onClick={() => {
                setEditingOdometer(null);
                setIsOdometerDialogOpen(true);
              }}
              className="mt-6 w-full py-3 px-4 rounded-xl bg-white text-blue-800 font-bold text-sm hover:bg-blue-50 transition-colors shadow-sm flex items-center justify-center gap-2 group"
            >
              <span>Add Odometer KM</span>
              <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
            </button>
          </div>
        </div>

        {/* RECENT UBER ACTIVITY & FUEL BREAKDOWN FOR TODAY */}
        <div className="space-y-6 lg:col-span-2">
          {/* Recent Uber Shift Records (Today & Yesterday — Add/Edit Allowed) */}
          <Card
            title={
              <div className="flex items-center gap-2">
                <Car className="w-4 h-4 text-emerald-600" />
                <span>Uber Shift Records — Today &amp; Yesterday ({recentUberLogs.length})</span>
              </div>
            }
            subtitle="Add or edit Uber platform payouts &amp; rent for today or yesterday only"
            action={
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setEditingUber(null);
                  setIsUberDialogOpen(true);
                }}
                className="h-8 px-2.5 text-xs text-emerald-700 hover:text-emerald-800 hover:bg-emerald-50 border-emerald-200"
                leftIcon={<PlusCircle className="w-3.5 h-3.5" />}
              >
                + Add Uber
              </Button>
            }
          >
            {recentUberLogs.length === 0 ? (
              <div className="text-center py-6 text-slate-400">
                <Car className="w-8 h-8 mx-auto mb-1 opacity-30 stroke-[1.5]" />
                <p className="text-xs font-semibold text-slate-600">No Uber records logged for today or yesterday</p>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Click &ldquo;Add Uber&rdquo; above to record your shift payout or rent.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {recentUberLogs.map((uber) => {
                  const isRent = uber.category === 'UBER_RENT';
                  const isYesterday = uber.earnings_date === getYesterdayDateIST();
                  return (
                    <div
                      key={uber.id}
                      className="py-3 flex items-center justify-between hover:bg-slate-50/50 rounded-xl px-2 transition-colors gap-2"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <Badge
                          variant={isRent ? 'purple' : 'success'}
                          size="sm"
                        >
                          {isRent ? 'UBER RENT' : 'UBER EARNINGS'}
                        </Badge>
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-slate-800 flex items-center gap-1.5 flex-wrap">
                            <span className="truncate">
                              {uber.notes || (isRent ? 'Uber Vehicle Rent' : 'Uber Partner Payout')}
                            </span>
                            <span
                              className={`text-[10px] px-1.5 py-0.5 rounded font-bold uppercase ${
                                isYesterday
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-emerald-100 text-emerald-800'
                              }`}
                            >
                              {isYesterday ? 'Yesterday' : 'Today'}
                            </span>
                          </div>
                          <div className="text-xs text-slate-400 flex items-center gap-2">
                            <span>{uber.earnings_date} &bull; {formatTimeIST(uber.created_at)}</span>
                            {uber.rides_count && (
                              <>
                                <span>&bull;</span>
                                <span>{uber.rides_count} rides</span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="text-right flex items-center gap-1.5 sm:gap-2 shrink-0">
                        <div className="mr-1">
                          <span className={`text-base font-extrabold font-mono ${isRent ? 'text-indigo-900' : 'text-emerald-700'}`}>
                            {isRent ? '' : '+'}{formatCurrencyINR(uber.amount)}
                          </span>
                          <span className="text-[10px] text-slate-400 block">
                            {isRent ? 'Rent Charge' : 'Shift Payout'}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingUber(uber);
                            setIsUberDialogOpen(true);
                          }}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-blue-600 hover:bg-blue-50 transition-colors"
                          title="Edit Uber entry"
                        >
                          <Edit2 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteUber(uber.id)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                          title="Delete Uber entry"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>

          {/* Today & Yesterday Vehicle Odometer Logs */}
          <Card
            title={
              <div className="flex items-center gap-2">
                <Gauge className="w-4 h-4 text-blue-600" />
                <span>Odometer &amp; Daily KM — Today &amp; Yesterday ({recentOdometerLogs.length})</span>
              </div>
            }
            subtitle="Auto-calculated as Closing Odometer - Previous Day Odometer"
            action={
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setEditingOdometer(null);
                  setIsOdometerDialogOpen(true);
                }}
                className="h-8 px-2.5 text-xs text-blue-700 hover:text-blue-800 hover:bg-blue-50 border-blue-200"
                leftIcon={<PlusCircle className="w-3.5 h-3.5" />}
              >
                + Add Odometer
              </Button>
            }
          >
            {recentOdometerLogs.length === 0 ? (
              <div className="text-center py-6 text-slate-400">
                <Gauge className="w-8 h-8 mx-auto mb-1 opacity-30 stroke-[1.5]" />
                <p className="text-xs font-semibold text-slate-600">No odometer readings for today or yesterday</p>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Captured automatically on final logout, or click &ldquo;Add Odometer&rdquo; above.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {recentOdometerLogs.map((odo) => {
                  const isYesterday = odo.log_date === getYesterdayDateIST();
                  const vehicleObj = FleetStore.getVehicles().find((v) => v.id === odo.vehicle_id);
                  return (
                    <div
                      key={odo.id}
                      className="py-3 flex items-center justify-between hover:bg-slate-50/50 rounded-xl px-2 transition-colors gap-2"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <Badge variant={isYesterday ? 'warning' : 'info'} size="sm">
                          {isYesterday ? 'Yesterday' : 'Today'}
                        </Badge>
                        <div className="min-w-0">
                          <div className="text-sm font-bold text-slate-900 font-mono">
                            {odo.opening_odometer != null
                              ? `${odo.opening_odometer.toLocaleString()} -> ${odo.closing_odometer.toLocaleString()} km`
                              : `${odo.closing_odometer.toLocaleString()} km (Baseline)`}
                          </div>
                          <div className="text-xs text-slate-400 flex items-center gap-2 flex-wrap">
                            <span>{odo.log_date}</span>
                            {vehicleObj && (
                              <>
                                <span>&bull;</span>
                                <span className="font-mono text-slate-600">{vehicleObj.registration_number}</span>
                              </>
                            )}
                            {odo.notes && (
                              <>
                                <span>&bull;</span>
                                <span className="truncate">{odo.notes}</span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <div className="text-right mr-1">
                          <span className="text-base font-extrabold text-emerald-700 font-mono">
                            {odo.opening_odometer != null ? `${odo.daily_km.toFixed(1)} KM` : 'Baseline'}
                          </span>
                          <span className="text-[10px] text-slate-400 block">
                            {odo.opening_odometer != null ? 'Daily Running' : 'Starting Meter'}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingOdometer(odo);
                            setIsOdometerDialogOpen(true);
                          }}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-blue-600 hover:bg-blue-50 transition-colors"
                          title="Edit Odometer"
                        >
                          <Edit2 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteOdometer(odo.id)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                          title="Delete Odometer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>

          {/* Today's Fuel Logs */}
          <Card
            title={
              <div className="flex items-center gap-2">
                <Fuel className="w-4 h-4 text-amber-600" />
                <span>Today&apos;s Fuel Log ({todayFuelLogs.length})</span>
              </div>
            }
            subtitle="CNG &amp; Petrol refuels recorded today"
            action={
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => router.push('/driver/fuel-history')}
                  className="h-8 px-2.5 text-xs text-amber-700 hover:text-amber-800 hover:bg-amber-50 border-amber-200"
                  leftIcon={<History className="w-3.5 h-3.5" />}
                >
                  History
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setIsFuelDialogOpen(true)}
                  className="h-8 px-2.5 text-xs text-amber-700 hover:text-amber-800 hover:bg-amber-50 border-amber-200"
                  leftIcon={<PlusCircle className="w-3.5 h-3.5" />}
                >
                  + Add Fuel
                </Button>
              </div>
            }
          >
            {todayFuelLogs.length === 0 ? (
              <div className="text-center py-6 text-slate-400">
                <Fuel className="w-8 h-8 mx-auto mb-1 opacity-30 stroke-[1.5]" />
                <p className="text-xs font-medium">No fuel logs recorded today.</p>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Click &ldquo;Add Fuel&rdquo; to record CNG or Petrol receipts.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {todayFuelLogs.map((fuel) => (
                  <div
                    key={fuel.id}
                    className="py-3 flex items-center justify-between hover:bg-slate-50/50 rounded-xl px-2"
                  >
                    <div className="flex items-center gap-3">
                      <Badge
                        variant={fuel.fuel_type === 'CNG' ? 'success' : 'warning'}
                        size="sm"
                      >
                        {fuel.fuel_type}
                      </Badge>
                      <div>
                        <div className="text-sm font-semibold text-slate-800">
                          {fuel.notes || `${fuel.fuel_type} Refuel`}
                        </div>
                        <div className="text-xs text-slate-400">
                          {formatTimeIST(fuel.created_at)}
                          {fuel.liters_or_kg ? ` • ${fuel.liters_or_kg} ${fuel.fuel_type === 'CNG' ? 'Kg' : 'L'}` : ''}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="text-base font-bold text-slate-900 font-mono">
                        {formatCurrencyINR(fuel.amount)}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleDeleteFuel(fuel.id)}
                        title="Delete Fuel Entry"
                        className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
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
                ? `${driverVehicle.registration_number} • Periodic service every ${(driverVehicle.service_interval_km || 20000).toLocaleString()} km`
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
                className="h-8 px-2.5 text-xs text-emerald-700 hover:text-emerald-800 hover:bg-emerald-50 border-emerald-200"
                leftIcon={<PlusCircle className="w-3.5 h-3.5" />}
              >
                + Mark Service
              </Button>
            }
          >
            {vehicleServiceLogs.length === 0 ? (
              <div className="text-center py-6 text-slate-400">
                <Wrench className="w-8 h-8 mx-auto mb-1 opacity-30 stroke-[1.5]" />
                <p className="text-xs font-semibold text-slate-600">No service bills recorded yet</p>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  When a 20K service or repair is completed, click &ldquo;Mark Service&rdquo; above to save the bill.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {vehicleServiceLogs.slice(0, 6).map((svc) => {
                  const canDriverModify =
                    svc.logged_by_id === currentUser?.id && isTodayOrYesterdayIST(svc.service_date);
                  return (
                    <div
                      key={svc.id}
                      className="py-3 flex items-center justify-between hover:bg-slate-50/50 rounded-xl px-2 transition-colors gap-2"
                    >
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
                      <div className="flex items-center gap-2 shrink-0">
                        <div className="text-right mr-1">
                          <span className="text-base font-extrabold text-slate-900 font-mono">
                            {formatCurrencyINR(svc.bill_amount)}
                          </span>
                          <span className="text-[10px] text-slate-400 block">
                            By {svc.logged_by_role || 'ADMIN'}
                          </span>
                        </div>
                        {canDriverModify && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingService(svc);
                                setIsServiceDialogOpen(true);
                              }}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-blue-600 hover:bg-blue-50 transition-colors"
                              title="Edit Service Record"
                            >
                              <Edit2 className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteService(svc.id)}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                              title="Delete Service Record"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </>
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

      {/* DIALOGS */}
      {currentUser && (
        <>
          <AddFuelDialog
            driverId={currentUser.id}
            isOpen={isFuelDialogOpen}
            onClose={() => setIsFuelDialogOpen(false)}
            onFuelAdded={handleStateChange}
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
        </>
      )}
    </div>
  );
}
