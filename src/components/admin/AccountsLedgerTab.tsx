'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { FleetStore } from '@/lib/store';
import { Profile, Vehicle } from '@/types';
import { formatCurrencyINR, getTodayDateIST } from '@/lib/timezone';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { ScanButton } from '@/components/shared/ScanButton';
import {
  AI_HIGHLIGHT_INPUT_CLASS,
  ExpenseScanData,
  IncomeScanData,
} from '@/lib/scan';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Edit2,
  ExternalLink,
  Filter,
  Loader2,
  Plus,
  RefreshCw,
} from 'lucide-react';

interface AccountCategory {
  id: string;
  name: string;
  kind: 'income' | 'expense';
  group: string;
  is_system: boolean;
}

interface MoneyAccount {
  id: string;
  name: string;
  type: string;
  is_active: boolean;
}

interface LedgerTransaction {
  id: string;
  txn_date: string;
  kind: 'income' | 'expense' | 'transfer';
  category_id: string;
  category_name: string;
  category_group?: string | null;
  amount: number;
  from_account_id?: string | null;
  to_account_id?: string | null;
  from_account_name?: string | null;
  to_account_name?: string | null;
  vehicle_id?: string | null;
  vehicle_reg?: string | null;
  driver_id?: string | null;
  driver_name?: string | null;
  driver_username?: string | null;
  payment_method?: string | null;
  reference_no?: string | null;
  status: 'pending' | 'posted' | 'void';
  void_reason?: string | null;
  source_table?: string | null;
  source_id?: string | null;
  bill_ref?: string | null;
  notes?: string | null;
  created_at: string;
  is_auto: boolean;
}

interface AccountsLedgerTabProps {
  kind: 'income' | 'expense';
}

function getSourceHref(sourceTable?: string | null): { href: string; label: string } {
  switch (sourceTable) {
    case 'navy_duty_day':
      return { href: '/admin/navy-calendar', label: 'Navy Calendar' };
    case 'uber_earnings':
      return { href: '/admin/reports', label: 'Reports Ledger' };
    case 'fuel_expenses':
      return { href: '/admin/reports', label: 'Fuel Logs' };
    case 'vehicle_service_logs':
      return { href: '/admin/vehicles', label: 'Vehicle Service' };
    case 'driver_expenses':
      return { href: '/admin', label: 'Driver Expenses' };
    default:
      return { href: '/admin/reports', label: 'Source' };
  }
}

