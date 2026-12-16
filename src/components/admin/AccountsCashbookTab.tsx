'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { formatCurrencyINR, getTodayDateIST } from '@/lib/timezone';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import {
  AlertTriangle,
  ArrowLeftRight,
  Banknote,
  CheckCircle2,
  Landmark,
  Loader2,
  RefreshCw,
  Scale,
  User,
  Wallet,
} from 'lucide-react';

interface CashbookAccount {
  id: string;
  name: string;
  type: 'cash' | 'bank' | 'upi' | 'driver_cash' | 'uber_wallet' | 'navy_receivable';
  driver_id?: string | null;
  opening_balance: number;
  running_balance: number;
  total_inflow: number;
  total_outflow: number;
}

interface CashbookTxn {
  id: string;
  txn_date: string;
  kind: 'income' | 'expense' | 'transfer';
  category_name: string;
  direction: 'IN' | 'OUT';
  amount: number;
  running_balance: number;
  counterpart_account_name?: string | null;
  payment_method?: string | null;
  reference_no?: string | null;
  bill_ref?: string | null;
  driver_name?: string | null;
  notes?: string | null;
  status: 'pending' | 'posted' | 'void';
  source_table?: string | null;
}

interface ReconciliationRow {
  id: string;
  account_id: string;
  account_name: string;
  reconcile_date: string;
  system_balance: number;
  real_balance: number;
  difference: number;
  notes?: string | null;
}

