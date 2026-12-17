'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { DriverExpense } from '@/types';
import { FleetStore } from '@/lib/store';
import { formatCurrencyINR, formatDateIST } from '@/lib/timezone';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Loader2 } from 'lucide-react';

const TYPE_LABEL: Record<string, string> = {
  TOLL: 'Toll',
  PARKING: 'Parking',
  CAR_WASH: 'Car wash',
  SMALL_REPAIR: 'Small repair',
  OTHER: 'Other',
};

/** Driver reimbursement requests (toll, parking, wash, small repairs). Approved ones are paid with that month's salary. */
export const ReimbursementRequests: React.FC<{ onChanged?: () => void; onCount?: (pending: number, total: number) => void }> = ({
  onChanged,
  onCount,
}) => {
  const [items, setItems] = useState<DriverExpense[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      await FleetStore.syncWithSupabase();
      const all = await FleetStore.fetchDriverExpensesAsync();
      const sorted = [...all].sort((a, b) => {
        if (a.status === 'PENDING' && b.status !== 'PENDING') return -1;
        if (a.status !== 'PENDING' && b.status === 'PENDING') return 1;
        return a.expense_date < b.expense_date ? 1 : -1;
      });
      setItems(sorted);
      onCount?.(sorted.filter((e) => e.status === 'PENDING').length, sorted.length);
    } finally {
      setLoading(false);
    }
  }, [onCount]);

  useEffect(() => {
    load();
  }, [load]);

  const drivers = new Map(FleetStore.getDrivers().map((d) => [d.id, d]));

  const review = async (e: DriverExpense, decision: 'APPROVED' | 'REJECTED') => {
    setErr(null);
    setMsg(null);
    const reason = (reasons[e.id] || '').trim();
    if (decision === 'REJECTED' && reason.length < 2) {
      setErr('Write a short reason before rejecting, so the driver knows why.');
      return;
    }
    setBusyId(e.id);
    try {
      const me = FleetStore.getCurrentUser();
      await FleetStore.reviewDriverExpenseAsync(e.id, decision, { id: me?.id || 'admin', name: me?.full_name || 'Admin' }, reason || undefined);
      setMsg(
        decision === 'APPROVED'
          ? `Approved ${formatCurrencyINR(e.amount)}. It will be paid with ${e.expense_date.slice(0, 7)} salary.`
          : 'Rejected.'
      );
      window.dispatchEvent(new Event('fleetpro-pending-updated'));
      onChanged?.();
      await load();
    } catch (ex: any) {
      setErr(ex?.message || 'Could not save');
    } finally {
      setBusyId(null);
    }
  };

  if (loading) {
    return (
      <Card className="p-8 text-center">
        <Loader2 className="w-6 h-6 animate-spin mx-auto text-blue-600 mb-2" />
        <p className="text-sm text-slate-500">Loading reimbursement requests...</p>
      </Card>
    );
  }

  return (
    <div className="space-y-3">
      {msg && <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm font-semibold">{msg}</div>}
      {err && <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-sm font-semibold">{err}</div>}
      {items.length === 0 ? (
        <Card className="p-8 text-center text-sm text-slate-500">No reimbursement requests yet.</Card>
      ) : (
        items.map((e) => {
          const drv = drivers.get(e.driver_id);
          const pending = e.status === 'PENDING';
          return (
            <Card key={e.id} className="p-4 sm:p-5">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-black text-slate-900">{drv?.full_name || 'Driver'}</span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                        pending
                          ? 'bg-amber-100 text-amber-800'
                          : e.status === 'APPROVED'
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-rose-100 text-rose-800'
                      }`}
                    >
                      {pending ? 'Waiting' : e.status === 'APPROVED' ? 'Approved' : 'Rejected'}
                    </span>
                  </div>
                  <div className="text-lg font-extrabold text-slate-900">
                    {formatCurrencyINR(e.amount)} · {TYPE_LABEL[e.expense_type] || e.expense_type}
                  </div>
                  <div className="text-xs text-slate-500">
                    {formatDateIST(e.expense_date)}
                    {e.bill_number ? ` · Bill ${e.bill_number}` : ''}
                    {e.note ? ` · ${e.note}` : ''}
                  </div>
                  {!pending && e.status === 'APPROVED' && (
                    <div className="text-xs font-semibold text-emerald-700">Paid with {e.expense_date.slice(0, 7)} salary</div>
                  )}
                  {e.status === 'REJECTED' && e.rejection_reason && (
                    <div className="text-xs font-semibold text-rose-700">Reason: {e.rejection_reason}</div>
                  )}
                </div>
                {pending && (
                  <div className="flex flex-col sm:flex-row gap-2 lg:w-[420px]">
                    <input
                      type="text"
                      value={reasons[e.id] || ''}
                      onChange={(ev) => setReasons((r) => ({ ...r, [e.id]: ev.target.value }))}
                      placeholder="Reason (needed to reject)"
                      className="flex-1 h-10 px-3 rounded-xl border border-slate-300 text-sm"
                    />
                    <Button type="button" variant="primary" size="sm" disabled={busyId === e.id} onClick={() => review(e, 'APPROVED')}>
                      Approve
                    </Button>
                    <Button type="button" variant="outline" size="sm" disabled={busyId === e.id} onClick={() => review(e, 'REJECTED')}>
                      Reject
                    </Button>
                  </div>
                )}
              </div>
            </Card>
          );
        })
      )}
    </div>
  );
};
