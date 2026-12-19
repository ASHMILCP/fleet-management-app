'use client';

import React, { useState, useEffect } from 'react';
import { FuelLog, FuelType, EntrySource } from '@/types';
import { FleetStore } from '@/lib/store';
import { PreviousOdometerResult } from '@/lib/odometer';
import { AI_HIGHLIGHT_INPUT_CLASS, FuelScanData } from '@/lib/scan';
import { useDriverLang } from '@/lib/i18n/driver';
import { getTodayDateIST, getCurrentTime24IST, getDateISTFromTimestamp } from '@/lib/timezone';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { ScanButton } from '@/components/shared/ScanButton';
import { Fuel, Calendar, Clock, CheckCircle, Gauge, AlertTriangle } from 'lucide-react';

interface AddFuelDialogProps {
  driverId: string;
  editingFuel?: FuelLog | null;
  isOpen: boolean;
  onClose: () => void;
  onFuelAdded?: () => void;
}

/**
 * The lowest odometer a new fuel slip can have: the highest of
 *  - the last saved daily reading before this date,
 *  - the current shift's start odometer,
 *  - any earlier fuel slip for this car (same day or before).
 * Stops random numbers being typed at the fuel pump.
 */
function raiseFloor(
  prev: PreviousOdometerResult | null,
  vehicleId: string | undefined,
  date: string,
  shiftStartOdo: number | null | undefined,
  editingId?: string
): PreviousOdometerResult | null {
  let best = prev;
  const consider = (reading: number | null | undefined, d: string | null) => {
    const r = Number(reading || 0);
    if (r > 0 && (!best || r > best.reading)) best = { reading: r, date: d, source: 'PREVIOUS_LOG' };
  };
  consider(shiftStartOdo, date);
  for (const f of FleetStore.getFuelLogs()) {
    if (editingId && f.id === editingId) continue;
    if (vehicleId && f.vehicle_id && f.vehicle_id !== vehicleId) continue;
    if (f.log_date && f.log_date <= date) consider(f.odometer_reading, f.log_date);
  }
  return best;
}