export const AccountsLedgerTab: React.FC<AccountsLedgerTabProps> = ({ kind }) => {
  const todayIST = getTodayDateIST();
  const currentMonthStart = `${todayIST.slice(0, 7)}-01`;

  const [startDate, setStartDate] = useState<string>(currentMonthStart);
  const [endDate, setEndDate] = useState<string>(todayIST);
  const [categoryId, setCategoryId] = useState<string>('ALL');
  const [vehicleId, setVehicleId] = useState<string>('ALL');
  const [driverId, setDriverId] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<'all' | 'posted' | 'void'>('all');

  const [transactions, setTransactions] = useState<LedgerTransaction[]>([]);
  const [categories, setCategories] = useState<AccountCategory[]>([]);
  const [accounts, setAccounts] = useState<MoneyAccount[]>([]);
  const [drivers, setDrivers] = useState<Profile[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [tableMissing, setTableMissing] = useState<boolean>(false);

  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string>('');
  const [successMsg, setSuccessMsg] = useState<string>('');

  // Add / Edit Manual Entry Modal
  const [isModalOpen, setIsModalOpen] = useState<boolean>(false);
  const [editingTxn, setEditingTxn] = useState<LedgerTransaction | null>(null);
  const [formDate, setFormDate] = useState<string>(todayIST);
  const [formCategoryId, setFormCategoryId] = useState<string>('');
  const [formAmount, setFormAmount] = useState<string>('');
  const [formAccountId, setFormAccountId] = useState<string>('');
  const [formPaymentMethod, setFormPaymentMethod] = useState<string>('Cash');
  const [formVehicleId, setFormVehicleId] = useState<string>('');
  const [formDriverId, setFormDriverId] = useState<string>('');
  const [formBillRef, setFormBillRef] = useState<string>('');
  const [formNotes, setFormNotes] = useState<string>('');
  const [formEntrySource, setFormEntrySource] = useState<'manual' | 'ai_scan'>('manual');
  const [aiFields, setAiFields] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState<boolean>(false);

  // Void Modal
  const [voidTarget, setVoidTarget] = useState<LedgerTransaction | null>(null);
  const [voidReason, setVoidReason] = useState<string>('');
  const [voiding, setVoiding] = useState<boolean>(false);

  const loadReferenceEntities = useCallback(async () => {
    await FleetStore.syncWithSupabase();
    setDrivers(FleetStore.getDrivers());
    setVehicles(FleetStore.getVehicles());
  }, []);

  const loadLedger = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({
        kind,
        startDate,
        endDate,
        categoryId,
        vehicleId,
        driverId,
        status: statusFilter,
      });
      const res = await fetch(`/api/admin/accounts/ledger?${qs.toString()}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Failed to load ledger');

      setTableMissing(Boolean(json.tableMissing));
      setTransactions(Array.isArray(json.transactions) ? json.transactions : []);
      setCategories(Array.isArray(json.categories) ? json.categories : []);
      setAccounts(Array.isArray(json.accounts) ? json.accounts : []);
    } catch (err: any) {
      setError(err?.message || 'Error fetching ledger');
    } finally {
      setLoading(false);
    }
  }, [kind, startDate, endDate, categoryId, vehicleId, driverId, statusFilter]);

  useEffect(() => {
    loadReferenceEntities();
  }, [loadReferenceEntities]);

  useEffect(() => {
    setCategoryId('ALL');
    loadLedger();
  }, [kind, loadLedger]);

  const kindCategories = useMemo(
    () => categories.filter((c) => c.kind === kind),
    [categories, kind]
  );

  const groupedCategories = useMemo(() => {
    const groups = new Map<string, AccountCategory[]>();
    for (const c of kindCategories) {
      const g = c.group || 'Other';
      const arr = groups.get(g) || [];
      arr.push(c);
      groups.set(g, arr);
    }
    return Array.from(groups.entries());
  }, [kindCategories]);

  const postedTotal = useMemo(
    () =>
      transactions
        .filter((t) => t.status === 'posted')
        .reduce((s, t) => s + Number(t.amount || 0), 0),
    [transactions]
  );
  const autoCount = useMemo(
    () => transactions.filter((t) => t.is_auto && t.status === 'posted').length,
    [transactions]
  );
  const manualCount = useMemo(
    () => transactions.filter((t) => !t.is_auto && t.status === 'posted').length,
    [transactions]
  );
  const voidCount = useMemo(
    () => transactions.filter((t) => t.status === 'void').length,
    [transactions]
  );

  const openAddModal = () => {
    setEditingTxn(null);
    setFormDate(todayIST);
    setFormCategoryId(kindCategories[0]?.id || '');
    setFormAmount('');
    setFormAccountId(accounts[0]?.id || '');
    setFormPaymentMethod('Cash');
    setFormVehicleId('');
    setFormDriverId('');
    setFormBillRef('');
    setFormNotes('');
    setFormEntrySource('manual');
    setAiFields(new Set());
    setIsModalOpen(true);
  };

  const openEditModal = (txn: LedgerTransaction) => {
    if (txn.is_auto) return;
    setEditingTxn(txn);
    setFormDate(txn.txn_date);
    setFormCategoryId(txn.category_id);
    setFormAmount(String(txn.amount));
    setFormAccountId(
      kind === 'income' ? txn.to_account_id || '' : txn.from_account_id || ''
    );
    setFormPaymentMethod(txn.payment_method || 'Cash');
    setFormVehicleId(txn.vehicle_id || '');
    setFormDriverId(txn.driver_id || '');
    setFormBillRef(txn.bill_ref || txn.reference_no || '');
    setFormNotes(txn.notes || '');
    setFormEntrySource('manual');
    setAiFields(new Set());
    setIsModalOpen(true);
  };

  const handleIncomeScanned = (data: IncomeScanData) => {
    const filled = new Set<string>();
    if (data.amount !== null) {
      setFormAmount(String(data.amount));
      filled.add('amount');
    }
    if (data.date !== null && /^\d{4}-\d{2}-\d{2}$/.test(data.date)) {
      setFormDate(data.date);
      filled.add('date');
    }
    if (data.reference_no !== null) {
      setFormBillRef(data.reference_no);
      filled.add('bill_ref');
    }
    if (data.source !== null) {
      setFormNotes(data.source);
      filled.add('notes');
    }
    if (filled.size > 0) {
      setAiFields(filled);
      setFormEntrySource('ai_scan');
    }
  };

  const handleExpenseScanned = (data: ExpenseScanData) => {
    const filled = new Set<string>();
    if (data.amount !== null) {
      setFormAmount(String(data.amount));
      filled.add('amount');
    }
    if (data.date !== null && /^\d{4}-\d{2}-\d{2}$/.test(data.date)) {
      setFormDate(data.date);
      filled.add('date');
    }
    if (data.bill_no !== null) {
      setFormBillRef(data.bill_no);
      filled.add('bill_ref');
    }
    if (data.type !== null) {
      const typeMap: Record<string, string> = {
        TOLL: 'Toll/FASTag',
        PARKING: 'Parking',
        CAR_WASH: 'Car Wash',
        SMALL_REPAIR: 'Repairs',
      };
      const matchName = typeMap[data.type];
      if (matchName) {
        const matchCat = kindCategories.find((c) => c.name === matchName);
        if (matchCat) {
          setFormCategoryId(matchCat.id);
          filled.add('category');
        }
      }
    }
    if (filled.size > 0) {
      setAiFields(filled);
      setFormEntrySource('ai_scan');
    }
  };

  const handleSaveTransaction = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');
    const amt = parseFloat(formAmount);
    if (!formCategoryId) {
      setError('Please select a category.');
      return;
    }
    if (isNaN(amt) || amt <= 0) {
      setError('Amount must be greater than ₹0.');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        ...(editingTxn ? { id: editingTxn.id, action: 'edit' } : { kind }),
        txn_date: formDate,
        category_id: formCategoryId,
        amount: amt,
        account_id: formAccountId || null,
        payment_method: formPaymentMethod || null,
        vehicle_id: formVehicleId || null,
        driver_id: formDriverId || null,
        bill_ref: formBillRef.trim() || null,
        reference_no: formBillRef.trim() || null,
        notes: formNotes.trim() || null,
        entry_source: formEntrySource,
      };
      const res = await fetch('/api/admin/accounts/ledger', {
        method: editingTxn ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Could not save entry');

      setIsModalOpen(false);
      setSuccessMsg(
        editingTxn
          ? `Updated ${kind} transaction.`
          : `Added manual ${kind} entry (${formatCurrencyINR(amt)}).`
      );
      await loadLedger();
    } catch (err: any) {
      setError(err?.message || 'Failed to save entry');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmVoid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!voidTarget) return;
    if (voidReason.trim().length < 2) {
      setError('Please enter a reason to void this entry.');
      return;
    }
    setVoiding(true);
    setError('');
    setSuccessMsg('');
    try {
      const res = await fetch('/api/admin/accounts/ledger', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: voidTarget.id,
          action: 'void',
          void_reason: voidReason.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Could not void transaction');
      setVoidTarget(null);
      setVoidReason('');
      setSuccessMsg('Transaction marked as VOID (audit history preserved).');
      await loadLedger();
    } catch (err: any) {
      setError(err?.message || 'Void failed');
    } finally {
      setVoiding(false);
    }
  };

  const isIncome = kind === 'income';

  return (
    <div className="space-y-5">
      {tableMissing && (
        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-300 text-amber-950 text-xs font-semibold flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div>
            Accounts ledger tables have not been created in Supabase yet. Run{' '}
            <code>supabase/accounts_ledger.sql</code> and{' '}
            <code>supabase/accounts_december_backfill.sql</code> in Supabase SQL Editor to enable the
            ledger and December auto-posted totals.
          </div>
        </div>
      )}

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

      {/* TOP KPI STRIP & ADD BUTTON */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 flex-1">
          <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs">
            <span className="text-[11px] font-bold uppercase text-slate-500 block">
              Posted {isIncome ? 'Income' : 'Expenses'}
            </span>
            <div
              className={`text-xl font-black mt-1 font-mono ${
                isIncome ? 'text-emerald-700' : 'text-rose-700'
              }`}
            >
              {formatCurrencyINR(postedTotal)}
            </div>
            <span className="text-[11px] text-slate-400">Filtered range</span>
          </div>

          <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs">
            <span className="text-[11px] font-bold uppercase text-slate-500 block">Auto-Posted</span>
            <div className="text-xl font-black text-blue-700 mt-1 font-mono">{autoCount}</div>
            <span className="text-[11px] text-slate-400">Linked to source</span>
          </div>

          <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs">
            <span className="text-[11px] font-bold uppercase text-slate-500 block">Manual</span>
            <div className="text-xl font-black text-slate-900 mt-1 font-mono">{manualCount}</div>
            <span className="text-[11px] text-slate-400">Admin logged</span>
          </div>

          <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs">
            <span className="text-[11px] font-bold uppercase text-slate-500 block">Void</span>
            <div className="text-xl font-black text-slate-500 mt-1 font-mono">{voidCount}</div>
            <span className="text-[11px] text-slate-400">Audited history</span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            onClick={loadLedger}
            disabled={loading}
            leftIcon={<RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />}
          >
            Refresh
          </Button>
          <Button
            onClick={openAddModal}
            disabled={tableMissing}
            leftIcon={<Plus className="w-4 h-4" />}
          >
            {isIncome ? '+ Add Income' : '+ Add Expense'}
          </Button>
        </div>
      </div>

      {/* FILTERS */}
      <Card>
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-600">
              <Filter className="w-3.5 h-3.5 text-blue-600" />
              <span>Filter Ledger Entries (IST Dates)</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setStartDate('2026-12-01');
                  setEndDate('2026-12-31');
                }}
                className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-bold text-slate-700"
              >
                Dec 2026
              </button>
              <button
                type="button"
                onClick={() => {
                  setStartDate(currentMonthStart);
                  setEndDate(todayIST);
                }}
                className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-bold text-slate-700"
              >
                This Month
              </button>
              <button
                type="button"
                onClick={() => {
                  setStartDate('');
                  setEndDate('');
                }}
                className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-bold text-slate-700"
              >
                All Dates
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">From</label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-mono text-slate-900"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">To</label>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-mono text-slate-900"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">Category</label>
              <select
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-900"
              >
                <option value="ALL">All Categories</option>
                {groupedCategories.map(([grp, cats]) => (
                  <optgroup key={grp} label={grp}>
                    {cats.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">Vehicle</label>
              <select
                value={vehicleId}
                onChange={(e) => setVehicleId(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-900"
              >
                <option value="ALL">All Vehicles</option>
                {vehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.registration_number}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">Driver</label>
              <select
                value={driverId}
                onChange={(e) => setDriverId(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-900"
              >
                <option value="ALL">All Drivers</option>
                {drivers.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.full_name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">Status</label>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as 'all' | 'posted' | 'void')}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-900"
              >
                <option value="all">All Statuses</option>
                <option value="posted">Posted Only</option>
                <option value="void">Void Only</option>
              </select>
            </div>
          </div>
        </div>
      </Card>

      {/* TRANSACTIONS TABLE */}
      <Card
        title={`${isIncome ? 'Income' : 'Expense'} Ledger (${transactions.length})`}
        subtitle="Dates grouped by Asia/Kolkata (IST). Auto-posted rows link directly to their operational source."
      >
        {loading ? (
          <div className="py-12 text-center">
            <Loader2 className="w-6 h-6 animate-spin mx-auto text-blue-600 mb-2" />
            <p className="text-xs text-slate-500">Loading transactions...</p>
          </div>
        ) : transactions.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">
            No {kind} transactions match your selected filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 font-bold uppercase tracking-wider">
                  <th className="py-3 px-4">Date (IST)</th>
                  <th className="py-3 px-4">Category</th>
                  <th className="py-3 px-4">Vehicle / Driver</th>
                  <th className="py-3 px-4">Bill / Ref</th>
                  <th className="py-3 px-4">Source / Notes</th>
                  <th className="py-3 px-4 text-right">Amount</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {transactions.map((txn) => {
                  const isVoid = txn.status === 'void';
                  const src = getSourceHref(txn.source_table);
                  return (
                    <tr
                      key={txn.id}
                      className={`hover:bg-slate-50/70 ${isVoid ? 'opacity-60 bg-slate-50/40' : ''}`}
                    >
                      <td className="py-3 px-4 font-mono font-bold text-slate-900 whitespace-nowrap">
                        {txn.txn_date}
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-bold text-slate-900">{txn.category_name}</span>
                          {txn.is_auto && (
                            <Badge variant="info" size="sm">
                              Auto
                            </Badge>
                          )}
                        </div>
                        {txn.category_group && (
                          <span className="text-[11px] text-slate-400 block">{txn.category_group}</span>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-mono font-semibold text-slate-800">
                          {txn.vehicle_reg || '—'}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {txn.driver_name || '—'}
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-600">
                        {txn.bill_ref || txn.reference_no || txn.payment_method || '—'}
                      </td>
                      <td className="py-3 px-4 max-w-xs">
                        <div className="truncate text-slate-700">{txn.notes || '—'}</div>
                        {txn.is_auto && (
                          <Link
                            href={src.href}
                            className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-600 hover:underline mt-0.5"
                          >
                            <span>Edit at {src.label}</span>
                            <ExternalLink className="w-3 h-3" />
                          </Link>
                        )}
                        {isVoid && txn.void_reason && (
                          <div className="text-[11px] text-rose-700 italic mt-0.5">
                            Voided: {txn.void_reason}
                          </div>
                        )}
                      </td>
                      <td
                        className={`py-3 px-4 text-right font-mono font-black whitespace-nowrap ${
                          isVoid
                            ? 'line-through text-slate-400'
                            : isIncome
                            ? 'text-emerald-700'
                            : 'text-rose-700'
                        }`}
                      >
                        {isIncome ? '+' : '-'}
                        {formatCurrencyINR(txn.amount)}
                      </td>
                      <td className="py-3 px-4">
                        <Badge
                          size="sm"
                          variant={isVoid ? 'danger' : txn.status === 'pending' ? 'warning' : 'success'}
                        >
                          {txn.status.toUpperCase()}
                        </Badge>
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        {txn.is_auto ? (
                          <Link
                            href={src.href}
                            className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-600 hover:text-blue-700 px-2 py-1 rounded-lg bg-slate-100"
                          >
                            <span>Source</span>
                            <ExternalLink className="w-3 h-3" />
                          </Link>
                        ) : !isVoid ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openEditModal(txn)}
                              className="p-1.5 rounded-lg text-slate-500 hover:text-blue-700 hover:bg-blue-50"
                              title="Edit"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setVoidTarget(txn);
                                setVoidReason('');
                              }}
                              className="px-2 py-1 rounded-lg text-[11px] font-bold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 inline-flex items-center gap-1"
                              title="Void transaction"
                            >
                              <Ban className="w-3 h-3" />
                              <span>Void</span>
                            </button>
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-400">Voided</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* ADD / EDIT TRANSACTION MODAL (Supports Manual + Scan with AI) */}
      <Modal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title={
          editingTxn
            ? `Edit ${isIncome ? 'Income' : 'Expense'}`
            : isIncome
            ? '+ Add Income'
            : '+ Add Expense'
        }
        maxWidth="lg"
      >
        <form onSubmit={handleSaveTransaction} className="space-y-4">
          {!editingTxn && (
            <ScanButton
              formType={isIncome ? 'income' : 'expense'}
              onScanned={
                isIncome
                  ? (d) => handleIncomeScanned(d as IncomeScanData)
                  : (d) => handleExpenseScanned(d as ExpenseScanData)
              }
              hasScannedValues={aiFields.size > 0}
              resetKey={isModalOpen ? `${kind}-open` : 'closed'}
            />
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Date (IST) *</label>
              <input
                type="date"
                value={formDate}
                onChange={(e) => setFormDate(e.target.value)}
                required
                className={`w-full h-11 px-3 rounded-xl border text-sm font-mono font-semibold text-slate-900 ${
                  aiFields.has('date') ? AI_HIGHLIGHT_INPUT_CLASS : 'border-slate-300'
                }`}
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Category *</label>
              <select
                value={formCategoryId}
                onChange={(e) => setFormCategoryId(e.target.value)}
                required
                className={`w-full h-11 px-3 rounded-xl border text-sm font-semibold text-slate-900 bg-white ${
                  aiFields.has('category') ? AI_HIGHLIGHT_INPUT_CLASS : 'border-slate-300'
                }`}
              >
                {groupedCategories.map(([grp, cats]) => (
                  <optgroup key={grp} label={grp}>
                    {cats.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Amount (₹) *</label>
              <input
                type="number"
                inputMode="decimal"
                step="0.01"
                min="0.01"
                value={formAmount}
                onChange={(e) => setFormAmount(e.target.value)}
                placeholder="0.00"
                required
                className={`w-full h-11 px-3 rounded-xl border text-sm font-mono font-bold text-slate-900 ${
                  aiFields.has('amount') ? AI_HIGHLIGHT_INPUT_CLASS : 'border-slate-300'
                }`}
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                {isIncome ? 'Deposit Account' : 'Paid From Account'}
              </label>
              <select
                value={formAccountId}
                onChange={(e) => setFormAccountId(e.target.value)}
                className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm font-semibold text-slate-900 bg-white"
              >
                <option value="">Select Account</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({a.type})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Payment Method</label>
              <select
                value={formPaymentMethod}
                onChange={(e) => setFormPaymentMethod(e.target.value)}
                className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm font-semibold text-slate-900 bg-white"
              >
                <option value="Cash">Cash</option>
                <option value="UPI">UPI</option>
                <option value="Bank Transfer">Bank Transfer</option>
                <option value="Card">Card</option>
                <option value="Other">Other</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Vehicle (Optional)
              </label>
              <select
                value={formVehicleId}
                onChange={(e) => setFormVehicleId(e.target.value)}
                className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm text-slate-900 bg-white"
              >
                <option value="">None</option>
                {vehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.registration_number}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Driver (Optional)
              </label>
              <select
                value={formDriverId}
                onChange={(e) => setFormDriverId(e.target.value)}
                className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm text-slate-900 bg-white"
              >
                <option value="">None</option>
                {drivers.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.full_name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Bill / Reference No (Optional Text)
              </label>
              <input
                type="text"
                value={formBillRef}
                onChange={(e) => setFormBillRef(e.target.value)}
                placeholder="e.g. INV-204 / UPI ref"
                className={`w-full h-11 px-3 rounded-xl border text-sm text-slate-900 ${
                  aiFields.has('bill_ref') ? AI_HIGHLIGHT_INPUT_CLASS : 'border-slate-300'
                }`}
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Notes</label>
            <input
              type="text"
              value={formNotes}
              onChange={(e) => setFormNotes(e.target.value)}
              placeholder="Details or remarks"
              className={`w-full h-11 px-3 rounded-xl border text-sm text-slate-900 ${
                aiFields.has('notes') ? AI_HIGHLIGHT_INPUT_CLASS : 'border-slate-300'
              }`}
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setIsModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" isLoading={saving}>
              {editingTxn ? 'Save Changes' : isIncome ? 'Save Income' : 'Save Expense'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* VOID REASON MODAL */}
      <Modal
        isOpen={Boolean(voidTarget)}
        onClose={() => setVoidTarget(null)}
        title="Void Ledger Transaction"
        maxWidth="sm"
      >
        {voidTarget && (
          <form onSubmit={handleConfirmVoid} className="space-y-4">
            <p className="text-xs text-slate-600">
              Voiding keeps a complete audit trail in <code>account_transaction_history</code>{' '}
              instead of deleting the entry.
            </p>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs">
              <span className="font-bold text-slate-900">
                {voidTarget.txn_date} &middot; {voidTarget.category_name}
              </span>
              <span className="block font-mono font-bold text-slate-800 mt-0.5">
                {formatCurrencyINR(voidTarget.amount)}
              </span>
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Void Reason *
              </label>
              <input
                type="text"
                value={voidReason}
                onChange={(e) => setVoidReason(e.target.value)}
                placeholder="e.g. Entered duplicate receipt"
                required
                className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm text-slate-900"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setVoidTarget(null)}>
                Cancel
              </Button>
              <Button
                type="submit"
                isLoading={voiding}
                className="bg-rose-600 hover:bg-rose-700 text-white"
              >
                Confirm Void
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
};
