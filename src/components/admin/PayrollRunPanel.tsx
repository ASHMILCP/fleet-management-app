'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { formatCurrencyINR, getTodayDateIST } from '@/lib/timezone';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import {
  AlertTriangle,
  CheckCircle2,
  Edit2,
  FileDown,
  IndianRupee,
  Lock,
  Play,
  Plus,
  Trash2,
} from 'lucide-react';

interface PayrollLine {
  id: string;
  payroll_run_id: string;
  type: 'earning' | 'deduction';
  category_key?: string | null;
  label: string;
  quantity: number;
  rate: number;
  amount: number;
  note?: string | null;
  edit_reason?: string | null;
}

interface PayrollRunRecord {
  id: string;
  driver_id: string;
  month: string;
  days_worked: number;
  leave_days: number;
  paid_leave_days: number;
  lop_days: number;
  salary: number;
  incentives: number;
  bonus: number;
  reimbursements: number;
  deductions: number;
  net: number;
  paid_amount: number;
  status: 'draft' | 'approved' | 'paid';
  payment_history?: Array<{
    date: string;
    amount: number;
    method: string;
    reference_no?: string | null;
  }>;
  approved_at?: string | null;
  paid_at?: string | null;
  lines: PayrollLine[];
}

interface MoneyAccountOption {
  id: string;
  name: string;
  type: string;
}

interface PayrollRunPanelProps {
  driverId: string;
  driverName: string;
  month: string;
  openAdvanceBalance: number;
  moneyAccounts: MoneyAccountOption[];
  onPayrollChanged?: () => void;
}

