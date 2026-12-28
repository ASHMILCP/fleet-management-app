'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { FleetStore } from '@/lib/store';
import { Profile } from '@/types';
import { formatCurrencyINR, getTodayDateIST } from '@/lib/timezone';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { ScanButton } from '@/components/shared/ScanButton';
import { PayrollRunPanel } from '@/components/admin/PayrollRunPanel';
import { AI_HIGHLIGHT_INPUT_CLASS, ExpenseScanData } from '@/lib/scan';
import type {
  DriverAdvance,
  DriverMonthlyPaySummary,
  DriverPayPlan,
  NavyEveningRules,
  UberDaySlab,
} from '@/lib/server/payEngine';
import {
  Wallet,
  Calendar,
  UserCheck,
  Save,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Plus,
  Trash2,
  Sparkles,
  Award,
  IndianRupee,
  TrendingUp,
} from 'lucide-react';

interface ApiPaySummaryResponse extends DriverMonthlyPaySummary {
  advances_list?: DriverAdvance[];
  payroll_status?: 'OPEN' | 'APPROVED';
  reg_quota?: { limit: number; used: number; remaining: number };
}

export const DriverSalaryTab: React.FC = () => {
  const todayIST = getTodayDateIST();
  const [drivers, setDrivers] = useState<Profile[]>([]);
  const [selectedDriverId, setSelectedDriverId] = useState<string>('');
  const [selectedMonth, setSelectedMonth] = useState<string>(todayIST.slice(0, 7));

  const [summary, setSummary] = useState<ApiPaySummaryResponse | null>(null);
  const [plansHistory, setPlansHistory] = useState<DriverPayPlan[]>([]);
  const [tableMissingWarning, setTableMissingWarning] = useState<boolean>(false);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [successMsg, setSuccessMsg] = useState<string>('');

  // Editable Pay Plan Form State
  const [effectiveFrom, setEffectiveFrom] = useState<string>(`${todayIST.slice(0, 7)}-01`);
  const [monthlySalary, setMonthlySalary] = useState<string>('15000');
  const [paidLeaves, setPaidLeaves] = useState<string>('3');
  const [lopPerDay, setLopPerDay] = useState<string>('500');
  const [carryOverLeave, setCarryOverLeave] = useState<boolean>(false);
  const [monthlyRegLimit, setMonthlyRegLimit] = useState<string>('5');
  const [monthlyBonus, setMonthlyBonus] = useState<string>('1000');
  const [payrollStatus, setPayrollStatus] = useState<'OPEN' | 'APPROVED'>('OPEN');
  const [isUpdatingPayroll, setIsUpdatingPayroll] = useState<boolean>(false);
  const [slabs, setSlabs] = useState<UberDaySlab[]>([
    { from: 2000, to: 2500, pct: 20 },
    { from: 2500, to: 3000, pct: 30 },
    { from: 3000, to: null, pct: 40 },
  ]);
  const [navyRules, setNavyRules] = useState<NavyEveningRules>({
    below_min: 500,
    mid_to: 1000,
    mid_pct: 20,
    high_from: 1000,
    high_first_cap: 1250,
    high_first_pct: 25,
    high_mid_to: 1500,
    high_mid_pct: 40,
    high_above_pct: 50,
  });
  const [planNotes, setPlanNotes] = useState<string>('');
  const [isSavingPlan, setIsSavingPlan] = useState<boolean>(false);

  // Add Advance Form State (supports Enter manually / Scan with AI)
  const [advDate, setAdvDate] = useState<string>(todayIST);
  const [advAmount, setAdvAmount] = useState<string>('');
  const [advMethod, setAdvMethod] = useState<string>('Cash');
  const [advFromAccountId, setAdvFromAccountId] = useState<string>('');
  const [advNote, setAdvNote] = useState<string>('');
  const [advAiFields, setAdvAiFields] = useState<Set<string>>(new Set());
  const [isSavingAdvance, setIsSavingAdvance] = useState<boolean>(false);
  const [openAdvanceBalance, setOpenAdvanceBalance] = useState<number>(0);
  const [moneyAccounts, setMoneyAccounts] = useState<Array<{ id: string; name: string; type: string }>>([]);

  const loadDriversAndInitialData = useCallback(async () => {
    await FleetStore.syncWithSupabase();
    const list = FleetStore.getDrivers().filter((d) => d.is_active);
    const allDrivers = list.length > 0 ? list : FleetStore.getDrivers();
    setDrivers(allDrivers);
    if (allDrivers.length > 0 && !selectedDriverId) {
      setSelectedDriverId(allDrivers[0].id);
    }
  }, [selectedDriverId]);

  useEffect(() => {
    loadDriversAndInitialData();
  }, [loadDriversAndInitialData]);

  const populateFormFromPlan = (p: DriverPayPlan) => {
    setEffectiveFrom(p.effective_from || `${selectedMonth}-01`);
    setMonthlySalary(String(p.monthly_salary ?? 15000));
    setPaidLeaves(String(p.paid_leaves ?? 3));
    setLopPerDay(String(p.lop_per_day ?? 500));
    setCarryOverLeave(Boolean(p.carry_over_leave ?? false));
    setMonthlyRegLimit(String(p.monthly_reg_limit ?? 5));
    setMonthlyBonus(String(p.monthly_bonus ?? 1000));
    if (Array.isArray(p.uber_day_slabs) && p.uber_day_slabs.length > 0) {
      setSlabs(p.uber_day_slabs.map((s) => ({ ...s })));
    }
    if (p.navy_evening_rules) {
      setNavyRules({ ...p.navy_evening_rules });
    }
    setPlanNotes(p.notes || '');
  };

  const loadPayData = useCallback(async () => {
    if (!selectedDriverId || !selectedMonth) return;
    setIsLoading(true);
    setErrorMsg('');
    try {
      const [sumRes, planRes, advRes, accRes] = await Promise.all([
        fetch(
          `/api/accounts/pay-summary?driverId=${encodeURIComponent(selectedDriverId)}&month=${encodeURIComponent(
            selectedMonth
          )}`
        ),
        fetch(`/api/accounts/pay-plans?driverId=${encodeURIComponent(selectedDriverId)}`),
        fetch(`/api/accounts/advances?driverId=${encodeURIComponent(selectedDriverId)}`),
        fetch(`/api/admin/accounts/ledger?kind=income&status=posted`),
      ]);

      const sumJson = await sumRes.json();
      if (!sumRes.ok) {
        throw new Error(sumJson?.error || 'Failed to compute monthly salary summary');
      }
      setSummary(sumJson);
      if (sumJson.payroll_status) setPayrollStatus(sumJson.payroll_status);
      if (sumJson.reg_quota?.limit !== undefined) setMonthlyRegLimit(String(sumJson.reg_quota.limit));
      if (sumJson.plan) {
        populateFormFromPlan(sumJson.plan);
      }

      if (planRes.ok) {
        const planJson = await planRes.json();
        setPlansHistory(Array.isArray(planJson.plans) ? planJson.plans : []);
        setTableMissingWarning(Boolean(planJson.tableMissing));
      }
      if (advRes.ok) {
        const advJson = await advRes.json();
        setOpenAdvanceBalance(Number(advJson.open_balance || 0));
      }
      if (accRes.ok) {
        const accJson = await accRes.json();
        const accs = Array.isArray(accJson.accounts) ? accJson.accounts : [];
        setMoneyAccounts(accs);
        if (accs.length > 0 && !advFromAccountId) {
          const cashAcc = accs.find((a: any) => a.type === 'cash') || accs[0];
          if (cashAcc) setAdvFromAccountId(cashAcc.id);
        }
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Error loading server pay data');
    } finally {
      setIsLoading(false);
    }
  }, [selectedDriverId, selectedMonth]);

  useEffect(() => {
    if (selectedDriverId) {
      loadPayData();
    }
  }, [selectedDriverId, selectedMonth, loadPayData]);

  const handleSavePayPlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDriverId) return;
    setIsSavingPlan(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await fetch('/api/accounts/pay-plans', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          driver_id: selectedDriverId,
          effective_from: effectiveFrom,
          monthly_salary: Number(monthlySalary),
          paid_leaves: Number(paidLeaves),
          lop_per_day: Number(lopPerDay),
          carry_over_leave: carryOverLeave,
          monthly_reg_limit: Number(monthlyRegLimit),
          monthly_bonus: Number(monthlyBonus),
          uber_day_slabs: slabs,
          navy_evening_rules: navyRules,
          notes: planNotes.trim() || null,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error || 'Failed to save pay plan');
      }
      setSuccessMsg(`Saved pay plan effective ${effectiveFrom}`);
      await loadPayData();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not save pay plan');
    } finally {
      setIsSavingPlan(false);
    }
  };

  const handleDeletePlan = async (planId: string) => {
    if (!window.confirm('Delete this effective-dated pay plan?')) return;
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await fetch(`/api/accounts/pay-plans?id=${encodeURIComponent(planId)}`, {
        method: 'DELETE',
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Delete failed');
      setSuccessMsg('Deleted pay plan entry');
      await loadPayData();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to delete pay plan');
    }
  };

  const handleAddAdvance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDriverId) return;
    const amt = parseFloat(advAmount);
    if (isNaN(amt) || amt <= 0) {
      setErrorMsg('Enter an advance amount greater than ₹0');
      return;
    }
    setIsSavingAdvance(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await fetch('/api/accounts/advances', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          driver_id: selectedDriverId,
          given_date: advDate,
          advance_date: advDate,
          amount: amt,
          method: advMethod,
          from_account_id: advFromAccountId || null,
          reason: advNote.trim() || null,
          note: advNote.trim() || null,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Failed to record advance');
      setAdvAmount('');
      setAdvNote('');
      setAdvAiFields(new Set());
      setSuccessMsg('Recorded driver salary advance and posted Transfer to driver wallet.');
      await loadPayData();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not record advance');
    } finally {
      setIsSavingAdvance(false);
    }
  };

  const handleDeleteAdvance = async (advId: string) => {
    if (!window.confirm('Remove this advance record?')) return;
    try {
      const res = await fetch(`/api/accounts/advances?id=${encodeURIComponent(advId)}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        await loadPayData();
      }
    } catch {
      // ignore
    }
  };

  const handleToggleDayOverride = async (leaveDate: string, targetType: 'paid' | 'lop') => {
    if (!selectedDriverId) return;
    const reason = window.prompt(
      `Switch ${leaveDate} to ${targetType === 'paid' ? 'Paid Leave' : 'LOP'}?\nEnter a required reason:`
    );
    if (!reason || reason.trim().length < 2) return;
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await fetch('/api/accounts/day-leave-override', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          driver_id: selectedDriverId,
          leave_date: leaveDate,
          leave_type: targetType,
          reason: reason.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Could not update day status');
      setSuccessMsg(`Updated ${leaveDate} to ${targetType === 'paid' ? 'Paid Leave' : 'LOP'}`);
      await loadPayData();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to update leave type');
    }
  };

  const handleSavePayrollSetting = async (nextStatus: 'OPEN' | 'APPROVED') => {
    setIsUpdatingPayroll(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await fetch('/api/accounts/payroll-status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          month: selectedMonth,
          status: nextStatus,
          monthly_reg_limit: Number(monthlyRegLimit || 5),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Failed to update month payroll status');
      setPayrollStatus(nextStatus);
      setSuccessMsg(
        `Month ${selectedMonth} payroll set to ${nextStatus} (reg limit ${monthlyRegLimit}/month).`
      );
      await loadPayData();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not update payroll status');
    } finally {
      setIsUpdatingPayroll(false);
    }
  };

  const selectedDriver = drivers.find((d) => d.id === selectedDriverId);

  return (
    <div className="space-y-6">
      {/* HEADER */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-blue-700 mb-1">
            <Wallet className="w-4 h-4" />
            <span>Accounts &rarr; Driver Salary</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
            Driver Salary, Incentives &amp; Pay Plans
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Server-calculated salary, Uber slabs, Navy evening incentives, attendance bonus, reimbursements &amp; advances
          </p>
        </div>

        <Button
          variant="outline"
          size="md"
          onClick={loadPayData}
          disabled={isLoading}
          leftIcon={<RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />}
        >
          Recalculate
        </Button>
      </div>

      {tableMissingWarning && (
        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-300 text-amber-900 text-xs font-semibold flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div>
            `driver_pay_plans` / `driver_advances` tables have not been created in Supabase yet. Run{' '}
            <code>supabase/driver_pay_plans.sql</code> in Supabase SQL Editor to enable saving custom pay plans and advances. (Showing standard default ₹15,000 plan calculations meanwhile.)
          </div>
        </div>
      )}

      {errorMsg && (
        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {successMsg && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* FILTER BAR: DRIVER & MONTH */}
      <Card>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5 flex items-center gap-1.5">
              <UserCheck className="w-3.5 h-3.5 text-blue-600" />
              <span>Driver</span>
            </label>
            <select
              value={selectedDriverId}
              onChange={(e) => setSelectedDriverId(e.target.value)}
              className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-sm font-semibold text-slate-900 focus:ring-2 focus:ring-blue-500 focus:outline-none"
            >
              {drivers.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.full_name} {d.username ? `(@${d.username})` : ''}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5 flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-blue-600" />
              <span>Pay Month (IST) &amp; Payroll Lock</span>
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="month"
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
                className="flex-1 min-w-[150px] px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-sm font-mono font-bold text-slate-900 focus:ring-2 focus:ring-blue-500 focus:outline-none"
              />
              <Button
                type="button"
                size="sm"
                variant={payrollStatus === 'APPROVED' ? 'outline' : 'secondary'}
                disabled={isUpdatingPayroll}
                onClick={() =>
                  handleSavePayrollSetting(payrollStatus === 'APPROVED' ? 'OPEN' : 'APPROVED')
                }
              >
                {payrollStatus === 'APPROVED' ? 'Payroll Approved (Reopen)' : 'Approve Month Payroll'}
              </Button>
            </div>
          </div>
        </div>
      </Card>

      {/* MONTH SUMMARY KPI CARDS (STRICTLY FROM SERVER API) */}
      {summary && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
            <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs">
              <span className="text-[11px] font-bold text-slate-500 uppercase block">Days Worked</span>
              <div className="text-2xl font-black text-slate-900 mt-1 font-mono">
                {summary.totals.days_worked}
              </div>
              <span className="text-[11px] text-slate-400">of {summary.evaluated_days} days</span>
            </div>

            <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs">
              <span className="text-[11px] font-bold text-slate-500 uppercase block">Leave / LOP</span>
              <div
                className={`text-2xl font-black mt-1 font-mono ${
                  summary.totals.lop_days > 0 ? 'text-rose-700' : 'text-slate-900'
                }`}
              >
                {summary.totals.paid_leave_days}P / {summary.totals.lop_days}L
              </div>
              <span className="text-[11px] text-slate-500">
                {summary.totals.lop_days > 0
                  ? `${summary.totals.lop_days} LOP (-${formatCurrencyINR(summary.totals.lop_deduction)})`
                  : `${summary.totals.paid_leaves_allowed} paid allowed`}
              </span>
            </div>

            <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs">
              <span className="text-[11px] font-bold text-slate-500 uppercase block">Salary Earned</span>
              <div className="text-xl font-black text-slate-900 mt-1 font-mono">
                {formatCurrencyINR(summary.totals.salary_earned)}
              </div>
              <span className="text-[11px] text-slate-400">
                Base {formatCurrencyINR(summary.totals.salary_base)}
              </span>
            </div>

            <div className="bg-white p-4 rounded-2xl border border-emerald-200 shadow-xs bg-emerald-50/20">
              <span className="text-[11px] font-bold text-emerald-700 uppercase block">Incentives</span>
              <div className="text-xl font-black text-emerald-800 mt-1 font-mono">
                {formatCurrencyINR(summary.totals.incentives)}
              </div>
              <span className="text-[11px] text-emerald-600">Uber + Navy Eve</span>
            </div>

            <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs">
              <span className="text-[11px] font-bold text-slate-500 uppercase flex items-center gap-1">
                <Award className="w-3 h-3 text-amber-500" />
                <span>Bonus</span>
              </span>
              <div className="mt-1.5">
                <Badge
                  variant={summary.totals.bonus_status === 'ELIGIBLE' ? 'success' : 'danger'}
                  size="sm"
                >
                  {summary.totals.bonus_status === 'ELIGIBLE'
                    ? `+${formatCurrencyINR(summary.totals.bonus_amount)}`
                    : 'FORFEITED'}
                </Badge>
              </div>
              <span className="text-[10px] text-slate-400 block mt-1">
                Requires 0 LOP days
              </span>
            </div>

            <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs">
              <span className="text-[11px] font-bold text-slate-500 uppercase block">Reimbursements</span>
              <div className="text-xl font-black text-blue-700 mt-1 font-mono">
                {formatCurrencyINR(summary.totals.reimbursements)}
              </div>
              <span className="text-[11px] text-slate-400">Approved expenses</span>
            </div>

            <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs">
              <span className="text-[11px] font-bold text-slate-500 uppercase block">Advances</span>
              <div className="text-xl font-black text-rose-700 mt-1 font-mono">
                -{formatCurrencyINR(summary.totals.advances)}
              </div>
              <span className="text-[11px] text-slate-400">Deducted</span>
            </div>

            <div className="bg-slate-900 text-white p-4 rounded-2xl border border-slate-800 shadow-sm">
              <span className="text-[11px] font-bold text-emerald-300 uppercase block">Net Total</span>
              <div className="text-xl font-black text-white mt-1 font-mono">
                {formatCurrencyINR(summary.totals.total)}
              </div>
              <span className="text-[10px] text-slate-300 block">
                {selectedDriver?.full_name || 'Driver'}
              </span>
            </div>
          </div>

          {/* PER-DAY BREAKDOWN TABLE */}
          <Card
            title={
              <div className="flex items-center gap-2">
                <TrendingUp className="w-5 h-5 text-emerald-600" />
                <span>
                  Daily Breakdown — {selectedMonth} ({summary.days.length} days evaluated)
                </span>
              </div>
            }
            subtitle="All dates anchored to shift START date in Asia/Kolkata (IST). Day type is NAVY if any Navy shift occurred on that day."
          >
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 text-slate-600 text-xs uppercase font-bold tracking-wider border-b border-slate-200">
                  <tr>
                    <th className="py-3 px-4">Date (IST)</th>
                    <th className="py-3 px-4">Day Type</th>
                    <th className="py-3 px-4 text-right">Uber Earnings (₹)</th>
                    <th className="py-3 px-4 text-right">Incentive (₹)</th>
                    <th className="py-3 px-4 text-right">Leave Override</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {summary.days.map((d) => (
                    <tr key={d.date} className="hover:bg-slate-50/60">
                      <td className="py-2.5 px-4 font-mono text-xs font-bold text-slate-900">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span>{d.date}</span>
                          {d.is_regularised && (
                            <span className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 text-[10px] font-bold">
                              Regularised
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-4">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge
                            variant={
                              d.day_type === 'NAVY' || d.day_type === 'PACKAGE'
                                ? 'info'
                                : d.day_type === 'UBER'
                                ? 'success'
                                : d.day_type === 'PAID_LEAVE'
                                ? 'warning'
                                : d.day_type === 'LOP'
                                ? 'danger'
                                : 'neutral'
                            }
                            size="sm"
                          >
                            {d.day_type === 'PAID_LEAVE' ? 'PAID LEAVE' : d.day_type === 'OFF_PAID' ? 'OFF · CAR RENTED (PAID)' : d.day_type}
                          </Badge>
                          {d.override_reason && (
                            <span className="text-[10px] text-slate-500 italic">
                              ({d.override_reason})
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono text-xs font-semibold text-slate-800">
                        {d.uber_earnings > 0 ? formatCurrencyINR(d.uber_earnings) : '₹0.00'}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono text-xs font-black text-emerald-700">
                        {d.incentive > 0 ? formatCurrencyINR(d.incentive) : '₹0.00'}
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        {d.day_type === 'LOP' ? (
                          <button
                            type="button"
                            onClick={() => handleToggleDayOverride(d.date, 'paid')}
                            className="text-[11px] font-bold px-2 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200"
                          >
                            Mark Paid Leave
                          </button>
                        ) : d.day_type === 'PAID_LEAVE' ? (
                          <button
                            type="button"
                            onClick={() => handleToggleDayOverride(d.date, 'lop')}
                            className="text-[11px] font-bold px-2 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200"
                          >
                            Mark LOP
                          </button>
                        ) : (
                          <span className="text-[11px] text-slate-400">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          {/* RUN PAYROLL & PAYSLIP WORKSPACE */}
          {selectedDriverId && (
            <PayrollRunPanel
              driverId={selectedDriverId}
              driverName={selectedDriver?.full_name || 'Driver'}
              month={selectedMonth}
              openAdvanceBalance={openAdvanceBalance}
              moneyAccounts={moneyAccounts}
              onPayrollChanged={loadPayData}
            />
          )}
        </div>
      )}

      {/* SETTINGS & ADVANCES GRID */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* PAY PLAN EDITOR (2 cols) */}
        <div className="lg:col-span-2">
          <Card
            title={
              <div className="flex items-center gap-2">
                <Sparkles className="w-5 h-5 text-blue-600" />
                <span>Driver Pay Plan Settings</span>
              </div>
            }
            subtitle={`Configure monthly salary, paid leaves, Uber day slabs, Navy evening rules & bonus for ${
              selectedDriver?.full_name || 'selected driver'
            }`}
          >
            <form onSubmit={handleSavePayPlan} className="space-y-5">
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">
                    Effective From *
                  </label>
                  <input
                    type="date"
                    value={effectiveFrom}
                    onChange={(e) => setEffectiveFrom(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-mono text-slate-900"
                    required
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">
                    Monthly Salary (₹)
                  </label>
                  <input
                    type="number"
                    step="1"
                    min="0"
                    value={monthlySalary}
                    onChange={(e) => setMonthlySalary(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm font-mono font-bold text-slate-900"
                    required
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">
                    Paid Leaves
                  </label>
                  <input
                    type="number"
                    step="1"
                    min="0"
                    value={paidLeaves}
                    onChange={(e) => setPaidLeaves(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm font-mono font-bold text-slate-900"
                    required
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">
                    LOP / Day (₹)
                  </label>
                  <input
                    type="number"
                    step="1"
                    min="0"
                    value={lopPerDay}
                    onChange={(e) => setLopPerDay(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm font-mono font-bold text-slate-900"
                    required
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">
                    Monthly Bonus (₹)
                  </label>
                  <input
                    type="number"
                    step="1"
                    min="0"
                    value={monthlyBonus}
                    onChange={(e) => setMonthlyBonus(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm font-mono font-bold text-slate-900"
                    required
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50 p-3 rounded-xl border border-slate-200">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">
                    Monthly Regularisation Limit
                  </label>
                  <input
                    type="number"
                    step="1"
                    min="0"
                    value={monthlyRegLimit}
                    onChange={(e) => setMonthlyRegLimit(e.target.value)}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-mono font-bold text-slate-900"
                    required
                  />
                </div>
                <div className="flex items-center justify-between px-3 py-2 bg-white border border-slate-200 rounded-xl">
                  <div>
                    <span className="text-xs font-bold text-slate-800 block">Carry Over Unused Leave</span>
                    <span className="text-[11px] text-slate-500">Disabled per policy (resets monthly)</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={carryOverLeave}
                    onChange={(e) => setCarryOverLeave(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 text-blue-600"
                  />
                </div>
              </div>

              {/* UBER DAY SLABS */}
              <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black uppercase text-slate-800">
                    Uber Day Slabs (Days with NO Navy Shift)
                  </span>
                  <button
                    type="button"
                    onClick={() => setSlabs((prev) => [...prev, { from: 3000, to: null, pct: 40 }])}
                    className="text-xs font-bold text-blue-600 hover:underline flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Slab</span>
                  </button>
                </div>
                <div className="space-y-2">
                  {slabs.map((slab, idx) => (
                    <div key={idx} className="grid grid-cols-7 gap-2 items-center">
                      <input
                        type="number"
                        value={slab.from}
                        onChange={(e) => {
                          const next = [...slabs];
                          next[idx] = { ...next[idx], from: Number(e.target.value || 0) };
                          setSlabs(next);
                        }}
                        placeholder="From ₹"
                        className="col-span-2 px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono"
                      />
                      <input
                        type="number"
                        value={slab.to ?? ''}
                        onChange={(e) => {
                          const next = [...slabs];
                          const v = e.target.value.trim();
                          next[idx] = { ...next[idx], to: v === '' ? null : Number(v) };
                          setSlabs(next);
                        }}
                        placeholder="No cap"
                        className="col-span-2 px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono"
                      />
                      <input
                        type="number"
                        step="0.5"
                        value={slab.pct}
                        onChange={(e) => {
                          const next = [...slabs];
                          next[idx] = { ...next[idx], pct: Number(e.target.value || 0) };
                          setSlabs(next);
                        }}
                        placeholder="%"
                        className="col-span-2 px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono font-bold"
                      />
                      <button
                        type="button"
                        onClick={() => setSlabs((prev) => prev.filter((_, i) => i !== idx))}
                        className="p-1.5 text-slate-400 hover:text-rose-600 flex justify-center"
                        title="Remove slab"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* NAVY EVENING RULES */}
              <div className="p-3.5 rounded-2xl bg-blue-50/50 border border-blue-200 space-y-2.5">
                <span className="text-xs font-black uppercase text-blue-950 block">
                  Navy Evening Uber Incentive Rules (Navy Days)
                </span>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                  <div>
                    <label className="text-[10px] font-bold text-slate-600 block">Min Cutoff (₹)</label>
                    <input
                      type="number"
                      value={navyRules.below_min}
                      onChange={(e) => setNavyRules({ ...navyRules, below_min: Number(e.target.value || 0) })}
                      className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg font-mono"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-slate-600 block">Mid Slab % (500–999)</label>
                    <input
                      type="number"
                      value={navyRules.mid_pct}
                      onChange={(e) => setNavyRules({ ...navyRules, mid_pct: Number(e.target.value || 0) })}
                      className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg font-mono"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-slate-600 block">High Start (₹)</label>
                    <input
                      type="number"
                      value={navyRules.high_from}
                      onChange={(e) => setNavyRules({ ...navyRules, high_from: Number(e.target.value || 0) })}
                      className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg font-mono"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-slate-600 block">First Cap (₹)</label>
                    <input
                      type="number"
                      value={navyRules.high_first_cap}
                      onChange={(e) => setNavyRules({ ...navyRules, high_first_cap: Number(e.target.value || 0) })}
                      className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg font-mono"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-slate-600 block">0–1250 %</label>
                    <input
                      type="number"
                      value={navyRules.high_first_pct}
                      onChange={(e) => setNavyRules({ ...navyRules, high_first_pct: Number(e.target.value || 0) })}
                      className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg font-mono"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-slate-600 block">Mid Cap (₹)</label>
                    <input
                      type="number"
                      value={navyRules.high_mid_to}
                      onChange={(e) => setNavyRules({ ...navyRules, high_mid_to: Number(e.target.value || 0) })}
                      className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg font-mono"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-slate-600 block">1250–1500 %</label>
                    <input
                      type="number"
                      value={navyRules.high_mid_pct}
                      onChange={(e) => setNavyRules({ ...navyRules, high_mid_pct: Number(e.target.value || 0) })}
                      className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg font-mono"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-slate-600 block">Above 1500 %</label>
                    <input
                      type="number"
                      value={navyRules.high_above_pct}
                      onChange={(e) => setNavyRules({ ...navyRules, high_above_pct: Number(e.target.value || 0) })}
                      className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg font-mono"
                    />
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">
                  Plan Notes (Optional)
                </label>
                <input
                  type="text"
                  value={planNotes}
                  onChange={(e) => setPlanNotes(e.target.value)}
                  placeholder="e.g. Standard Dec 2026 incentive plan"
                  className="w-full px-3.5 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm text-slate-900"
                />
              </div>

              <div className="flex justify-end">
                <Button type="submit" variant="primary" isLoading={isSavingPlan} leftIcon={<Save className="w-4 h-4" />}>
                  Save Driver Pay Plan
                </Button>
              </div>
            </form>

            {plansHistory.length > 0 && (
              <div className="mt-6 pt-4 border-t border-slate-200 space-y-2">
                <span className="text-xs font-bold uppercase text-slate-600 block">
                  Saved Plan History ({plansHistory.length})
                </span>
                <div className="space-y-2">
                  {plansHistory.map((p) => (
                    <div
                      key={p.id}
                      className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs"
                    >
                      <div>
                        <span className="font-mono font-bold text-slate-900">Effective {p.effective_from}</span>
                        <span className="text-slate-500 ml-2">
                          Salary {formatCurrencyINR(p.monthly_salary)} • {p.paid_leaves} paid leaves • Bonus{' '}
                          {formatCurrencyINR(p.monthly_bonus)}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeletePlan(p.id)}
                        className="p-1.5 text-slate-400 hover:text-rose-600"
                        title="Delete Plan"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </Card>
        </div>

        {/* DRIVER ADVANCES (1 col) */}
        <div className="space-y-4">
          <Card
            title={
              <div className="flex items-center gap-2">
                <IndianRupee className="w-5 h-5 text-rose-600" />
                <span>Salary Advances</span>
              </div>
            }
            subtitle="Record cash/UPI salary advances deducted from monthly payout"
          >
            <form onSubmit={handleAddAdvance} className="space-y-3">
              <ScanButton
                formType="expense"
                onScanned={(data: ExpenseScanData) => {
                  const filled = new Set<string>();
                  if (data.amount !== null) {
                    setAdvAmount(String(data.amount));
                    filled.add('amount');
                  }
                  if (data.date !== null) {
                    setAdvDate(data.date);
                    filled.add('date');
                  }
                  if (data.bill_no !== null) {
                    setAdvNote(`Ref: ${data.bill_no}`);
                    filled.add('note');
                  }
                  if (filled.size > 0) setAdvAiFields(filled);
                }}
                hasScannedValues={advAiFields.size > 0}
                resetKey={`${selectedDriverId}-${selectedMonth}`}
              />

              <div>
                <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">
                  Advance Date (IST)
                </label>
                <input
                  type="date"
                  value={advDate}
                  onChange={(e) => setAdvDate(e.target.value)}
                  className={`w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-mono ${
                    advAiFields.has('date') ? AI_HIGHLIGHT_INPUT_CLASS : ''
                  }`}
                  required
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">
                  Amount (₹) *
                </label>
                <input
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  min="1"
                  value={advAmount}
                  onChange={(e) => setAdvAmount(e.target.value)}
                  placeholder="e.g. 2000"
                  className={`w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm font-mono font-bold ${
                    advAiFields.has('amount') ? AI_HIGHLIGHT_INPUT_CLASS : ''
                  }`}
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">
                    Method
                  </label>
                  <select
                    value={advMethod}
                    onChange={(e) => setAdvMethod(e.target.value)}
                    className="w-full px-2.5 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-900"
                  >
                    <option value="Cash">Cash</option>
                    <option value="UPI">UPI</option>
                    <option value="Bank Transfer">Bank Transfer</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">
                    From Account
                  </label>
                  <select
                    value={advFromAccountId}
                    onChange={(e) => setAdvFromAccountId(e.target.value)}
                    className="w-full px-2.5 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-900"
                  >
                    <option value="">Default Cash/Bank</option>
                    {moneyAccounts.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">
                  Reason / Note
                </label>
                <input
                  type="text"
                  value={advNote}
                  onChange={(e) => setAdvNote(e.target.value)}
                  placeholder="e.g. GPay advance (Transfer, not Expense)"
                  className={`w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs ${
                    advAiFields.has('note') ? AI_HIGHLIGHT_INPUT_CLASS : ''
                  }`}
                />
              </div>

              <Button type="submit" variant="primary" className="w-full" isLoading={isSavingAdvance}>
                + Advance (Post Transfer)
              </Button>
            </form>

            <div className="mt-5 pt-4 border-t border-slate-200 space-y-2">
              <div className="flex items-center justify-between text-xs font-bold uppercase text-slate-600">
                <span>Advances in {selectedMonth} ({summary?.advances_list?.length || 0})</span>
                <span className="text-rose-700 font-mono">Open: {formatCurrencyINR(openAdvanceBalance)}</span>
              </div>
              {!summary?.advances_list || summary.advances_list.length === 0 ? (
                <p className="text-xs text-slate-400 py-2">No advances recorded this month.</p>
              ) : (
                <div className="space-y-1.5">
                  {summary.advances_list.map((a) => (
                    <div
                      key={a.id}
                      className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs"
                    >
                      <div>
                        <div className="font-mono font-bold text-slate-900">
                          {formatCurrencyINR(a.amount)}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {a.advance_date} {a.note ? `• ${a.note}` : ''}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeleteAdvance(a.id)}
                        className="p-1.5 text-slate-400 hover:text-rose-600"
                        title="Delete advance"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
