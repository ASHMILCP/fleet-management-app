'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { DutySession, EntrySource, RegularisationReason, RegularisationRequestRecord } from '@/types';
import { getDateISTFromTimestamp, getTodayDateIST } from '@/lib/timezone';
import { AI_HIGHLIGHT_INPUT_CLASS, OdometerScanData, UberSummaryScanData } from '@/lib/scan';
import { ScanButton } from '@/components/shared/ScanButton';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { AlertTriangle, CheckCircle2, Clock, Loader2 } from 'lucide-react';

interface RegulariseDayDialogProps {
  isOpen: boolean;
  onClose: () => void;
  driverId: string;
  prefillSession?: DutySession | null;
  defaultVehicleId?: string | null;
  onSubmitted?: () => void;
  /** Pre-select this past date when opening (e.g. tapped on the calendar) */
  initialDate?: string | null;
}

function getYesterdayIST(todayIST: string): string {
  const d = new Date(`${todayIST}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

function getPreviousMonthFirstDay(todayIST: string): string {
  const [y, m] = todayIST.slice(0, 7).split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 2, 1));
  return d.toISOString().slice(0, 10);
}

function getISTHHMM(isoStr: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(new Date(isoStr));
    const h = parts.find((p) => p.type === 'hour')?.value || '09';
    const m = parts.find((p) => p.type === 'minute')?.value || '00';
    return `${h}:${m}`;
  } catch {
    return '09:00';
  }
}

export const RegulariseDayDialog: React.FC<RegulariseDayDialogProps> = ({
  isOpen,
  onClose,
  driverId,
  prefillSession = null,
  defaultVehicleId = null,
  onSubmitted,
  initialDate = null,
}) => {
  const todayIST = getTodayDateIST();
  const yesterdayIST = useMemo(() => getYesterdayIST(todayIST), [todayIST]);
  const currentMonthStart = `${todayIST.slice(0, 7)}-01`;
  const prevMonthStart = useMemo(() => getPreviousMonthFirstDay(todayIST), [todayIST]);

  const [workDate, setWorkDate] = useState<string>(yesterdayIST);
  const [reason, setReason] = useState<RegularisationReason>('forgot_start');
  const [dutyType, setDutyType] = useState<'navy' | 'uber'>('navy');
  const [startTime, setStartTime] = useState<string>('08:00');
  const [endTime, setEndTime] = useState<string>('18:00');
  const [startOdometer, setStartOdometer] = useState<string>('');
  const [endOdometer, setEndOdometer] = useState<string>('');
  const [uberEarnings, setUberEarnings] = useState<string>('');
  const [cashCollected, setCashCollected] = useState<string>('0');
  const [fuelAmount, setFuelAmount] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [entrySource, setEntrySource] = useState<EntrySource>('manual');
  const [aiFields, setAiFields] = useState<Set<string>>(new Set());

  const [loading, setLoading] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string>('');
  const [successMsg, setSuccessMsg] = useState<string>('');

  const [requests, setRequests] = useState<RegularisationRequestRecord[]>([]);
  const [quota, setQuota] = useState<{ limit: number; used: number; remaining: number }>({
    limit: 5,
    used: 0,
    remaining: 5,
  });
  const [prevPayrollStatus, setPrevPayrollStatus] = useState<'OPEN' | 'APPROVED'>('OPEN');

  const activeMonth = useMemo(() => {
    return /^\d{4}-\d{2}/.test(workDate) ? workDate.slice(0, 7) : todayIST.slice(0, 7);
  }, [workDate, todayIST]);

  const minAllowedDate = useMemo(() => {
    return prevPayrollStatus === 'APPROVED' ? currentMonthStart : prevMonthStart;
  }, [prevPayrollStatus, currentMonthStart, prevMonthStart]);

  const loadRegData = async (monthStr: string) => {
    if (!driverId) return;
    setLoading(true);
    try {
      const res = await fetch(
        `/api/accounts/regularisations?driverId=${encodeURIComponent(
          driverId
        )}&month=${encodeURIComponent(monthStr)}`
      );
      const data = await res.json();
      if (res.ok) {
        setRequests(Array.isArray(data.requests) ? data.requests : []);
        if (data.quota) setQuota(data.quota);
        if (data.prev_month_payroll_status) {
          setPrevPayrollStatus(data.prev_month_payroll_status);
        }
      }
    } catch {
      // ignore offline
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    setError('');
    setSuccessMsg('');
    setAiFields(new Set());
    setEntrySource('manual');

    if (prefillSession) {
      const sDate = getDateISTFromTimestamp(prefillSession.start_time);
      setWorkDate(sDate < todayIST ? sDate : yesterdayIST);
      setReason('forgot_logout');
      setDutyType(prefillSession.duty_type === 'UBER' ? 'uber' : 'navy');
      setStartTime(getISTHHMM(prefillSession.start_time));
      setEndTime('22:00');
      setStartOdometer(
        prefillSession.odometer_start !== null && prefillSession.odometer_start !== undefined
          ? String(prefillSession.odometer_start)
          : ''
      );
      setEndOdometer('');
      setUberEarnings('');
      setCashCollected('0');
      setFuelAmount('');
      setNotes(`Forgot to close ${prefillSession.duty_type} shift from ${sDate}`);
    } else {
      setWorkDate(initialDate && initialDate < todayIST ? initialDate : yesterdayIST);
      setReason('forgot_start');
      setDutyType('navy');
      setStartTime('08:00');
      setEndTime('18:00');
      setStartOdometer('');
      setEndOdometer('');
      setUberEarnings('');
      setCashCollected('0');
      setFuelAmount('');
      setNotes('');
    }
  }, [isOpen, prefillSession, todayIST, yesterdayIST, initialDate]);

  useEffect(() => {
    if (!isOpen) return;
    loadRegData(activeMonth);
  }, [isOpen, activeMonth, driverId]);

  const handleOdoScanned = (data: OdometerScanData) => {
    if (data.reading !== null) {
      setEndOdometer(String(data.reading));
      setAiFields((prev) => new Set(prev).add('end_odometer'));
      setEntrySource('ai_scan');
    }
  };

  const handleUberScanned = (data: UberSummaryScanData) => {
    const filled = new Set(aiFields);
    if (data.earnings !== null) {
      setUberEarnings(String(data.earnings));
      filled.add('uber_earnings');
    }
    if (data.cash_collected !== null) {
      setCashCollected(String(data.cash_collected));
      filled.add('cash_collected');
    }
    setAiFields(filled);
    setEntrySource('ai_scan');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');

    const sOdo = parseFloat(startOdometer);
    const eOdo = parseFloat(endOdometer);
    if (!workDate || workDate >= todayIST) {
      setError('Regularisation can only be submitted for past dates (up to yesterday).');
      return;
    }
    if (workDate < minAllowedDate) {
      setError(`Only dates from ${minAllowedDate} onwards are open for regularisation.`);
      return;
    }
    if (isNaN(sOdo) || sOdo < 0 || isNaN(eOdo) || eOdo < sOdo) {
      setError('End odometer must be greater than or equal to start odometer.');
      return;
    }
    if (dutyType === 'uber') {
      const uEarn = parseFloat(uberEarnings);
      if (isNaN(uEarn) || uEarn < 0) {
        setError('Please enter Uber earnings (0 or more).');
        return;
      }
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/accounts/regularisations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          driver_id: driverId,
          vehicle_id: prefillSession?.vehicle_id || defaultVehicleId || null,
          existing_session_id: prefillSession?.id || null,
          work_date: workDate,
          reason,
          duty_type: dutyType,
          start_time: startTime,
          end_time: endTime,
          start_odometer: sOdo,
          end_odometer: eOdo,
          uber_earnings: dutyType === 'uber' ? parseFloat(uberEarnings || '0') : null,
          cash_collected: dutyType === 'uber' ? parseFloat(cashCollected || '0') : null,
          fuel_amount: fuelAmount ? parseFloat(fuelAmount) : null,
          notes: notes.trim() || null,
          entry_source: entrySource,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error || 'Could not submit regularisation request');
        return;
      }

      if (data.quota) setQuota(data.quota);
      setSuccessMsg('Regularisation request submitted. Pending admin approval.');
      await loadRegData(activeMonth);
      if (onSubmitted) onSubmitted();
    } catch (err: any) {
      setError(err?.message || 'Network error while submitting request');
    } finally {
      setSubmitting(false);
    }
  };

  const title = prefillSession ? "Close Yesterday's Shift" : 'Regularise a Day';

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={title} maxWidth="lg">
      <div className="space-y-4">
        {/* Quota Banner */}
        <div
          className={`p-3.5 rounded-xl border flex flex-wrap items-center justify-between gap-2 ${
            quota.remaining > 0
              ? 'bg-blue-50 border-blue-200 text-blue-950'
              : 'bg-rose-50 border-rose-300 text-rose-950'
          }`}
        >
          <div className="flex items-center gap-2.5">
            <Clock className="w-5 h-5 shrink-0" />
            <div>
              <p className="text-sm font-bold">
                Regularisations left this month: {quota.remaining} of {quota.limit}
              </p>
              <p className="text-xs opacity-80">
                Window: {minAllowedDate} to {yesterdayIST} (resets on the 1st; rejected requests still count).
              </p>
            </div>
          </div>
        </div>

        {/* Manual / AI Scan Toggle */}
        <ScanButton
          formType={dutyType === 'uber' ? 'uber_summary' : 'odometer'}
          onScanned={
            dutyType === 'uber'
              ? (d) => handleUberScanned(d as UberSummaryScanData)
              : (d) => handleOdoScanned(d as OdometerScanData)
          }
          primaryScanLabel={dutyType === 'uber' ? 'Scan Uber Summary' : 'Scan End Meter'}
          allowGallery={dutyType === 'uber'}
          secondaryScan={
            dutyType === 'uber'
              ? {
                  formType: 'odometer',
                  buttonLabel: 'Scan End Odometer',
                  onScanned: (d) => handleOdoScanned(d as OdometerScanData),
                }
              : undefined
          }
          hasScannedValues={aiFields.size > 0}
          resetKey={isOpen ? (prefillSession?.id || 'reg-open') : 'reg-closed'}
        />

        {error && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-700 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {successMsg && (
          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-800 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{successMsg}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Work Date</label>
              <input
                type="date"
                value={workDate}
                min={minAllowedDate}
                max={yesterdayIST}
                onChange={(e) => setWorkDate(e.target.value)}
                required
                className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm font-semibold text-slate-900"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Reason</label>
              <select
                value={reason}
                onChange={(e) => setReason(e.target.value as RegularisationReason)}
                className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm font-semibold text-slate-900 bg-white"
              >
                <option value="forgot_start">Forgot Start Duty</option>
                <option value="forgot_logout">Forgot Logout</option>
                <option value="app_problem">App / Network Problem</option>
                <option value="other">Other</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Duty Type</label>
              <div className="grid grid-cols-2 gap-1.5 h-11">
                <button
                  type="button"
                  onClick={() => setDutyType('navy')}
                  className={`rounded-xl border text-xs font-bold transition-all ${
                    dutyType === 'navy'
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-white text-slate-700 border-slate-300'
                  }`}
                >
                  Navy
                </button>
                <button
                  type="button"
                  onClick={() => setDutyType('uber')}
                  className={`rounded-xl border text-xs font-bold transition-all ${
                    dutyType === 'uber'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-300'
                  }`}
                >
                  Uber
                </button>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Start Time</label>
              <input
                type="time"
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
                required
                className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm font-mono font-semibold text-slate-900"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">End Time</label>
              <input
                type="time"
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
                required
                className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm font-mono font-semibold text-slate-900"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Start Odometer</label>
              <input
                type="number"
                inputMode="decimal"
                step="0.1"
                value={startOdometer}
                onChange={(e) => setStartOdometer(e.target.value)}
                placeholder="e.g. 21450"
                required
                className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm font-mono font-semibold text-slate-900"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">End Odometer</label>
              <input
                type="number"
                inputMode="decimal"
                step="0.1"
                value={endOdometer}
                onChange={(e) => setEndOdometer(e.target.value)}
                placeholder="e.g. 21610"
                required
                className={`w-full h-11 px-3 rounded-xl border text-sm font-mono font-semibold text-slate-900 ${
                  aiFields.has('end_odometer') ? AI_HIGHLIGHT_INPUT_CLASS : 'border-slate-300'
                }`}
              />
            </div>
          </div>

          {dutyType === 'uber' && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3 rounded-xl bg-slate-50 border border-slate-200">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Uber Earnings (₹)
                </label>
                <input
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  min="0"
                  value={uberEarnings}
                  onChange={(e) => setUberEarnings(e.target.value)}
                  placeholder="e.g. 2450"
                  required
                  className={`w-full h-11 px-3 rounded-xl border text-sm font-mono font-semibold text-slate-900 ${
                    aiFields.has('uber_earnings') ? AI_HIGHLIGHT_INPUT_CLASS : 'border-slate-300'
                  }`}
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Cash Collected (₹)
                </label>
                <input
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  min="0"
                  value={cashCollected}
                  onChange={(e) => setCashCollected(e.target.value)}
                  className={`w-full h-11 px-3 rounded-xl border text-sm font-mono font-semibold text-slate-900 ${
                    aiFields.has('cash_collected') ? AI_HIGHLIGHT_INPUT_CLASS : 'border-slate-300'
                  }`}
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Fuel Amount (₹, optional)
                </label>
                <input
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  min="0"
                  value={fuelAmount}
                  onChange={(e) => setFuelAmount(e.target.value)}
                  placeholder="0"
                  className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm font-mono font-semibold text-slate-900"
                />
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Notes (optional)</label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Explain what happened"
              className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm text-slate-900"
            />
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" onClick={onClose}>
              Close
            </Button>
            <Button type="submit" disabled={submitting || quota.remaining <= 0}>
              {submitting ? (
                <>
                  <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> Sending...
                </>
              ) : (
                'Send Request for Approval'
              )}
            </Button>
          </div>
        </form>

        {/* Recent Regularisation Requests */}
        <div className="border-t border-slate-200 pt-3">
          <div className="flex items-center justify-between mb-2">
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Your Regularisation Requests
            </h4>
            {loading && <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-400" />}
          </div>
          {requests.length === 0 ? (
            <p className="text-xs text-slate-500 py-2">No regularisation requests yet.</p>
          ) : (
            <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
              {requests.map((r) => (
                <div
                  key={r.id}
                  className="p-2.5 rounded-xl border border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-bold text-slate-900">{r.work_date}</span>
                      <Badge size="sm" variant="info">
                        {r.duty_type.toUpperCase()}
                      </Badge>
                      <Badge
                        size="sm"
                        variant={
                          r.status === 'approved'
                            ? 'success'
                            : r.status === 'rejected'
                            ? 'danger'
                            : 'warning'
                        }
                      >
                        {r.status.toUpperCase()}
                      </Badge>
                      <span className="text-slate-500 font-mono">
                        {String(r.start_time).slice(0, 5)}–{String(r.end_time).slice(0, 5)} ({r.start_odometer}→{r.end_odometer} km)
                      </span>
                    </div>
                    {r.admin_note && (
                      <p className="text-[11px] text-slate-500 italic mt-0.5">Admin: {r.admin_note}</p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
};
