'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { formatCurrencyINR, getTodayDateIST } from '@/lib/timezone';
import { Card } from '@/components/ui/Card';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Banknote,
  Building2,
  CalendarClock,
  Fuel,
  Gauge,
  Landmark,
  RefreshCw,
  TrendingUp,
  UserCheck,
  Users,
  Wallet,
  Wrench,
} from 'lucide-react';

interface DashboardData {
  tableMissing?: boolean;
  month: string;
  monthLabel: string;
  daysInMonth: number;
  filters: {
    vehicles: Array<{ id: string; registration_number: string; model?: string }>;
    drivers: Array<{ id: string; full_name: string; username?: string }>;
  };
  topCards: {
    totalIncome: number;
    totalExpense: number;
    operatingExpense: number;
    payrollExpense: number;
    salaryExpense: number;
    incentiveExpense: number;
    bonusExpense: number;
    reimbursementExpense: number;
    netProfit: number;
    marginPct: number;
    odometerKm: number; // our km (renter km left out)
    rentalKm?: number; // night rent km, renter paid, not costed
    profitPerKm: number;
  };
  moneyPosition: {
    cashInHand: number;
    bankBalance: number;
    cashWithDrivers: number;
    navyPending: number;
    salaryPayable: number;
    salaryPayableBreakdown: { runsDue: number; currentMonthEst: number };
    advancesOutstanding: number;
    billsDue15Days: number;
    billsDueCount: number;
    billsDueList: Array<{
      id: string;
      due_date: string;
      category: string;
      amount: number;
      vehicle_reg?: string | null;
      notes?: string | null;
      is_overdue: boolean;
    }>;
  };
  perUnit: {
    incomePerKm: number;
    fuelPerKm: number;
    fuelMeasured?: number;
    fuelOutsideReadings?: number;
    fuelExpense: number;
    serviceReservePerKm: number;
    serviceActualPerKm: number;
    actualServiceExpense: number;
    workingDays: number;
    driverCostPerWorkingDay: number;
    navyDays: number;
    netPerNavyDay: number;
    navyTotalNet: number;
    uberDays: number;
    netPerUberDay: number;
    uberTotalNet: number;
  };
  charts: {
    dailySeries: Array<{
      date: string;
      day: string;
      income: number;
      expense: number;
      opsExpense: number;
      payrollAlloc: number;
      net: number;
    }>;
    expenseByCategory: Array<{
      category: string;
      group: string;
      amount: number;
      operatingAmount: number;
      payrollAmount: number;
      pct: number;
    }>;
    last6Months: Array<{
      month: string;
      label: string;
      income: number;
      expense: number;
      netProfit: number;
    }>;
    incomeShare: {
      navy: number;
      uber: number;
      other: number;
      total: number;
      navyPct: number;
      uberPct: number;
      otherPct: number;
      rent?: number;
      rentPct?: number;
      package?: number;
      packagePct?: number;
    };
  };
}

