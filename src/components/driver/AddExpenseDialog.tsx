'use client';

import React, { useState, useEffect } from 'react';
import { DriverExpense, EntrySource, ExpenseType } from '@/types';
import { FleetStore } from '@/lib/store';
import { AI_HIGHLIGHT_INPUT_CLASS, ExpenseScanData } from '@/lib/scan';
import { useDriverLang } from '@/lib/i18n/driver';
import { getTodayDateIST, getDateISTFromTimestamp } from '@/lib/timezone';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { ScanButton } from '@/components/shared/ScanButton';
import { Receipt, AlertTriangle, Car, ParkingCircle, Sparkles, Wrench, MoreHorizontal } from 'lucide-react';

interface AddExpenseDialogProps {
  driverId: string;
  editingExpense?: DriverExpense | null;
  isOpen: boolean;
  onClose: () => void;
  onSaved?: () => void;
}

const EXPENSE_OPTIONS: { value: ExpenseType; icon: React.ReactNode }[] = [
  { value: 'TOLL', icon: <Car className="w-4 h-4" /> },
  { value: 'PARKING', icon: <ParkingCircle className="w-4 h-4" /> },
  { value: 'CAR_WASH', icon: <Sparkles className="w-4 h-4" /> },
  { value: 'SMALL_REPAIR', icon: <Wrench className="w-4 h-4" /> },
  { value: 'OTHER', icon: <MoreHorizontal className="w-4 h-4" /> },
];

