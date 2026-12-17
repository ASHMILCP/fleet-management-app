'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { LeaveRequestRecord, RegularisationRequestRecord } from '@/types';
import { formatCurrencyINR } from '@/lib/timezone';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { ReimbursementRequests } from '@/components/admin/ReimbursementRequests';
import {
  AlertTriangle,
  CalendarOff,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Loader2,
  RefreshCw,
  XCircle,
} from 'lucide-react';

export default function AdminRequestsPage() {
  const [activeTab, setActiveTab] = useState<'leave' | 'regularisation' | 'reimbursement'>('leave');
  const [reimbCounts, setReimbCounts] = useState<{ pending: number; total: number }>({ pending: 0, total: 0 });
  const handleReimbCount = useCallback((pending: number, total: number) => setReimbCounts({ pending, total }), []);
  useEffect(() => {
    // Show the waiting reimbursements count on the tab before it is opened
    fetch('/api/accounts/pending-counts')
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (j && typeof j.reimbursement_pending === 'number')
          setReimbCounts((c) => ({ ...c, pending: c.total ? c.pending : j.reimbursement_pending }));
      })
      .catch(() => {});
  }, []);
  const [leaveRequests, setLeaveRequests] = useState<LeaveRequestRecord[]>([]);
  const [regRequests, setRegRequests] = useState<RegularisationRequestRecord[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string>('');
  const [successMsg, setSuccessMsg] = useState<string>('');
  const [adminNotes, setAdminNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [leaveRes, regRes] = await Promise.all([
        fetch('/api/accounts/leave-requests'),
        fetch('/api/accounts/regularisations'),
      ]);
      const leaveJson = await leaveRes.json();
      const regJson = await regRes.json();
      if (leaveRes.ok) {
        setLeaveRequests(Array.isArray(leaveJson.requests) ? leaveJson.requests : []);
      }
      if (regRes.ok) {
        setRegRequests(Array.isArray(regJson.requests) ? regJson.requests : []);
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to load requests');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleLeaveAction = async (id: string, action: 'approve' | 'reject') => {
    setBusyId(id);
    setError('');
    setSuccessMsg('');
    try {
      const res = await fetch('/api/accounts/leave-requests', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id,
          action,
          admin_note: adminNotes[id] || null,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || `Failed to ${action}`);
      setSuccessMsg(
        action === 'approve'
          ? `Approved leave request (${json.paid_days || 0} Paid, ${json.lop_days || 0} LOP).`
          : 'Rejected leave request.'
      );
      await loadAll();
      window.dispatchEvent(new Event('fleetpro-pending-updated'));
    } catch (err: any) {
      setError(err?.message || 'Could not update leave request');
    } finally {
      setBusyId(null);
    }
  };

  const handleRegAction = async (id: string, action: 'approve' | 'reject') => {
    setBusyId(id);
    setError('');
    setSuccessMsg('');
    try {
      const res = await fetch('/api/accounts/regularisations', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id,
          action,
          admin_note: adminNotes[id] || null,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || `Failed to ${action}`);
      setSuccessMsg(
        action === 'approve'
          ? 'Approved regularisation and created linked duty session, odometer & earnings entries.'
          : 'Rejected regularisation request.'
      );
      await loadAll();
      window.dispatchEvent(new Event('fleetpro-pending-updated'));
    } catch (err: any) {
      setError(err?.message || 'Could not update regularisation request');
    } finally {
      setBusyId(null);
    }
  };

  const pendingLeaves = leaveRequests.filter((r) => r.status === 'pending').length;
  const pendingRegs = regRequests.filter((r) => r.status === 'pending').length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-blue-700 mb-1">
            <ClipboardCheck className="w-4 h-4" />
            <span>Approvals Queue</span>
          </div>
          <h1 className="text-2xl sm:text-[26px] font-extrabold text-fp-text tracking-tight flex items-center gap-2">
            Leave &amp; Regularisation Requests
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Review driver leave applications and missed shift regularisations (pending shown first).
          </p>
        </div>

        <Button
          variant="outline"
          onClick={loadAll}
          disabled={loading}
          leftIcon={<RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />}
        >
          Refresh
        </Button>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {successMsg && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* Two Tabs: Leave & Regularisation */}
      <div className="flex items-center gap-2 bg-white p-1.5 rounded-2xl border border-slate-200 w-fit">
        <button
          type="button"
          onClick={() => setActiveTab('leave')}
          className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-all ${
            activeTab === 'leave' ? 'bg-slate-900 text-white shadow-xs' : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <CalendarOff className="w-4 h-4" />
          <span>Leave ({leaveRequests.length})</span>
          {pendingLeaves > 0 && (
            <span className="px-1.5 py-0.5 rounded-full bg-amber-400 text-slate-950 text-[10px] font-black">
              {pendingLeaves}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('regularisation')}
          className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-all ${
            activeTab === 'regularisation'
              ? 'bg-slate-900 text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <Clock className="w-4 h-4" />
          <span>Regularisation ({regRequests.length})</span>
          {pendingRegs > 0 && (
            <span className="px-1.5 py-0.5 rounded-full bg-amber-400 text-slate-950 text-[10px] font-black">
              {pendingRegs}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('reimbursement')}
          className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-all ${
            activeTab === 'reimbursement' ? 'bg-slate-900 text-white shadow-xs' : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <span>₹</span>
          <span>Reimbursements ({reimbCounts.total})</span>
          {reimbCounts.pending > 0 && (
            <span className="px-1.5 py-0.5 rounded-full bg-amber-400 text-slate-950 text-[10px] font-black">
              {reimbCounts.pending}
            </span>
          )}
        </button>
      </div>

      {loading ? (
        <Card className="p-8 text-center">
          <Loader2 className="w-6 h-6 animate-spin mx-auto text-blue-600 mb-2" />
          <p className="text-sm text-slate-500">Loading requests...</p>
        </Card>
      ) : activeTab === 'reimbursement' ? (
        <ReimbursementRequests onCount={handleReimbCount} />
      ) : activeTab === 'leave' ? (
        leaveRequests.length === 0 ? (
          <Card className="p-8 text-center text-sm text-slate-500">No leave requests found.</Card>
        ) : (
          <div className="space-y-3">
            {leaveRequests.map((req) => (
              <Card key={req.id} className="p-4 sm:p-5">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-black text-slate-900">
                        {req.driver?.full_name || 'Driver'}
                      </span>
                      {req.driver?.username && (
                        <span className="text-xs font-mono text-slate-500">@{req.driver.username}</span>
                      )}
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
                      <Badge size="sm" variant={req.leave_type === 'lop' ? 'danger' : 'info'}>
                        {req.leave_type === 'lop' ? 'LOP' : 'Paid'}
                      </Badge>
                      {(req.lop_days || 0) > 0 && (req.paid_days || 0) > 0 && (
                        <span className="text-[11px] font-bold text-rose-700">
                          Split: {req.paid_days} Paid + {req.lop_days} LOP
                        </span>
                      )}
                    </div>

                    <p className="text-xs font-bold text-slate-800">
                      Dates:{' '}
                      <span className="font-mono">
                        {req.from_date === req.to_date ? req.from_date : `${req.from_date} → ${req.to_date}`}
                      </span>{' '}
                      ({req.days} day{req.days > 1 ? 's' : ''})
                    </p>
                    <p className="text-xs text-slate-600">Reason: {req.reason}</p>
                    {req.admin_note && (
                      <p className="text-xs italic text-slate-500">Admin Note: {req.admin_note}</p>
                    )}
                  </div>

                  {req.status === 'pending' && (
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                      <input
                        type="text"
                        placeholder="Optional admin note..."
                        value={adminNotes[req.id] || ''}
                        onChange={(e) =>
                          setAdminNotes((prev) => ({ ...prev, [req.id]: e.target.value }))
                        }
                        className="h-10 px-3 rounded-xl border border-slate-300 text-xs text-slate-900 min-w-[200px]"
                      />
                      <Button
                        size="sm"
                        disabled={busyId === req.id}
                        onClick={() => handleLeaveAction(req.id, 'approve')}
                        className="bg-emerald-600 hover:bg-emerald-700 text-white"
                        leftIcon={<CheckCircle2 className="w-4 h-4" />}
                      >
                        Approve
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busyId === req.id}
                        onClick={() => handleLeaveAction(req.id, 'reject')}
                        className="text-rose-700 border-rose-200 hover:bg-rose-50"
                        leftIcon={<XCircle className="w-4 h-4" />}
                      >
                        Reject
                      </Button>
                    </div>
                  )}
                </div>
              </Card>
            ))}
          </div>
        )
      ) : regRequests.length === 0 ? (
        <Card className="p-8 text-center text-sm text-slate-500">No regularisation requests found.</Card>
      ) : (
        <div className="space-y-3">
          {regRequests.map((r) => (
            <Card key={r.id} className="p-4 sm:p-5">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-black text-slate-900">
                      {r.driver?.full_name || 'Driver'}
                    </span>
                    {r.driver?.username && (
                      <span className="text-xs font-mono text-slate-500">@{r.driver.username}</span>
                    )}
                    <Badge size="sm" variant={r.duty_type === 'navy' ? 'info' : 'purple'}>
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
                    {r.entry_source === 'ai_scan' && (
                      <Badge size="sm" variant="warning">AI Scan</Badge>
                    )}
                  </div>

                  <div className="text-xs text-slate-800 flex flex-wrap gap-x-4 gap-y-1">
                    <span>
                      <strong>Date:</strong> <span className="font-mono">{r.work_date}</span>
                    </span>
                    <span>
                      <strong>Reason:</strong> {r.reason.replace('_', ' ')}
                    </span>
                    <span>
                      <strong>Time:</strong>{' '}
                      <span className="font-mono">
                        {String(r.start_time).slice(0, 5)} – {String(r.end_time).slice(0, 5)}
                      </span>
                    </span>
                    <span>
                      <strong>Odometer:</strong>{' '}
                      <span className="font-mono">
                        {r.start_odometer} → {r.end_odometer} km (
                        {Math.max(0, Number(r.end_odometer) - Number(r.start_odometer)).toFixed(1)} km)
                      </span>
                    </span>
                    {r.duty_type === 'uber' && (
                      <span>
                        <strong>Uber:</strong>{' '}
                        <span className="font-mono font-bold text-emerald-700">
                          {formatCurrencyINR(Number(r.uber_earnings || 0))}
                        </span>
                        {Number(r.cash_collected || 0) > 0 && (
                          <> (Cash {formatCurrencyINR(Number(r.cash_collected))})</>
                        )}
                      </span>
                    )}
                    {Number(r.fuel_amount || 0) > 0 && (
                      <span>
                        <strong>Fuel:</strong>{' '}
                        <span className="font-mono">{formatCurrencyINR(Number(r.fuel_amount))}</span>
                      </span>
                    )}
                  </div>

                  {r.notes && <p className="text-xs text-slate-600">Notes: {r.notes}</p>}
                  {r.admin_note && (
                    <p className="text-xs italic text-slate-500">Admin Note: {r.admin_note}</p>
                  )}
                </div>

                {r.status === 'pending' && (
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                    <input
                      type="text"
                      placeholder="Optional admin note..."
                      value={adminNotes[r.id] || ''}
                      onChange={(e) =>
                        setAdminNotes((prev) => ({ ...prev, [r.id]: e.target.value }))
                      }
                      className="h-10 px-3 rounded-xl border border-slate-300 text-xs text-slate-900 min-w-[200px]"
                    />
                    <Button
                      size="sm"
                      disabled={busyId === r.id}
                      onClick={() => handleRegAction(r.id, 'approve')}
                      className="bg-emerald-600 hover:bg-emerald-700 text-white"
                      leftIcon={<CheckCircle2 className="w-4 h-4" />}
                    >
                      Approve
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busyId === r.id}
                      onClick={() => handleRegAction(r.id, 'reject')}
                      className="text-rose-700 border-rose-200 hover:bg-rose-50"
                      leftIcon={<XCircle className="w-4 h-4" />}
                    >
                      Reject
                    </Button>
                  </div>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
