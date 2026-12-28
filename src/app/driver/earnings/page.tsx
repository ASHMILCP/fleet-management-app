'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { FleetStore } from '@/lib/store';
import { LeaveRequestRecord, Profile } from '@/types';
import type { DriverMonthlyPaySummary } from '@/lib/server/payEngine';
import type { EarningsLayoutPreference } from '@/app/api/driver/preferences/route';
import { useDriverLang } from '@/lib/i18n/driver';
import { getTodayDateIST } from '@/lib/timezone';
import {
  formatINRWhole,
  getMonthDisplayName,
  MonthEarningsBarCard,
} from '@/components/driver/MonthEarningsBarCard';
import { ApplyLeaveDialog } from '@/components/driver/ApplyLeaveDialog';
import { RegulariseDayDialog } from '@/components/driver/RegulariseDayDialog';
import { PayslipsAndAdvancesCard } from '@/components/driver/PayslipsAndAdvancesCard';
import { CalendarOff, CheckCircle2, Clock, Loader2, XCircle } from 'lucide-react';

interface DriverPayApiResponse extends DriverMonthlyPaySummary {
  leave_requests?: LeaveRequestRecord[];
  leave_quota?: {
    allowed: number;
    used_paid: number;
    used_lop: number;
    remaining_paid: number;
    pending_count?: number;
  };
  reg_quota?: {
    limit: number;
    used: number;
    remaining: number;
  };
}

function formatShortDayMonth(dateStr: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return dateStr;
  const [y, m, d] = dateStr.split('-').map(Number);
  try {
    return new Intl.DateTimeFormat('en-IN', {
      day: 'numeric',
      month: 'short',
      timeZone: 'UTC',
    }).format(new Date(Date.UTC(y, m - 1, d)));
  } catch {
    return dateStr;
  }
}

