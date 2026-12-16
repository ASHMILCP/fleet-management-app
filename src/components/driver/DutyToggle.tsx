'use client';

import React, { useState, useEffect } from 'react';
import { DutySession, EntrySource, Vehicle } from '@/types';
import { FleetStore, isDailyTotalKmNote } from '@/lib/store';
import { useDriverLang } from '@/lib/i18n/driver';
import { getTodayDateIST, getDateISTFromTimestamp, formatTimeIST } from '@/lib/timezone';
import { PreviousOdometerResult, computeDailyKmFromOdometer } from '@/lib/odometer';
import { AI_HIGHLIGHT_INPUT_CLASS, OdometerScanData, UberSummaryScanData } from '@/lib/scan';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { ScanButton } from '@/components/shared/ScanButton';
import { RegulariseDayDialog } from '@/components/driver/RegulariseDayDialog';
import { checkAndNotifyPayUpdate } from '@/components/driver/DriverBottomNav';
import {
  Play,
  Square,
  Clock,
  Car,
  AlertTriangle,
  CheckCircle2,
  Navigation,
  Gauge,
} from 'lucide-react';
import { broadcastDutyNotification } from '@/lib/notifications';

interface DutyToggleProps {
  driverId: string;
  onDutyChanged?: () => void;
  onCloseYesterdayShift?: (session: DutySession) => void;
}