export const AddExpenseDialog: React.FC<AddExpenseDialogProps> = ({
  driverId,
  editingExpense = null,
  isOpen,
  onClose,
  onSaved,
}) => {
  const { t } = useDriverLang();
  const [expenseType, setExpenseType] = useState<ExpenseType>('TOLL');
  const [amount, setAmount] = useState<string>('');
  const [billNumber, setBillNumber] = useState<string>('');
  const [note, setNote] = useState<string>('');
  const [expenseDate, setExpenseDate] = useState<string>(getTodayDateIST());
  const todayIST = getTodayDateIST();
  const monthStartIST = `${todayIST.slice(0, 7)}-01`;
  const [aiScannedFields, setAiScannedFields] = useState<Set<string>>(new Set());
  const [entrySource, setEntrySource] = useState<EntrySource>('manual');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  const labelForType = (type: ExpenseType): string => {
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

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg('');
    setAiScannedFields(new Set());
    setEntrySource(editingExpense?.entry_source || 'manual');
    if (editingExpense) {
      setExpenseType(editingExpense.expense_type);
      setAmount(String(editingExpense.amount));
      setBillNumber(editingExpense.bill_number || '');
      setNote(editingExpense.note || '');
      setExpenseDate(editingExpense.expense_date);
    } else {
      const activeDuty = FleetStore.getActiveDutySession(driverId);
      setExpenseType('TOLL');
      setAmount('');
      setBillNumber('');
      setNote('');
      setExpenseDate(getTodayDateIST());
    }
  }, [isOpen, editingExpense, driverId]);

  const handleAiScanned = (data: ExpenseScanData) => {
    const filled = new Set<string>();
    if (data.type) {
      setExpenseType(data.type);
      filled.add('type');
    }
    if (data.amount !== null) {
      setAmount(String(data.amount));
      filled.add('amount');
    }
    if (data.bill_no !== null) {
      setBillNumber(data.bill_no);
      filled.add('bill_no');
    }
    if (data.date !== null) {
      setExpenseDate(data.date);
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

    const parsedAmt = parseFloat(amount);
    if (!editingExpense && (!expenseDate || expenseDate < monthStartIST || expenseDate > todayIST)) {
      setErrorMsg('Pick a date from this month, up to today.');
      return;
    }
    if (isNaN(parsedAmt) || parsedAmt <= 0) {
      setErrorMsg('Please enter a valid expense amount greater than ₹0');
      return;
    }

    setIsSubmitting(true);
    try {
      const currentUser = FleetStore.getCurrentUser();
      const activeDuty = FleetStore.getActiveDutySession(driverId);
      const driverFromList = FleetStore.getDrivers().find((d) => d.id === driverId);
      const vehicleId = activeDuty?.vehicle_id || currentUser?.assigned_vehicle_id || driverFromList?.assigned_vehicle_id || null;

      if (editingExpense) {
        await FleetStore.updateDriverExpenseAsync(
          editingExpense.id,
          {
            expense_type: expenseType,
            amount: parsedAmt,
            bill_number: billNumber.trim() || null,
            note: note.trim() || null,
            expense_date: expenseDate,
          },
          {
            id: driverId,
            name: currentUser?.full_name || 'Driver',
            role: 'DRIVER',
          }
        );
      } else {
        await FleetStore.addDriverExpenseAsync({
          driver_id: driverId,
          vehicle_id: vehicleId,
          duty_session_id: activeDuty?.id || null,
          expense_date: expenseDate,
          expense_type: expenseType,
          amount: parsedAmt,
          bill_number: billNumber.trim() || null,
          note: note.trim() || null,
          entry_source: entrySource,
        });
      }

      onClose();
      if (onSaved) onSaved();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not save expense');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={t.expenseDialogTitle}
      subtitle={t.expenseDialogSubtitle}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <ScanButton
          formType="expense"
          onScanned={handleAiScanned}
          hasScannedValues={aiScannedFields.size > 0}
          resetKey={`${isOpen}-${editingExpense?.id || 'new'}`}
        />

        {/* EXPENSE CATEGORY CHIPS */}
        <div className={aiScannedFields.has('type') ? 'p-2 rounded-2xl bg-amber-50 border border-amber-400' : ''}>
          <label className="block text-xs font-black text-slate-800 uppercase tracking-wider mb-2">
            {t.expenseTypeLabel}
          </label>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {EXPENSE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setExpenseType(opt.value)}
                className={`min-h-[48px] px-3 py-2.5 rounded-xl border text-xs font-bold flex items-center justify-center gap-2 transition-all active:scale-95 ${
                  expenseType === opt.value
                    ? 'bg-slate-900 text-white border-slate-900 shadow-md ring-2 ring-blue-400'
                    : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                }`}
              >
                {opt.icon}
                <span>{labelForType(opt.value)}</span>
              </button>
            ))}
          </div>
        </div>

        {/* AMOUNT + DATE */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-black text-slate-800 uppercase tracking-wider mb-1.5">
              {t.expenseAmountLabel}
            </label>
            <div className="relative">
              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500 font-bold text-base">₹</span>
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
                placeholder="e.g. 120"
                className={`w-full min-h-[48px] pl-8 pr-4 py-2.5 bg-slate-50 border-2 border-slate-300 focus:border-blue-600 rounded-xl text-slate-900 font-mono font-extrabold text-lg focus:outline-none ${aiScannedFields.has('amount') ? AI_HIGHLIGHT_INPUT_CLASS : ''}`}
                required
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
              Date of expense
            </label>
            <input
              type="date"
              value={expenseDate}
              min={editingExpense ? undefined : monthStartIST}
              max={todayIST}
              onChange={(e) => setExpenseDate(e.target.value)}
              className={`w-full min-h-[48px] px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 text-sm font-mono focus:ring-2 focus:ring-blue-500 focus:outline-none ${aiScannedFields.has('date') ? AI_HIGHLIGHT_INPUT_CLASS : ''}`}
              required
            />
            <p className="text-[11px] text-slate-500 mt-1">Today by default. Forgot one? Pick any earlier day this month.</p>
          </div>
        </div>

        {/* BILL / RECEIPT NUMBER (OPTIONAL) */}
        <div>
          <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
            {t.expenseBillNumberLabel}
          </label>
          <input
            type="text"
            value={billNumber}
            onChange={(e) => setBillNumber(e.target.value)}
            placeholder="e.g. RCPT-9021"
            className={`w-full min-h-[46px] px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 text-sm font-mono focus:ring-2 focus:ring-blue-500 focus:outline-none ${aiScannedFields.has('bill_no') ? AI_HIGHLIGHT_INPUT_CLASS : ''}`}
          />
        </div>

        {/* NOTE */}
        <div>
          <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
            {t.expenseNoteLabel}
          </label>
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="e.g. NH Bypass toll plaza / car wash bill"
            className="w-full min-h-[46px] px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none"
          />
        </div>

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
            leftIcon={<Receipt className="w-4 h-4" />}
          >
            {t.submitExpense}
          </Button>
        </div>
      </form>
    </Modal>
  );
};
