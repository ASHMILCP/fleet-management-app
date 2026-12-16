'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { LeaveRequestRecord } from '@/types';
import { enumerateDatesInclusive, getTodayDateIST } from '@/lib/timezone';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { useDriverLang } from '@/lib/i18n/driver';
import { AlertTriangle, CalendarOff, CheckCircle2, Loader2, XCircle } from 'lucide-react';

interface ApplyLeaveDialogProps {
  isOpen: boolean;
  onClose: () => void;
  driverId: string;
  onSubmitted?: () => void;
  /** Pre-select this date when opening (e.g. tapped on the calendar) */
  initialDate?: string | null;
}

export const ApplyLeaveDialog: React.FC<ApplyLeaveDialogProps> = ({
  isOpen,
  onClose,
  driverId,
  onSubmitted,
  initialDate = null,
}) => {
  const { lang } = useDriverLang();
  const L = (en: string, ml: string) => (lang === 'ml' ? ml : en);
  const todayIST = getTodayDateIST();
  const [fromDate, setFromDate] = useState<string>(todayIST);
  const [toDate, setToDate] = useState<string>(todayIST);
  const [reason, setReason] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [error, setError] = useState<string>('');
  const [successMsg, setSuccessMsg] = useState<string>('');

  const [requests, setRequests] = useState<LeaveRequestRecord[]>([]);
  const [quota, setQuota] = useState<{
    allowed: number;
    used_paid: number;
    used_lop: number;
    remaining_paid: number;
  }>({ allowed: 3, used_paid: 0, used_lop: 0, remaining_paid: 3 });

  const activeMonth = useMemo(() => {
    return /^\d{4}-\d{2}/.test(fromDate) ? fromDate.slice(0, 7) : todayIST.slice(0, 7);
  }, [fromDate, todayIST]);

  const loadLeaveData = async (targetMonth: string) => {
    if (!driverId) return;
    setLoading(true);
    try {
      const res = await fetch(
        `/api/accounts/leave-requests?driverId=${encodeURIComponent(driverId)}&month=${encodeURIComponent(
          targetMonth
        )}`
      );
      const data = await res.json();
      if (res.ok) {
        setRequests(Array.isArray(data.requests) ? data.requests : []);
        if (data.quota) setQuota(data.quota);
      }
    } catch {
      // ignore offline
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen && initialDate) {
      setFromDate(initialDate);
      setToDate(initialDate);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, initialDate]);

  useEffect(() => {
    if (!isOpen) return;
    setError('');
    setSuccessMsg('');
    loadLeaveData(activeMonth);
  }, [isOpen, activeMonth, driverId]);

  const selectedDaysCount = useMemo(() => {
    const dates = enumerateDatesInclusive(fromDate, toDate || fromDate);
    return dates.length;
  }, [fromDate, toDate]);

  // Compute accurate paid vs LOP split even if the leave range crosses a month boundary
  const [planLopPerDay, setPlanLopPerDay] = useState<number>(500);
  useEffect(() => {
    if (!isOpen || !driverId) return;
    fetch(`/api/accounts/pay-summary?driverId=${encodeURIComponent(driverId)}&month=${activeMonth}&view=driver_mtd`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (j?.totals?.lop_per_day !== undefined) {
          setPlanLopPerDay(Number(j.totals.lop_per_day));
        }
      })
      .catch(() => null);
  }, [isOpen, driverId, activeMonth]);

  const projectedLopDays = useMemo(() => {
    const dates = enumerateDatesInclusive(fromDate, toDate || fromDate);
    if (dates.length === 0) return 0;
    const datesInStartMonth = dates.filter((d) => d.slice(0, 7) === activeMonth).length;
    const lopStartMonth = Math.max(0, datesInStartMonth - quota.remaining_paid);
    const datesInNextMonths = dates.length - datesInStartMonth;
    const lopNextMonths = Math.max(0, datesInNextMonths - (quota.allowed || 3));
    return lopStartMonth + lopNextMonths;
  }, [fromDate, toDate, activeMonth, quota.remaining_paid, quota.allowed]);

  const willTriggerLop = projectedLopDays > 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');

    if (!fromDate) {
      setError('Please pick a start date.');
      return;
    }
    const effectiveTo = toDate && toDate >= fromDate ? toDate : fromDate;
    if (!reason.trim() || reason.trim().length < 2) {
      setError('Please enter a brief reason for leave.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/accounts/leave-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          driver_id: driverId,
          from_date: fromDate,
          to_date: effectiveTo,
          reason: reason.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error || 'Failed to submit leave request');
        return;
      }

      setReason('');
      setSuccessMsg(
        data.will_be_lop
          ? `Leave request submitted (${data.lop_days} LOP day${data.lop_days > 1 ? 's' : ''}). Pending admin approval.`
          : 'Leave request submitted cleanly. Pending admin approval.'
      );
      await loadLeaveData(activeMonth);
      if (onSubmitted) onSubmitted();
    } catch (err: any) {
      setError(err?.message || 'Network error while submitting leave request');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancel = async (id: string) => {
    setCancellingId(id);
    setError('');
    try {
      const res = await fetch('/api/accounts/leave-requests', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, action: 'cancel' }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error || 'Could not cancel request');
        return;
      }
      await loadLeaveData(activeMonth);
      if (onSubmitted) onSubmitted();
    } catch (err: any) {
      setError(err?.message || 'Could not cancel request');
    } finally {
      setCancellingId(null);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={L('Apply Leave', 'ലീവ് അപേക്ഷിക്കുക')} maxWidth="md">
      <div className="space-y-4">
        {/* Paid Leave Balance Banner */}
        <div
          className={`p-3.5 rounded-xl border flex items-center justify-between gap-3 ${
            quota.remaining_paid > 0
              ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
              : 'bg-amber-50 border-amber-300 text-amber-950'
          }`}
        >
          <div className="flex items-center gap-2.5">
            <CalendarOff className="w-5 h-5 shrink-0" />
            <div>
              <p className="text-sm font-bold">
                {L(
                  `Paid leave left this month: ${quota.remaining_paid} of ${quota.allowed}`,
                  `ഈ മാസം ബാക്കിയുള്ള ശമ്പള ലീവ്: ${quota.allowed}-ൽ ${quota.remaining_paid}`
                )}
              </p>
              <p className="text-xs opacity-80">
                {L(
                  'Unused paid leave does not carry over. Further leave days are marked as LOP.',
                  'ബാക്കിയുള്ള ലീവ് അടുത്ത മാസത്തേക്ക് കയറില്ല. അധിക ലീവ് LOP ആയി കണക്കാക്കും.'
                )}
              </p>
            </div>
          </div>
        </div>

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
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">{L('From Date', 'ആരംഭ തീയതി')}</label>
              <input
                type="date"
                value={fromDate}
                onChange={(e) => {
                  const val = e.target.value;
                  setFromDate(val);
                  if (!toDate || toDate < val) setToDate(val);
                }}
                required
                className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">{L('To Date', 'അവസാന തീയതി')}</label>
              <input
                type="date"
                value={toDate}
                min={fromDate}
                onChange={(e) => setToDate(e.target.value)}
                required
                className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </div>

          {selectedDaysCount > 0 && (
            <div className="text-xs font-semibold text-slate-600 flex items-center justify-between bg-slate-50 px-3 py-2 rounded-lg border border-slate-200">
              <span>Selected duration</span>
              <span className="font-bold text-slate-900">
                {selectedDaysCount} day{selectedDaysCount > 1 ? 's' : ''}
              </span>
            </div>
          )}

          {willTriggerLop && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-300 text-rose-900 text-xs font-bold flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <div>
                <p>This will be LOP</p>
                <p className="font-normal text-rose-800 mt-0.5">
                  You have {quota.remaining_paid} paid leave day(s) left in {activeMonth}.{' '}
                  {projectedLopDays} day(s) of this request will be Loss of Pay (₹{planLopPerDay.toLocaleString('en-IN')}/day deduction &amp; monthly attendance bonus forfeited).
                </p>
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">{L('Reason', 'കാരണം')}</label>
            <textarea
              rows={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g., Family function / personal work / fever"
              required
              className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" onClick={onClose}>
              {L('Close', 'അടയ്ക്കുക')}
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? (
                <>
                  <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> {L('Submitting...', 'സമർപ്പിക്കുന്നു...')}
                </>
              ) : (
                L('Submit Leave Request', 'ലീവ് അപേക്ഷ സമർപ്പിക്കുക')
              )}
            </Button>
          </div>
        </form>

        {/* Recent Requests */}
        <div className="border-t border-slate-200 pt-3">
          <div className="flex items-center justify-between mb-2">
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Your Leave Requests
            </h4>
            {loading && <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-400" />}
          </div>
          {requests.length === 0 ? (
            <p className="text-xs text-slate-500 py-2">No leave requests yet.</p>
          ) : (
            <div className="space-y-2 max-h-52 overflow-y-auto pr-1">
              {requests.map((req) => (
                <div
                  key={req.id}
                  className="p-2.5 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-bold text-slate-900">
                        {req.from_date === req.to_date ? req.from_date : `${req.from_date} → ${req.to_date}`}
                      </span>
                      <span className="text-slate-500">({req.days}d)</span>
                      <Badge
                        size="sm"
                        variant={
                          req.status === 'approved'
                            ? 'success'
                            : req.status === 'rejected'
                            ? 'danger'
                            : req.status === 'cancelled'
                            ? 'neutral'
                            : 'warning'
                        }
                      >
                        {req.status.toUpperCase()}
                      </Badge>
                      <Badge
                        size="sm"
                        variant={
                          req.lop_days && req.paid_days && req.lop_days > 0 && req.paid_days > 0
                            ? 'warning'
                            : req.leave_type === 'lop'
                            ? 'danger'
                            : 'info'
                        }
                      >
                        {req.lop_days && req.paid_days && req.lop_days > 0 && req.paid_days > 0
                          ? `Paid (${req.paid_days}d) + LOP (${req.lop_days}d)`
                          : req.leave_type === 'lop'
                          ? 'LOP'
                          : 'Paid'}
                      </Badge>
                    </div>
                    <p className="text-slate-600 truncate mt-0.5">{req.reason}</p>
                    {req.admin_note && (
                      <p className="text-[11px] text-slate-500 italic mt-0.5">Admin: {req.admin_note}</p>
                    )}
                  </div>
                  {req.status === 'pending' && (
                    <button
                      type="button"
                      disabled={cancellingId === req.id}
                      onClick={() => handleCancel(req.id)}
                      className="shrink-0 px-2.5 py-1.5 rounded-lg border border-rose-200 bg-white hover:bg-rose-50 text-rose-700 font-bold text-[11px] flex items-center gap-1"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      {cancellingId === req.id ? 'Cancelling...' : 'Cancel'}
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
};