export const PayrollRunPanel: React.FC<PayrollRunPanelProps> = ({
  driverId,
  driverName,
  month,
  openAdvanceBalance,
  moneyAccounts,
  onPayrollChanged,
}) => {
  const todayIST = getTodayDateIST();
  const [run, setRun] = useState<PayrollRunRecord | null>(null);
  const [tableMissing, setTableMissing] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(false);
  const [busy, setBusy] = useState<boolean>(false);
  const [error, setError] = useState<string>('');
  const [successMsg, setSuccessMsg] = useState<string>('');

  // Run Payroll pre-options
  const [advRecoveryInput, setAdvRecoveryInput] = useState<string>('0');
  const [unsettledDriverCash, setUnsettledDriverCash] = useState<number>(0);
  const [includeDriverCash, setIncludeDriverCash] = useState<boolean>(true);

  // Edit Line Modal
  const [editingLine, setEditingLine] = useState<PayrollLine | null>(null);
  const [editAmount, setEditAmount] = useState<string>('');
  const [editReason, setEditReason] = useState<string>('');

  // Add Custom Line Modal
  const [isAddLineOpen, setIsAddLineOpen] = useState<boolean>(false);
  const [newLineType, setNewLineType] = useState<'earning' | 'deduction'>('deduction');
  const [newLineLabel, setNewLineLabel] = useState<string>('');
  const [newLineAmount, setNewLineAmount] = useState<string>('');
  const [newLineReason, setNewLineReason] = useState<string>('');

  // Mark Paid Modal
  const [isPayModalOpen, setIsPayModalOpen] = useState<boolean>(false);
  const [payAmount, setPayAmount] = useState<string>('');
  const [payMethod, setPayMethod] = useState<string>('Bank Transfer');
  const [payRef, setPayRef] = useState<string>('');
  const [payDate, setPayDate] = useState<string>(todayIST);
  const [payAccountId, setPayAccountId] = useState<string>('');

  const loadRun = useCallback(async () => {
    if (!driverId || !month) return;
    setLoading(true);
    setError('');
    try {
      const res = await fetch(
        `/api/accounts/payroll-runs?driverId=${encodeURIComponent(driverId)}&month=${encodeURIComponent(month)}`
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Failed to load payroll run');
      setTableMissing(Boolean(json.tableMissing));
      if (typeof json.unsettled_driver_cash === 'number') {
        setUnsettledDriverCash(json.unsettled_driver_cash);
      }
      const found = Array.isArray(json.runs) ? json.runs[0] || null : null;
      setRun(found);
    } catch (err: any) {
      setError(err?.message || 'Could not load payroll run');
    } finally {
      setLoading(false);
    }
  }, [driverId, month]);

  useEffect(() => {
    loadRun();
  }, [loadRun]);

  useEffect(() => {
    if (moneyAccounts.length > 0 && !payAccountId) {
      const bank = moneyAccounts.find((a) => a.type === 'bank') || moneyAccounts[0];
      if (bank) setPayAccountId(bank.id);
    }
  }, [moneyAccounts, payAccountId]);

  const handleRunPayroll = async () => {
    setBusy(true);
    setError('');
    setSuccessMsg('');
    try {
      const res = await fetch('/api/accounts/payroll-runs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          driver_id: driverId,
          month,
          advance_recovery: Number(advRecoveryInput || 0),
          include_driver_cash: includeDriverCash,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Could not run payroll');
      setRun({ ...json.run, lines: json.lines || [] });
      setSuccessMsg(`Generated draft payroll for ${driverName} (${month}). Review & edit lines before Approve.`);
      if (onPayrollChanged) onPayrollChanged();
    } catch (err: any) {
      setError(err?.message || 'Run payroll failed');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveLineEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!run || !editingLine) return;
    setBusy(true);
    setError('');
    setSuccessMsg('');
    try {
      const res = await fetch('/api/accounts/payroll-runs', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          run_id: run.id,
          action: 'edit_line',
          line_id: editingLine.id,
          amount: Number(editAmount),
          edit_reason: editReason.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Could not update line');
      setRun({ ...json.run, lines: json.lines || [] });
      setEditingLine(null);
      setSuccessMsg('Updated payroll line and recalculated net pay.');
      if (onPayrollChanged) onPayrollChanged();
    } catch (err: any) {
      setError(err?.message || 'Update failed');
    } finally {
      setBusy(false);
    }
  };

  const handleAddCustomLine = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!run) return;
    setBusy(true);
    setError('');
    setSuccessMsg('');
    try {
      const res = await fetch('/api/accounts/payroll-runs', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          run_id: run.id,
          action: 'add_line',
          type: newLineType,
          label: newLineLabel.trim(),
          amount: Number(newLineAmount),
          edit_reason: newLineReason.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Could not add line');
      setRun({ ...json.run, lines: json.lines || [] });
      setIsAddLineOpen(false);
      setNewLineLabel('');
      setNewLineAmount('');
      setNewLineReason('');
      setSuccessMsg('Added custom line and recalculated net pay.');
      if (onPayrollChanged) onPayrollChanged();
    } catch (err: any) {
      setError(err?.message || 'Failed to add line');
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveLine = async (lineId: string) => {
    if (!run) return;
    const reason = window.prompt('Enter reason for removing this line:');
    if (!reason || reason.trim().length < 2) return;
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/accounts/payroll-runs', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          run_id: run.id,
          action: 'remove_line',
          line_id: lineId,
          edit_reason: reason.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Could not remove line');
      setRun({ ...json.run, lines: json.lines || [] });
      if (onPayrollChanged) onPayrollChanged();
    } catch (err: any) {
      setError(err?.message || 'Remove failed');
    } finally {
      setBusy(false);
    }
  };

  const handleApproveRun = async () => {
    if (!run) return;
    if (
      !window.confirm(
        `Approve payroll for ${driverName} (${month}) with Net Payable ${formatCurrencyINR(
          run.net
        )}? This locks lines and publishes the payslip.`
      )
    ) {
      return;
    }
    setBusy(true);
    setError('');
    setSuccessMsg('');
    try {
      const res = await fetch('/api/accounts/payroll-runs', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          run_id: run.id,
          action: 'approve',
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Could not approve run');
      setRun({ ...json.run, lines: json.lines || [] });
      setSuccessMsg('Payroll approved and locked. Payslip PDF is ready and driver view shows Approved.');
      if (onPayrollChanged) onPayrollChanged();
    } catch (err: any) {
      setError(err?.message || 'Approve failed');
    } finally {
      setBusy(false);
    }
  };

  const openPayModal = () => {
    if (!run) return;
    const due = Math.max(0, Number(run.net || 0) - Number(run.paid_amount || 0));
    setPayAmount(due.toFixed(2));
    setPayRef('');
    setPayDate(todayIST);
    setIsPayModalOpen(true);
  };

  const handleMarkPaid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!run) return;
    setBusy(true);
    setError('');
    setSuccessMsg('');
    try {
      const res = await fetch('/api/accounts/payroll-runs', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          run_id: run.id,
          action: 'mark_paid',
          pay_amount: Number(payAmount),
          method: payMethod,
          reference_no: payRef.trim() || null,
          paid_date: payDate,
          from_account_id: payAccountId || null,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Could not record payout');
      setRun({ ...json.run, lines: json.lines || [] });
      setIsPayModalOpen(false);
      setSuccessMsg(
        'Payout recorded and Salary / Incentive / Bonus / Reimbursement expenses posted to Account Transactions.'
      );
      if (onPayrollChanged) onPayrollChanged();
    } catch (err: any) {
      setError(err?.message || 'Mark paid failed');
    } finally {
      setBusy(false);
    }
  };

  const earningLines = (run?.lines || []).filter((l) => l.type === 'earning');
  const deductionLines = (run?.lines || []).filter((l) => l.type === 'deduction');
  const balanceDue = run ? Math.max(0, Number(run.net) - Number(run.paid_amount || 0)) : 0;

  return (
    <Card
      title={
        <div className="flex items-center gap-2">
          <IndianRupee className="w-5 h-5 text-blue-600" />
          <span>Monthly Payroll Run &amp; Payslip ({month})</span>
        </div>
      }
      subtitle={`Generate draft payroll lines for ${driverName}, review deductions, approve to lock, and mark paid to post accounting expenses`}
    >
      <div className="space-y-4">
        {tableMissing && (
          <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 text-xs font-semibold flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
            <span>
              Run <code>supabase/payroll_runs.sql</code> in Supabase SQL Editor to enable saving payroll runs &amp; PDF payslips.
            </span>
          </div>
        )}

        {error && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {successMsg && (
          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{successMsg}</span>
          </div>
        )}

        {/* Controls Bar */}
        <div className="flex flex-wrap items-end justify-between gap-3 p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
          <div className="flex flex-wrap items-end gap-3">
            {(!run || run.status === 'draft') && (
              <div>
                <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">
                  Advance Recovery (Open ₹{openAdvanceBalance.toLocaleString('en-IN')})
                </label>
                <input
                  type="number"
                  min="0"
                  max={openAdvanceBalance}
                  step="1"
                  value={advRecoveryInput}
                  onChange={(e) => setAdvRecoveryInput(e.target.value)}
                  className="w-44 px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-mono font-bold text-slate-900"
                />
              </div>
            )}

            {(!run || run.status === 'draft') && unsettledDriverCash > 0 && (
              <label className="flex items-center gap-2 px-3 py-2 bg-amber-50 border border-amber-200 rounded-xl text-xs font-semibold text-amber-950 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeDriverCash}
                  onChange={(e) => setIncludeDriverCash(e.target.checked)}
                  className="w-4 h-4 rounded border-amber-400 text-amber-600"
                />
                <span>
                  Deduct unsettled driver cash ({formatCurrencyINR(unsettledDriverCash)})
                </span>
              </label>
            )}

            {(!run || run.status === 'draft') && (
              <Button
                type="button"
                onClick={handleRunPayroll}
                isLoading={busy}
                disabled={tableMissing}
                leftIcon={<Play className="w-4 h-4" />}
              >
                {run ? 'Regenerate Draft Payroll' : 'Run Payroll'}
              </Button>
            )}
          </div>

          {run && (
            <div className="flex flex-wrap items-center gap-2">
              <Badge
                size="md"
                variant={
                  run.status === 'paid'
                    ? 'success'
                    : run.status === 'approved'
                    ? 'info'
                    : 'warning'
                }
              >
                {run.status === 'paid'
                  ? 'PAID'
                  : run.status === 'approved'
                  ? run.paid_amount > 0
                    ? `APPROVED · PARTIAL (${formatCurrencyINR(run.paid_amount)})`
                    : 'APPROVED (LOCKED)'
                  : 'DRAFT'}
              </Badge>

              {run.status === 'draft' && (
                <>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setIsAddLineOpen(true)}
                    leftIcon={<Plus className="w-3.5 h-3.5" />}
                  >
                    Add Line
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    onClick={handleApproveRun}
                    isLoading={busy}
                    className="bg-emerald-600 hover:bg-emerald-700 text-white"
                    leftIcon={<Lock className="w-3.5 h-3.5" />}
                  >
                    Approve &amp; Lock
                  </Button>
                </>
              )}

              {run.status === 'approved' && (
                <Button
                  type="button"
                  size="sm"
                  onClick={openPayModal}
                  className="bg-blue-600 hover:bg-blue-700 text-white"
                  leftIcon={<IndianRupee className="w-3.5 h-3.5" />}
                >
                  {balanceDue > 0
                    ? `Mark Paid (${formatCurrencyINR(balanceDue)} due)`
                    : 'Mark Paid (₹0 Settlement)'}
                </Button>
              )}

              <a
                href={`/api/accounts/payroll-runs/${run.id}/payslip`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-black text-white text-xs font-bold"
              >
                <FileDown className="w-3.5 h-3.5" />
                <span>Payslip PDF</span>
              </a>
            </div>
          )}
        </div>

        {/* Payroll Lines View */}
        {loading ? (
          <p className="text-xs text-slate-500 py-4 text-center">Loading payroll run...</p>
        ) : !run ? (
          <p className="text-xs text-slate-500 py-3">
            No payroll run generated yet for {driverName} in {month}. Click &ldquo;Run Payroll&rdquo; above to generate lines.
          </p>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Earnings Column */}
              <div className="p-4 rounded-2xl border border-emerald-200 bg-emerald-50/20 space-y-2.5">
                <div className="flex items-center justify-between border-b border-emerald-200 pb-2">
                  <span className="text-xs font-black uppercase text-emerald-900">Earnings</span>
                  <span className="text-xs font-mono font-black text-emerald-800">
                    +{formatCurrencyINR(run.salary + run.incentives + run.bonus + run.reimbursements)}
                  </span>
                </div>
                <div className="space-y-2">
                  {earningLines.map((line) => (
                    <div
                      key={line.id}
                      className="flex items-start justify-between gap-2 text-xs bg-white p-2.5 rounded-xl border border-emerald-100"
                    >
                      <div className="min-w-0">
                        <p className="font-bold text-slate-900">{line.label}</p>
                        {(line.note || line.edit_reason) && (
                          <p className="text-[11px] text-slate-500">
                            {line.note}
                            {line.edit_reason ? ` [Edited: ${line.edit_reason}]` : ''}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="font-mono font-bold text-emerald-700">
                          +{formatCurrencyINR(line.amount)}
                        </span>
                        {run.status === 'draft' && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingLine(line);
                              setEditAmount(String(line.amount));
                              setEditReason('');
                            }}
                            className="p-1 text-slate-400 hover:text-blue-700"
                            title="Edit earning line"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Deductions Column */}
              <div className="p-4 rounded-2xl border border-rose-200 bg-rose-50/20 space-y-2.5">
                <div className="flex items-center justify-between border-b border-rose-200 pb-2">
                  <span className="text-xs font-black uppercase text-rose-900">Deductions</span>
                  <span className="text-xs font-mono font-black text-rose-700">
                    -{formatCurrencyINR(run.deductions)}
                  </span>
                </div>
                <div className="space-y-2">
                  {deductionLines.map((line) => (
                    <div
                      key={line.id}
                      className="flex items-start justify-between gap-2 text-xs bg-white p-2.5 rounded-xl border border-rose-100"
                    >
                      <div className="min-w-0">
                        <p className="font-bold text-slate-900">{line.label}</p>
                        {(line.note || line.edit_reason) && (
                          <p className="text-[11px] text-slate-500">
                            {line.note}
                            {line.edit_reason ? ` [Edited: ${line.edit_reason}]` : ''}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="font-mono font-bold text-rose-700">
                          -{formatCurrencyINR(line.amount)}
                        </span>
                        {run.status === 'draft' && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingLine(line);
                                setEditAmount(String(line.amount));
                                setEditReason('');
                              }}
                              className="p-1 text-slate-400 hover:text-blue-700"
                              title="Edit deduction line"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>
                            {line.category_key === 'other' && (
                              <button
                                type="button"
                                onClick={() => handleRemoveLine(line.id)}
                                className="p-1 text-slate-400 hover:text-rose-700"
                                title="Remove custom line"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Net Payable Bar */}
            <div className="p-4 rounded-2xl bg-slate-900 text-white flex flex-wrap items-center justify-between gap-3">
              <div>
                <span className="text-[11px] font-bold uppercase text-slate-300 block">
                  Net Payable ({run.days_worked} worked &middot; {run.paid_leave_days} Paid &middot; {run.lop_days} LOP)
                </span>
                <span className="text-2xl font-black font-mono text-emerald-400">
                  {formatCurrencyINR(run.net)}
                </span>
              </div>
              <div className="text-right text-xs">
                <div>Paid so far: <strong className="font-mono">{formatCurrencyINR(run.paid_amount)}</strong></div>
                <div className="text-slate-300">Balance due: <strong className="font-mono">{formatCurrencyINR(balanceDue)}</strong></div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Edit Line Modal */}
      <Modal
        isOpen={Boolean(editingLine)}
        onClose={() => setEditingLine(null)}
        title={`Edit Payroll Line: ${editingLine?.label || ''}`}
        maxWidth="sm"
      >
        <form onSubmit={handleSaveLineEdit} className="space-y-3">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Amount (₹) *</label>
            <input
              type="number"
              inputMode="decimal"
              step="0.01"
              min="0"
              value={editAmount}
              onChange={(e) => setEditAmount(e.target.value)}
              required
              className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm font-mono font-bold text-slate-900"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Reason for edit *</label>
            <input
              type="text"
              value={editReason}
              onChange={(e) => setEditReason(e.target.value)}
              placeholder="e.g. Driver handed cash in office / partial advance recovery"
              required
              className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm text-slate-900"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setEditingLine(null)}>
              Cancel
            </Button>
            <Button type="submit" isLoading={busy}>
              Save Line
            </Button>
          </div>
        </form>
      </Modal>

      {/* Add Custom Line Modal */}
      <Modal
        isOpen={isAddLineOpen}
        onClose={() => setIsAddLineOpen(false)}
        title="Add Earning / Deduction Line"
        maxWidth="sm"
      >
        <form onSubmit={handleAddCustomLine} className="space-y-3">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Type</label>
            <select
              value={newLineType}
              onChange={(e) => setNewLineType(e.target.value as 'earning' | 'deduction')}
              className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm font-semibold text-slate-900 bg-white"
            >
              <option value="deduction">Deduction (Other)</option>
              <option value="earning">Earning (Other)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Label *</label>
            <input
              type="text"
              value={newLineLabel}
              onChange={(e) => setNewLineLabel(e.target.value)}
              placeholder="e.g. Traffic fine recovery / Night allowance"
              required
              className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm text-slate-900"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Amount (₹) *</label>
            <input
              type="number"
              inputMode="decimal"
              step="0.01"
              min="0.01"
              value={newLineAmount}
              onChange={(e) => setNewLineAmount(e.target.value)}
              required
              className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm font-mono font-bold text-slate-900"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Reason *</label>
            <input
              type="text"
              value={newLineReason}
              onChange={(e) => setNewLineReason(e.target.value)}
              placeholder="Explain why this line is added"
              required
              className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm text-slate-900"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setIsAddLineOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" isLoading={busy}>
              Add Line
            </Button>
          </div>
        </form>
      </Modal>

      {/* Mark Paid Modal (partial payments allowed) */}
      <Modal
        isOpen={isPayModalOpen}
        onClose={() => setIsPayModalOpen(false)}
        title="Record Salary Payment"
        maxWidth="sm"
      >
        <form onSubmit={handleMarkPaid} className="space-y-3">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              Payment Amount (₹) * (Max {formatCurrencyINR(balanceDue)})
            </label>
            <input
              type="number"
              inputMode="decimal"
              step="0.01"
              min="0.01"
              max={balanceDue}
              value={payAmount}
              onChange={(e) => setPayAmount(e.target.value)}
              required
              className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm font-mono font-bold text-slate-900"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Date (IST)</label>
              <input
                type="date"
                value={payDate}
                onChange={(e) => setPayDate(e.target.value)}
                required
                className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm font-mono text-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Method</label>
              <select
                value={payMethod}
                onChange={(e) => setPayMethod(e.target.value)}
                className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm font-semibold text-slate-900 bg-white"
              >
                <option value="Bank Transfer">Bank Transfer</option>
                <option value="UPI">UPI</option>
                <option value="Cash">Cash</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Paid From Account</label>
            <select
              value={payAccountId}
              onChange={(e) => setPayAccountId(e.target.value)}
              className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm font-semibold text-slate-900 bg-white"
            >
              <option value="">Default Account</option>
              {moneyAccounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({a.type})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Reference No (UTR / Cash Voucher)</label>
            <input
              type="text"
              value={payRef}
              onChange={(e) => setPayRef(e.target.value)}
              placeholder="e.g. UTR 412098773"
              className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm text-slate-900"
            />
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" onClick={() => setIsPayModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" isLoading={busy} className="bg-blue-600 hover:bg-blue-700 text-white">
              Confirm Payment
            </Button>
          </div>
        </form>
      </Modal>
    </Card>
  );
};