export const AddFuelDialog: React.FC<AddFuelDialogProps> = ({
  driverId,
  editingFuel = null,
  isOpen,
  onClose,
  onFuelAdded,
}) => {
  const { t, lang } = useDriverLang();
  const [fuelType, setFuelType] = useState<FuelType>('CNG');
  const [amount, setAmount] = useState<string>('');
  const [litersOrKg, setLitersOrKg] = useState<string>('');
  const [odometerReading, setOdometerReading] = useState<string>('');
  const [fuelStationName, setFuelStationName] = useState<string>('');
  const [billNumber, setBillNumber] = useState<string>('');
  const [date, setDate] = useState<string>(getTodayDateIST());
  const [time, setTime] = useState<string>(getCurrentTime24IST());
  const [notes, setNotes] = useState<string>('');
  const [previousOdo, setPreviousOdo] = useState<PreviousOdometerResult | null>(null);
  const [confirmLargeJump, setConfirmLargeJump] = useState<boolean>(false);
  const [aiScannedFields, setAiScannedFields] = useState<Set<string>>(new Set());
  const [entrySource, setEntrySource] = useState<EntrySource>('manual');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg('');
    setConfirmLargeJump(false);
    setAiScannedFields(new Set());
    setEntrySource(editingFuel?.entry_source || 'manual');

    const activeDuty = FleetStore.getActiveDutySession(driverId);
    const driver = FleetStore.getCurrentUser();
    const driverFromList = FleetStore.getDrivers().find((d) => d.id === driverId);
    const vehicleId = activeDuty?.vehicle_id || driver?.assigned_vehicle_id || driverFromList?.assigned_vehicle_id || FleetStore.getActiveVehicles()[0]?.id; // same car the dashboard shows

    if (editingFuel) {
      setFuelType(editingFuel.fuel_type || 'CNG');
      setAmount(String(editingFuel.amount));
      setLitersOrKg(editingFuel.liters_or_kg ? String(editingFuel.liters_or_kg) : '');
      setOdometerReading(editingFuel.odometer_reading ? String(editingFuel.odometer_reading) : '');
      setFuelStationName(editingFuel.fuel_station_name || '');
      setBillNumber(editingFuel.bill_number || '');
      setDate(editingFuel.log_date);
      setTime(editingFuel.log_time ? editingFuel.log_time.slice(0, 5) : getCurrentTime24IST());
      setNotes(editingFuel.notes || '');
    } else {
      setFuelType('CNG');
      setAmount('');
      setLitersOrKg('');
      setOdometerReading('');
      setFuelStationName('');
      setBillNumber('');
      setDate(activeDuty?.start_time ? getDateISTFromTimestamp(activeDuty.start_time) : getTodayDateIST());
      setTime(getCurrentTime24IST());
      setNotes('');
    }

    const targetDate = editingFuel
      ? editingFuel.log_date
      : activeDuty?.start_time
      ? getDateISTFromTimestamp(activeDuty.start_time)
      : getTodayDateIST();
    if (vehicleId) {
      FleetStore.getPreviousVehicleOdometerAsync(vehicleId, targetDate).then((prev) => {
        setPreviousOdo(raiseFloor(prev, vehicleId, targetDate, activeDuty?.odometer_start, editingFuel?.id));
      });
    }
  }, [isOpen, editingFuel, driverId]);

  useEffect(() => {
    if (!isOpen || !date) return;
    const activeDuty = FleetStore.getActiveDutySession(driverId);
    const driver = FleetStore.getCurrentUser();
    const driverFromList = FleetStore.getDrivers().find((d) => d.id === driverId);
    const vehicleId = activeDuty?.vehicle_id || driver?.assigned_vehicle_id || driverFromList?.assigned_vehicle_id || FleetStore.getActiveVehicles()[0]?.id; // same car the dashboard shows
    if (vehicleId) {
      FleetStore.getPreviousVehicleOdometerAsync(vehicleId, date).then((prev) => {
        setPreviousOdo(raiseFloor(prev, vehicleId, date, activeDuty?.odometer_start, editingFuel?.id));
      });
    }
  }, [isOpen, date, driverId, editingFuel]);

  const parsedOdo = parseFloat(odometerReading);
  const jumpKm =
    previousOdo && !isNaN(parsedOdo) && parsedOdo > 0
      ? parseFloat((parsedOdo - previousOdo.reading).toFixed(1))
      : 0;
  const hasLargeJump = jumpKm > 600;

  const handleAiScanned = (data: FuelScanData) => {
    const filled = new Set<string>();
    if (data.fuel_type === 'CNG' || data.fuel_type === 'PETROL') {
      setFuelType(data.fuel_type);
      filled.add('fuel_type');
    }
    if (data.amount !== null) {
      setAmount(String(data.amount));
      filled.add('amount');
    }
    if (data.quantity !== null) {
      setLitersOrKg(String(data.quantity));
      filled.add('quantity');
    }
    if (data.station !== null) {
      setFuelStationName(data.station);
      filled.add('station');
    }
    if (data.bill_no !== null) {
      setBillNumber(data.bill_no);
      filled.add('bill_no');
    }
    if (data.date !== null) {
      setDate(data.date);
      filled.add('date');
    }
    if (filled.size > 0) {
      setAiScannedFields(filled);
      setEntrySource('ai_scan');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    const parsedAmount = parseFloat(amount);
    if (isNaN(parsedAmount) || parsedAmount <= 0) {
      setErrorMsg('Please enter a valid amount spent');
      return;
    }
    if (isNaN(parsedOdo) || parsedOdo <= 0) {
      setErrorMsg('Please enter odometer reading at fill');
      return;
    }
    if (previousOdo && parsedOdo < previousOdo.reading) {
      setErrorMsg(
        `Odometer at fill (${parsedOdo.toLocaleString()} km) cannot be less than last reading (${previousOdo.reading.toLocaleString()} km)`
      );
      return;
    }
    if (hasLargeJump && !confirmLargeJump) {
      setErrorMsg(t.jumpOver600Warn);
      return;
    }

    setIsSubmitting(true);
    try {
      const activeDuty = FleetStore.getActiveDutySession(driverId);
      const driver = FleetStore.getCurrentUser();
      const driverFromList = FleetStore.getDrivers().find((d) => d.id === driverId);
      const vehicleId = activeDuty?.vehicle_id || driver?.assigned_vehicle_id || driverFromList?.assigned_vehicle_id || FleetStore.getActiveVehicles()[0]?.id || undefined;

      const safeTime = time ? (time.length === 5 ? `${time}:00` : time) : getCurrentTime24IST();
      const safeDate = date || getTodayDateIST();
      const customCreatedAt = new Date(`${safeDate}T${safeTime}+05:30`).toISOString();

      if (editingFuel) {
        await FleetStore.updateFuelLogAsync(
          editingFuel.id,
          {
            fuel_type: fuelType,
            amount: parsedAmount,
            liters_or_kg: litersOrKg ? parseFloat(litersOrKg) : null,
            odometer_reading: parsedOdo,
            fuel_station_name: fuelStationName.trim() || null,
            bill_number: billNumber.trim() || null,
            log_date: safeDate,
            log_time: safeTime,
            entry_source: entrySource,
            notes: notes.trim() || undefined,
          },
          {
            id: driverId,
            name: driver?.full_name || 'Driver',
            role: 'DRIVER',
          }
        );
      } else {
        await FleetStore.addFuelLogAsync({
          driver_id: driverId,
          vehicle_id: vehicleId,
          duty_session_id: activeDuty?.id || null,
          fuel_type: fuelType,
          amount: parsedAmount,
          liters_or_kg: litersOrKg ? parseFloat(litersOrKg) : null,
          odometer_reading: parsedOdo,
          fuel_station_name: fuelStationName.trim() || null,
          bill_number: billNumber.trim() || null,
          entry_source: entrySource,
          log_date: safeDate,
          log_time: safeTime,
          created_at: customCreatedAt,
          notes: notes.trim() || undefined,
        });
      }

      onClose();
      if (onFuelAdded) onFuelAdded();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not save fuel expense');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={t.fuelDialogTitle}
      subtitle={t.fuelDialogSubtitle}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <ScanButton
          formType="fuel"
          onScanned={handleAiScanned}
          hasScannedValues={aiScannedFields.size > 0}
          resetKey={`${isOpen}-${editingFuel?.id || 'new'}`}
        />

        {/* FUEL TYPE TOGGLE BUTTONS */}
        <div className={aiScannedFields.has('fuel_type') ? 'p-2 rounded-2xl bg-amber-50 border border-amber-400' : ''}>
          <label className="block text-xs font-black text-slate-800 mb-1.5 uppercase tracking-wider">
            {t.fuelTypeLabel}
          </label>
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setFuelType('CNG')}
              className={`min-h-[52px] p-3.5 rounded-xl border text-sm font-bold flex items-center justify-center gap-2 transition-all active:scale-95 ${
                fuelType === 'CNG'
                  ? 'bg-emerald-600 text-white border-emerald-600 shadow-md shadow-emerald-600/20 ring-2 ring-emerald-400'
                  : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
              }`}
            >
              <Fuel className="w-4 h-4" />
              <span>CNG</span>
            </button>
            <button
              type="button"
              onClick={() => setFuelType('PETROL')}
              className={`min-h-[52px] p-3.5 rounded-xl border text-sm font-bold flex items-center justify-center gap-2 transition-all active:scale-95 ${
                fuelType === 'PETROL'
                  ? 'bg-amber-600 text-white border-amber-600 shadow-md shadow-amber-600/20 ring-2 ring-amber-400'
                  : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
              }`}
            >
              <Fuel className="w-4 h-4" />
              <span>PETROL</span>
            </button>
          </div>
        </div>

        {/* AMOUNT & QUANTITY */}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-black text-slate-800 mb-1.5 uppercase tracking-wider">
              {t.amountSpentLabel}
            </label>
            <div className="relative">
              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-bold text-slate-500">
                ₹
              </span>
              <input
                type="number"
                inputMode="decimal"
                step="0.01"
                min="1"
                value={amount}
                onChange={(e) => {
                  setAmount(e.target.value);
                  setErrorMsg('');
                }}
                placeholder="e.g. 750"
                className={`w-full min-h-[48px] pl-8 pr-3 py-2.5 bg-slate-50 border-2 border-slate-300 focus:border-blue-600 rounded-xl text-slate-900 text-lg font-extrabold font-mono focus:outline-none ${aiScannedFields.has('amount') ? AI_HIGHLIGHT_INPUT_CLASS : ''}`}
                required
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5 uppercase tracking-wider">
              {fuelType === 'CNG' ? t.quantityKg : t.quantityLiters}
            </label>
            <input
              type="number"
              inputMode="decimal"
              step="0.01"
              min="0.1"
              value={litersOrKg}
              onChange={(e) => setLitersOrKg(e.target.value)}
              placeholder={fuelType === 'CNG' ? 'e.g. 8.5' : 'e.g. 7.2'}
              className={`w-full min-h-[48px] px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 text-base font-bold font-mono focus:ring-2 focus:ring-blue-500 focus:outline-none ${aiScannedFields.has('quantity') ? AI_HIGHLIGHT_INPUT_CLASS : ''}`}
            />
          </div>
        </div>

        {/* ODOMETER AT FILL */}
        <div>
          <label className="block text-xs font-black text-slate-800 mb-1.5 uppercase tracking-wider flex items-center gap-1.5">
            <Gauge className="w-4 h-4 text-blue-600" />
            <span>{t.odometerAtFillLabel}</span>
          </label>
          <input
            type="number"
            inputMode="decimal"
            step="0.1"
            min="1"
            value={odometerReading}
            onChange={(e) => {
              setOdometerReading(e.target.value);
              setConfirmLargeJump(false);
              setErrorMsg('');
            }}
            placeholder={previousOdo ? `>= ${previousOdo.reading}` : 'e.g. 20640'}
            className="w-full min-h-[48px] px-4 py-2.5 bg-slate-50 border-2 border-blue-500/30 focus:border-blue-600 rounded-xl text-slate-900 font-mono font-extrabold text-lg focus:outline-none"
            required
          />
          {previousOdo && (
            <p className="text-[11px] text-slate-500 mt-1 font-mono">
              {t.prevLastOdometer}: {previousOdo.reading.toLocaleString()} km
            </p>
          )}
        </div>

        {hasLargeJump && (
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs space-y-2">
            <div className="flex items-start gap-2 font-bold">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>{t.jumpOver600Warn} (+{jumpKm.toLocaleString()} km)</span>
            </div>
            <label className="flex items-center gap-2 font-semibold cursor-pointer">
              <input
                type="checkbox"
                checked={confirmLargeJump}
                onChange={(e) => setConfirmLargeJump(e.target.checked)}
                className="w-4 h-4 rounded border-amber-400 text-amber-600"
              />
              <span>{t.confirmJump600Checkbox}</span>
            </label>
          </div>
        )}

        <details
          open={aiScannedFields.has('station') || aiScannedFields.has('bill_no') || aiScannedFields.has('date')}
          className="rounded-2xl border border-slate-200 px-3.5 py-2.5"
        >
          <summary className="text-sm font-semibold text-slate-600 cursor-pointer min-h-[32px] flex items-center">
            {lang === 'en' ? 'More details (optional): station, bill no., time, note' : 'കൂടുതൽ വിവരങ്ങൾ (ഐച്ഛികം)'}
          </summary>
          <div className="space-y-4 pt-3">
        {/* FUEL STATION NAME & BILL NUMBER */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5 uppercase tracking-wider">
              {t.fuelStationNameLabel}
            </label>
            <input
              type="text"
              value={fuelStationName}
              onChange={(e) => setFuelStationName(e.target.value)}
              placeholder="e.g. IndianOil / Pump Name"
              className={`w-full min-h-[46px] px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none ${aiScannedFields.has('station') ? AI_HIGHLIGHT_INPUT_CLASS : ''}`}
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5 uppercase tracking-wider">
              {t.fuelBillNumberLabel}
            </label>
            <input
              type="text"
              value={billNumber}
              onChange={(e) => setBillNumber(e.target.value)}
              placeholder="e.g. INV-4821"
              className={`w-full min-h-[46px] px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 text-sm font-mono focus:ring-2 focus:ring-blue-500 focus:outline-none ${aiScannedFields.has('bill_no') ? AI_HIGHLIGHT_INPUT_CLASS : ''}`}
            />
          </div>
        </div>

        {/* DATE & TIME ROW (IST) */}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5 uppercase tracking-wider flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-amber-600" />
              <span>Date (IST)</span>
            </label>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className={`w-full min-h-[44px] px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none ${aiScannedFields.has('date') ? AI_HIGHLIGHT_INPUT_CLASS : ''}`}
              required
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5 uppercase tracking-wider flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-amber-600" />
              <span>Time (IST)</span>
            </label>
            <input
              type="time"
              value={time}
              onChange={(e) => setTime(e.target.value)}
              className="w-full min-h-[44px] px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 text-sm font-mono focus:ring-2 focus:ring-blue-500 focus:outline-none"
              required
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5 uppercase tracking-wider">
            {t.notesOptional}
          </label>
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="e.g. IndianOil / CNG Pump"
            className="w-full min-h-[44px] px-3.5 py-2 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none"
          />
        </div>

          </div>
        </details>

        {errorMsg && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100">
          <Button type="button" variant="outline" size="lg" onClick={onClose}>
            {t.cancel}
          </Button>
          <Button
            type="submit"
            variant="primary"
            size="lg"
            isLoading={isSubmitting}
            leftIcon={<CheckCircle className="w-4 h-4" />}
          >
            {t.recordFuel}
          </Button>
        </div>
      </form>
    </Modal>
  );
};