function DashboardSkeleton() {
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[0, 1, 2, 3].map((i) => (
          <div
            key={`sk-top-${i}`}
            className="bg-white rounded-2xl border border-slate-200/80 p-5 animate-pulse space-y-3"
          >
            <div className="h-3 w-24 bg-slate-200 rounded" />
            <div className="h-7 w-32 bg-slate-200 rounded" />
            <div className="h-3 w-36 bg-slate-100 rounded" />
          </div>
        ))}
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
        {[0, 1, 2, 3, 4, 5, 6].map((i) => (
          <div
            key={`sk-pos-${i}`}
            className="bg-white rounded-2xl border border-slate-200/80 p-4 animate-pulse space-y-2.5"
          >
            <div className="h-3 w-20 bg-slate-200 rounded" />
            <div className="h-6 w-24 bg-slate-200 rounded" />
            <div className="h-2.5 w-16 bg-slate-100 rounded" />
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        {[0, 1, 2, 3, 4].map((i) => (
          <div
            key={`sk-unit-${i}`}
            className="bg-white rounded-2xl border border-slate-200/80 p-4 animate-pulse space-y-2.5"
          >
            <div className="h-3 w-24 bg-slate-200 rounded" />
            <div className="h-6 w-20 bg-slate-200 rounded" />
            <div className="h-2.5 w-28 bg-slate-100 rounded" />
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {[0, 1, 2, 3].map((i) => (
          <div
            key={`sk-chart-${i}`}
            className="bg-white rounded-2xl border border-slate-200/80 p-5 animate-pulse space-y-4"
          >
            <div className="h-4 w-44 bg-slate-200 rounded" />
            <div className="h-52 w-full bg-slate-100 rounded-xl" />
          </div>
        ))}
      </div>
    </div>
  );
}

function DailyLineChart({
  series,
}: {
  series: DashboardData['charts']['dailySeries'];
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const w = 640;
  const h = 220;
  const padL = 46;
  const padR = 16;
  const padT = 18;
  const padB = 28;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const maxVal = Math.max(
    1000,
    ...series.map((d) => Math.max(d.income, d.expense))
  );
  const niceMax = Math.ceil(maxVal / 500) * 500;
  const xStep = series.length > 1 ? plotW / (series.length - 1) : plotW;

  const getX = (i: number) => padL + i * xStep;
  const getY = (v: number) => padT + plotH - (v / niceMax) * plotH;

  const incPoints = series.map((d, i) => `${getX(i).toFixed(1)},${getY(d.income).toFixed(1)}`).join(' ');
  const expPoints = series.map((d, i) => `${getX(i).toFixed(1)},${getY(d.expense).toFixed(1)}`).join(' ');

  const gridTicks = [0, 0.25, 0.5, 0.75, 1];
  const hovered = hoverIdx !== null ? series[hoverIdx] : null;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-4">
          <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
            Daily Income
          </span>
          <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700">
            <span className="w-2.5 h-2.5 rounded-full bg-rose-500" />
            Daily Expense (incl. driver pay share)
          </span>
        </div>
        {hovered ? (
          <div className="text-[11px] font-bold bg-slate-900 text-white px-2.5 py-1 rounded-lg">
            {hovered.date}: In {formatCurrencyINR(hovered.income)} · Out{' '}
            {formatCurrencyINR(hovered.expense)} · Net {formatCurrencyINR(hovered.net)}
          </div>
        ) : (
          <span className="text-[11px] text-slate-400">Hover a day to inspect</span>
        )}
      </div>

      <div className="w-full overflow-x-auto">
        <svg viewBox={`0 0 ${w} ${h}`} className="w-full min-w-[480px] h-56 select-none">
          {gridTicks.map((t) => {
            const val = Math.round(niceMax * t);
            const y = getY(val);
            return (
              <g key={t}>
                <line
                  x1={padL}
                  y1={y}
                  x2={w - padR}
                  y2={y}
                  stroke="#e2e8f0"
                  strokeDasharray={t === 0 ? undefined : '3 3'}
                />
                <text
                  x={padL - 6}
                  y={y + 3}
                  textAnchor="end"
                  className="fill-slate-400 text-[10px] font-mono"
                >
                  {val >= 1000 ? `${(val / 1000).toFixed(1)}k` : val}
                </text>
              </g>
            );
          })}

          {series.length > 0 && (
            <>
              <polyline
                fill="none"
                stroke="#10b981"
                strokeWidth="2.5"
                strokeLinejoin="round"
                strokeLinecap="round"
                points={incPoints}
              />
              <polyline
                fill="none"
                stroke="#f43f5e"
                strokeWidth="2.2"
                strokeLinejoin="round"
                strokeLinecap="round"
                points={expPoints}
              />
            </>
          )}

          {series.map((d, i) => {
            const x = getX(i);
            const showLabel = i === 0 || i === series.length - 1 || (i + 1) % 5 === 0;
            return (
              <g key={d.date}>
                {showLabel && (
                  <text
                    x={x}
                    y={h - 8}
                    textAnchor="middle"
                    className="fill-slate-400 text-[10px] font-mono"
                  >
                    {d.day}
                  </text>
                )}
                {hoverIdx === i && (
                  <>
                    <line
                      x1={x}
                      y1={padT}
                      x2={x}
                      y2={padT + plotH}
                      stroke="#94a3b8"
                      strokeDasharray="2 2"
                    />
                    <circle cx={x} cy={getY(d.income)} r={4} fill="#10b981" stroke="#fff" strokeWidth={1.5} />
                    <circle cx={x} cy={getY(d.expense)} r={4} fill="#f43f5e" stroke="#fff" strokeWidth={1.5} />
                  </>
                )}
                <rect
                  x={x - xStep / 2}
                  y={padT}
                  width={Math.max(8, xStep)}
                  height={plotH}
                  fill="transparent"
                  onMouseEnter={() => setHoverIdx(i)}
                  onMouseLeave={() => setHoverIdx(null)}
                />
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}

function SixMonthProfitChart({
  months,
}: {
  months: DashboardData['charts']['last6Months'];
}) {
  const w = 540;
  const h = 220;
  const padL = 48;
  const padR = 16;
  const padT = 20;
  const padB = 34;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const maxAbs = Math.max(
    1000,
    ...months.map((m) => Math.abs(m.netProfit))
  );
  const hasNeg = months.some((m) => m.netProfit < 0);
  const maxPos = Math.max(1000, ...months.map((m) => Math.max(0, m.netProfit)));
  const maxNegAbs = hasNeg ? Math.max(500, ...months.map((m) => Math.max(0, -m.netProfit))) : 0;
  const totalSpan = maxPos + maxNegAbs || maxAbs;
  const zeroY = padT + (maxPos / totalSpan) * plotH;

  const colW = plotW / Math.max(1, months.length);
  const barW = Math.min(44, colW * 0.54);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between text-xs text-slate-500">
        <span>Monthly Net Profit (Income − All Expenses incl. Payroll)</span>
        <div className="flex items-center gap-3 font-semibold">
          <span className="inline-flex items-center gap-1 text-emerald-700">
            <span className="w-2.5 h-2.5 rounded bg-emerald-500" /> Profit
          </span>
          <span className="inline-flex items-center gap-1 text-rose-700">
            <span className="w-2.5 h-2.5 rounded bg-rose-500" /> Loss
          </span>
        </div>
      </div>

      <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-56 select-none">
        <line x1={padL} y1={zeroY} x2={w - padR} y2={zeroY} stroke="#cbd5e1" strokeWidth="1.2" />
        <text
          x={padL - 6}
          y={zeroY + 3}
          textAnchor="end"
          className="fill-slate-400 text-[10px] font-mono"
        >
          0
        </text>
        <text
          x={padL - 6}
          y={padT + 8}
          textAnchor="end"
          className="fill-slate-400 text-[10px] font-mono"
        >
          ₹{Math.round(maxPos / 1000)}k
        </text>

        {months.map((m, idx) => {
          const cx = padL + idx * colW + colW / 2;
          const barH = Math.max(2, (Math.abs(m.netProfit) / totalSpan) * plotH);
          const isPos = m.netProfit >= 0;
          const y = isPos ? zeroY - barH : zeroY;
          const labelY = isPos ? Math.max(padT + 10, y - 5) : Math.min(h - padB + 10, y + barH + 11);

          return (
            <g key={m.month}>
              <rect
                x={cx - barW / 2}
                y={y}
                width={barW}
                height={barH}
                rx={6}
                fill={isPos ? '#10b981' : '#f43f5e'}
              />
              <text
                x={cx}
                y={labelY}
                textAnchor="middle"
                className={`text-[10px] font-bold ${
                  isPos ? 'fill-emerald-700' : 'fill-rose-700'
                }`}
              >
                {m.netProfit === 0
                  ? '₹0'
                  : `${m.netProfit < 0 ? '-' : ''}₹${(Math.abs(m.netProfit) / 1000).toFixed(1)}k`}
              </text>
              <text
                x={cx}
                y={h - 10}
                textAnchor="middle"
                className="fill-slate-600 text-[10px] font-semibold"
              >
                {m.label}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function IncomeShareDonut({
  share,
}: {
  share: DashboardData['charts']['incomeShare'];
}) {
  const r = 64;
  const circ = 2 * Math.PI * r;
  const total = share.total > 0 ? share.total : 1;

  const segments = [
    { label: 'Navy Duty', value: share.navy, pct: share.navyPct, color: '#2563eb', bg: 'bg-blue-600' },
    { label: 'Uber Earnings', value: share.uber, pct: share.uberPct, color: '#10b981', bg: 'bg-emerald-500' },
    ...((share.package || 0) > 0
      ? [{ label: 'Package trips', value: share.package || 0, pct: share.packagePct || 0, color: '#0ea5e9', bg: 'bg-sky-500' }]
      : []),
    ...((share.rent || 0) > 0
      ? [{ label: 'Vehicle rent', value: share.rent || 0, pct: share.rentPct || 0, color: '#6366f1', bg: 'bg-indigo-500' }]
      : []),
    ...(share.other > 0
      ? [{ label: 'Other Income', value: share.other, pct: share.otherPct, color: '#f59e0b', bg: 'bg-amber-500' }]
      : []),
  ];

  let accDash = 0;

  return (
    <div className="flex flex-col sm:flex-row items-center justify-around gap-6 py-2">
      <div className="relative w-44 h-44 shrink-0">
        <svg viewBox="0 0 180 180" className="w-full h-full -rotate-90">
          <circle
            cx="90"
            cy="90"
            r={r}
            fill="none"
            stroke="#f1f5f9"
            strokeWidth="24"
          />
          {share.total > 0 &&
            segments.map((seg) => {
              const segLen = (seg.value / total) * circ;
              const offset = -accDash;
              accDash += segLen;
              return (
                <circle
                  key={seg.label}
                  cx="90"
                  cy="90"
                  r={r}
                  fill="none"
                  stroke={seg.color}
                  strokeWidth="24"
                  strokeDasharray={`${segLen} ${circ - segLen}`}
                  strokeDashoffset={offset}
                />
              );
            })}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
            Total Income
          </span>
          <span className="text-base font-black text-slate-900">
            {formatCurrencyINR(share.total)}
          </span>
        </div>
      </div>

      <div className="flex-1 w-full space-y-3">
        {segments.map((seg) => (
          <div
            key={seg.label}
            className="flex items-center justify-between p-3 rounded-xl bg-slate-50 border border-slate-200/80"
          >
            <div className="flex items-center gap-2.5">
              <span className={`w-3 h-3 rounded-full ${seg.bg}`} />
              <div>
                <p className="text-xs font-bold text-slate-900">{seg.label}</p>
                <p className="text-[11px] text-slate-500">{seg.pct.toFixed(1)}% share</p>
              </div>
            </div>
            <p className="text-sm font-black text-slate-900">
              {formatCurrencyINR(seg.value)}
            </p>
          </div>
        ))}
      </div>
    </div>
  );
}

export const AccountsDashboardTab: React.FC = () => {
  const todayIST = getTodayDateIST();
  const [month, setMonth] = useState<string>(todayIST.slice(0, 7));
  const [vehicleId, setVehicleId] = useState<string>('ALL');
  const [driverId, setDriverId] = useState<string>('ALL');

  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string>('');

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({
        month,
        vehicleId,
        driverId,
      });
      const res = await fetch(`/api/admin/accounts/dashboard?${qs.toString()}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Failed to load dashboard');
      setData(json);
    } catch (err: any) {
      setError(err?.message || 'Error loading accounts dashboard');
    } finally {
      setLoading(false);
    }
  }, [month, vehicleId, driverId]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  const top = data?.topCards;
  const pos = data?.moneyPosition;
  const unit = data?.perUnit;
  const charts = data?.charts;

  return (
    <div className="space-y-6">
      {/* FILTERS */}
      <Card>
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 flex-1">
            <div>
              <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">
                Month
              </label>
              <input
                type="month"
                value={month}
                onChange={(e) => setMonth(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-bold text-slate-900"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">
                Vehicle
              </label>
              <select
                value={vehicleId}
                onChange={(e) => setVehicleId(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-900"
              >
                <option value="ALL">All Vehicles</option>
                {(data?.filters?.vehicles || []).map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.registration_number} {v.model ? `(${v.model})` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">
                Driver
              </label>
              <select
                value={driverId}
                onChange={(e) => setDriverId(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-900"
              >
                <option value="ALL">All Drivers</option>
                {(data?.filters?.drivers || []).map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.full_name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {(vehicleId !== 'ALL' || driverId !== 'ALL' || month !== todayIST.slice(0, 7)) && (
              <button
                type="button"
                onClick={() => {
                  setMonth(todayIST.slice(0, 7));
                  setVehicleId('ALL');
                  setDriverId('ALL');
                }}
                className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-bold text-slate-700"
              >
                Reset Filters
              </button>
            )}
            <button
              type="button"
              onClick={loadDashboard}
              disabled={loading}
              className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
        </div>
      </Card>

      {error && (
        <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {data?.tableMissing && (
        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-300 text-amber-950 text-xs font-semibold flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div>
            Accounts tables have not been initialized yet. Run{' '}
            <code>supabase/accounts_ledger.sql</code> and{' '}
            <code>supabase/accounts_cashbook.sql</code> in Supabase SQL Editor.
          </div>
        </div>
      )}

      {/* SKELETON WHILE LOADING — NEVER ZEROS */}
      {loading ? (
        <DashboardSkeleton />
      ) : (
        top &&
        pos &&
        unit &&
        charts && (
          <>
            {/* 1. TOP SUMMARY CARDS */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-white rounded-2xl border border-slate-200 p-5">
                <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-emerald-700">
                  <span>Total Income</span>
                  <ArrowDownLeft className="w-4 h-4" />
                </div>
                <p className="text-2xl font-black text-slate-900 mt-2">
                  {formatCurrencyINR(top.totalIncome)}
                </p>
                <p className="text-[11px] text-slate-500 mt-1">
                  Navy {formatCurrencyINR(charts.incomeShare.navy)} · Uber{' '}
                  {formatCurrencyINR(charts.incomeShare.uber)}
                  {(charts.incomeShare.package || 0) > 0 ? ` · Package ${formatCurrencyINR(charts.incomeShare.package || 0)}` : ''}
                  {(charts.incomeShare.rent || 0) > 0 ? ` · Rent ${formatCurrencyINR(charts.incomeShare.rent || 0)}` : ''}
                </p>
              </div>

              <div className="bg-white rounded-2xl border border-slate-200 p-5">
                <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-rose-700">
                  <span>Total Expense</span>
                  <ArrowUpRight className="w-4 h-4" />
                </div>
                <p className="text-2xl font-black text-slate-900 mt-2">
                  {formatCurrencyINR(top.totalExpense)}
                </p>
                <p className="text-[11px] text-slate-500 mt-1">
                  Ops {formatCurrencyINR(top.operatingExpense)} · Pay{' '}
                  {formatCurrencyINR(top.payrollExpense)} (Sal + Inc + Bonus)
                </p>
              </div>

              <div
                className={`rounded-2xl border p-5 ${
                  top.netProfit >= 0
                    ? 'bg-emerald-950 text-white border-emerald-900'
                    : 'bg-rose-950 text-white border-rose-900'
                }`}
              >
                <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-slate-300">
                  <span>Net Profit</span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[11px] font-black ${
                      top.netProfit >= 0
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-rose-500/20 text-rose-300'
                    }`}
                  >
                    {top.marginPct.toFixed(1)}% margin
                  </span>
                </div>
                <p className="text-2xl font-black mt-2">
                  {formatCurrencyINR(top.netProfit)}
                </p>
                <p className="text-[11px] text-slate-300 mt-1">
                  {data.monthLabel} · Salary, incentives &amp; bonus included
                </p>
              </div>

              <div className="bg-white rounded-2xl border border-slate-200 p-5">
                <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-blue-700">
                  <span>Profit per KM</span>
                  <Gauge className="w-4 h-4" />
                </div>
                <p
                  className={`text-2xl font-black mt-2 ${
                    top.profitPerKm >= 0 ? 'text-slate-900' : 'text-rose-700'
                  }`}
                >
                  {formatCurrencyINR(top.profitPerKm)}
                  <span className="text-xs font-semibold text-slate-500"> / km</span>
                </p>
                <p className="text-[11px] text-slate-500 mt-1">
                  Based on {top.odometerKm.toLocaleString()} km we drove
                  {(top.rentalKm || 0) > 0 ? ` (+ ${top.rentalKm} km by renters, not costed)` : ''}
                </p>
              </div>
            </div>

            {/* 2. MONEY POSITION */}
            <div>
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-sm font-black text-slate-900 uppercase tracking-wider flex items-center gap-2">
                  <Wallet className="w-4 h-4 text-blue-600" />
                  <span>Money Position (Live Balances &amp; Obligations)</span>
                </h2>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
                <div className="bg-white rounded-2xl border border-slate-200 p-4">
                  <div className="flex items-center justify-between text-[11px] font-bold text-slate-500 uppercase">
                    <span>Cash in hand</span>
                    <Banknote className="w-3.5 h-3.5 text-emerald-600" />
                  </div>
                  <p className="text-lg font-black text-slate-900 mt-1.5">
                    {formatCurrencyINR(pos.cashInHand)}
                  </p>
                  <p className="text-[10px] text-slate-400 mt-0.5">Physical drawer</p>
                </div>

                <div className="bg-white rounded-2xl border border-slate-200 p-4">
                  <div className="flex items-center justify-between text-[11px] font-bold text-slate-500 uppercase">
                    <span>Bank</span>
                    <Landmark className="w-3.5 h-3.5 text-blue-600" />
                  </div>
                  <p className="text-lg font-black text-slate-900 mt-1.5">
                    {formatCurrencyINR(pos.bankBalance)}
                  </p>
                  <p className="text-[10px] text-slate-400 mt-0.5">Bank &amp; UPI</p>
                </div>

                <div className="bg-white rounded-2xl border border-slate-200 p-4">
                  <div className="flex items-center justify-between text-[11px] font-bold text-slate-500 uppercase">
                    <span>Cash w/ Drivers</span>
                    <Users className="w-3.5 h-3.5 text-amber-600" />
                  </div>
                  <p className="text-lg font-black text-amber-700 mt-1.5">
                    {formatCurrencyINR(pos.cashWithDrivers)}
                  </p>
                  <p className="text-[10px] text-slate-400 mt-0.5">Unsettled rider cash</p>
                </div>

                <div className="bg-white rounded-2xl border border-slate-200 p-4">
                  <div className="flex items-center justify-between text-[11px] font-bold text-slate-500 uppercase">
                    <span>Navy Pending</span>
                    <Building2 className="w-3.5 h-3.5 text-indigo-600" />
                  </div>
                  <p className="text-lg font-black text-indigo-700 mt-1.5">
                    {formatCurrencyINR(pos.navyPending)}
                  </p>
                  <p className="text-[10px] text-slate-400 mt-0.5">Navy receivable</p>
                </div>

                <div className="bg-white rounded-2xl border border-slate-200 p-4">
                  <div className="flex items-center justify-between text-[11px] font-bold text-slate-500 uppercase">
                    <span>Salary Payable</span>
                    <UserCheck className="w-3.5 h-3.5 text-rose-600" />
                  </div>
                  <p className="text-lg font-black text-rose-700 mt-1.5">
                    {formatCurrencyINR(pos.salaryPayable)}
                  </p>
                  <p className="text-[10px] text-slate-400 mt-0.5">
                    Runs {formatCurrencyINR(pos.salaryPayableBreakdown.runsDue)} · Est.{' '}
                    {formatCurrencyINR(pos.salaryPayableBreakdown.currentMonthEst)}
                  </p>
                </div>

                <div className="bg-white rounded-2xl border border-slate-200 p-4">
                  <div className="flex items-center justify-between text-[11px] font-bold text-slate-500 uppercase">
                    <span>Advances Out</span>
                    <TrendingUp className="w-3.5 h-3.5 text-violet-600" />
                  </div>
                  <p className="text-lg font-black text-violet-700 mt-1.5">
                    {formatCurrencyINR(pos.advancesOutstanding)}
                  </p>
                  <p className="text-[10px] text-slate-400 mt-0.5">Unrecovered advances</p>
                </div>

                <div className="bg-white rounded-2xl border border-slate-200 p-4">
                  <div className="flex items-center justify-between text-[11px] font-bold text-slate-500 uppercase">
                    <span>Bills Due (15d)</span>
                    <CalendarClock className="w-3.5 h-3.5 text-orange-600" />
                  </div>
                  <p className="text-lg font-black text-orange-700 mt-1.5">
                    {formatCurrencyINR(pos.billsDue15Days)}
                  </p>
                  <p className="text-[10px] text-slate-400 mt-0.5">
                    {pos.billsDueCount} pending bill(s)
                  </p>
                </div>
              </div>

              {pos.billsDueList.length > 0 && (
                <div className="mt-3 p-3.5 rounded-2xl bg-orange-50 border border-orange-200 flex flex-wrap items-center gap-3 text-xs text-orange-950">
                  <span className="font-bold uppercase tracking-wider text-[11px] text-orange-800">
                    Upcoming Pending Bills:
                  </span>
                  {pos.billsDueList.map((b) => (
                    <span
                      key={b.id}
                      className="px-2.5 py-1 rounded-lg bg-white border border-orange-200 font-semibold"
                    >
                      {b.due_date} · {b.category}
                      {b.vehicle_reg ? ` (${b.vehicle_reg})` : ''}: {formatCurrencyINR(b.amount)}
                      {b.is_overdue ? ' [OVERDUE]' : ''}
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* 3. PER-UNIT ECONOMICS */}
            <div>
              <h2 className="text-sm font-black text-slate-900 uppercase tracking-wider mb-3 flex items-center gap-2">
                <Gauge className="w-4 h-4 text-slate-700" />
                <span>Per-Unit Economics — {data.monthLabel}</span>
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                <div className="bg-white rounded-2xl border border-slate-200 p-4">
                  <span className="text-[11px] font-bold text-slate-500 uppercase">
                    Income per KM
                  </span>
                  <p className="text-xl font-black text-emerald-700 mt-1">
                    {formatCurrencyINR(unit.incomePerKm)}
                    <span className="text-xs font-semibold text-slate-400"> / km</span>
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1">
                    {top.odometerKm.toLocaleString()} km we drove
                  </p>
                </div>

                <div className="bg-white rounded-2xl border border-slate-200 p-4">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-slate-500 uppercase">
                      Fuel per KM
                    </span>
                    <Fuel className="w-3.5 h-3.5 text-amber-600" />
                  </div>
                  <p className="text-xl font-black text-amber-700 mt-1">
                    {formatCurrencyINR(unit.fuelPerKm)}
                    <span className="text-xs font-semibold text-slate-400"> / km</span>
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1">
                    {unit.fuelMeasured !== undefined
                      ? `${formatCurrencyINR(unit.fuelMeasured)} fuel between odometer readings${
                          (unit.fuelOutsideReadings || 0) > 0
                            ? ` · ${formatCurrencyINR(unit.fuelOutsideReadings || 0)} bought outside them not counted`
                            : ''
                        }`
                      : `Total fuel ${formatCurrencyINR(unit.fuelExpense)}`}
                  </p>
                </div>

                <div className="bg-white rounded-2xl border border-slate-200 p-4">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-slate-500 uppercase">
                      Service per KM
                    </span>
                    <Wrench className="w-3.5 h-3.5 text-blue-600" />
                  </div>
                  <p className="text-xl font-black text-blue-700 mt-1">
                    ₹0.28
                    <span className="text-xs font-semibold text-slate-400"> / km</span>
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1">
                    ₹5,500 / 20,000 km · Actual {formatCurrencyINR(unit.serviceActualPerKm)}/km
                  </p>
                </div>

                <div className="bg-white rounded-2xl border border-slate-200 p-4">
                  <span className="text-[11px] font-bold text-slate-500 uppercase">
                    Driver Cost / Working Day
                  </span>
                  <p className="text-xl font-black text-slate-900 mt-1">
                    {formatCurrencyINR(unit.driverCostPerWorkingDay)}
                    <span className="text-xs font-semibold text-slate-400"> / day</span>
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1">
                    {unit.workingDays} working day(s) · Pay {formatCurrencyINR(top.payrollExpense)}
                  </p>
                </div>

                <div className="bg-white rounded-2xl border border-slate-200 p-4">
                  <span className="text-[11px] font-bold text-slate-500 uppercase">
                    Net / Navy Day vs Uber Day
                  </span>
                  <div className="flex items-baseline gap-2 mt-1">
                    <span className="text-base font-black text-blue-700">
                      {formatCurrencyINR(unit.netPerNavyDay)}
                    </span>
                    <span className="text-xs text-slate-400 font-bold">vs</span>
                    <span className="text-base font-black text-emerald-700">
                      {formatCurrencyINR(unit.netPerUberDay)}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1">
                    Navy ({unit.navyDays}d) vs Uber ({unit.uberDays}d) after pay &amp; fuel
                  </p>
                </div>
              </div>
            </div>

            {/* 4. CHARTS */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <Card
                title="Daily Income vs Expense"
                subtitle={`${data.monthLabel} daily cash & accrued driver-pay trajectory`}
              >
                <DailyLineChart series={charts.dailySeries} />
              </Card>

              <Card
                title="Expense by Category"
                subtitle="Sorted largest first (includes Salary, Incentives & Bonus)"
              >
                {charts.expenseByCategory.length === 0 ? (
                  <div className="py-12 text-center text-xs text-slate-400">
                    No expenses recorded for {data.monthLabel}.
                  </div>
                ) : (
                  <div className="space-y-3 max-h-64 overflow-y-auto pr-1">
                    {charts.expenseByCategory.map((item) => (
                      <div key={item.category} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="font-bold text-slate-900 truncate">
                              {item.category}
                            </span>
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-semibold shrink-0">
                              {item.group}
                            </span>
                          </div>
                          <div className="font-bold text-slate-900 shrink-0 ml-2">
                            {formatCurrencyINR(item.amount)}{' '}
                            <span className="text-[11px] text-slate-400 font-semibold">
                              ({item.pct.toFixed(1)}%)
                            </span>
                          </div>
                        </div>
                        <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              item.group === 'Driver Payroll'
                                ? 'bg-indigo-600'
                                : item.group === 'Fuel'
                                ? 'bg-amber-500'
                                : 'bg-rose-500'
                            }`}
                            style={{ width: `${Math.min(100, Math.max(2, item.pct))}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Card>

              <Card
                title="Last 6 Months Net Profit"
                subtitle="Monthly P&L comparison ending on selected month"
              >
                <SixMonthProfitChart months={charts.last6Months} />
              </Card>

              <Card
                title="Navy vs Uber Income Share"
                subtitle={`Revenue mix for ${data.monthLabel}`}
              >
                <IncomeShareDonut share={charts.incomeShare} />
              </Card>
            </div>
          </>
        )
      )}
    </div>
  );
};