export default function DriverMyEarningsPage() {
  const router = useRouter();
  const { lang, t } = useDriverLang();
  const L = (en: string, ml: string) => (lang === 'ml' ? ml : en);
  const [user, setUser] = useState<Profile | null>(null);
  const [month, setMonth] = useState<string>(getTodayDateIST().slice(0, 7));
  const [layout, setLayout] = useState<EarningsLayoutPreference>('minimal');
  const [savingLayout, setSavingLayout] = useState<boolean>(false);

  const [summary, setSummary] = useState<DriverPayApiResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string>('');
  const [isLeaveOpen, setIsLeaveOpen] = useState<boolean>(false);
  const [isRegOpen, setIsRegOpen] = useState<boolean>(false);
  const [reimbWaiting, setReimbWaiting] = useState<{ count: number; amount: number }>({ count: 0, amount: 0 });

  const loadData = useCallback(async (driverId: string, targetMonth: string) => {
    setLoading(true);
    setError('');
    try {
      const [payRes, prefRes] = await Promise.all([
        fetch(
          `/api/accounts/pay-summary?driverId=${encodeURIComponent(
            driverId
          )}&month=${encodeURIComponent(targetMonth)}&view=driver_mtd`
        ),
        fetch('/api/driver/preferences'),
      ]);

      const payJson = await payRes.json();
      if (!payRes.ok) {
        setError(payJson?.error || 'Could not load earnings');
      } else {
        setSummary(payJson);
      }

      if (prefRes.ok) {
        const prefJson = await prefRes.json();
        const serverLayout: EarningsLayoutPreference =
          prefJson.earnings_layout === 'detailed' ? 'detailed' : 'minimal';
        setLayout(serverLayout);
        if (typeof window !== 'undefined') {
          localStorage.setItem(`fleet_earnings_layout_${driverId}`, serverLayout);
        }
      }
    } catch (err: any) {
      setError(err?.message || 'Could not load earnings');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    (async () => {
      await FleetStore.syncWithSupabase();
      const cur = FleetStore.getCurrentUser();
      if (!cur?.id) {
        router.push('/login');
        return;
      }
      setUser(cur);
      if (typeof window !== 'undefined') {
        const cached = localStorage.getItem(`fleet_earnings_layout_${cur.id}`);
        if (cached === 'detailed' || cached === 'minimal') {
          setLayout(cached);
        }
      }
      await loadData(cur.id, month);
      try {
        const mine = (await FleetStore.fetchDriverExpensesAsync()).filter(
          (e) => e.driver_id === cur.id && e.status === 'PENDING' && String(e.expense_date).slice(0, 7) === month
        );
        setReimbWaiting({ count: mine.length, amount: mine.reduce((acc, e) => acc + Number(e.amount || 0), 0) });
      } catch {
        // offline
      }
    })();
  }, [month, loadData, router]);

  const handleToggleLayout = async () => {
    if (!user?.id || savingLayout) return;
    const prev = layout;
    const next: EarningsLayoutPreference = layout === 'minimal' ? 'detailed' : 'minimal';
    setLayout(next);
    if (typeof window !== 'undefined') {
      localStorage.setItem(`fleet_earnings_layout_${user.id}`, next);
    }
    setSavingLayout(true);
    try {
      const res = await fetch('/api/driver/preferences', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ earnings_layout: next }),
      });
      if (!res.ok) {
        throw new Error('Could not save view preference to server');
      }
    } catch {
      setLayout(prev);
      if (typeof window !== 'undefined') {
        localStorage.setItem(`fleet_earnings_layout_${user.id}`, prev);
      }
    } finally {
      setSavingLayout(false);
    }
  };

  const firstName = (user?.full_name || 'Driver').trim().split(/\s+/)[0] || 'Driver';
  const monthName = getMonthDisplayName(month);

  if (loading && !summary) {
    return (
      <div className="max-w-md mx-auto py-16 text-center">
        <Loader2 className="w-6 h-6 animate-spin mx-auto text-[#3b82f6] mb-2" />
        <p className="text-sm text-[#475569]">Loading {t.myEarningsTitle}...</p>
      </div>
    );
  }

  if (error && !summary) {
    return (
      <div className="max-w-md mx-auto fp-card text-center text-sm font-semibold text-rose-700">
        {error}
      </div>
    );
  }

  if (!summary) return null;

  const { totals, today, insights, plan } = summary;
  const slabFillPct =
    today.max_marker > 0
      ? Math.min(100, (Math.max(0, today.uber_earnings) / today.max_marker) * 100)
      : 0;
  const recentWorkedDays = [...summary.days]
    .reverse()
    .filter((d) => (d.day_type === 'NAVY' || d.day_type === 'UBER' || d.day_type === 'PACKAGE') && d.date !== today.date);
  const pendingLeaves = (summary.leave_requests || []).filter((l) => l.status === 'pending');

  // =========================================================================
  // MINIMAL LAYOUT (#ffffff full bleed, clean typography matching Minimal.dc)
  // =========================================================================
  if (layout === 'minimal') {
    return (
      <div className="-mx-4 -mt-4 sm:-mx-6 sm:-mt-6 lg:-mx-8 bg-[#ffffff] min-h-[calc(100vh-110px)] px-4 sm:px-6 pt-5 pb-12">
        <div className="max-w-md mx-auto space-y-5">
          {/* Minimal Header: Month + Detailed view toggle + month picker */}
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <h1 className="text-[20px] font-bold text-[#0f172a]">{monthName}</h1>
              <input
                type="month"
                aria-label="Select month"
                value={month}
                onChange={(e) => setMonth(e.target.value)}
                className="text-xs font-medium text-[#475569] bg-transparent border border-[#e2e8f0] rounded-lg px-2 py-1"
              />
            </div>

            <button
              type="button"
              onClick={handleToggleLayout}
              disabled={savingLayout}
              className="min-h-[44px] px-4 rounded-full bg-white border border-[#e2e8f0] text-xs font-semibold text-[#0f172a] hover:bg-slate-50 active:scale-95 transition-all"
            >
              {t.detailedViewBtn}
            </button>
          </div>

          {/* Month Total + 10px Bar + Legend */}
          <MonthEarningsBarCard summary={summary} variant="minimal" />

          <hr className="border-[#e2e8f0]" />

          {/* Today Summary */}
          <div className="space-y-1.5 py-1">
            <p className="text-xs font-medium text-[#475569]">{t.todayLabel}</p>
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-[28px] leading-tight font-extrabold text-[#0f172a] tabular-nums">
                {formatINRWhole(today.uber_earnings)}
              </span>
              <span className="text-base font-bold text-[#b45309] tabular-nums">
                +{formatINRWhole(today.incentive)}
              </span>
            </div>
            <p className="text-xs font-semibold text-[#b45309]">
              {!(today.is_on_shift || Number(today.uber_earnings || 0) > 0)
                ? L('Start an Uber shift to earn incentive today', 'ഇൻസെന്റീവ് നേടാൻ Uber ഷിഫ്റ്റ് തുടങ്ങുക')
                : today.next_pct !== null
                ? L(`${formatINRWhole(today.amount_to_next)} more to reach ${today.next_pct}%`, `${today.next_pct}% ആകാൻ ${formatINRWhole(today.amount_to_next)} കൂടി വേണം`)
                : L(`Top ${today.current_pct}% slab reached`, `ഏറ്റവും ഉയർന്ന ${today.current_pct}% സ്ലാബിൽ എത്തി`)}
            </p>
          </div>

          <hr className="border-[#e2e8f0]" />

          {/* One-line Monthly Bonus Status */}
          <div className="flex items-center justify-between py-1 text-sm">
            <span className="text-[#475569] font-medium">
              {formatINRWhole(plan.monthly_bonus)} {L('monthly bonus', 'മാസ ബോണസ്')}
            </span>
            <span
              className={`font-bold ${
                totals.bonus_status === 'ELIGIBLE' ? 'text-[#0f172a]' : 'text-rose-700'
              }`}
            >
              {totals.bonus_status === 'ELIGIBLE' ? t.onTrackLabel : t.missedLabel}
            </span>
          </div>

          <hr className="border-[#e2e8f0]" />

          {/* Reimbursements (simple view) */}
          <button
            type="button"
            onClick={() => router.push('/driver?open=expense')}
            className="w-full flex items-center justify-between py-1 text-sm text-left"
          >
            <span className="text-[#475569] font-medium">
              {L('Reimbursements', 'റീഇംബേഴ്സ്മെന്റ്')}
              {reimbWaiting.count > 0 ? L(` · ${reimbWaiting.count} waiting`, ` · ${reimbWaiting.count} കാത്തിരിക്കുന്നു`) : ''}
            </span>
            <span className="font-bold text-[#166534]">
              +{formatINRWhole(Number((totals as any).reimbursements || 0))} ›
            </span>
          </button>

          <hr className="border-[#e2e8f0]" />

          {/* Quick Leave & Regularise Actions (44px+ touch targets) */}
          <div className="grid grid-cols-2 gap-3 pt-1">
            <button
              type="button"
              onClick={() => setIsLeaveOpen(true)}
              className="min-h-[44px] px-3 rounded-[14px] border border-[#e2e8f0] bg-white hover:bg-slate-50 text-xs font-semibold text-[#0f172a] flex items-center justify-center gap-1.5"
            >
              <CalendarOff className="w-4 h-4 text-[#475569]" />
              <span>{t.applyLeaveBtn}</span>
            </button>
            <button
              type="button"
              onClick={() => setIsRegOpen(true)}
              className="min-h-[44px] px-3 rounded-[14px] border border-[#e2e8f0] bg-white hover:bg-slate-50 text-xs font-semibold text-[#0f172a] flex items-center justify-center gap-1.5"
            >
              <Clock className="w-4 h-4 text-[#475569]" />
              <span>{t.regulariseDayBtn}</span>
            </button>
          </div>

          {user && <PayslipsAndAdvancesCard driverId={user.id} variant="minimal" />}
        </div>

        {user && (
          <>
            <ApplyLeaveDialog
              driverId={user.id}
              isOpen={isLeaveOpen}
              onClose={() => setIsLeaveOpen(false)}
              onSubmitted={() => loadData(user.id, month)}
            />
            <RegulariseDayDialog
              driverId={user.id}
              defaultVehicleId={user.assigned_vehicle_id}
              isOpen={isRegOpen}
              onClose={() => setIsRegOpen(false)}
              onSubmitted={() => loadData(user.id, month)}
            />
          </>
        )}
      </div>
    );
  }

  // =========================================================================
  // DETAILED LAYOUT (#f4f6fb background, dark hero, 20px cards, 14px gap)
  // =========================================================================
  return (
    <div className="max-w-md mx-auto flex flex-col gap-[14px] pb-6">
      {/* Header */}
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-xs font-medium text-[#475569]">{L(`Hi ${firstName}`, `നമസ്കാരം ${firstName}`)}</p>
          <h1 className="text-[22px] leading-tight font-extrabold text-[#0f172a]">
            {t.myEarningsTitle}
          </h1>
        </div>

        <div className="flex items-center gap-2">
          <input
            type="month"
            aria-label="Select month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            className="min-h-[44px] px-2.5 rounded-full bg-white border border-[#e2e8f0] text-xs font-semibold text-[#0f172a]"
          />
          <button
            type="button"
            onClick={handleToggleLayout}
            disabled={savingLayout}
            className="min-h-[44px] px-4 rounded-full bg-white border border-[#e2e8f0] text-xs font-semibold text-[#0f172a] hover:bg-slate-50 active:scale-95 transition-all"
          >
            {t.minimalViewBtn}
          </button>
        </div>
      </div>

      {/* 1. Month Hero Card */}
      <MonthEarningsBarCard summary={summary} variant="detailed" />

      {/* 2. Today Card with Slab Bar & Markers */}
      <div className="fp-card space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-bold text-[#0f172a]">
            {t.todayLabel} &middot;{' '}
            {today.day_type === 'NAVY' ? t.navyDutyLabel : L('Uber day', 'Uber ദിവസം')}
          </span>
          {today.is_on_shift ? (
            <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-[#dcfce7] text-[#166534]">
              {t.onShiftLabel}
            </span>
          ) : (
            <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-slate-100 text-[#475569]">
              {today.uber_earnings > 0 ? L('Logged', 'രേഖപ്പെടുത്തി') : t.offDuty}
            </span>
          )}
        </div>

        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[30px] leading-none font-extrabold text-[#0f172a] tabular-nums">
            {formatINRWhole(today.uber_earnings)}
          </span>
          <span className="text-xs font-medium text-[#475569]">
            {t.incentiveLabel}{' '}
            <strong className="text-sm font-bold text-[#b45309] tabular-nums">
              {formatINRWhole(today.incentive)}
            </strong>
          </span>
        </div>

        {/* 12px Slab Bar on #e2e8f0 */}
        <div className="space-y-1.5">
          <div className="w-full h-3 rounded-full bg-[#e2e8f0] overflow-hidden">
            {slabFillPct > 0 && (
              <div
                style={{ width: `${slabFillPct}%` }}
                className="h-full bg-[#f59e0b] rounded-full transition-all duration-300"
              />
            )}
          </div>
          <div className="flex items-center justify-between gap-1 text-[11px] font-medium text-[#475569]">
            {today.markers.map((m) => (
              <span key={m.at} className="tabular-nums">
                {formatINRWhole(m.at)} &middot; {m.pct}%
              </span>
            ))}
          </div>
        </div>

        {/* Tip Panel (#fff7ed bg, #7c2d12 text) */}
        <div className="bg-[#fff7ed] text-[#7c2d12] rounded-[12px] px-3.5 py-2.5 text-xs font-semibold leading-snug">
          {!(today.is_on_shift || Number(today.uber_earnings || 0) > 0)
            ? L('Start an Uber shift to earn incentive today', 'ഇന്ന് ഇൻസെന്റീവ് നേടാൻ Uber ഷിഫ്റ്റ് തുടങ്ങുക')
            : today.next_pct !== null
            ? L(
                `${formatINRWhole(today.amount_to_next)} more and every extra rupee pays you ${today.next_pct}%`,
                `${formatINRWhole(today.amount_to_next)} കൂടി ആയാൽ അധിക തുകയ്ക്ക് ${today.next_pct}% ലഭിക്കും`
              )
            : L(
                `Every extra rupee pays you ${today.current_pct}% (top slab reached)`,
                `അധിക വരുമാനത്തിന് ${today.current_pct}% ലഭിക്കും (ഉയർന്ന സ്ലാബ്)`
              )}
        </div>
      </div>

      {/* 3. ₹1,000 Monthly Bonus Card */}
      <div className="fp-card space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-bold text-[#0f172a]">
            {formatINRWhole(plan.monthly_bonus)} {L('monthly bonus', 'മാസ ബോണസ്')}
          </span>
          <span
            className={`px-2.5 py-1 rounded-full text-[11px] font-bold ${
              totals.bonus_status === 'ELIGIBLE'
                ? 'bg-[#dcfce7] text-[#166534]'
                : 'bg-rose-100 text-rose-800'
            }`}
          >
            {totals.bonus_status === 'ELIGIBLE' ? t.onTrackLabel : t.missedLabel}
          </span>
        </div>

        <p className="text-xs text-[#475569]">{L('Paid once a month with salary', 'ശമ്പളത്തോടൊപ്പം മാസത്തിൽ ഒരിക്കൽ')}</p>

        <div className="flex items-center gap-2 pt-0.5 text-xs font-semibold text-[#0f172a]">
          {totals.lop_days === 0 ? (
            <CheckCircle2 className="w-4 h-4 text-[#166534] shrink-0" />
          ) : (
            <XCircle className="w-4 h-4 text-rose-600 shrink-0" />
          )}
          <span>
            {totals.lop_days === 0
              ? L('No LOP days so far this month', 'ഈ മാസം ഇതുവരെ LOP ദിവസം ഇല്ല')
              : L(
                  `${totals.lop_days} LOP day${totals.lop_days === 1 ? '' : 's'} this month, so the bonus is missed`,
                  `ഈ മാസം ${totals.lop_days} LOP ദിവസം, അതിനാൽ ബോണസ് ഇല്ല`
                )}
          </span>
        </div>
      </div>

      {/* Reimbursements: approved ones are paid with this month's salary */}
      <div className="fp-card space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-bold text-[#0f172a]">{L('Reimbursements', 'റീഇംബേഴ്സ്മെന്റ്')}</span>
          <span className="text-sm font-extrabold text-[#166534] tabular-nums">
            +{formatINRWhole(Number((totals as any).reimbursements || 0))}
          </span>
        </div>
        <p className="text-xs text-[#475569]">
          {L('Approved this month · paid with your salary', 'ഈ മാസം അംഗീകരിച്ചത് · ശമ്പളത്തോടൊപ്പം ലഭിക്കും')}
          {reimbWaiting.count > 0
            ? L(
                ` · ${reimbWaiting.count} waiting for approval (${formatINRWhole(reimbWaiting.amount)})`,
                ` · ${reimbWaiting.count} അപേക്ഷ കാത്തിരിക്കുന്നു (${formatINRWhole(reimbWaiting.amount)})`
              )
            : ''}
        </p>
        <button
          type="button"
          onClick={() => router.push('/driver?open=expense')}
          className="w-full min-h-[44px] rounded-[12px] border border-[#e2e8f0] bg-white hover:bg-slate-50 text-xs font-bold text-[#0f172a]"
        >
          {L('Request reimbursement', 'റീഇംബേഴ്സ്മെന്റ് അപേക്ഷിക്കുക')}
        </button>
      </div>

      {/* 4. Leave & Regularisation Card */}
      <div className="fp-card space-y-3">
        <div className="text-xs font-semibold text-[#0f172a]">
          {L(
            `Paid leave used ${totals.paid_leave_days} of ${totals.paid_leaves_allowed} · LOP ${totals.lop_days} day${totals.lop_days === 1 ? '' : 's'}`,
            `ശമ്പള ലീവ് ${totals.paid_leaves_allowed}-ൽ ${totals.paid_leave_days} · LOP ${totals.lop_days} ദിവസം`
          )}{' '}
          (&minus;{formatINRWhole(totals.lop_deduction)})
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => setIsLeaveOpen(true)}
            className="min-h-[44px] px-3 rounded-[12px] border border-[#e2e8f0] bg-white hover:bg-slate-50 text-xs font-bold text-[#0f172a] flex items-center justify-center gap-1.5"
          >
            <CalendarOff className="w-4 h-4 text-[#475569]" />
            <span>{t.applyLeaveBtn}</span>
          </button>

          <button
            type="button"
            onClick={() => setIsRegOpen(true)}
            className="min-h-[44px] px-3 rounded-[12px] border border-[#e2e8f0] bg-white hover:bg-slate-50 text-xs font-bold text-[#0f172a] flex items-center justify-center gap-1.5"
          >
            <Clock className="w-4 h-4 text-[#475569]" />
            <span>{t.regulariseDayBtn}</span>
          </button>
        </div>

        {pendingLeaves.length > 0 && (
          <div className="space-y-1.5 pt-1 border-t border-[#e2e8f0]">
            {pendingLeaves.map((lr) => (
              <div
                key={lr.id}
                className="flex items-center justify-between text-xs text-[#475569]"
              >
                <span>
                  Leave {lr.from_date === lr.to_date ? formatShortDayMonth(lr.from_date) : `${formatShortDayMonth(lr.from_date)}–${formatShortDayMonth(lr.to_date)}`}
                </span>
                <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold">
                  Pending ({lr.leave_type === 'lop' ? 'LOP' : 'Paid'})
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 5. Best Day & Logging Streak Tiles */}
      <div className="grid grid-cols-2 gap-[14px]">
        <div className="fp-card space-y-1">
          <p className="text-xs font-medium text-[#475569]">{t.bestDayLabel}</p>
          <p className="text-[22px] leading-tight font-extrabold text-[#0f172a] tabular-nums">
            {insights.best_day ? formatINRWhole(insights.best_day.uber_earnings) : '₹0'}
          </p>
          <p className="text-xs text-[#475569]">
            {insights.best_day ? formatShortDayMonth(insights.best_day.date) : L('No days yet', 'ദിവസങ്ങൾ ഇല്ല')}
          </p>
        </div>

        <div className="fp-card space-y-1">
          <p className="text-xs font-medium text-[#475569]">{t.loggingStreakLabel}</p>
          <p className="text-[22px] leading-tight font-extrabold text-[#0f172a] tabular-nums">
            {insights.logging_streak} {L(`day${insights.logging_streak === 1 ? '' : 's'}`, 'ദിവസം')}
          </p>
          <p className="text-xs text-[#475569]">{L('Keep it going', 'തുടരുക')}</p>
        </div>
      </div>

      {/* 6. Recent Days List */}
      <div className="fp-card space-y-3">
        <h2 className="text-xs font-bold uppercase tracking-wider text-[#475569]">
          {t.recentDaysLabel}
        </h2>
        {recentWorkedDays.length === 0 ? (
          <p className="text-xs text-[#475569]">{L('No completed shifts yet this month.', 'ഈ മാസം പൂർത്തിയായ ഷിഫ്റ്റുകൾ ഇല്ല.')}</p>
        ) : (
          <div className="divide-y divide-[#e2e8f0]">
            {recentWorkedDays.map((day) => (
              <div key={day.date} className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-sm font-bold text-[#0f172a]">
                      {formatShortDayMonth(day.date)}
                    </span>
                    {day.is_regularised && (
                      <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[10px] font-bold">
                        {L('Regularised', 'റെഗുലറൈസ് ചെയ്തു')}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-[#475569]">
                    {day.day_type === 'PACKAGE'
                      ? L('Package trip', 'പാക്കേജ് ട്രിപ്പ്')
                      : day.day_type === 'NAVY'
                      ? day.uber_earnings > 0
                        ? `${L('Navy + evening Uber', 'നേവി + വൈകുന്നേരം Uber')} · ${formatINRWhole(day.uber_earnings)}`
                        : L('Navy duty', 'നേവി ഡ്യൂട്ടി')
                      : `Uber · ${formatINRWhole(day.uber_earnings)}`}
                  </p>
                </div>

                <span className="text-sm font-bold text-[#b45309] tabular-nums">
                  +{formatINRWhole(day.incentive)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 7. Payslips, Advances & Running Balance */}
      {user && <PayslipsAndAdvancesCard driverId={user.id} variant="detailed" />}

      {user && (
        <>
          <ApplyLeaveDialog
            driverId={user.id}
            isOpen={isLeaveOpen}
            onClose={() => setIsLeaveOpen(false)}
            onSubmitted={() => loadData(user.id, month)}
          />
          <RegulariseDayDialog
            driverId={user.id}
            defaultVehicleId={user.assigned_vehicle_id}
            isOpen={isRegOpen}
            onClose={() => setIsRegOpen(false)}
            onSubmitted={() => loadData(user.id, month)}
          />
        </>
      )}
    </div>
  );
}
