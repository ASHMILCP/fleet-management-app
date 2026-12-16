'use client';

import React, { useState } from 'react';
import { FleetStore } from '@/lib/store';
import { EntrySource, UberEarning, UberEntryType } from '@/types';
import {
  AI_HIGHLIGHT_INPUT_CLASS,
  ExpenseScanData,
  UberSummaryScanData,
} from '@/lib/scan';
import {
  getTodayDateIST,
  getYesterdayDateIST,
  getDateISTFromTimestamp,
  isTodayOrYesterdayIST,
  formatCurrencyINR,
} from '@/lib/timezone';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { ScanButton } from '@/components/shared/ScanButton';
import { checkAndNotifyPayUpdate } from '@/components/driver/DriverBottomNav';
import { Car, CheckCircle, TrendingUp, ChevronDown, AlertCircle } from 'lucide-react';

interface AddUberEarningsDialogProps {
  driverId?: string;
  mode?: 'DRIVER' | 'ADMIN';
  editingUber?: UberEarning | null;
  isOpen: boolean;
  onClose: () => void;
  onUberEarningAdded?: () => void;
  initialDate?: string;
}

export const AddUberEarningsDialog: React.FC<AddUberEarningsDialogProps> = ({
  driverId,
  mode,
  editingUber = null,
  isOpen,
  onClose,
  onUberEarningAdded,
  initialDate,
}) => {
  const isDriverMode = mode ? mode === 'DRIVER' : Boolean(driverId);
  const isEditMode = Boolean(editingUber);
  const todayIST = getTodayDateIST();
  const yesterdayIST = getYesterdayDateIST();

  const drivers = FleetStore.getDrivers();
  const [selectedDriverId, setSelectedDriverId] = useState<string>(driverId || (drivers[0]?.id || ''));
  const [entryType, setEntryType] = useState<UberEntryType>('UBER_EARNINGS');
  const [amount, setAmount] = useState<string>('');
  const [cashCollected, setCashCollected] = useState<string>('0');
  const [noTripsToday, setNoTripsToday] = useState<boolean>(false);
  const [ridesCount, setRidesCount] = useState<string>('');
  const [date, setDate] = useState<string>(initialDate || todayIST);
  const [notes, setNotes] = useState<string>('');
  const [aiScannedFields, setAiScannedFields] = useState<Set<string>>(new Set());
  const [entrySource, setEntrySource] = useState<EntrySource>('manual');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  React.useEffect(() => {
    if (!isOpen) return;
    setErrorMessage(null);
    setAiScannedFields(new Set());
    setEntrySource(editingUber?.entry_source || 'manual');

    if (driverId) {
      setSelectedDriverId(driverId);
    } else if (editingUber?.driver_id) {
      setSelectedDriverId(editingUber.driver_id);
    } else if (drivers.length > 0 && !selectedDriverId) {
      setSelectedDriverId(drivers[0].id);
    }

    if (editingUber) {
      setEntryType(editingUber.category || 'UBER_EARNINGS');
      setAmount(editingUber.amount !== undefined ? String(editingUber.amount) : '');
      setCashCollected(editingUber.cash_collected !== undefined ? String(editingUber.cash_collected) : '0');
      setNoTripsToday(Boolean(editingUber.no_trips_today));
      setRidesCount(editingUber.rides_count ? String(editingUber.rides_count) : '');
      const editDate = editingUber.earnings_date || todayIST;
      setDate(isDriverMode && !isTodayOrYesterdayIST(editDate) ? todayIST : editDate);
      setNotes(editingUber.notes || '');
    } else {
      setEntryType('UBER_EARNINGS');
      setAmount('');
      setCashCollected('0');
      setNoTripsToday(false);
      setRidesCount('');
      setNotes('');
      const effectiveDrv = driverId || selectedDriverId;
      const activeDuty = effectiveDrv ? FleetStore.getActiveDutySession(effectiveDrv) : undefined;
      const shiftStartDate = activeDuty?.start_time ? getDateISTFromTimestamp(activeDuty.start_time) : todayIST;
      const targetDate = initialDate || shiftStartDate;
      setDate(isDriverMode && !isTodayOrYesterdayIST(targetDate) ? todayIST : targetDate);
    }
  }, [driverId, editingUber, initialDate, isOpen]);

  const quickAmounts = entryType === 'UBER_RENT' ? [500, 600, 700, 800, 900, 1000] : [500, 1000, 1500, 2000, 2500, 3000];

  const handleSetAmount = (val: number) => {
    setAmount(String(val));
  };

  const handleAiScannedUber = (data: UberSummaryScanData | ExpenseScanData) => {
    const filled = new Set<string>();
    if ('earnings' in data) {
      if (data.earnings !== null) {
        setNoTripsToday(data.earnings === 0);
        setAmount(String(data.earnings));
        filled.add('amount');
      }
      if (data.cash_collected !== null) {
        setCashCollected(String(data.cash_collected));
        filled.add('cash_collected');
      }
      if (data.trips !== null) {
        setRidesCount(String(data.trips));
        filled.add('trips');
      }
      if (data.date !== null && (!isDriverMode || isTodayOrYesterdayIST(data.date))) {
        setDate(data.date);
        filled.add('date');
      }
    } else {
      if (data.amount !== null) {
        setAmount(String(data.amount));
        filled.add('amount');
      }
      if (data.bill_no !== null) {
        setNotes((prev) => (prev ? `${prev} | Bill#: ${data.bill_no}` : `Bill#: ${data.bill_no}`));
        filled.add('notes');
      }
      if (data.date !== null && (!isDriverMode || isTodayOrYesterdayIST(data.date))) {
        setDate(data.date);
        filled.add('date');
      }
    }
    if (filled.size > 0) {
      setAiScannedFields(filled);
      setEntrySource('ai_scan');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    const parsedAmount = noTripsToday && entryType === 'UBER_EARNINGS' ? 0 : parseFloat(amount);
    const parsedCash = entryType === 'UBER_EARNINGS' ? parseFloat(cashCollected || '0') : 0;
    const label = entryType === 'UBER_RENT' ? 'Uber rent' : 'Uber earnings';
    if ((!noTripsToday || entryType === 'UBER_RENT') && (isNaN(parsedAmount) || parsedAmount <= 0)) {
      setErrorMessage(`Please enter a valid ${label} amount greater than 0.`);
      return;
    }
    if (entryType === 'UBER_EARNINGS' && (isNaN(parsedCash) || parsedCash < 0)) {
      setErrorMessage('Please enter Cash Collected from riders (0 or higher).');
      return;
    }

    const effectiveDate = date || todayIST;
    if (isDriverMode && !isTodayOrYesterdayIST(effectiveDate)) {
      setErrorMessage(`Drivers can only add or edit Uber entries for today (${todayIST}) or yesterday (${yesterdayIST}).`);
      return;
    }

    const effectiveDriverId = driverId || selectedDriverId;
    if (!effectiveDriverId) {
      setErrorMessage('Please select a driver for this Uber record.');
      return;
    }

    setIsSubmitting(true);
    try {
      const activeDuty = FleetStore.getActiveDutySession(effectiveDriverId);
      const driver = FleetStore.getCurrentUser();
      const driverFromList = FleetStore.getDrivers().find((d) => d.id === effectiveDriverId);
      const vehicleId =
        editingUber?.vehicle_id ||
        activeDuty?.vehicle_id ||
        (driver?.id === effectiveDriverId ? driver?.assigned_vehicle_id : undefined) ||
        driverFromList?.assigned_vehicle_id ||
        undefined;

      const parsedRides = ridesCount ? parseInt(ridesCount, 10) : null;

      if (isEditMode && editingUber) {
        await FleetStore.updateUberEarningAsync(
          editingUber.id,
          {
            driver_id: effectiveDriverId,
            vehicle_id: vehicleId || null,
            earnings_date: effectiveDate,
            amount: parsedAmount,
            cash_collected: parsedCash,
            no_trips_today: entryType === 'UBER_EARNINGS' ? noTripsToday : false,
            category: entryType,
            rides_count: parsedRides && !isNaN(parsedRides) ? parsedRides : null,
            entry_source: entrySource,
            notes: notes.trim() || null,
          },
          {
            id: driver?.id || effectiveDriverId,
            name: driver?.full_name,
            role: mode === 'ADMIN' ? 'ADMIN' : 'DRIVER',
          }
        );
      } else {
        await FleetStore.addUberEarningAsync({
          driver_id: effectiveDriverId,
          vehicle_id: vehicleId,
          duty_session_id: activeDuty?.id || null,
          amount: parsedAmount,
          cash_collected: parsedCash,
          no_trips_today: entryType === 'UBER_EARNINGS' ? noTripsToday : false,
          category: entryType,
          rides_count: parsedRides && !isNaN(parsedRides) ? parsedRides : null,
          entry_source: entrySource,
          earnings_date: effectiveDate,
          notes: notes.trim() || undefined,
        });
      }

      // Reset form
      setAmount('');
      setRidesCount('');
      setNotes('');
      setEntryType('UBER_EARNINGS');
      onClose();

      if (entryType === 'UBER_EARNINGS' && !isEditMode) {
        await checkAndNotifyPayUpdate({
          driverId: effectiveDriverId,
          todayDate: effectiveDate,
          month: effectiveDate.slice(0, 7),
          showLogoutSummary: false,
        });
      }

      if (onUberEarningAdded) {
        onUberEarningAdded();
      }
    } catch (err: any) {
      setErrorMessage(`Could not save Uber record: ${err.message || 'Unknown error'}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  const parsedAmountVal = parseFloat(amount) || 0;
  const isRent = entryType === 'UBER_RENT';

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={
        isEditMode
          ? isRent
            ? 'Edit Uber Rent'
            : 'Edit Uber Earnings'
          : isRent
          ? 'Add Uber Rent'
          : 'Add Uber Earnings'
      }
      subtitle={
        isDriverMode
          ? 'Add or customize Uber entries for Today or Yesterday only'
          : isRent
          ? 'Log daily vehicle rent for Uber shift (Instant Cloud Sync)'
          : 'Log daily Uber platform payout & completed rides (Instant Cloud Sync)'
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <ScanButton
          formType={isRent ? 'expense' : 'uber_summary'}
          allowGallery
          onScanned={handleAiScannedUber}
          hasScannedValues={aiScannedFields.size > 0}
          resetKey={`${isOpen}-${editingUber?.id || 'new'}`}
        />

        {errorMessage && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-500" />
            <span>{errorMessage}</span>
          </div>
        )}
        {/* PLATFORM BADGE HEADER */}
        <div
          className={`p-4 rounded-2xl text-white flex items-center justify-between border shadow-sm transition-colors ${
            isRent
              ? 'bg-gradient-to-r from-slate-900 via-indigo-950 to-blue-900 border-indigo-700/60'
              : 'bg-gradient-to-r from-slate-900 via-slate-800 to-emerald-950 border-slate-700/60'
          }`}
        >
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-white/10 flex items-center justify-center">
              <Car className={`w-5 h-5 ${isRent ? 'text-indigo-400' : 'text-emerald-400'}`} />
            </div>
            <div>
              <div className="text-sm font-bold flex items-center gap-1.5">
                <span>{isRent ? 'Uber Vehicle Rent' : 'Uber Partner Earnings'}</span>
                <span
                  className={`text-[10px] px-1.5 py-0.2 rounded font-semibold uppercase border ${
                    isRent
                      ? 'bg-indigo-500/20 text-indigo-300 border-indigo-500/40'
                      : 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                  }`}
                >
                  {isRent ? 'Rent' : 'Payout'}
                </span>
              </div>
              <p className="text-xs text-slate-300 mt-0.5">
                Syncs directly with Supabase cloud &amp; reflects across Admin &amp; Driver devices
              </p>
            </div>
          </div>
        </div>

        {/* UBER ENTRY TYPE DROPDOWN (UBER RENT / UBER EARNINGS) */}
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5 uppercase tracking-wider">
            Uber Option Type <span className="text-rose-500">*</span>
          </label>
          <div className="relative">
            <select
              value={entryType}
              onChange={(e) => setEntryType(e.target.value as UberEntryType)}
              className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 text-sm font-semibold focus:ring-2 focus:ring-emerald-500 focus:outline-none appearance-none pr-10 cursor-pointer"
              required
            >
              <option value="UBER_EARNINGS">Uber Earnings</option>
              <option value="UBER_RENT">Uber Rent</option>
            </select>
            <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center px-3 text-slate-500">
              <ChevronDown className="w-4 h-4" />
            </div>
          </div>
          <p className="text-[11px] text-slate-500 mt-1">
            {isRent
              ? 'Vehicle rent fee for operating on Uber platform'
              : 'Completed rides platform payout credited to driver shift'}
          </p>
        </div>

        {/* DRIVER SELECT (For Admin Portal) */}
        {!driverId && (
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5 uppercase tracking-wider">
              Assign to Driver <span className="text-rose-500">*</span>
            </label>
            <select
              value={selectedDriverId}
              onChange={(e) => setSelectedDriverId(e.target.value)}
              className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 text-sm font-semibold focus:ring-2 focus:ring-emerald-500 focus:outline-none"
              required
            >
              {drivers.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.full_name} {d.username ? `(@${d.username})` : ''}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* AMOUNT (₹) */}
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5 uppercase tracking-wider">
            {isRent ? 'Uber Rent Amount (₹)' : 'Total Uber Earnings Amount (₹)'} <span className="text-rose-500">*</span>
          </label>
          <div className="relative">
            <span className="absolute left-3.5 top-2.5 text-base font-bold text-slate-400 flex items-center">
              ₹
            </span>
            <input
              type="number"
              inputMode="decimal"
              step="any"
              min={noTripsToday && !isRent ? '0' : '1'}
              disabled={noTripsToday && !isRent}
              value={noTripsToday && !isRent ? '0' : amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder={isRent ? 'e.g. 800' : 'e.g. 1450'}
              className={`w-full min-h-[48px] pl-8 pr-4 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 text-lg font-bold font-mono focus:ring-2 focus:ring-emerald-500 focus:outline-none disabled:bg-slate-100 disabled:text-slate-400 ${aiScannedFields.has('amount') ? AI_HIGHLIGHT_INPUT_CLASS : ''}`}
              required={!noTripsToday || isRent}
              autoFocus
            />
          </div>

          {/* QUICK PRESET CHIPS */}
          {!isRent && (
            <label className="mt-2.5 flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={noTripsToday}
                onChange={(e) => {
                  setNoTripsToday(e.target.checked);
                  if (e.target.checked) setAmount('0');
                  else setAmount('');
                }}
                className="w-4 h-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
              />
              <span>No trips today (log ₹0)</span>
            </label>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <span className="text-[10px] uppercase font-bold text-slate-400 mr-1">Quick Select:</span>
            {quickAmounts.map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => handleSetAmount(q)}
                className={`text-xs px-2.5 py-1 rounded-lg border font-mono font-medium transition-colors ${
                  isRent
                    ? 'bg-slate-100 hover:bg-indigo-50 hover:text-indigo-700 hover:border-indigo-200 border-slate-200 text-slate-700'
                    : 'bg-slate-100 hover:bg-emerald-50 hover:text-emerald-700 hover:border-emerald-200 border-slate-200 text-slate-700'
                }`}
              >
                ₹{q}
              </button>
            ))}
          </div>
        </div>

        {/* DATE & COMPLETED RIDES ROW */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5 uppercase tracking-wider">
              Date (Asia/Kolkata) <span className="text-rose-500">*</span>
            </label>
            {isDriverMode ? (
              <div className="space-y-1.5">
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setDate(todayIST)}
                    className={`py-2 px-2.5 rounded-xl text-xs font-bold border transition-all ${
                      date === todayIST
                        ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                        : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100'
                    }`}
                  >
                    Today
                    <span className="block text-[10px] font-mono opacity-80">{todayIST}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDate(yesterdayIST)}
                    className={`py-2 px-2.5 rounded-xl text-xs font-bold border transition-all ${
                      date === yesterdayIST
                        ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                        : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100'
                    }`}
                  >
                    Yesterday
                    <span className="block text-[10px] font-mono opacity-80">{yesterdayIST}</span>
                  </button>
                </div>
                <p className="text-[10px] text-slate-500">
                  Only Today or Yesterday entries can be customized by drivers.
                </p>
              </div>
            ) : (
              <div className="relative">
                <input
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className={`w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 text-sm focus:ring-2 focus:ring-emerald-500 focus:outline-none ${aiScannedFields.has('date') ? AI_HIGHLIGHT_INPUT_CLASS : ''}`}
                  required
                />
              </div>
            )}
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5 uppercase tracking-wider">
              Number of Trips <span className="text-slate-400 font-normal lowercase">(optional)</span>
            </label>
            <div className="relative">
              <input
                type="number"
                inputMode="numeric"
                step="1"
                min="0"
                value={ridesCount}
                onChange={(e) => setRidesCount(e.target.value)}
                placeholder="e.g. 8"
                className={`w-full min-h-[46px] px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 text-sm font-mono focus:ring-2 focus:ring-emerald-500 focus:outline-none ${aiScannedFields.has('trips') ? AI_HIGHLIGHT_INPUT_CLASS : ''}`}
              />
            </div>
          </div>
        </div>

        {/* CASH COLLECTED FROM RIDERS (EARNINGS MODE) */}
        {!isRent && (
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5 uppercase tracking-wider">
              Cash Collected from Riders (₹) *
            </label>
            <div className="relative">
              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-bold text-slate-400">₹</span>
              <input
                type="number"
                inputMode="decimal"
                step="any"
                min="0"
                value={cashCollected}
                onChange={(e) => setCashCollected(e.target.value)}
                placeholder="0"
                className={`w-full min-h-[46px] pl-8 pr-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 text-base font-bold font-mono focus:ring-2 focus:ring-emerald-500 focus:outline-none ${aiScannedFields.has('cash_collected') ? AI_HIGHLIGHT_INPUT_CLASS : ''}`}
                required
              />
            </div>
          </div>
        )}

        {/* NOTES / REMARKS */}
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5 uppercase tracking-wider">
            Notes / Shift Remarks <span className="text-slate-400 font-normal lowercase">(optional)</span>
          </label>
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder={isRent ? 'e.g. Daily car rent, Swift Dzire' : 'e.g. Peak hours, airport drop, Uber Go'}
            className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 text-sm focus:ring-2 focus:ring-emerald-500 focus:outline-none"
          />
        </div>

        {/* REAL-TIME PREVIEW CARD */}
        {parsedAmountVal > 0 && (
          <div
            className={`border rounded-xl p-3 flex items-center justify-between text-xs ${
              isRent
                ? 'bg-indigo-50/70 border-indigo-200/80'
                : 'bg-emerald-50/70 border-emerald-200/80'
            }`}
          >
            <div className={`flex items-center gap-2 ${isRent ? 'text-indigo-900' : 'text-emerald-900'}`}>
              <TrendingUp className={`w-4 h-4 shrink-0 ${isRent ? 'text-indigo-600' : 'text-emerald-600'}`} />
              <div>
                <span className="font-bold">{isRent ? 'Uber Rent Entry:' : 'Uber Earnings Credit:'}</span>{' '}
                <span>{isRent ? 'Recorded for fleet vehicle rent' : `Recorded for ${date === yesterdayIST ? 'Yesterday' : date === todayIST ? 'Today' : date}`}</span>
              </div>
            </div>
            <div className={`text-sm font-black font-mono ${isRent ? 'text-indigo-950' : 'text-emerald-950'}`}>
              {isRent ? '' : '+'}{formatCurrencyINR(parsedAmountVal)}
            </div>
          </div>
        )}

        {/* ACTIONS */}
        <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-200">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={isSubmitting}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            isLoading={isSubmitting}
            className={
              isRent
                ? 'bg-indigo-600 hover:bg-indigo-700 text-white focus:ring-indigo-500 shadow-md shadow-indigo-600/20'
                : 'bg-emerald-600 hover:bg-emerald-700 text-white focus:ring-emerald-500 shadow-md shadow-emerald-600/20'
            }
            leftIcon={<CheckCircle className="w-4 h-4" />}
          >
            {isEditMode
              ? isRent
                ? 'Update Uber Rent'
                : 'Update Uber Earnings'
              : isRent
              ? 'Save Uber Rent'
              : 'Save Uber Earnings'}
          </Button>
        </div>
      </form>
    </Modal>
  );
};
