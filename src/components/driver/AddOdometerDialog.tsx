'use client';

import React, { useState, useEffect } from 'react';
import { EntrySource, Vehicle, VehicleOdometerLog } from '@/types';
import { FleetStore } from '@/lib/store';
import { PreviousOdometerResult } from '@/lib/odometer';
import { AI_HIGHLIGHT_INPUT_CLASS, OdometerScanData } from '@/lib/scan';
import { getTodayDateIST, getYesterdayDateIST, getDateISTFromTimestamp } from '@/lib/timezone';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { ScanButton } from '@/components/shared/ScanButton';
import { Gauge, Calendar, Car, CheckCircle2, AlertTriangle, ArrowRight } from 'lucide-react';

interface AddOdometerDialogProps {
  driverId?: string | null;
  defaultVehicleId?: string;
  editingLog?: VehicleOdometerLog | null;
  mode?: 'DRIVER' | 'ADMIN';
  isOpen: boolean;
  onClose: () => void;
  onSaved?: () => void;
}

export const AddOdometerDialog: React.FC<AddOdometerDialogProps> = ({
  driverId,
  defaultVehicleId,
  editingLog,
  mode = 'DRIVER',
  isOpen,
  onClose,
  onSaved,
}) => {
  const todayStr = getTodayDateIST();
  const yesterdayStr = getYesterdayDateIST();

  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [vehicleId, setVehicleId] = useState<string>('');
  const [logDate, setLogDate] = useState<string>(todayStr);
  const [closingOdometer, setClosingOdometer] = useState<string>('');
  const [confirmLargeJump, setConfirmLargeJump] = useState<boolean>(false);
  const [notes, setNotes] = useState<string>('');
  const [previousOdo, setPreviousOdo] = useState<PreviousOdometerResult | null>(null);
  const [existingSameDayLog, setExistingSameDayLog] = useState<VehicleOdometerLog | null>(null);
  const [isLoadingPrev, setIsLoadingPrev] = useState<boolean>(false);
  const [aiScannedFields, setAiScannedFields] = useState<Set<string>>(new Set());
  const [entrySource, setEntrySource] = useState<EntrySource>('manual');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  // Initialize vehicle & date when modal opens
  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg('');
    setAiScannedFields(new Set());
    setEntrySource(editingLog?.entry_source || 'manual');

    const allVehicles = FleetStore.getVehicles();
    const activeVehicles = allVehicles.filter((v) => v.is_active);
    const listToShow = activeVehicles.length > 0 ? activeVehicles : allVehicles;
    setVehicles(listToShow);

    if (editingLog) {
      setVehicleId(editingLog.vehicle_id);
      setLogDate(editingLog.log_date);
      setClosingOdometer(String(editingLog.closing_odometer));
      setNotes(editingLog.notes || '');
      setConfirmLargeJump(false);
      return;
    }

    const activeDuty = driverId ? FleetStore.getActiveDutySession(driverId) : undefined;
    let resolvedVehicleId = defaultVehicleId || '';
    if (!resolvedVehicleId && driverId) {
      const drv = FleetStore.getDrivers().find((d) => d.id === driverId) || FleetStore.getCurrentUser();
      resolvedVehicleId = activeDuty?.vehicle_id || drv?.assigned_vehicle_id || '';
    }
    if (!resolvedVehicleId && listToShow.length > 0) {
      resolvedVehicleId = listToShow[0].id;
    }

    setVehicleId(resolvedVehicleId);
    setLogDate(activeDuty?.start_time ? getDateISTFromTimestamp(activeDuty.start_time) : todayStr);
    setClosingOdometer('');
    setConfirmLargeJump(false);
    setNotes('');
  }, [isOpen, editingLog, defaultVehicleId, driverId, todayStr]);

  // Fetch previous odometer & any existing same-date log whenever vehicleId or logDate changes
  useEffect(() => {
    if (!isOpen || !vehicleId || !logDate) return;
    let cancelled = false;

    const loadContext = async () => {
      setIsLoadingPrev(true);
      try {
        const [prev, allLogs] = await Promise.all([
          FleetStore.getPreviousVehicleOdometerAsync(vehicleId, logDate),
          FleetStore.fetchOdometerLogsAsync(),
        ]);
        if (cancelled) return;
        setPreviousOdo(prev);

        const sameDay = allLogs.find((l) => l.vehicle_id === vehicleId && l.log_date === logDate) || null;
        setExistingSameDayLog(sameDay);

        if (!editingLog && sameDay) {
          setClosingOdometer(String(sameDay.closing_odometer));
          setNotes(sameDay.notes || '');
        }
      } catch (err) {
        console.warn('Error loading odometer context:', err);
      } finally {
        if (!cancelled) setIsLoadingPrev(false);
      }
    };

    loadContext();
    return () => {
      cancelled = true;
    };
  }, [isOpen, vehicleId, logDate, editingLog]);

  const parsedClosing = parseFloat(closingOdometer);
  const hasValidClosing = !isNaN(parsedClosing) && parsedClosing > 0;
  const calculatedDailyKm =
    hasValidClosing && previousOdo
      ? parseFloat((parsedClosing - previousOdo.reading).toFixed(1))
      : null;
  const hasLargeJump = calculatedDailyKm !== null && calculatedDailyKm > 600;

  const handleAiScanned = (data: OdometerScanData) => {
    if (data.reading !== null) {
      setClosingOdometer(String(data.reading));
      setConfirmLargeJump(false);
      setErrorMsg('');
      setAiScannedFields(new Set(['reading']));
      setEntrySource('ai_scan');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    if (!vehicleId) {
      setErrorMsg('Please select a vehicle');
      return;
    }
    if (isNaN(parsedClosing) || parsedClosing <= 0) {
      setErrorMsg('Please enter a valid odometer reading greater than 0');
      return;
    }
    if (previousOdo && parsedClosing < previousOdo.reading) {
      setErrorMsg(
        `Odometer (${parsedClosing.toLocaleString()} km) cannot be less than previous reading (${previousOdo.reading.toLocaleString()} km)`
      );
      return;
    }
    if (hasLargeJump && !confirmLargeJump) {
      setErrorMsg('Odometer jump exceeds 600 km. Please verify and confirm the checkbox below.');
      return;
    }

    setIsSubmitting(true);
    try {
      const curUser = FleetStore.getCurrentUser();
      await FleetStore.recordVehicleOdometerAsync({
        vehicle_id: vehicleId,
        driver_id: driverId !== undefined ? driverId : editingLog?.driver_id ?? null,
        duty_session_id: editingLog?.duty_session_id ?? null,
        log_date: logDate,
        closing_odometer: parsedClosing,
        source: mode === 'ADMIN' ? 'ADMIN' : 'MANUAL',
        entry_source: entrySource,
        editorRole: mode,
        editorId: curUser?.id,
        editorName: curUser?.full_name,
        notes: notes.trim() || undefined,
      });

      onClose();
      if (onSaved) onSaved();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to save odometer reading');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={editingLog || existingSameDayLog ? 'Update Vehicle Odometer' : 'Manual Odometer Entry'}
      subtitle="Enter closing odometer reading to automatically calculate Daily Vehicle KM (Today - Yesterday)"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <ScanButton
          formType="odometer"
          onScanned={handleAiScanned}
          hasScannedValues={aiScannedFields.size > 0}
          resetKey={`${isOpen}-${editingLog?.id || 'new'}`}
        />

        {/* VEHICLE SELECTOR */}
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5 uppercase tracking-wider flex items-center gap-1.5">
            <Car className="w-3.5 h-3.5 text-slate-500" />
            <span>Vehicle *</span>
          </label>
          <select
            value={vehicleId}
            onChange={(e) => {
              setVehicleId(e.target.value);
              setErrorMsg('');
            }}
            disabled={Boolean(editingLog)}
            className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 font-semibold text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none disabled:opacity-70"
            required
          >
            {vehicles.length === 0 ? (
              <option value="">No vehicles available</option>
            ) : (
              vehicles.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.registration_number} — {v.model}
                </option>
              ))
            )}
          </select>
        </div>

        {/* DATE PICKER: TODAY / YESTERDAY FOR DRIVER OR ANY DATE FOR ADMIN */}
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5 uppercase tracking-wider flex items-center gap-1.5">
            <Calendar className="w-3.5 h-3.5 text-slate-500" />
            <span>Reading Date *</span>
          </label>
          {mode === 'DRIVER' && !editingLog ? (
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setLogDate(todayStr);
                  setErrorMsg('');
                }}
                className={`py-2.5 px-3 rounded-xl border text-xs font-bold transition-all ${
                  logDate === todayStr
                    ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                Today ({todayStr})
              </button>
              <button
                type="button"
                onClick={() => {
                  setLogDate(yesterdayStr);
                  setErrorMsg('');
                }}
                className={`py-2.5 px-3 rounded-xl border text-xs font-bold transition-all ${
                  logDate === yesterdayStr
                    ? 'bg-amber-600 text-white border-amber-600 shadow-sm'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                Yesterday ({yesterdayStr})
              </button>
            </div>
          ) : (
            <input
              type="date"
              value={logDate}
              onChange={(e) => {
                setLogDate(e.target.value);
                setErrorMsg('');
              }}
              disabled={Boolean(editingLog)}
              max={todayStr}
              className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 text-sm font-mono focus:ring-2 focus:ring-blue-500 focus:outline-none disabled:opacity-70"
              required
            />
          )}
        </div>

        {/* PREVIOUS / YESTERDAY ODOMETER BANNER */}
        <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-2xl flex items-center justify-between gap-3">
          <div>
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 block">
              Previous Closing Odometer
            </span>
            {isLoadingPrev ? (
              <span className="text-xs text-slate-400 italic">Loading previous reading...</span>
            ) : previousOdo ? (
              <div>
                <span className="text-lg font-extrabold font-mono text-slate-900">
                  {previousOdo.reading.toLocaleString()} km
                </span>
                <span className="text-[11px] text-slate-500 ml-2">
                  {previousOdo.date ? `(${previousOdo.date})` : '(Vehicle starting baseline)'}
                </span>
              </div>
            ) : (
              <span className="text-xs font-semibold text-amber-700">
                No previous reading yet — this will set the starting odometer
              </span>
            )}
          </div>
          {existingSameDayLog && !editingLog && (
            <span className="text-[10px] font-bold uppercase px-2 py-1 rounded-lg bg-blue-100 text-blue-800 shrink-0">
              Editing Existing
            </span>
          )}
        </div>

        {/* CLOSING ODOMETER INPUT */}
        <div>
          <label className="block text-xs font-black text-slate-800 uppercase tracking-wider mb-1.5 flex items-center gap-1.5">
            <Gauge className="w-4 h-4 text-blue-600" />
            <span>Closing Odometer Reading (KM) *</span>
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
                setConfirmLargeJump(false);
                setErrorMsg('');
              }}
              placeholder={previousOdo ? `Greater than ${previousOdo.reading}` : 'e.g. 48520'}
              className={`w-full min-h-[48px] px-4 py-3 bg-slate-50 border-2 border-blue-500/30 focus:border-blue-600 rounded-xl text-slate-900 font-mono font-extrabold text-lg focus:ring-2 focus:ring-blue-500/20 focus:outline-none ${aiScannedFields.has('reading') ? AI_HIGHLIGHT_INPUT_CLASS : ''}`}
              required
              autoFocus
            />
            <span className="absolute right-4 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400 uppercase">
              KM
            </span>
          </div>
        </div>

        {/* LIVE DAILY RUNNING KM CALCULATION PREVIEW */}
        {hasValidClosing && (
          <div
            className={`p-3.5 rounded-2xl border flex items-center justify-between ${
              calculatedDailyKm !== null && calculatedDailyKm < 0
                ? 'bg-rose-50 border-rose-200 text-rose-800'
                : 'bg-emerald-50 border-emerald-200 text-emerald-900'
            }`}
          >
            <div className="text-xs">
              <span className="font-semibold block uppercase tracking-wider text-[10px] opacity-80">
                Calculated Daily Running KM
              </span>
              {previousOdo ? (
                <div className="font-mono font-bold mt-0.5 flex items-center gap-1.5">
                  <span>{parsedClosing.toLocaleString()}</span>
                  <span>-</span>
                  <span>{previousOdo.reading.toLocaleString()}</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                  <span className="text-sm font-black">
                    {calculatedDailyKm !== null ? `${calculatedDailyKm.toFixed(1)} KM` : '0 KM'}
                  </span>
                </div>
              ) : (
                <div className="font-semibold mt-0.5">
                  Baseline saved at {parsedClosing.toLocaleString()} km (0.0 km today; tomorrow auto-calculates from this)
                </div>
              )}
            </div>
          </div>
        )}

        {hasLargeJump && calculatedDailyKm !== null && (
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs space-y-2">
            <div className="flex items-start gap-2 font-bold">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>Large odometer jump detected (+{calculatedDailyKm.toFixed(1)} km). Please verify before saving.</span>
            </div>
            <label className="flex items-center gap-2 font-semibold cursor-pointer">
              <input
                type="checkbox"
                checked={confirmLargeJump}
                onChange={(e) => setConfirmLargeJump(e.target.checked)}
                className="w-4 h-4 rounded border-amber-400 text-amber-600"
              />
              <span>I verified this reading over 600 km jump</span>
            </label>
          </div>
        )}

        {errorMsg && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-500 flex-shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* NOTES */}
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5 uppercase tracking-wider">
            Notes (Optional)
          </label>
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="e.g. Manual entry after shift / Closing meter reading"
            className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none"
          />
        </div>

        <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            isLoading={isSubmitting}
            leftIcon={<CheckCircle2 className="w-4 h-4" />}
          >
            {editingLog || existingSameDayLog ? 'Update Odometer' : 'Save Odometer'}
          </Button>
        </div>
      </form>
    </Modal>
  );
};