export const AccountsCashbookTab: React.FC = () => {
  const todayIST = getTodayDateIST();
  const [accounts, setAccounts] = useState<CashbookAccount[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState<string>('');
  const [transactions, setTransactions] = useState<CashbookTxn[]>([]);
  const [reconciliations, setReconciliations] = useState<ReconciliationRow[]>([]);
  const [tableMissing, setTableMissing] = useState<boolean>(false);

  const [loading, setLoading] = useState<boolean>(true);
  const [busy, setBusy] = useState<boolean>(false);
  const [error, setError] = useState<string>('');
  const [successMsg, setSuccessMsg] = useState<string>('');

  // + Transfer Modal
  const [isTransferOpen, setIsTransferOpen] = useState<boolean>(false);
  const [fromAccId, setFromAccId] = useState<string>('');
  const [toAccId, setToAccId] = useState<string>('');
  const [txAmount, setTxAmount] = useState<string>('');
  const [txDate, setTxDate] = useState<string>(todayIST);
  const [txMethod, setTxMethod] = useState<string>('Cash');
  const [txRef, setTxRef] = useState<string>('');
  const [txNotes, setTxNotes] = useState<string>('');

  // Reconcile Modal
  const [isReconcileOpen, setIsReconcileOpen] = useState<boolean>(false);
  const [recAccountId, setRecAccountId] = useState<string>('');
  const [recRealBalance, setRecRealBalance] = useState<string>('');
  const [recDate, setRecDate] = useState<string>(todayIST);
  const [recNotes, setRecNotes] = useState<string>('');
  const [recPostAdj, setRecPostAdj] = useState<boolean>(false);

  const loadCashbook = useCallback(
    async (accIdOverride?: string) => {
      setLoading(true);
      setError('');
      try {
        const targetId = accIdOverride ?? selectedAccountId;
        const url = targetId
          ? `/api/admin/accounts/cashbook?accountId=${encodeURIComponent(targetId)}`
          : '/api/admin/accounts/cashbook';
        const res = await fetch(url);
        const json = await res.json();
        if (!res.ok) throw new Error(json?.error || 'Failed to load cashbook');
        setTableMissing(Boolean(json.tableMissing));
        setAccounts(Array.isArray(json.accounts) ? json.accounts : []);
        setTransactions(Array.isArray(json.transactions) ? json.transactions : []);
        setReconciliations(Array.isArray(json.reconciliations) ? json.reconciliations : []);
        if (json.selected_account_id && !targetId) {
          setSelectedAccountId(json.selected_account_id);
        }
      } catch (err: any) {
        setError(err?.message || 'Could not load cashbook');
      } finally {
        setLoading(false);
      }
    },
    [selectedAccountId]
  );

  useEffect(() => {
    loadCashbook();
  }, [loadCashbook]);

  const selectedAccount = useMemo(
    () => accounts.find((a) => a.id === selectedAccountId) || accounts[0] || null,
    [accounts, selectedAccountId]
  );

  const openTransferModal = (preset?: 'driver_handover' | 'uber_payout' | 'navy_receipt') => {
    const cashAcc = accounts.find((a) => a.type === 'cash');
    const bankAcc = accounts.find((a) => a.type === 'bank');
    const uberAcc = accounts.find((a) => a.type === 'uber_wallet');
    const navyAcc = accounts.find((a) => a.type === 'navy_receivable');
    const driverAcc =
      accounts.find((a) => a.type === 'driver_cash' && a.running_balance > 0) ||
      accounts.find((a) => a.type === 'driver_cash');

    setTxDate(todayIST);
    setTxRef('');
    if (preset === 'driver_handover') {
      setFromAccId(driverAcc?.id || '');
      setToAccId(cashAcc?.id || bankAcc?.id || '');
      setTxAmount(driverAcc && driverAcc.running_balance > 0 ? String(driverAcc.running_balance) : '');
      setTxMethod('Cash');
      setTxNotes('Driver cash handover to office');
    } else if (preset === 'uber_payout') {
      setFromAccId(uberAcc?.id || '');
      setToAccId(bankAcc?.id || '');
      setTxAmount(uberAcc && uberAcc.running_balance > 0 ? String(uberAcc.running_balance) : '');
      setTxMethod('Bank Transfer');
      setTxNotes('Uber weekly payout settled to bank');
    } else if (preset === 'navy_receipt') {
      setFromAccId(navyAcc?.id || '');
      setToAccId(bankAcc?.id || '');
      setTxAmount(navyAcc && navyAcc.running_balance > 0 ? String(navyAcc.running_balance) : '');
      setTxMethod('NEFT / Bank Transfer');
      setTxNotes('Navy contract payment received');
    } else {
      setFromAccId(selectedAccount?.id || driverAcc?.id || uberAcc?.id || '');
      setToAccId(bankAcc?.id || cashAcc?.id || '');
      setTxAmount('');
      setTxMethod('Bank Transfer');
      setTxNotes('');
    }
    setIsTransferOpen(true);
  };

  const handleSubmitTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setSuccessMsg('');
    try {
      const res = await fetch('/api/admin/accounts/cashbook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'transfer',
          from_account_id: fromAccId,
          to_account_id: toAccId,
          amount: Number(txAmount),
          txn_date: txDate,
          payment_method: txMethod,
          reference_no: txRef.trim() || null,
          notes: txNotes.trim() || 'Account transfer',
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Transfer failed');
      setIsTransferOpen(false);
      setSuccessMsg('Transfer recorded cleanly in both accounts.');
      await loadCashbook();
    } catch (err: any) {
      setError(err?.message || 'Transfer failed');
    } finally {
      setBusy(false);
    }
  };

  const openReconcileModal = (acc?: CashbookAccount) => {
    const target = acc || selectedAccount || accounts[0];
    if (!target) return;
    setRecAccountId(target.id);
    setRecRealBalance(String(target.running_balance));
    setRecDate(todayIST);
    setRecNotes('');
    setRecPostAdj(false);
    setIsReconcileOpen(true);
  };

  const recTargetAccount = accounts.find((a) => a.id === recAccountId) || selectedAccount;
  const recSystemBalance = recTargetAccount?.running_balance ?? 0;
  const parsedRealBal = parseFloat(recRealBalance);
  const recDifference = Number.isFinite(parsedRealBal)
    ? parseFloat((parsedRealBal - recSystemBalance).toFixed(2))
    : 0;

  const handleConfirmReconcile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!recAccountId || !Number.isFinite(parsedRealBal)) {
      setError('Enter a valid real balance.');
      return;
    }
    setBusy(true);
    setError('');
    setSuccessMsg('');
    try {
      const res = await fetch('/api/admin/accounts/cashbook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'reconcile',
          account_id: recAccountId,
          real_balance: parsedRealBal,
          reconcile_date: recDate,
          notes: recNotes.trim() || null,
          post_adjustment: recPostAdj,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Reconciliation failed');
      setIsReconcileOpen(false);
      setSuccessMsg(
        `Reconciled ${recTargetAccount?.name || 'Account'} (Difference: ${formatCurrencyINR(
          json.difference || 0
        )}).`
      );
      await loadCashbook();
    } catch (err: any) {
      setError(err?.message || 'Reconciliation failed');
    } finally {
      setBusy(false);
    }
  };

  const accountIcon = (type: CashbookAccount['type']) => {
    switch (type) {
      case 'cash':
        return <Banknote className="w-4 h-4 text-emerald-600" />;
      case 'bank':
      case 'upi':
        return <Landmark className="w-4 h-4 text-blue-600" />;
      case 'driver_cash':
        return <User className="w-4 h-4 text-amber-600" />;
      default:
        return <Wallet className="w-4 h-4 text-indigo-600" />;
    }
  };

  return (
    <div className="space-y-5">
      {tableMissing && (
        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-300 text-amber-950 text-xs font-semibold flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div>
            Run <code>supabase/accounts_cashbook.sql</code> in Supabase SQL Editor to seed Cash in
            hand, Bank, Uber wallet, Navy receivable &amp; Driver cash accounts and enable
            reconciliations.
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

      {/* TOP ACTIONS BAR */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => openTransferModal('driver_handover')}
            disabled={tableMissing}
          >
            Driver Cash &rarr; Cash in hand
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => openTransferModal('uber_payout')}
            disabled={tableMissing}
          >
            Uber Payout &rarr; Bank
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => openTransferModal('navy_receipt')}
            disabled={tableMissing}
          >
            Navy Receipt &rarr; Bank
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            onClick={() => loadCashbook()}
            disabled={loading}
            leftIcon={<RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />}
          >
            Refresh
          </Button>
          <Button
            variant="outline"
            onClick={() => openReconcileModal()}
            disabled={accounts.length === 0}
            leftIcon={<Scale className="w-4 h-4 text-blue-600" />}
          >
            Reconcile
          </Button>
          <Button
            onClick={() => openTransferModal()}
            disabled={accounts.length < 2}
            leftIcon={<ArrowLeftRight className="w-4 h-4" />}
          >
            + Transfer
          </Button>
        </div>
      </div>

      {/* MONEY ACCOUNTS CARDS (Click any account to inspect its register) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-5 gap-3">
        {accounts.map((acc) => {
          const isSelected = acc.id === selectedAccount?.id;
          return (
            <button
              key={acc.id}
              type="button"
              onClick={() => {
                setSelectedAccountId(acc.id);
                loadCashbook(acc.id);
              }}
              className={`text-left p-4 rounded-2xl border transition-all ${
                isSelected
                  ? 'bg-slate-900 text-white border-slate-900 shadow-md'
                  : 'bg-white text-slate-900 border-slate-200/80 hover:border-blue-300 shadow-xs'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  {accountIcon(acc.type)}
                  <span
                    className={`text-xs font-bold truncate ${
                      isSelected ? 'text-slate-200' : 'text-slate-700'
                    }`}
                  >
                    {acc.name}
                  </span>
                </div>
                <span
                  className={`text-[10px] font-bold uppercase px-1.5 py-0.5 rounded ${
                    isSelected ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-500'
                  }`}
                >
                  {acc.type.replace('_', ' ')}
                </span>
              </div>

              <div
                className={`text-xl font-black font-mono mt-2 ${
                  isSelected
                    ? 'text-emerald-400'
                    : acc.running_balance < 0
                    ? 'text-rose-700'
                    : 'text-slate-900'
                }`}
              >
                {formatCurrencyINR(acc.running_balance)}
              </div>

              <div
                className={`mt-1.5 flex items-center justify-between text-[11px] font-mono ${
                  isSelected ? 'text-slate-400' : 'text-slate-500'
                }`}
              >
                <span>In: +{formatCurrencyINR(acc.total_inflow)}</span>
                <span>Out: -{formatCurrencyINR(acc.total_outflow)}</span>
              </div>
            </button>
          );
        })}
      </div>

      {/* SELECTED ACCOUNT REGISTER */}
      {selectedAccount && (
        <Card
          title={
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {accountIcon(selectedAccount.type)}
                <span>
                  {selectedAccount.name} — Register &amp; Running Balance ({transactions.length})
                </span>
              </div>
              <Button
                size="sm"
                variant="outline"
                onClick={() => openReconcileModal(selectedAccount)}
                leftIcon={<Scale className="w-3.5 h-3.5" />}
              >
                Reconcile Balance
              </Button>
            </div>
          }
          subtitle={`Current System Balance: ${formatCurrencyINR(
            selectedAccount.running_balance
          )} (Opening ${formatCurrencyINR(selectedAccount.opening_balance)})`}
        >
          {loading ? (
            <div className="py-10 text-center">
              <Loader2 className="w-5 h-5 animate-spin mx-auto text-blue-600 mb-2" />
              <p className="text-xs text-slate-500">Loading register...</p>
            </div>
          ) : transactions.length === 0 ? (
            <p className="text-sm text-slate-500 py-8 text-center">
              No transactions posted to {selectedAccount.name} yet.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 font-bold uppercase tracking-wider">
                    <th className="py-3 px-4">Date (IST)</th>
                    <th className="py-3 px-4">Type / Category</th>
                    <th className="py-3 px-4">Counterpart / Method</th>
                    <th className="py-3 px-4">Notes</th>
                    <th className="py-3 px-4 text-right">Amount</th>
                    <th className="py-3 px-4 text-right">Running Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {transactions.map((t) => {
                    const isVoid = t.status === 'void';
                    const isIn = t.direction === 'IN';
                    return (
                      <tr
                        key={`${t.id}-${t.direction}`}
                        className={`hover:bg-slate-50/70 ${isVoid ? 'opacity-55' : ''}`}
                      >
                        <td className="py-2.5 px-4 font-mono font-bold text-slate-900 whitespace-nowrap">
                          {t.txn_date}
                        </td>
                        <td className="py-2.5 px-4">
                          <div className="flex items-center gap-1.5">
                            <Badge
                              size="sm"
                              variant={
                                t.kind === 'transfer'
                                  ? 'purple'
                                  : isIn
                                  ? 'success'
                                  : 'danger'
                              }
                            >
                              {t.kind.toUpperCase()}
                            </Badge>
                            <span className="font-bold text-slate-900">{t.category_name}</span>
                          </div>
                        </td>
                        <td className="py-2.5 px-4 text-slate-700">
                          <div>{t.counterpart_account_name || t.payment_method || '—'}</div>
                          {t.driver_name && (
                            <span className="text-[11px] text-slate-500">{t.driver_name}</span>
                          )}
                        </td>
                        <td className="py-2.5 px-4 max-w-xs truncate text-slate-600">
                          {t.notes || t.reference_no || '—'}
                        </td>
                        <td
                          className={`py-2.5 px-4 text-right font-mono font-black whitespace-nowrap ${
                            isVoid
                              ? 'line-through text-slate-400'
                              : isIn
                              ? 'text-emerald-700'
                              : 'text-rose-700'
                          }`}
                        >
                          {isIn ? '+' : '-'}
                          {formatCurrencyINR(t.amount)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono font-bold text-slate-900 whitespace-nowrap">
                          {formatCurrencyINR(t.running_balance)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {/* RECENT RECONCILIATIONS */}
      {reconciliations.length > 0 && (
        <Card title="Recent Account Reconciliations" subtitle="Audit trail comparing system balance vs real counted balance">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 font-bold uppercase">
                  <th className="py-2.5 px-4">Date</th>
                  <th className="py-2.5 px-4">Account</th>
                  <th className="py-2.5 px-4 text-right">System</th>
                  <th className="py-2.5 px-4 text-right">Real Counted</th>
                  <th className="py-2.5 px-4 text-right">Difference</th>
                  <th className="py-2.5 px-4">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {reconciliations.map((r) => (
                  <tr key={r.id}>
                    <td className="py-2.5 px-4 font-mono text-slate-900">{r.reconcile_date}</td>
                    <td className="py-2.5 px-4 font-bold text-slate-900">{r.account_name}</td>
                    <td className="py-2.5 px-4 text-right font-mono text-slate-600">
                      {formatCurrencyINR(r.system_balance)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono font-bold text-slate-900">
                      {formatCurrencyINR(r.real_balance)}
                    </td>
                    <td
                      className={`py-2.5 px-4 text-right font-mono font-black ${
                        Math.abs(r.difference) < 0.01
                          ? 'text-emerald-700'
                          : r.difference > 0
                          ? 'text-blue-700'
                          : 'text-rose-700'
                      }`}
                    >
                      {r.difference > 0 ? '+' : ''}
                      {formatCurrencyINR(r.difference)}
                    </td>
                    <td className="py-2.5 px-4 text-slate-500">{r.notes || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* + TRANSFER MODAL */}
      <Modal
        isOpen={isTransferOpen}
        onClose={() => setIsTransferOpen(false)}
        title="Transfer Between Accounts"
        maxWidth="md"
      >
        <form onSubmit={handleSubmitTransfer} className="space-y-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">From Account *</label>
              <select
                value={fromAccId}
                onChange={(e) => setFromAccId(e.target.value)}
                required
                className="w-full h-11 px-3 rounded-xl border border-slate-300 text-xs font-semibold text-slate-900 bg-white"
              >
                <option value="">Select Source Account</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({formatCurrencyINR(a.running_balance)})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">To Account *</label>
              <select
                value={toAccId}
                onChange={(e) => setToAccId(e.target.value)}
                required
                className="w-full h-11 px-3 rounded-xl border border-slate-300 text-xs font-semibold text-slate-900 bg-white"
              >
                <option value="">Select Destination Account</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({formatCurrencyINR(a.running_balance)})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Date (IST) *</label>
              <input
                type="date"
                value={txDate}
                onChange={(e) => setTxDate(e.target.value)}
                required
                className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm font-mono text-slate-900"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Amount (₹) *</label>
              <input
                type="number"
                inputMode="decimal"
                step="0.01"
                min="0.01"
                value={txAmount}
                onChange={(e) => setTxAmount(e.target.value)}
                required
                className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm font-mono font-bold text-slate-900"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Method</label>
              <input
                type="text"
                value={txMethod}
                onChange={(e) => setTxMethod(e.target.value)}
                className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm text-slate-900"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Reference No (Optional)</label>
              <input
                type="text"
                value={txRef}
                onChange={(e) => setTxRef(e.target.value)}
                placeholder="e.g. UTR / receipt #"
                className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm text-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Notes *</label>
              <input
                type="text"
                value={txNotes}
                onChange={(e) => setTxNotes(e.target.value)}
                placeholder="e.g. Weekly Uber payout"
                required
                className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm text-slate-900"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setIsTransferOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" isLoading={busy}>
              Confirm Transfer
            </Button>
          </div>
        </form>
      </Modal>

      {/* RECONCILE MODAL */}
      <Modal
        isOpen={isReconcileOpen}
        onClose={() => setIsReconcileOpen(false)}
        title="Reconcile Account Balance"
        maxWidth="sm"
      >
        <form onSubmit={handleConfirmReconcile} className="space-y-3.5">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Account</label>
            <select
              value={recAccountId}
              onChange={(e) => {
                const nextId = e.target.value;
                setRecAccountId(nextId);
                const found = accounts.find((a) => a.id === nextId);
                if (found) setRecRealBalance(String(found.running_balance));
              }}
              className="w-full h-11 px-3 rounded-xl border border-slate-300 text-xs font-semibold text-slate-900 bg-white"
            >
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </div>

          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-600">System Running Balance</span>
            <span className="font-mono font-black text-slate-900">
              {formatCurrencyINR(recSystemBalance)}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Real Balance (₹) *</label>
              <input
                type="number"
                inputMode="decimal"
                step="0.01"
                value={recRealBalance}
                onChange={(e) => setRecRealBalance(e.target.value)}
                required
                className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm font-mono font-bold text-slate-900"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Date (IST)</label>
              <input
                type="date"
                value={recDate}
                onChange={(e) => setRecDate(e.target.value)}
                required
                className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm font-mono text-slate-900"
              />
            </div>
          </div>

          <div
            className={`p-3 rounded-xl border flex items-center justify-between text-xs font-bold ${
              Math.abs(recDifference) < 0.01
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-amber-50 border-amber-300 text-amber-950'
            }`}
          >
            <span>Difference (Real − System)</span>
            <span className="font-mono text-sm">
              {recDifference > 0 ? '+' : ''}
              {formatCurrencyINR(recDifference)}
            </span>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Notes</label>
            <input
              type="text"
              value={recNotes}
              onChange={(e) => setRecNotes(e.target.value)}
              placeholder="e.g. Bank statement check / Cash box count"
              className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm text-slate-900"
            />
          </div>

          {Math.abs(recDifference) >= 0.01 && (
            <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={recPostAdj}
                onChange={(e) => setRecPostAdj(e.target.checked)}
                className="mt-0.5 w-4 h-4 rounded border-slate-300 text-blue-600"
              />
              <span>Post balancing adjustment entry so system balance matches real balance</span>
            </label>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" onClick={() => setIsReconcileOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" isLoading={busy}>
              Save Reconciliation
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