export const DutyToggle: React.FC<DutyToggleProps> = ({
  driverId,
  onDutyChanged,
  onCloseYesterdayShift,
}) => {
  const { t, lang } = useDriverLang();
  const [activeSession, setActiveSession] = useState<DutySession | null>(null);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [selectedVehicleId, setSelectedVehicleId] = useState<string>('');
  const [startNotes, setStartNotes] = useState<string>('');

  // Modals
  const [isStartNavyModalOpen, setIsStartNavyModalOpen] = useState<boolean>(false);
  const [isStartUberModalOpen, setIsStartUberModalOpen] = useState<boolean>(false);
  const [showDutyChooser, setShowDutyChooser] = useState<boolean>(false);
  const [showOnDutySheet, setShowOnDutySheet] = useState<boolean>(false);
  const [isEndNavyModalOpen, setIsEndNavyModalOpen] = useState<boolean>(false);
  const [isEndUberModalOpen, setIsEndUberModalOpen] = useState<boolean>(false);

  // Start shift odometer
  const [startOdometer, setStartOdometer] = useState<string>('');
  const [startError, setStartError] = useState<string>('');
  const [confirmStartJump600, setConfirmStartJump600] = useState<boolean>(false);

  // Logout odometer, mandatory Uber earnings + cash collected + optional number of trips
  const [closingOdometer, setClosingOdometer] = useState<string>('');
  const [uberEarningsInput, setUberEarningsInput] = useState<string>('');
  const [cashCollectedInput, setCashCollectedInput] = useState<string>('0');
  const [hadCashRides, setHadCashRides] = useState<boolean>(false);
  const [noUberEarningsToday, setNoUberEarningsToday] = useState<boolean>(false);
  const [uberTripsCount, setUberTripsCount] = useState<string>('');
  const [confirmEndJump600, setConfirmEndJump600] = useState<boolean>(false);

  const [navyLogoutNotes, setNavyLogoutNotes] = useState<string>('');
  const [uberLogoutNotes, setUberLogoutNotes] = useState<string>('');
  const [previousOdo, setPreviousOdo] = useState<PreviousOdometerResult | null>(null);
  const [isLoadingPrevOdo, setIsLoadingPrevOdo] = useState<boolean>(false);
  const [kmError, setKmError] = useState<string>('');

  const [elapsedTime, setElapsedTime] = useState<string>('00:00:00');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [isCloseYesterdayModalOpen, setIsCloseYesterdayModalOpen] = useState<boolean>(false);

  // AI scan highlights & sources
  const [startAiFields, setStartAiFields] = useState<Set<string>>(new Set());
  const [startEntrySource, setStartEntrySource] = useState<EntrySource>('manual');
  const [endAiFields, setEndAiFields] = useState<Set<string>>(new Set());
  const [endOdoEntrySource, setEndOdoEntrySource] = useState<EntrySource>('manual');
  const [endUberEntrySource, setEndUberEntrySource] = useState<EntrySource>('manual');

  const loadDutyState = async () => {
    await FleetStore.syncWithSupabase();
    const active = await FleetStore.getActiveDutySessionAsync(driverId);
    setActiveSession(active);
    const activeVehicles = FleetStore.getActiveVehicles();
    setVehicles(activeVehicles);

    if (active?.vehicle_id) {
      setSelectedVehicleId(active.vehicle_id);
    } else {
      const driver = FleetStore.getDrivers().find((d) => d.id === driverId) || FleetStore.getCurrentUser();
      if (driver?.assigned_vehicle_id) {
        setSelectedVehicleId(driver.assigned_vehicle_id);
      } else if (activeVehicles.length > 0) {
        setSelectedVehicleId(activeVehicles[0].id);
      }
    }
  };

  useEffect(() => {
    loadDutyState();
  }, [driverId]);

  // Live timer tick when on duty
  useEffect(() => {
    if (!activeSession || !activeSession.start_time) {
      setElapsedTime('00:00:00');
      return;
    }

    const interval = setInterval(() => {
      const start = new Date(activeSession.start_time).getTime();
      const now = Date.now();
      const diffSec = Math.max(0, Math.floor((now - start) / 1000));
      const hours = Math.floor(diffSec / 3600);
      const minutes = Math.floor((diffSec % 3600) / 60);
      const seconds = diffSec % 60;
      setElapsedTime(
        `${hours.toString().padStart(2, '0')}:${minutes
          .toString()
          .padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`
      );
    }, 1000);

    return () => clearInterval(interval);
  }, [activeSession]);

  /**
   * Resolves the highest prior odometer reading for validation (yesterday log, same-day log,
   * vehicle baseline, or current active shift's odometer_start).
   */
  const loadPreviousReading = async (vId: string, refDate: string, includeActiveStart = true) => {
    if (!vId) {
      setPreviousOdo(null);
      return;
    }
    setIsLoadingPrevOdo(true);
    try {
      const prev = await FleetStore.getPreviousVehicleOdometerAsync(vId, refDate);
      const sameDayLog = FleetStore.getOdometerLogs().find(
        (l) => l.vehicle_id === vId && l.log_date === refDate
      );
      let bestReading = prev?.reading ?? 0;
      let bestDate = prev?.date ?? null;

      if (sameDayLog && Number(sameDayLog.closing_odometer) > bestReading) {
        bestReading = Number(sameDayLog.closing_odometer);
        bestDate = sameDayLog.log_date;
      }
      if (includeActiveStart && activeSession?.odometer_start && Number(activeSession.odometer_start) > bestReading) {
        bestReading = Number(activeSession.odometer_start);
        bestDate = activeSession.session_date || getDateISTFromTimestamp(activeSession.start_time);
      }

      setPreviousOdo(bestReading > 0 ? { reading: bestReading, date: bestDate, source: prev?.source || 'VEHICLE_BASELINE' } : null);
    } catch (err) {
      console.warn('Could not load previous odometer:', err);
      setPreviousOdo(null);
    } finally {
      setIsLoadingPrevOdo(false);
    }
  };

  const openStartModal = async (target: 'NAVY' | 'UBER') => {
    setStartOdometer('');
    setStartError('');
    setConfirmStartJump600(false);
    setStartNotes('');
    setStartAiFields(new Set());
    setStartEntrySource('manual');
    if (target === 'NAVY') {
      setIsStartNavyModalOpen(true);
    } else {
      setIsStartUberModalOpen(true);
    }
    const vId = activeSession?.vehicle_id || selectedVehicleId;
    await loadPreviousReading(vId, getTodayDateIST(), target === 'UBER');
  };

  // Refresh start previous odometer if vehicle dropdown changes
  const handleVehicleSelectForStart = async (nextVehicleId: string) => {
    setSelectedVehicleId(nextVehicleId);
    setStartError('');
    setConfirmStartJump600(false);
    await loadPreviousReading(nextVehicleId, getTodayDateIST(), false);
  };

  // START NAVY DUTY
  const handleStartNavyDuty = async () => {
    setStartError('');
    const parsedOdo = parseFloat(startOdometer);
    if (isNaN(parsedOdo) || parsedOdo <= 0) {
      setStartError('Please enter valid starting odometer reading (greater than 0)');
      return;
    }
    if (previousOdo && parsedOdo < previousOdo.reading) {
      setStartError(
        `Start odometer (${parsedOdo.toLocaleString()} km) cannot be less than last closing reading (${previousOdo.reading.toLocaleString()} km)`
      );
      return;
    }
    const jumpKm = previousOdo ? parsedOdo - previousOdo.reading : 0;
    if (jumpKm > 600 && !confirmStartJump600) {
      setStartError(t.jumpOver600Warn);
      return;
    }

    setIsSubmitting(true);
    try {
      const session = await FleetStore.startDutyAsync(
        driverId,
        selectedVehicleId || undefined,
        startNotes,
        'NAVY',
        {
          odometerStart: parsedOdo,
          entrySource: startEntrySource,
        }
      );
      setIsStartNavyModalOpen(false);

      const driver = FleetStore.getDrivers().find((d) => d.id === driverId) || FleetStore.getCurrentUser();
      const vehicle = vehicles.find((v) => v.id === selectedVehicleId);
      await broadcastDutyNotification({
        id: `duty-start-${session?.id || Date.now()}`,
        type: 'DUTY_STARTED',
        duty_type: 'NAVY',
        driver_id: driverId,
        driver_name: driver?.full_name || 'Driver',
        driver_username: driver?.username,
        driver_phone: driver?.phone,
        vehicle_reg: vehicle?.registration_number,
        session_id: session?.id,
        timestamp: session?.start_time || new Date().toISOString(),
        notes: startNotes || undefined,
      });

      setStartNotes('');
      setStartOdometer('');
      await loadDutyState();
      if (onDutyChanged) onDutyChanged();
    } catch (err: any) {
      setStartError(err?.message || 'Could not start Navy duty');
    } finally {
      setIsSubmitting(false);
    }
  };

  // START UBER DUTY (OR SWITCH FROM NAVY -> UBER WITH NAVY END ODOMETER)
  const handleStartUberDuty = async () => {
    setStartError('');
    const parsedOdo = parseFloat(startOdometer);
    if (isNaN(parsedOdo) || parsedOdo <= 0) {
      setStartError(
        isNavyActive
          ? 'Please enter Navy End Odometer reading (greater than 0)'
          : 'Please enter starting odometer reading (greater than 0)'
      );
      return;
    }
    if (previousOdo && parsedOdo < previousOdo.reading) {
      setStartError(
        `Odometer (${parsedOdo.toLocaleString()} km) cannot be less than last reading (${previousOdo.reading.toLocaleString()} km)`
      );
      return;
    }
    const jumpKm = previousOdo ? parsedOdo - previousOdo.reading : 0;
    if (jumpKm > 600 && !confirmStartJump600) {
      setStartError(t.jumpOver600Warn);
      return;
    }

    setIsSubmitting(true);
    try {
      const session = await FleetStore.startDutyAsync(
        driverId,
        selectedVehicleId || undefined,
        startNotes,
        'UBER',
        isNavyActive
          ? {
              navyEndOdometer: parsedOdo,
              odometerStart: parsedOdo,
              entrySource: startEntrySource,
              navyEndEntrySource: startEntrySource,
            }
          : {
              odometerStart: parsedOdo,
              entrySource: startEntrySource,
            }
      );
      setIsStartUberModalOpen(false);

      const driver = FleetStore.getDrivers().find((d) => d.id === driverId) || FleetStore.getCurrentUser();
      const vehicle = vehicles.find((v) => v.id === selectedVehicleId);
      await broadcastDutyNotification({
        id: `duty-start-${session?.id || Date.now()}`,
        type: 'DUTY_STARTED',
        duty_type: 'UBER',
        driver_id: driverId,
        driver_name: driver?.full_name || 'Driver',
        driver_username: driver?.username,
        driver_phone: driver?.phone,
        vehicle_reg: vehicle?.registration_number,
        session_id: session?.id,
        timestamp: session?.start_time || new Date().toISOString(),
        notes: startNotes || undefined,
      });

      setStartNotes('');
      setStartOdometer('');
      await loadDutyState();
      if (onDutyChanged) onDutyChanged();
    } catch (err: any) {
      setStartError(err?.message || 'Could not start Uber duty');
    } finally {
      setIsSubmitting(false);
    }
  };

  const openLogoutModal = async (target: 'NAVY' | 'UBER') => {
    setClosingOdometer('');
    setUberEarningsInput('');
    setCashCollectedInput('0');
    setHadCashRides(false);
    setNoUberEarningsToday(false);
    setUberTripsCount('');
    setConfirmEndJump600(false);
    setKmError('');
    setNavyLogoutNotes('');
    setUberLogoutNotes('');
    setPreviousOdo(null);
    setEndAiFields(new Set());
    setEndOdoEntrySource('manual');
    setEndUberEntrySource('manual');

    if (target === 'NAVY') {
      setIsEndNavyModalOpen(true);
    } else {
      setIsEndUberModalOpen(true);
    }

    const vId = activeSession?.vehicle_id || selectedVehicleId;
    const shiftDate = activeSession?.start_time
      ? getDateISTFromTimestamp(activeSession.start_time)
      : getTodayDateIST();
    await loadPreviousReading(vId, shiftDate, true);
  };

  // LOGOUT NAVY DUTY (FINAL LOGOUT OF DAY WHEN NOT SWITCHING TO UBER)
  const handleEndNavyDuty = async () => {
    const parsedOdo = parseFloat(closingOdometer);
    if (isNaN(parsedOdo) || parsedOdo <= 0) {
      setKmError('Please enter a valid Navy end odometer reading (greater than 0)');
      return;
    }
    if (previousOdo && parsedOdo < previousOdo.reading) {
      setKmError(
        `Closing odometer (${parsedOdo.toLocaleString()} km) cannot be less than previous reading (${previousOdo.reading.toLocaleString()} km)`
      );
      return;
    }
    const shiftMinutes = activeSession?.start_time
      ? Math.max(0, Math.floor((Date.now() - new Date(activeSession.start_time).getTime()) / 60000))
      : 0;
    const shiftStartBaseline = activeSession?.odometer_start
      ? Number(activeSession.odometer_start)
      : previousOdo?.reading;
    const calculatedKmPrecheck = shiftStartBaseline
      ? computeDailyKmFromOdometer(parsedOdo, shiftStartBaseline)
      : 0;
    if (activeSession && shiftMinutes < 10 && calculatedKmPrecheck > 5) {
      setKmError(
        `Cannot save ${calculatedKmPrecheck.toFixed(1)} km for a ${shiftMinutes}-minute shift. Shifts under 10 minutes allow at most 5 km.`
      );
      return;
    }
    const jumpKm = previousOdo ? parsedOdo - previousOdo.reading : 0;
    if (jumpKm > 600 && !confirmEndJump600) {
      setKmError(t.jumpOver600Warn);
      return;
    }

    setIsSubmitting(true);
    setKmError('');
    try {
      const driver = FleetStore.getDrivers().find((d) => d.id === driverId) || FleetStore.getCurrentUser();
      const vehicle = vehicles.find((v) => v.id === activeSession?.vehicle_id);
      const finishedDuration = elapsedTime;
      const endTimestamp = new Date().toISOString();

      await FleetStore.endDutyAsync(
        driverId,
        undefined,
        navyLogoutNotes.trim() || undefined,
        parsedOdo,
        endOdoEntrySource
      );
      setIsEndNavyModalOpen(false);

      await broadcastDutyNotification({
        id: `duty-end-${activeSession?.id || Date.now()}-${Date.now()}`,
        type: 'DUTY_ENDED',
        duty_type: 'NAVY',
        driver_id: driverId,
        driver_name: driver?.full_name || 'Driver',
        driver_username: driver?.username,
        driver_phone: driver?.phone,
        vehicle_reg: vehicle?.registration_number,
        session_id: activeSession?.id,
        timestamp: endTimestamp,
        duration_text: finishedDuration,
        total_km: calculatedKmPrecheck,
        odometer_end: parsedOdo,
      });

      setClosingOdometer('');
      setNavyLogoutNotes('');
      await loadDutyState();
      if (onDutyChanged) onDutyChanged();
    } catch (err: any) {
      setKmError(err?.message || 'Could not end Navy duty');
    } finally {
      setIsSubmitting(false);
    }
  };

  // LOGOUT UBER DUTY (CLOSING ODOMETER + PHOTO + MANDATORY EARNINGS + CASH COLLECTED)
  const handleEndUberDuty = async () => {
    const parsedOdo = parseFloat(closingOdometer);
    if (isNaN(parsedOdo) || parsedOdo <= 0) {
      setKmError('Please enter a valid closing odometer reading (greater than 0)');
      return;
    }
    if (previousOdo && parsedOdo < previousOdo.reading) {
      setKmError(
        `Closing odometer (${parsedOdo.toLocaleString()} km) cannot be less than previous reading (${previousOdo.reading.toLocaleString()} km)`
      );
      return;
    }

    const shiftMinutes = activeSession?.start_time
      ? Math.max(0, Math.floor((Date.now() - new Date(activeSession.start_time).getTime()) / 60000))
      : 0;
    const shiftStartBaseline = activeSession?.odometer_start
      ? Number(activeSession.odometer_start)
      : previousOdo?.reading;
    const calculatedKmPrecheck = shiftStartBaseline
      ? computeDailyKmFromOdometer(parsedOdo, shiftStartBaseline)
      : 0;
    if (activeSession && shiftMinutes < 10 && calculatedKmPrecheck > 5) {
      setKmError(
        `Cannot save ${calculatedKmPrecheck.toFixed(1)} km for a ${shiftMinutes}-minute shift. Shifts under 10 minutes allow at most 5 km.`
      );
      return;
    }

    const jumpKm = previousOdo ? parsedOdo - previousOdo.reading : 0;
    if (jumpKm > 600 && !confirmEndJump600) {
      setKmError(t.jumpOver600Warn);
      return;
    }

    const parsedEarnings = noUberEarningsToday ? 0 : parseFloat(uberEarningsInput);
    if (!noUberEarningsToday && (isNaN(parsedEarnings) || parsedEarnings <= 0)) {
      setKmError(
        "Please enter Today's Uber Earnings (greater than ₹0), or check 'No trips today' to log ₹0."
      );
      return;
    }

    const parsedCash = parseFloat(cashCollectedInput === '' ? 'NaN' : cashCollectedInput);
    if (isNaN(parsedCash) || parsedCash < 0) {
      setKmError('Please enter Cash collected from riders (enter 0 if none).');
      return;
    }

    const shiftDateStr = activeSession?.start_time
      ? getDateISTFromTimestamp(activeSession.start_time)
      : getTodayDateIST();
    const targetVehicleId = activeSession?.vehicle_id || selectedVehicleId;
    if (targetVehicleId && activeSession?.id) {
      const hasDup = FleetStore.getTrips().some(
        (t) =>
          t.vehicle_id === targetVehicleId &&
          t.trip_date === shiftDateStr &&
          t.duty_session_id === activeSession.id &&
          isDailyTotalKmNote(t.notes)
      );
      if (hasDup) {
        setKmError(
          `A Daily KM entry already exists for this shift on ${shiftDateStr}. Delete or edit the existing entry instead.`
        );
        return;
      }
    }

    setIsSubmitting(true);
    setKmError('');

    try {
      const driver = FleetStore.getDrivers().find((d) => d.id === driverId) || FleetStore.getCurrentUser();
      const vehicle = vehicles.find((v) => v.id === activeSession?.vehicle_id);
      const finishedDuration = elapsedTime;
      const endTimestamp = new Date().toISOString();

      await FleetStore.endDutyAsync(
        driverId,
        undefined,
        uberLogoutNotes.trim() || undefined,
        parsedOdo,
        endOdoEntrySource
      );

      const parsedTrips = uberTripsCount.trim() ? parseInt(uberTripsCount.trim(), 10) : null;
      await FleetStore.addUberEarningAsync({
        driver_id: driverId,
        vehicle_id: targetVehicleId || undefined,
        duty_session_id: activeSession?.id,
        amount: noUberEarningsToday ? 0 : parsedEarnings,
        cash_collected: parsedCash,
        no_trips_today: noUberEarningsToday,
        rides_count: noUberEarningsToday
          ? 0
          : parsedTrips !== null && !isNaN(parsedTrips) && parsedTrips >= 0
            ? parsedTrips
            : null,
        entry_source: endUberEntrySource,
        category: 'UBER_EARNINGS',
        earnings_date: shiftDateStr,
        notes:
          uberLogoutNotes.trim() ||
          (noUberEarningsToday ? 'No trips today (₹0)' : 'Uber Earnings (Shift Logout)'),
      });

      setIsEndUberModalOpen(false);

      await broadcastDutyNotification({
        id: `duty-end-${activeSession?.id || Date.now()}-${Date.now()}`,
        type: 'DUTY_ENDED',
        duty_type: 'UBER',
        driver_id: driverId,
        driver_name: driver?.full_name || 'Driver',
        driver_username: driver?.username,
        driver_phone: driver?.phone,
        vehicle_reg: vehicle?.registration_number,
        session_id: activeSession?.id,
        timestamp: endTimestamp,
        duration_text: finishedDuration,
        total_km: calculatedKmPrecheck,
        odometer_end: parsedOdo,
      });

      setClosingOdometer('');
      setUberEarningsInput('');
      setCashCollectedInput('0');
      setNoUberEarningsToday(false);
      setUberTripsCount('');
      setUberLogoutNotes('');
      await checkAndNotifyPayUpdate({
        driverId,
        todayDate: shiftDateStr,
        month: shiftDateStr.slice(0, 7),
        showLogoutSummary: true,
      });
      await loadDutyState();
      if (onDutyChanged) onDutyChanged();
    } catch (err: any) {
      setKmError(err?.message || 'Could not end Uber duty');
    } finally {
      setIsSubmitting(false);
    }
  };

  const assignedVehicle = vehicles.find((v) => v.id === selectedVehicleId);
  const isNavyActive = activeSession && (activeSession.duty_type || 'NAVY') === 'NAVY';
  const isUberActive = activeSession && activeSession.duty_type === 'UBER';

  const parsedStartVal = parseFloat(startOdometer);
  const startJumpKm =
    previousOdo && !isNaN(parsedStartVal) && parsedStartVal > 0
      ? parseFloat((parsedStartVal - previousOdo.reading).toFixed(1))
      : 0;
  const hasStartLargeJump = startJumpKm > 600;

  const parsedCloseVal = parseFloat(closingOdometer);
  const endJumpKm =
    previousOdo && !isNaN(parsedCloseVal) && parsedCloseVal > 0
      ? parseFloat((parsedCloseVal - previousOdo.reading).toFixed(1))
      : 0;
  const hasEndLargeJump = endJumpKm > 600;

  const shiftStartAnchor = activeSession?.odometer_start
    ? Number(activeSession.odometer_start)
    : previousOdo?.reading ?? null;

  const handleStartOdoScanned = (data: OdometerScanData) => {
    if (data.reading !== null) {
      setStartOdometer(String(data.reading));
      setConfirmStartJump600(false);
      setStartError('');
      setStartAiFields(new Set(['reading']));
      setStartEntrySource('ai_scan');
    }
  };

  const handleEndOdoScanned = (data: OdometerScanData) => {
    if (data.reading !== null) {
      setClosingOdometer(String(data.reading));
      setConfirmEndJump600(false);
      setKmError('');
      setEndAiFields((prev) => new Set(prev).add('reading'));
      setEndOdoEntrySource('ai_scan');
    }
  };

  const handleEndUberSummaryScanned = (data: UberSummaryScanData) => {
    const filled = new Set<string>(endAiFields);
    let anyFilled = false;
    if (data.earnings !== null) {
      setNoUberEarningsToday(data.earnings === 0);
      setUberEarningsInput(String(data.earnings));
      filled.add('earnings');
      anyFilled = true;
    }
    if (data.cash_collected !== null) {
      setCashCollectedInput(String(data.cash_collected));
      filled.add('cash_collected');
      anyFilled = true;
    }
    if (data.trips !== null) {
      setUberTripsCount(String(data.trips));
      filled.add('trips');
      anyFilled = true;
    }
    if (anyFilled) {
      setKmError('');
      setEndAiFields(filled);
      setEndUberEntrySource('ai_scan');
    }
  };

  const activeShiftStartIST = activeSession?.start_time
    ? getDateISTFromTimestamp(activeSession.start_time)
    : null;
  const isYesterdayShiftStillOpen = Boolean(
    activeSession && activeShiftStartIST && activeShiftStartIST < getTodayDateIST()
  );

  return (
    <div className="w-full space-y-4">
      {/* FORGOT LOGOUT BANNER: Open shift from yesterday or earlier */}
      {isYesterdayShiftStillOpen && activeSession && (
        <div className="p-4 rounded-2xl bg-amber-50 border-2 border-amber-300 text-amber-950 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-bold">
                Forgot logout? Your {activeSession.duty_type} shift from {activeShiftStartIST} is still open
              </p>
              <p className="text-xs text-amber-800 mt-0.5">
                Submit end time & odometer as a regularisation request so yesterday counts as worked instead of LOP.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              if (onCloseYesterdayShift) {
                onCloseYesterdayShift(activeSession);
              } else {
                setIsCloseYesterdayModalOpen(true);
              }
            }}
            className="shrink-0 min-h-[44px] px-4 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs shadow-sm active:scale-95 transition-all"
          >
            Close yesterday&apos;s shift
          </button>
        </div>
      )}

      {!onCloseYesterdayShift && (
        <RegulariseDayDialog
          isOpen={isCloseYesterdayModalOpen}
          onClose={() => setIsCloseYesterdayModalOpen(false)}
          driverId={driverId}
          prefillSession={activeSession}
          defaultVehicleId={selectedVehicleId}
          onSubmitted={() => {
            loadDutyState();
            if (onDutyChanged) onDutyChanged();
          }}
        />
      )}

      {/* 1. ON NAVY DUTY STATE */}
      {isNavyActive && (
        <div className="relative overflow-hidden bg-gradient-to-r from-blue-700 via-indigo-700 to-sky-700 rounded-3xl p-5 sm:p-8 text-white shadow-xl shadow-blue-700/20">
          <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="flex h-3 w-3 relative">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-white opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-3 w-3 bg-emerald-300"></span>
                </span>
                <Badge variant="info" size="md" className="bg-white/20 text-white border-white/30 font-bold uppercase tracking-wider">
                  {t.navyDutyActive}
                </Badge>
                {assignedVehicle && (
                  <span className="text-xs bg-black/25 px-2.5 py-1 rounded-full text-blue-100 flex items-center gap-1 font-mono">
                    <Car className="w-3.5 h-3.5" />
                    {assignedVehicle.registration_number}
                  </span>
                )}
                {activeSession.odometer_start != null && (
                  <span className="text-xs bg-white/15 px-2.5 py-1 rounded-full text-white font-mono font-bold">
                    Start: {Number(activeSession.odometer_start).toLocaleString()} km
                  </span>
                )}
              </div>

              <div className="flex items-baseline gap-3">
                <div className="text-3xl sm:text-5xl font-extrabold tracking-tight font-mono">
                  {elapsedTime}
                </div>
                <span className="text-xs uppercase tracking-wider text-blue-200 font-medium">
                  {t.navyShiftElapsed}
                </span>
              </div>

              <p className="text-sm text-blue-100 flex items-center gap-1.5">
                <Clock className="w-4 h-4 text-blue-200" />
                {t.shiftStartedAt} <strong className="text-white font-mono">{formatTimeIST(activeSession.start_time)}</strong> (IST)
              </p>
            </div>

            {/* ONE BUTTON: then choose "Switch to Uber" or "End duty" */}
            <div className="w-full md:w-auto">
              <button
                type="button"
                onClick={() => setShowOnDutySheet(true)}
                className="w-full md:w-auto min-h-[58px] px-8 rounded-2xl bg-white text-slate-900 font-black text-base shadow-xl flex items-center justify-center gap-2.5 active:scale-95"
              >
                <Square className="w-4 h-4 fill-current text-rose-600" />
                <span>{lang === 'en' ? 'Duty: switch or end' : 'ഡ്യൂട്ടി: മാറ്റുക / അവസാനിപ്പിക്കുക'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 2. ON UBER DUTY STATE */}
      {isUberActive && (
        <div className="relative overflow-hidden bg-gradient-to-r from-slate-950 via-slate-900 to-emerald-950 rounded-3xl p-5 sm:p-8 text-white shadow-xl shadow-emerald-950/30 border border-emerald-500/30">
          <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="flex h-3 w-3 relative">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-3 w-3 bg-emerald-400"></span>
                </span>
                <Badge variant="success" size="md" className="bg-emerald-500/20 text-emerald-300 border-emerald-500/40 font-bold uppercase tracking-wider">
                  {t.uberDutyActive}
                </Badge>
                {assignedVehicle && (
                  <span className="text-xs bg-white/10 px-2.5 py-1 rounded-full text-emerald-200 flex items-center gap-1 font-mono">
                    <Car className="w-3.5 h-3.5" />
                    {assignedVehicle.registration_number}
                  </span>
                )}
                {activeSession.odometer_start != null && (
                  <span className="text-xs bg-emerald-500/20 px-2.5 py-1 rounded-full text-emerald-200 font-mono font-bold border border-emerald-500/30">
                    Start: {Number(activeSession.odometer_start).toLocaleString()} km
                  </span>
                )}
              </div>

              <div className="flex items-baseline gap-3">
                <div className="text-3xl sm:text-5xl font-extrabold tracking-tight font-mono text-emerald-400">
                  {elapsedTime}
                </div>
                <span className="text-xs uppercase tracking-wider text-emerald-300 font-medium">
                  {t.uberShiftDuration}
                </span>
              </div>

              <p className="text-sm text-slate-300 flex items-center gap-1.5">
                <Clock className="w-4 h-4 text-emerald-400" />
                {t.uberLoginStartedAt} <strong className="text-white font-mono">{formatTimeIST(activeSession.start_time)}</strong> (IST)
              </p>
            </div>

            <div className="w-full md:w-auto">
              <button
                type="button"
                onClick={() => openLogoutModal('UBER')}
                className="w-full sm:w-auto min-h-[56px] px-8 py-4 bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-600 hover:to-teal-600 text-slate-950 font-black rounded-2xl shadow-xl transition-all duration-200 flex items-center justify-center gap-3 text-base border border-emerald-300 active:scale-95 group"
              >
                <Gauge className="w-5 h-5 group-hover:scale-110 transition-transform" />
                <span>{lang === 'en' ? 'End duty' : 'ഡ്യൂട്ടി അവസാനിപ്പിക്കുക'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 3. OFF DUTY STATE: ONE "START DUTY" BUTTON, THEN CHOOSE NAVY OR UBER */}
      {!activeSession && (
        <div className="relative overflow-hidden bg-gradient-to-br from-slate-900 via-slate-800 to-blue-950 rounded-3xl p-5 sm:p-6 text-white shadow-xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="text-xs font-bold uppercase tracking-wider text-slate-300">
              {lang === 'en' ? 'Off duty' : 'ഡ്യൂട്ടിയിൽ ഇല്ല'}
            </div>
            <div className="text-lg font-extrabold mt-0.5">
              {assignedVehicle ? assignedVehicle.registration_number : lang === 'en' ? 'Your car' : 'നിങ്ങളുടെ വണ്ടി'}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowDutyChooser(true)}
            className="w-full sm:w-auto min-h-[60px] px-8 rounded-2xl bg-white text-slate-900 font-black text-lg flex items-center justify-center gap-2.5 shadow-lg active:scale-95"
          >
            <Play className="w-5 h-5 fill-current" />
            <span>{lang === 'en' ? 'Start duty' : 'ഡ്യൂട്ടി തുടങ്ങുക'}</span>
          </button>
        </div>
      )}

      {/* ON NAVY DUTY: SWITCH TO UBER OR END DUTY */}
      {showOnDutySheet && isNavyActive && (
        <div className="fixed inset-0 z-50 flex flex-col justify-end sm:justify-center sm:items-center">
          <button
            type="button"
            aria-label={lang === 'en' ? 'Close' : 'അടയ്ക്കുക'}
            className="absolute inset-0 bg-slate-900/50"
            onClick={() => setShowOnDutySheet(false)}
          />
          <div className="relative w-full sm:max-w-sm bg-white rounded-t-3xl sm:rounded-3xl px-4 pt-5 pb-8 sm:pb-5 flex flex-col gap-3">
            <div className="w-10 h-1 rounded bg-slate-300 self-center sm:hidden" />
            <h2 className="text-lg font-extrabold text-slate-900">
              {lang === 'en' ? 'You are on Navy duty. What next?' : 'നേവി ഡ്യൂട്ടിയിലാണ്. അടുത്തത്?'}
            </h2>
            <button
              type="button"
              onClick={() => {
                setShowOnDutySheet(false);
                openStartModal('UBER');
              }}
              className="h-16 rounded-2xl bg-emerald-500 text-slate-950 text-base font-extrabold flex items-center justify-center gap-2 active:scale-95"
            >
              <Car className="w-5 h-5" /> {lang === 'en' ? 'Switch to Uber' : 'Uber-ലേക്ക് മാറുക'}
            </button>
            <p className="text-xs text-slate-500 -mt-1 px-1">
              {lang === 'en'
                ? 'Navy duty ends now and your Uber shift starts.'
                : 'നേവി ഡ്യൂട്ടി ഇപ്പോൾ അവസാനിക്കും, Uber തുടങ്ങും.'}
            </p>
            <button
              type="button"
              onClick={() => {
                setShowOnDutySheet(false);
                openLogoutModal('NAVY');
              }}
              className="h-16 rounded-2xl border-2 border-rose-300 bg-white text-rose-700 text-base font-extrabold flex items-center justify-center gap-2 active:scale-95"
            >
              <Square className="w-4 h-4 fill-current" /> {lang === 'en' ? 'End duty' : 'ഡ്യൂട്ടി അവസാനിപ്പിക്കുക'}
            </button>
            <button
              type="button"
              onClick={() => setShowOnDutySheet(false)}
              className="h-11 text-sm font-semibold text-slate-500"
            >
              {lang === 'en' ? 'Cancel' : 'റദ്ദാക്കുക'}
            </button>
          </div>
        </div>
      )}

      {/* NAVY OR UBER? */}
      {showDutyChooser && !activeSession && (
        <div className="fixed inset-0 z-50 flex flex-col justify-end sm:justify-center sm:items-center">
          <button
            type="button"
            aria-label={lang === 'en' ? 'Close' : 'അടയ്ക്കുക'}
            className="absolute inset-0 bg-slate-900/50"
            onClick={() => setShowDutyChooser(false)}
          />
          <div className="relative w-full sm:max-w-sm bg-white rounded-t-3xl sm:rounded-3xl px-4 pt-5 pb-8 sm:pb-5 flex flex-col gap-3">
            <div className="w-10 h-1 rounded bg-slate-300 self-center sm:hidden" />
            <h2 className="text-lg font-extrabold text-slate-900">
              {lang === 'en' ? 'Which duty are you starting?' : 'ഏത് ഡ്യൂട്ടിയാണ് തുടങ്ങുന്നത്?'}
            </h2>
            <button
              type="button"
              onClick={() => {
                setShowDutyChooser(false);
                openStartModal('NAVY');
              }}
              className="h-16 rounded-2xl bg-blue-600 text-white text-base font-extrabold flex items-center justify-center gap-2 active:scale-95"
            >
              <Navigation className="w-5 h-5" /> {lang === 'en' ? 'Navy duty' : 'നേവി ഡ്യൂട്ടി'}
            </button>
            <button
              type="button"
              onClick={() => {
                setShowDutyChooser(false);
                openStartModal('UBER');
              }}
              className="h-16 rounded-2xl bg-emerald-500 text-slate-950 text-base font-extrabold flex items-center justify-center gap-2 active:scale-95"
            >
              <Car className="w-5 h-5" /> Uber
            </button>
            <button
              type="button"
              onClick={() => setShowDutyChooser(false)}
              className="h-11 text-sm font-semibold text-slate-500"
            >
              {lang === 'en' ? 'Cancel' : 'റദ്ദാക്കുക'}
            </button>
          </div>
        </div>
      )}

      {/* MODAL 1: START NAVY DUTY (REQUIRED START ODOMETER) */}
      <Modal
        isOpen={isStartNavyModalOpen}
        onClose={() => setIsStartNavyModalOpen(false)}
        title={t.startNavyDuty}
        subtitle="Enter starting odometer reading to begin Navy duty"
      >
        <div className="space-y-4">
          <ScanButton
            formType="odometer"
            onScanned={handleStartOdoScanned}
            hasScannedValues={startAiFields.size > 0}
            resetKey={isStartNavyModalOpen}
          />

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5 uppercase tracking-wider">
              Select Fleet Vehicle
            </label>
            <select
              value={selectedVehicleId}
              onChange={(e) => handleVehicleSelectForStart(e.target.value)}
              className="w-full min-h-[46px] px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none"
            >
              {vehicles.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.registration_number} — {v.model} ({v.fuel_type})
                </option>
              ))}
            </select>
          </div>

          <div className="p-3 bg-slate-50 border border-slate-200 rounded-2xl flex items-center justify-between text-xs">
            <div>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 block">
                {t.prevLastOdometer}
              </span>
              {isLoadingPrevOdo ? (
                <span className="text-slate-400 italic">{t.checkingPrevOdo}</span>
              ) : previousOdo ? (
                <span className="font-mono font-bold text-slate-900 text-sm">
                  {previousOdo.reading.toLocaleString()} km{' '}
                  {previousOdo.date ? <span className="text-[11px] font-normal text-slate-500">({previousOdo.date})</span> : null}
                </span>
              ) : (
                <span className="font-semibold text-amber-700">{t.firstBaselineOdo}</span>
              )}
            </div>
          </div>

          <div>
            <label className="block text-xs font-black text-slate-800 uppercase tracking-wider mb-1.5 flex items-center gap-1.5">
              <Gauge className="w-4 h-4 text-blue-600" />
              <span>{t.startOdometerLabel}</span>
            </label>
            <div className="relative">
              <input
                type="number"
                inputMode="decimal"
                step="0.1"
                min="0.1"
                value={startOdometer}
                onChange={(e) => {
                  setStartOdometer(e.target.value);
                  setConfirmStartJump600(false);
                  setStartError('');
                }}
                placeholder={previousOdo ? `>= ${previousOdo.reading}` : 'e.g. 20590'}
                className={`w-full min-h-[50px] px-4 py-3 bg-slate-50 border-2 border-blue-500/40 focus:border-blue-600 rounded-xl text-slate-900 font-mono font-extrabold text-lg focus:outline-none ${startAiFields.has('reading') ? AI_HIGHLIGHT_INPUT_CLASS : ''}`}
                required
                autoFocus
              />
              <span className="absolute right-4 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400 uppercase">
                KM
              </span>
            </div>
          </div>

          {hasStartLargeJump && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs space-y-2">
              <div className="flex items-start gap-2 font-bold">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span>{t.jumpOver600Warn} (+{startJumpKm.toLocaleString()} km)</span>
              </div>
              <label className="flex items-center gap-2 font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={confirmStartJump600}
                  onChange={(e) => setConfirmStartJump600(e.target.checked)}
                  className="w-4 h-4 rounded border-amber-400 text-amber-600"
                />
                <span>{t.confirmJump600Checkbox}</span>
              </label>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5 uppercase tracking-wider">
              {t.notesOptional}
            </label>
            <input
              type="text"
              value={startNotes}
              onChange={(e) => setStartNotes(e.target.value)}
              placeholder="e.g. Morning Navy duty shift"
              className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none"
            />
          </div>

          {startError && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-500 flex-shrink-0" />
              <span>{startError}</span>
            </div>
          )}

          <div className="p-3 rounded-xl bg-blue-50 border border-blue-100 text-blue-900 text-xs flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-blue-600 flex-shrink-0" />
            <span>Navy duty timestamps &amp; dates anchor in <strong>Asia/Kolkata (IST)</strong>.</span>
          </div>

          <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100">
            <Button variant="outline" size="lg" onClick={() => setIsStartNavyModalOpen(false)}>
              {t.cancel}
            </Button>
            <Button
              variant="primary"
              size="lg"
              onClick={handleStartNavyDuty}
              isLoading={isSubmitting}
              leftIcon={<Play className="w-4 h-4" />}
            >
              {t.confirmStartNavy}
            </Button>
          </div>
        </div>
      </Modal>

      {/* MODAL 2: START UBER DUTY (WITH MANDATORY NAVY END ODOMETER WHEN SWITCHING FROM NAVY) */}
      <Modal
        isOpen={isStartUberModalOpen}
        onClose={() => setIsStartUberModalOpen(false)}
        title={isNavyActive ? t.switchToUberLogin : t.startUberDuty}
        subtitle={
          isNavyActive
            ? 'Enter Navy end odometer reading to record Navy KM separately from evening Uber KM'
            : 'Enter starting odometer reading to begin Uber shift'
        }
      >
        <div className="space-y-4">
          <ScanButton
            formType="odometer"
            onScanned={handleStartOdoScanned}
            hasScannedValues={startAiFields.size > 0}
            resetKey={isStartUberModalOpen}
          />

          {isNavyActive && (
            <div className="p-4 rounded-2xl bg-amber-500/10 border-2 border-amber-500/30 text-amber-900 text-xs space-y-1.5">
              <div className="flex items-center gap-2 font-black text-amber-800 uppercase tracking-wide">
                <AlertTriangle className="w-4 h-4 text-amber-600 flex-shrink-0" />
                <span>Navy End Odometer Handover</span>
              </div>
              <p className="leading-relaxed">
                Active <strong>Navy Duty</strong> ({elapsedTime}) will end at this reading, storing morning Navy KM separately from evening Uber KM.
              </p>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5 uppercase tracking-wider">
              Select Fleet Vehicle
            </label>
            <select
              value={selectedVehicleId}
              disabled={Boolean(isNavyActive)}
              onChange={(e) => handleVehicleSelectForStart(e.target.value)}
              className="w-full min-h-[46px] px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 text-sm focus:ring-2 focus:ring-emerald-500 focus:outline-none disabled:opacity-70"
            >
              {vehicles.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.registration_number} — {v.model} ({v.fuel_type})
                </option>
              ))}
            </select>
          </div>

          <div className="p-3 bg-slate-50 border border-slate-200 rounded-2xl flex items-center justify-between text-xs">
            <div>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 block">
                {t.prevLastOdometer}
              </span>
              {isLoadingPrevOdo ? (
                <span className="text-slate-400 italic">{t.checkingPrevOdo}</span>
              ) : previousOdo ? (
                <span className="font-mono font-bold text-slate-900 text-sm">
                  {previousOdo.reading.toLocaleString()} km{' '}
                  {previousOdo.date ? <span className="text-[11px] font-normal text-slate-500">({previousOdo.date})</span> : null}
                </span>
              ) : (
                <span className="font-semibold text-amber-700">{t.firstBaselineOdo}</span>
              )}
            </div>
          </div>

          <div>
            <label className="block text-xs font-black text-slate-800 uppercase tracking-wider mb-1.5 flex items-center gap-1.5">
              <Gauge className="w-4 h-4 text-emerald-600" />
              <span>{isNavyActive ? t.navyEndOdometerLabel : t.startOdometerLabel}</span>
            </label>
            <div className="relative">
              <input
                type="number"
                inputMode="decimal"
                step="0.1"
                min="0.1"
                value={startOdometer}
                onChange={(e) => {
                  setStartOdometer(e.target.value);
                  setConfirmStartJump600(false);
                  setStartError('');
                }}
                placeholder={previousOdo ? `>= ${previousOdo.reading}` : 'e.g. 20675'}
                className={`w-full min-h-[50px] px-4 py-3 bg-slate-50 border-2 border-emerald-500/40 focus:border-emerald-600 rounded-xl text-slate-900 font-mono font-extrabold text-lg focus:outline-none ${startAiFields.has('reading') ? AI_HIGHLIGHT_INPUT_CLASS : ''}`}
                required
                autoFocus
              />
              <span className="absolute right-4 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400 uppercase">
                KM
              </span>
            </div>
            {isNavyActive && previousOdo && !isNaN(parsedStartVal) && parsedStartVal >= previousOdo.reading && (
              <div className="mt-2 p-2.5 rounded-xl bg-blue-50 border border-blue-200 text-xs text-blue-900 font-semibold flex items-center justify-between">
                <span>Navy Shift KM:</span>
                <span className="font-mono font-black">
                  {(parsedStartVal - previousOdo.reading).toFixed(1)} KM
                </span>
              </div>
            )}
          </div>

          {hasStartLargeJump && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs space-y-2">
              <div className="flex items-start gap-2 font-bold">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span>{t.jumpOver600Warn} (+{startJumpKm.toLocaleString()} km)</span>
              </div>
              <label className="flex items-center gap-2 font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={confirmStartJump600}
                  onChange={(e) => setConfirmStartJump600(e.target.checked)}
                  className="w-4 h-4 rounded border-amber-400 text-amber-600"
                />
                <span>{t.confirmJump600Checkbox}</span>
              </label>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5 uppercase tracking-wider">
              {t.notesOptional}
            </label>
            <input
              type="text"
              value={startNotes}
              onChange={(e) => setStartNotes(e.target.value)}
              placeholder="e.g. Evening Uber platform shift"
              className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 text-sm focus:ring-2 focus:ring-emerald-500 focus:outline-none"
            />
          </div>

          {startError && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-500 flex-shrink-0" />
              <span>{startError}</span>
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100">
            <Button variant="outline" size="lg" onClick={() => setIsStartUberModalOpen(false)}>
              {t.cancel}
            </Button>
            <Button
              variant="success"
              size="lg"
              onClick={handleStartUberDuty}
              isLoading={isSubmitting}
              className="bg-emerald-600 hover:bg-emerald-700 text-white"
              leftIcon={<Play className="w-4 h-4" />}
            >
              {isNavyActive ? t.logoutNavyStartUber : t.startUberDuty}
            </Button>
          </div>
        </div>
      </Modal>

      {/* MODAL 3: LOGOUT NAVY DUTY (REQUIRED NAVY END ODOMETER) */}
      <Modal
        isOpen={isEndNavyModalOpen}
        onClose={() => setIsEndNavyModalOpen(false)}
        title={t.logoutNavyDuty}
        subtitle="Confirm completion & submit Navy end odometer reading"
      >
        <div className="space-y-4">
          <ScanButton
            formType="odometer"
            onScanned={handleEndOdoScanned}
            hasScannedValues={endAiFields.size > 0}
            resetKey={isEndNavyModalOpen}
          />

          <div className="p-3.5 bg-blue-50 border border-blue-200 rounded-2xl flex items-center justify-between text-xs text-blue-900">
            <div>
              <span className="font-semibold block">{t.navyShiftElapsed}:</span>
              <span className="font-mono text-base font-extrabold text-blue-900">{elapsedTime}</span>
            </div>
            <div className="text-right">
              <span className="text-slate-500 block">Vehicle:</span>
              <span className="font-mono font-bold text-slate-800">{assignedVehicle?.registration_number || 'Fleet Car'}</span>
            </div>
          </div>

          <div className="p-3 bg-slate-50 border border-slate-200 rounded-2xl flex items-center justify-between text-xs">
            <div>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 block">
                {t.prevLastOdometer}
              </span>
              {isLoadingPrevOdo ? (
                <span className="text-slate-400 italic">{t.checkingPrevOdo}</span>
              ) : shiftStartAnchor !== null ? (
                <span className="font-mono font-bold text-slate-900 text-sm">
                  {shiftStartAnchor.toLocaleString()} km
                </span>
              ) : (
                <span className="font-semibold text-amber-700">{t.firstBaselineOdo}</span>
              )}
            </div>
          </div>

          <div>
            <label className="block text-xs font-black text-slate-800 uppercase tracking-wider mb-1.5 flex items-center gap-1.5">
              <Gauge className="w-4 h-4 text-blue-600" />
              <span>{t.navyEndOdometerLabel}</span>
            </label>
            <div className="relative">
              <input
                type="number"
                inputMode="decimal"
                step="0.1"
                min="0.1"
                value={closingOdometer}
                onChange={(e) => {
                  setClosingOdometer(e.target.value);
                  setConfirmEndJump600(false);
                  setKmError('');
                }}
                placeholder={shiftStartAnchor ? `>= ${shiftStartAnchor}` : 'e.g. 48520'}
                className={`w-full min-h-[50px] px-4 py-3 bg-slate-50 border-2 border-blue-500/40 focus:border-blue-600 rounded-xl text-slate-900 font-mono font-extrabold text-lg focus:outline-none ${endAiFields.has('reading') ? AI_HIGHLIGHT_INPUT_CLASS : ''}`}
                required
                autoFocus
              />
              <span className="absolute right-4 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400 uppercase">
                KM
              </span>
            </div>
            {closingOdometer && !isNaN(parsedCloseVal) && parsedCloseVal > 0 && shiftStartAnchor !== null && (
              <div className="mt-2 p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 font-semibold flex items-center justify-between">
                <span>Navy Running KM:</span>
                <span className="font-mono font-black">
                  {Math.max(0, parsedCloseVal - shiftStartAnchor).toFixed(1)} KM
                </span>
              </div>
            )}
          </div>

          {hasEndLargeJump && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs space-y-2">
              <div className="flex items-start gap-2 font-bold">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span>{t.jumpOver600Warn} (+{endJumpKm.toLocaleString()} km)</span>
              </div>
              <label className="flex items-center gap-2 font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={confirmEndJump600}
                  onChange={(e) => setConfirmEndJump600(e.target.checked)}
                  className="w-4 h-4 rounded border-amber-400 text-amber-600"
                />
                <span>{t.confirmJump600Checkbox}</span>
              </label>
            </div>
          )}

          {kmError && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-500 flex-shrink-0" />
              <span>{kmError}</span>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5 uppercase tracking-wider">
              {t.notesOptional}
            </label>
            <input
              type="text"
              value={navyLogoutNotes}
              onChange={(e) => setNavyLogoutNotes(e.target.value)}
              placeholder="e.g. Navy shift complete, vehicle parked"
              className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100">
            <Button variant="outline" size="lg" onClick={() => setIsEndNavyModalOpen(false)}>
              {t.keepWorking}
            </Button>
            <Button
              variant="danger"
              size="lg"
              onClick={handleEndNavyDuty}
              isLoading={isSubmitting}
              leftIcon={<Square className="w-4 h-4" />}
            >
              {t.submitOdoLogoutNavy}
            </Button>
          </div>
        </div>
      </Modal>

      {/* MODAL 4: LOGOUT UBER DUTY (CLOSING ODO + EARNINGS + CASH COLLECTED + OPTIONAL TRIPS COUNT) */}
      <Modal
        isOpen={isEndUberModalOpen}
        onClose={() => setIsEndUberModalOpen(false)}
        title={t.logoutUberSubmitOdo}
        subtitle="Enter closing odometer, Uber earnings & cash collected"
      >
        <div className="space-y-4">
          <ScanButton
            formType="uber_summary"
            allowGallery
            primaryScanLabel="Scan Uber Summary"
            onScanned={handleEndUberSummaryScanned}
            secondaryScan={{
              formType: 'odometer',
              buttonLabel: 'Scan Odometer Meter',
              onScanned: handleEndOdoScanned,
            }}
            hasScannedValues={endAiFields.size > 0}
            resetKey={isEndUberModalOpen}
          />

          <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-2xl flex items-center justify-between text-xs text-emerald-900">
            <div>
              <span className="font-semibold block">{t.uberShiftDuration}:</span>
              <span className="font-mono text-base font-extrabold text-emerald-800">{elapsedTime}</span>
            </div>
            <div className="text-right">
              <span className="text-slate-500 block">Vehicle:</span>
              <span className="font-mono font-bold text-slate-800">{assignedVehicle?.registration_number || 'Fleet Car'}</span>
            </div>
          </div>

          <div className="p-3 bg-slate-50 border border-slate-200 rounded-2xl flex items-center justify-between text-xs">
            <div>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 block">
                {activeSession?.odometer_start != null ? 'Uber Shift Start Odometer' : t.prevLastOdometer}
              </span>
              {isLoadingPrevOdo ? (
                <span className="text-slate-400 italic">{t.checkingPrevOdo}</span>
              ) : shiftStartAnchor !== null ? (
                <span className="font-mono font-bold text-slate-900 text-sm">
                  {shiftStartAnchor.toLocaleString()} km
                </span>
              ) : (
                <span className="font-semibold text-amber-700">{t.firstBaselineOdo}</span>
              )}
            </div>
          </div>

          {/* CLOSING ODOMETER READING */}
          <div>
            <label className="block text-xs font-black text-slate-800 uppercase tracking-wider mb-1.5 flex items-center gap-1.5">
              <Gauge className="w-4 h-4 text-emerald-600" />
              <span>{t.closingOdometerLabel}</span>
            </label>
            <div className="relative">
              <input
                type="number"
                inputMode="decimal"
                step="0.1"
                min="0.1"
                value={closingOdometer}
                onChange={(e) => {
                  setClosingOdometer(e.target.value);
                  setConfirmEndJump600(false);
                  setKmError('');
                }}
                placeholder={shiftStartAnchor ? `>= ${shiftStartAnchor}` : 'e.g. 48520'}
                className={`w-full min-h-[50px] px-4 py-3 bg-slate-50 border-2 border-emerald-500/40 focus:border-emerald-600 rounded-xl text-slate-900 font-mono font-extrabold text-lg focus:outline-none ${endAiFields.has('reading') ? AI_HIGHLIGHT_INPUT_CLASS : ''}`}
                required
                autoFocus
              />
              <span className="absolute right-4 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400 uppercase">
                KM
              </span>
            </div>
            {closingOdometer && !isNaN(parsedCloseVal) && parsedCloseVal > 0 && shiftStartAnchor !== null && (
              <div className="mt-2 p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 font-semibold flex items-center justify-between">
                <span>Evening Uber Shift KM:</span>
                <span className="font-mono font-black">
                  {Math.max(0, parsedCloseVal - shiftStartAnchor).toFixed(1)} KM
                </span>
              </div>
            )}
          </div>

          {hasEndLargeJump && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs space-y-2">
              <div className="flex items-start gap-2 font-bold">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span>{t.jumpOver600Warn} (+{endJumpKm.toLocaleString()} km)</span>
              </div>
              <label className="flex items-center gap-2 font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={confirmEndJump600}
                  onChange={(e) => setConfirmEndJump600(e.target.checked)}
                  className="w-4 h-4 rounded border-amber-400 text-amber-600"
                />
                <span>{t.confirmJump600Checkbox}</span>
              </label>
            </div>
          )}

          {/* MANDATORY TODAY'S UBER EARNINGS (₹0 ALLOWED ONLY WITH 'NO TRIPS TODAY') */}
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-2xl space-y-2.5">
            <label className="block text-xs font-black text-slate-800 uppercase tracking-wider">
              {t.todayUberEarningsLabel}
            </label>
            <div className="relative">
              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500 font-bold text-sm">₹</span>
              <input
                type="number"
                inputMode="decimal"
                step="0.01"
                min="0"
                disabled={noUberEarningsToday}
                value={noUberEarningsToday ? '0' : uberEarningsInput}
                onChange={(e) => {
                  setUberEarningsInput(e.target.value);
                  setKmError('');
                }}
                placeholder="e.g. 1850"
                className={`w-full min-h-[48px] pl-8 pr-4 py-2.5 bg-white border border-slate-300 rounded-xl text-slate-900 font-mono font-bold text-base focus:ring-2 focus:ring-emerald-500 focus:outline-none disabled:bg-slate-100 disabled:text-slate-400 ${endAiFields.has('earnings') ? AI_HIGHLIGHT_INPUT_CLASS : ''}`}
                required={!noUberEarningsToday}
              />
            </div>
            <label className="flex items-center gap-2 text-xs font-semibold text-slate-600 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={noUberEarningsToday}
                onChange={(e) => {
                  setNoUberEarningsToday(e.target.checked);
                  if (e.target.checked) {
                    setUberEarningsInput('0');
                    setHadCashRides(false);
                    setCashCollectedInput('0');
                  } else {
                    setUberEarningsInput('');
                  }
                  setKmError('');
                }}
                className="w-4 h-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
              />
              <span>{t.noTripsTodayCheckbox}</span>
            </label>
          </div>

          {/* CASH RIDES: simple Yes/No, amount only when Yes */}
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-2xl space-y-2.5">
            <label className="block text-xs font-black text-slate-800 uppercase tracking-wider">
              {lang === 'en' ? 'Any cash rides today?' : 'ഇന്ന് ക്യാഷ് റൈഡ് ഉണ്ടായിരുന്നോ?'}
            </label>
            <div className="grid grid-cols-2 gap-2">
              {[false, true].map((yes) => {
                const selected = (hadCashRides || Number(cashCollectedInput) > 0) === yes;
                return (
                  <button
                    key={String(yes)}
                    type="button"
                    onClick={() => {
                      setHadCashRides(yes);
                      if (!yes) setCashCollectedInput('0');
                      else if (cashCollectedInput === '0') setCashCollectedInput('');
                      setKmError('');
                    }}
                    className={`h-12 rounded-xl text-sm font-bold border ${selected ? 'bg-blue-500 text-white border-blue-500' : 'bg-white text-slate-700 border-slate-300'}`}
                  >
                    {yes ? (lang === 'en' ? 'Yes' : 'ഉണ്ട്') : lang === 'en' ? 'No' : 'ഇല്ല'}
                  </button>
                );
              })}
            </div>
            {(hadCashRides || Number(cashCollectedInput) > 0) && (
              <>
                <label className="block text-xs font-semibold text-slate-700">{t.cashCollectedLabel}</label>
            <div className="relative">
              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500 font-bold text-sm">₹</span>
              <input
                type="number"
                inputMode="decimal"
                step="0.01"
                min="0"
                value={cashCollectedInput}
                onChange={(e) => {
                  setCashCollectedInput(e.target.value);
                  setKmError('');
                }}
                placeholder="0"
                className={`w-full min-h-[48px] pl-8 pr-4 py-2.5 bg-white border border-slate-300 rounded-xl text-slate-900 font-mono font-bold text-base focus:ring-2 focus:ring-emerald-500 focus:outline-none ${endAiFields.has('cash_collected') ? AI_HIGHLIGHT_INPUT_CLASS : ''}`}
                required
              />
            </div>
                <p className="text-[11px] text-slate-500">{t.cashCollectedHint}</p>
              </>
            )}
          </div>

          {kmError && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-500 flex-shrink-0" />
              <span>{kmError}</span>
            </div>
          )}

          <details className="rounded-2xl border border-slate-200 px-3.5 py-2.5">
            <summary className="text-sm font-semibold text-slate-600 cursor-pointer min-h-[32px] flex items-center">
              {lang === 'en' ? 'More details (optional)' : 'കൂടുതൽ വിവരങ്ങൾ (ഐച്ഛികം)'}
            </summary>
            <div className="space-y-3 pt-3">
          {/* OPTIONAL NUMBER OF TRIPS */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5 uppercase tracking-wider">
              {t.uberTripsCountOptional}
            </label>
            <input
              type="number"
              inputMode="numeric"
              step="1"
              min="0"
              disabled={noUberEarningsToday}
              value={noUberEarningsToday ? '0' : uberTripsCount}
              onChange={(e) => setUberTripsCount(e.target.value)}
              placeholder="e.g. 12"
              className={`w-full min-h-[46px] px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 font-mono font-bold text-base focus:ring-2 focus:ring-emerald-500 focus:outline-none disabled:bg-slate-100 disabled:text-slate-400 ${endAiFields.has('trips') ? AI_HIGHLIGHT_INPUT_CLASS : ''}`}
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5 uppercase tracking-wider">
              {t.notesOptional}
            </label>
            <input
              type="text"
              value={uberLogoutNotes}
              onChange={(e) => setUberLogoutNotes(e.target.value)}
              placeholder="e.g. Evening Uber shift complete"
              className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 text-sm focus:ring-2 focus:ring-emerald-500 focus:outline-none"
            />
          </div>
            </div>
          </details>

          <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100">
            <Button variant="outline" size="lg" onClick={() => setIsEndUberModalOpen(false)}>
              {t.keepWorking}
            </Button>
            <Button
              variant="success"
              size="lg"
              onClick={handleEndUberDuty}
              isLoading={isSubmitting}
              className="bg-emerald-600 hover:bg-emerald-700 text-white"
              leftIcon={<CheckCircle2 className="w-4 h-4" />}
            >
              {t.submitLogoutUber}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
