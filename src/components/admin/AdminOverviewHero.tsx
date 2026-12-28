'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { CalendarDays, KeyRound, RefreshCw, Wrench } from 'lucide-react';
import { getTodayDateIST } from '@/lib/timezone';
import { FleetStore } from '@/lib/store';

const inr = (n: number | null | undefined) =>
  `₹${Math.round(Number(n || 0)).toLocaleString('en-IN')}`;

export interface ServiceAlert {
  vehicleId: string;
  reg: string;
  overdue: boolean;
  kmRemaining: number;
}

interface Props {
  refreshKey?: number;
  isRefreshing: boolean;
  onRefresh: () => void;
  onOpenAdmin: () => void;
  onLogService: () => void;
  onMarkService: (vehicleId: string) => void;
  liveCount: number;
  pendingExpensesCount: number;
  pendingExpensesTotal: number;
  openIssuesCount: number;
  serviceAlerts: ServiceAlert[];
}

export const AdminOverviewHero: React.FC<Props> = (p) => {
  const today = getTodayDateIST();
  const month = today.slice(0, 7);
  const [dash, setDash] = useState<any>(null);
  const [auto, setAuto] = useState<any>(null);
  const [requests, setRequests] = useState<{ leave_pending: number; regularisation_pending: number } | null>(null);
  const [loading, setLoading] = useState(true);
  // Driver pay earned so far, from the same pay engine the driver app uses
  const [payToDateExact, setPayToDateExact] = useState<number | null>(null);
  const [payTried, setPayTried] = useState(false);
  const [driverFlags, setDriverFlags] = useState<
    Array<{ id: string; name: string; lopDates: string[]; missingDates: string[]; lopCut: number }>
  >([]);

  const load = async () => {
    setLoading(true);
    const get = (url: string) => fetch(url).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    // A daily rent that is still running earns a new day every day. Loading the rentals brings its total
    // and its ledger days up to date, so the income below (from the ledger) includes today's rent.
    await get(`/api/admin/rentals?from=${month}-01&to=${today}`);
    const [d, a, r] = await Promise.all([
      get(`/api/admin/accounts/dashboard?month=${month}`),
      get(`/api/admin/accounts/automation?navyMonth=${month}`),
      get('/api/accounts/pending-counts'),
    ]);
    setDash(d && !d.tableMissing ? d : null);
    setAuto(a && !a.automationMissing ? a : null);
    setRequests(r);
    setLoading(false);
    try {
      let drivers = FleetStore.getDrivers();
      if (!drivers.length) {
        await FleetStore.syncWithSupabase();
        drivers = FleetStore.getDrivers();
      }
      const results = await Promise.all(
        drivers.map((drv) =>
          get(`/api/accounts/pay-summary?driverId=${encodeURIComponent(drv.id)}&month=${month}&view=driver_mtd`).then(
            (j: any) => ({ drv, j })
          )
        )
      );
      const sums = results.map(({ j }) =>
        j?.totals
          ? // Same figure the driver sees ("earned so far": salary + incentive, bonus once payroll is approved)
            // plus reimbursements owed to him, which are a cost to you
            Number(j.totals.earned_so_far ?? Number(j.totals.salary_earned || 0) + Number(j.totals.incentives || 0)) +
            Number(j.totals.reimbursements ?? j.reimbursements ?? 0)
          : null
      );
      const valid = sums.filter((x): x is number => typeof x === 'number');
      setPayToDateExact(valid.length ? valid.reduce((acc, x) => acc + x, 0) : null);
      // Days that need fixing: LOP (no shift, no leave) and Uber days with no earnings entered
      setDriverFlags(
        results
          .filter(({ j }) => Array.isArray(j?.days))
          .map(({ drv, j }) => {
            const past = (j.days as any[]).filter((d) => d.date < today);
            const lopDates = past.filter((d) => d.day_type === 'LOP').map((d) => d.date);
            return {
              id: drv.id,
              name: (drv.full_name || 'Driver').split(' ')[0],
              lopDates,
              missingDates: past.filter((d) => d.day_type === 'UBER' && Number(d.uber_earnings || 0) === 0).map((d) => d.date),
              lopCut: lopDates.length * Number(j.totals?.lop_per_day || 500),
            };
          })
          .filter((f) => f.lopDates.length || f.missingDates.length)
      );
    } catch {
      setPayToDateExact(null);
    } finally {
      setPayTried(true);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.refreshKey]);

  const top = dash?.topCards;
  const share = dash?.charts?.incomeShare;
  const unit = dash?.perUnit;
  const navyPct = share?.total ? Math.max(0, Math.min(100, share.navyPct)) : 0;
  const uberPct = share?.total ? Math.max(0, Math.min(100 - navyPct, share.uberPct)) : 0;
  const pkgPct = share?.total ? Math.max(0, Math.min(100 - navyPct - uberPct, share.packagePct || 0)) : 0;
  const rentPct = share?.total ? Math.max(0, Math.min(100 - navyPct - uberPct - pkgPct, share.rentPct || 0)) : 0;
  const rentAmt = Number(share?.rent || 0);
  const pkgAmt = Number(share?.package || 0);
  const salaryPct = top?.payrollExpense ? (top.salaryExpense / top.payrollExpense) * 100 : 0;

  // Mid-month, count only the salary earned so far (income is only month-to-date too).
  const dayOfMonth = Number(today.slice(8, 10));
  const daysInMonth = Number(dash?.daysInMonth || 30);
  const salaryToDate = top ? (top.salaryExpense * Math.min(dayOfMonth, daysInMonth)) / daysInMonth : 0;
  const payToDate =
    payToDateExact !== null
      ? payToDateExact
      : top
      ? salaryToDate + (top.incentiveExpense || 0) + (top.bonusExpense || 0) + (top.reimbursementExpense || 0)
      : 0;
  const netToDate = top ? top.totalIncome - top.operatingExpense - payToDate : 0;
  // Don't show a rough pay / net figure first and then jump: wait for the exact pay figure
  const payReady = payToDateExact !== null || payTried;

  const bills = (auto?.bills || []) as any[];
  const overdueBills = bills.filter((b) => b.overdue);
  const pendingReq = (requests?.leave_pending || 0) + (requests?.regularisation_pending || 0);

  const attention: Array<{ text: string; href?: string; onClick?: () => void; tone: 'warn' | 'info' }> = [];
  for (const s of p.serviceAlerts) {
    attention.push({
      text: s.overdue
        ? `${s.reg}: service overdue by ${Math.abs(s.kmRemaining).toLocaleString('en-IN')} km`
        : `${s.reg}: service due in ${s.kmRemaining.toLocaleString('en-IN')} km`,
      onClick: () => p.onMarkService(s.vehicleId),
      tone: 'warn',
    });
  }
  const shortDay = (d: string) => new Date(`${d}T00:00:00+05:30`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
  for (const f of driverFlags) {
    if (f.lopDates.length)
      attention.push({
        text: `${f.name}: ${f.lopDates.length} LOP day(s) (${f.lopDates.map(shortDay).join(', ')}) · ${inr(f.lopCut)} will be cut`,
        href: '/admin/calendar',
        tone: 'warn',
      });
    if (f.missingDates.length)
      attention.push({
        text: `${f.name}: Uber earnings missing on ${f.missingDates.map(shortDay).join(', ')}`,
        href: '/admin/calendar',
        tone: 'warn',
      });
  }
  const billsNoAmount = ((auto?.recurring || []) as any[]).filter((b) => !Number(b.amount || 0));
  if (billsNoAmount.length)
    attention.push({
      text: `${billsNoAmount.length} recurring bill(s) have no amount yet (${billsNoAmount
        .slice(0, 3)
        .map((b) => String(b.title || b.name || 'Bill').split(' – ')[0])
        .join(', ')}${billsNoAmount.length > 3 ? '…' : ''})`,
      href: '/admin/accounts',
      tone: 'info',
    });
  if (overdueBills.length)
    attention.push({ text: `${overdueBills.length} bill(s) overdue`, href: '/admin/accounts', tone: 'warn' });
  if (bills.length - overdueBills.length > 0)
    attention.push({
      text: `${bills.length - overdueBills.length} bill(s) due soon`,
      href: '/admin/accounts',
      tone: 'info',
    });
  if (pendingReq)
    attention.push({ text: `${pendingReq} leave / regularisation request(s)`, href: '/admin/requests', tone: 'info' });
  if (p.pendingExpensesCount)
    attention.push({
      text: `${p.pendingExpensesCount} expense(s) waiting for approval (${inr(p.pendingExpensesTotal)})`,
      href: '/admin/requests',
      tone: 'info',
    });
  if (p.openIssuesCount)
    attention.push({ text: `${p.openIssuesCount} driver-reported issue(s)`, href: '/admin/reports?tab=service', tone: 'warn' });

  const dateLabel = new Intl.DateTimeFormat('en-IN', {
    weekday: 'long',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  }).format(new Date());

  const smallBtn =
    'h-11 px-4 rounded-xl border border-slate-300 bg-white text-sm font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-2';

  return (
    <div className="space-y-5">
      {/* HEADER */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <span className="text-sm text-fp-muted">{dateLabel} · IST</span>
          <h1 className="text-2xl sm:text-[26px] font-extrabold text-fp-text">Fleet overview</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/admin/calendar" className={smallBtn}>
            <CalendarDays className="w-4 h-4" /> Calendar
          </Link>
          <button type="button" className={smallBtn} onClick={p.onLogService}>
            <Wrench className="w-4 h-4" /> Log service
          </button>
          <button type="button" className={smallBtn} onClick={p.onOpenAdmin}>
            <KeyRound className="w-4 h-4" /> Admin account
          </button>
          <button
            type="button"
            className="h-11 px-4 rounded-xl bg-fp-basic text-white text-sm font-semibold flex items-center gap-2 hover:opacity-90 disabled:opacity-50"
            onClick={() => {
              FleetStore.markDataChanged();
              p.onRefresh();
              load();
            }}
            disabled={p.isRefreshing}
          >
            <RefreshCw className={`w-4 h-4 ${p.isRefreshing || loading ? 'animate-spin' : ''}`} />
            {p.isRefreshing ? 'Syncing…' : 'Refresh'}
          </button>
        </div>
      </div>

      {/* NAVY HERO */}
      <section className="bg-fp-hero text-white rounded-fpCard p-5 sm:p-6 flex flex-col gap-4">
        {loading && !dash ? (
          <div className="space-y-4 animate-pulse">
            <div className="h-4 w-64 rounded bg-fp-heroTile" />
            <div className="h-11 w-48 rounded bg-fp-heroTile" />
            <div className="h-4 w-full rounded bg-fp-heroTile" />
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="h-16 rounded-fpTile bg-fp-heroTile" />
              ))}
            </div>
          </div>
        ) : !dash ? (
          <div className="text-sm text-fp-heroLabel">
            Month figures appear here once the Accounts tables are set up.{' '}
            <Link href="/admin/accounts" className="underline text-white">
              Open Accounts
            </Link>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap justify-between items-baseline gap-2">
              <span className="text-sm text-fp-heroLabel">
                {dash.monthLabel} so far · net after fuel and driver pay to date
              </span>
              <span className="text-[13px] text-fp-heroLabel">
                {Number(top.odometerKm || 0).toLocaleString('en-IN')} km · ₹{Number(unit?.fuelPerKm || 0).toFixed(2)} fuel per km
              </span>
            </div>
            <div className={`text-4xl sm:text-[44px] font-extrabold tracking-tight ${netToDate < 0 ? 'text-rose-300' : ''}`}>
              {payReady ? (netToDate < 0 ? '−' : '') + inr(Math.abs(netToDate)) : '…'}
            </div>
            <div
              role="img"
              aria-label={`Income ${inr(share?.total)}: Navy ${inr(share?.navy)}, Uber ${inr(share?.uber)}${pkgAmt > 0 ? `, Package ${inr(pkgAmt)}` : ''}${rentAmt > 0 ? `, Rent ${inr(rentAmt)}` : ''}`}
              className="flex h-4 rounded-lg overflow-hidden bg-fp-heroTile"
            >
              <div className="bg-fp-basic" style={{ width: `${navyPct}%` }} />
              <div className="bg-fp-incentive" style={{ width: `${uberPct}%` }} />
              {pkgPct > 0 && <div className="bg-sky-400" style={{ width: `${pkgPct}%` }} />}
              {rentPct > 0 && <div className="bg-indigo-400" style={{ width: `${rentPct}%` }} />}
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
              <div className="bg-fp-heroTile rounded-fpTile p-3 flex flex-col gap-1">
                <span className="flex items-center gap-1.5 text-xs text-fp-heroLabel">
                  <span className="w-2 h-2 rounded-full bg-fp-basic" /> Navy
                </span>
                <span className="text-lg font-bold">{inr(share?.navy)}</span>
              </div>
              <div className="bg-fp-heroTile rounded-fpTile p-3 flex flex-col gap-1">
                <span className="flex items-center gap-1.5 text-xs text-fp-heroLabel">
                  <span className="w-2 h-2 rounded-full bg-fp-incentive" /> Uber
                </span>
                <span className="text-lg font-bold">{inr(share?.uber)}</span>
                {pkgAmt > 0 && (
                  <span className="flex items-center gap-1.5 text-[11px] text-fp-heroLabel">
                    <span className="w-2 h-2 rounded-full bg-sky-400" /> + Package {inr(pkgAmt)}
                  </span>
                )}
                {rentAmt > 0 && (
                  <span className="flex items-center gap-1.5 text-[11px] text-fp-heroLabel">
                    <span className="w-2 h-2 rounded-full bg-indigo-400" /> + Rent {inr(rentAmt)}
                  </span>
                )}
              </div>
              <div className="bg-fp-heroTile rounded-fpTile p-3 flex flex-col gap-1">
                <span className="text-xs text-fp-heroLabel">Fuel &amp; running costs</span>
                <span className="text-lg font-bold">{inr(top.operatingExpense)}</span>
              </div>
              <div className="bg-fp-heroTile rounded-fpTile p-3 flex flex-col gap-1">
                <span className="text-xs text-fp-heroLabel">Driver pay to date</span>
                <span className="text-lg font-bold">{payReady ? inr(payToDate) : '…'}</span>
              </div>
            </div>
          </>
        )}
      </section>

      {/* THREE CARDS */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <section className="bg-fp-card border border-fp-border rounded-fpCard p-5 flex flex-col gap-2.5">
          <h2 className="text-[15px] font-bold text-fp-text">Live shifts</h2>
          <span className="text-3xl font-extrabold text-fp-text">{p.liveCount}</span>
          <span className="text-[13px] text-fp-muted">
            {p.liveCount === 0 ? 'No driver on duty right now' : 'Driver(s) on duty — see below'}
          </span>
        </section>

        <section className="bg-fp-card border border-fp-border rounded-fpCard p-5 flex flex-col gap-2.5">
          <div className="flex justify-between items-center">
            <h2 className="text-[15px] font-bold text-fp-text">Driver pay this month</h2>
            <span className="text-xs text-fp-muted">Full month, estimated</span>
          </div>
          {loading && !dash ? (
            <div className="h-16 rounded-lg bg-slate-100 animate-pulse" />
          ) : (
            <>
              <span className="text-3xl font-extrabold text-fp-text">{inr(top?.payrollExpense)}</span>
              <div className="flex h-2.5 rounded-full overflow-hidden bg-slate-100">
                <div className="bg-fp-basic" style={{ width: `${salaryPct}%` }} />
                <div className="bg-fp-incentive" style={{ width: `${Math.max(0, 100 - salaryPct)}%` }} />
              </div>
              <span className="text-[13px] text-slate-700">
                Basic {inr(top?.salaryExpense)} · Incentive {inr((top?.incentiveExpense || 0) + (top?.bonusExpense || 0))}
              </span>
            </>
          )}
        </section>

        <section className="bg-fp-card border border-fp-border rounded-fpCard p-5 flex flex-col gap-2.5">
          <h2 className="text-[15px] font-bold text-fp-text">Needs your attention</h2>
          {attention.length === 0 ? (
            <span className="text-sm text-fp-successText bg-fp-successBg px-3 py-2 rounded-lg">All clear</span>
          ) : (
            attention.slice(0, 8).map((a, i) => {
              const cls = `text-sm px-3 py-2 rounded-lg text-left ${
                a.tone === 'warn' ? 'bg-fp-tipBg text-orange-800' : 'bg-slate-100 text-slate-700'
              }`;
              return a.href ? (
                <Link key={i} href={a.href} className={`${cls} hover:underline`}>
                  {a.text}
                </Link>
              ) : (
                <button key={i} type="button" onClick={a.onClick} className={`${cls} hover:underline`}>
                  {a.text}
                </button>
              );
            })
          )}
        </section>
      </div>
    </div>
  );
};
