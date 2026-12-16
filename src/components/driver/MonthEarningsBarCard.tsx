'use client';

import React from 'react';
import type { DriverMonthlyPaySummary } from '@/lib/server/payEngine';
import { useDriverLang } from '@/lib/i18n/driver';
import { ChevronRight } from 'lucide-react';

interface MonthEarningsBarCardProps {
  summary: DriverMonthlyPaySummary;
  variant: 'detailed' | 'minimal' | 'compact';
  onClick?: () => void;
}

export function formatINRWhole(amount: number): string {
  const rounded = Math.round(Number(amount || 0));
  return `₹${rounded.toLocaleString('en-IN')}`;
}

export function getMonthDisplayName(yyyyMm: string): string {
  if (!/^\d{4}-\d{2}$/.test(yyyyMm)) return yyyyMm;
  const [y, m] = yyyyMm.split('-').map(Number);
  try {
    return new Intl.DateTimeFormat('en-IN', { month: 'long', timeZone: 'UTC' }).format(
      new Date(Date.UTC(y, m - 1, 1))
    );
  } catch {
    return yyyyMm;
  }
}

export const MonthEarningsBarCard: React.FC<MonthEarningsBarCardProps> = ({
  summary,
  variant,
  onClick,
}) => {
  const { lang, t } = useDriverLang();
  const L = (en: string, ml: string) => (lang === 'ml' ? ml : en);
  const { totals, plan } = summary;
  const monthName = getMonthDisplayName(summary.month);

  const scaleDenom = Math.max(
    Number(totals.projected_month_total || 0),
    Number(totals.earned_so_far || 0),
    1
  );
  const basicPct = Math.min(100, (Math.max(0, totals.salary_earned) / scaleDenom) * 100);
  const incPct = Math.min(100 - basicPct, (Math.max(0, totals.incentives) / scaleDenom) * 100);

  if (variant === 'compact') {
    return (
      <button
        type="button"
        onClick={onClick}
        className="w-full text-left bg-[var(--fp-card-bg)] border border-[var(--fp-card-border)] rounded-[20px] p-[16px] shadow-xs hover:border-blue-300 transition-colors min-h-[44px]"
      >
        <div className="flex items-center justify-between gap-2 mb-2">
          <div>
            <span className="text-xs font-semibold text-[#475569] block">
              {monthName} &middot; {totals.days_worked}/{totals.working_days_target} {L('days', 'ദിവസം')}
            </span>
            <span className="text-[24px] leading-tight font-extrabold text-[#0f172a] tabular-nums">
              {formatINRWhole(totals.earned_so_far)}
            </span>
          </div>
          <div className="text-right">
            <span className="text-xs font-medium text-[#475569] block">
              {L(`Expected salary this month ${formatINRWhole(totals.projected_month_total)}`, `ഈ മാസം പ്രതീക്ഷിക്കുന്ന ശമ്പളം ${formatINRWhole(totals.projected_month_total)}`)}
            </span>
            <span className="inline-flex items-center gap-0.5 text-xs font-bold text-[#1d4ed8] mt-0.5">
              <span>{t.myEarningsTitle}</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </span>
          </div>
        </div>

        <div className="w-full h-[10px] rounded-[8px] bg-[#eef2f7] overflow-hidden flex">
          {basicPct > 0 && (
            <div
              style={{ width: `${basicPct}%` }}
              className="h-full bg-[#3b82f6] transition-all duration-300"
            />
          )}
          {incPct > 0 && (
            <div
              style={{ width: `${incPct}%` }}
              className="h-full bg-[#f59e0b] transition-all duration-300"
            />
          )}
        </div>

        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] font-medium text-[#475569]">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#3b82f6]" />
              <span>
                {t.basicPayLabel} {formatINRWhole(totals.salary_earned)}
              </span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#f59e0b]" />
              <span>
                {t.incentiveLabel} {formatINRWhole(totals.incentives)}
              </span>
            </span>
          </div>
          <span>
            {totals.payroll_approved ? L('Approved', 'അംഗീകരിച്ചു') : L('Estimated', 'ഏകദേശം')}
          </span>
        </div>
      </button>
    );
  }

  if (variant === 'minimal') {
    return (
      <div className="py-2 space-y-3">
        <div>
          <p className="text-xs font-medium text-[#475569]">{t.earnedSoFar}</p>
          <p className="text-[40px] leading-[1.08] font-extrabold tracking-tight text-[#0f172a] tabular-nums mt-0.5">
            {formatINRWhole(totals.earned_so_far)}
          </p>
          <p className="text-xs font-medium text-[#475569] mt-1">
            {L(`Expected salary this month ${formatINRWhole(totals.projected_month_total)}`, `ഈ മാസം പ്രതീക്ഷിക്കുന്ന ശമ്പളം ${formatINRWhole(totals.projected_month_total)}`)}
          </p>
        </div>

        <div className="w-full h-[10px] rounded-[8px] bg-[#eef2f7] overflow-hidden flex">
          {basicPct > 0 && (
            <div
              style={{ width: `${basicPct}%` }}
              className="h-full bg-[#3b82f6] transition-all duration-300"
            />
          )}
          {incPct > 0 && (
            <div
              style={{ width: `${incPct}%` }}
              className="h-full bg-[#f59e0b] transition-all duration-300"
            />
          )}
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs font-medium text-[#475569]">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[#3b82f6]" />
            <span>
              {t.basicPayLabel} {formatINRWhole(totals.salary_earned)}
            </span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[#f59e0b]" />
            <span>
              {t.incentiveLabel} {formatINRWhole(totals.incentives)}
            </span>
          </span>
        </div>

        <p className="text-[11px] font-medium text-[#475569]">
          {totals.payroll_approved ? (
            <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-[#dcfce7] text-[#166534] font-bold">
              {L('Approved', 'അംഗീകരിച്ചു')}
            </span>
          ) : (
            t.estimatedUntilApproved
          )}
        </p>
      </div>
    );
  }

  // DETAILED HERO CARD (navy #0f172a, radius 20px, padding 18px)
  return (
    <div className="bg-[#0f172a] text-white rounded-[20px] p-[18px] space-y-4">
      <div className="flex items-center justify-between gap-2 text-xs font-medium text-[#cbd5e1]">
        <span>{L(`${monthName} so far`, `${monthName} ഇതുവരെ`)}</span>
        <span>
          {L(`${totals.days_worked} of ${totals.working_days_target} days worked`, `${totals.working_days_target}-ൽ ${totals.days_worked} ദിവസം ജോലി ചെയ്തു`)}
        </span>
      </div>

      <div className="text-[40px] leading-[1.08] font-extrabold tracking-tight text-white tabular-nums">
        {formatINRWhole(totals.earned_so_far)}
      </div>

      {/* 16px stacked bar with striped dark remaining track */}
      <div className="space-y-2">
        <div className="w-full h-4 rounded-[8px] fp-bar-striped-dark overflow-hidden flex">
          {basicPct > 0 && (
            <div
              style={{ width: `${basicPct}%` }}
              className="h-full bg-[#3b82f6] transition-all duration-300"
            />
          )}
          {incPct > 0 && (
            <div
              style={{ width: `${incPct}%` }}
              className="h-full bg-[#f59e0b] transition-all duration-300"
            />
          )}
        </div>

        <div className="flex items-center justify-between gap-2 text-xs text-[#cbd5e1]">
          <span>{L(`Earned ${formatINRWhole(totals.earned_so_far)}`, `ലഭിച്ചത് ${formatINRWhole(totals.earned_so_far)}`)}</span>
          <span>
            {L('Expected salary this month', 'ഈ മാസം പ്രതീക്ഷിക്കുന്ന ശമ്പളം')}{' '}
            <strong className="font-bold text-white">
              {formatINRWhole(totals.projected_month_total)}
            </strong>
          </span>
        </div>
      </div>

      {/* Inner tiles #1e293b radius 12px */}
      <div className="grid grid-cols-3 gap-2.5">
        <div className="bg-[#1e293b] rounded-[12px] p-3">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#cbd5e1]">
            <span className="w-2 h-2 rounded-full bg-[#3b82f6] shrink-0" />
            <span className="truncate">{t.basicPayLabel}</span>
          </div>
          <div className="text-base font-bold text-white tabular-nums mt-1">
            {formatINRWhole(totals.salary_earned)}
          </div>
        </div>

        <div className="bg-[#1e293b] rounded-[12px] p-3">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#cbd5e1]">
            <span className="w-2 h-2 rounded-full bg-[#f59e0b] shrink-0" />
            <span className="truncate">{t.incentiveLabel}</span>
          </div>
          <div className="text-base font-bold text-white tabular-nums mt-1">
            {formatINRWhole(totals.incentives)}
          </div>
        </div>

        <div className="bg-[#1e293b] rounded-[12px] p-3">
          <div className="text-[11px] font-medium text-[#cbd5e1] truncate">
            {t.bonusLabel}
          </div>
          <div className="text-base font-bold text-white tabular-nums mt-1">
            {formatINRWhole(plan.monthly_bonus)}
          </div>
          <div className="text-[11px] text-[#cbd5e1]">
            {totals.bonus_status === 'ELIGIBLE'
              ? t.onTrackLabel.toLowerCase()
              : t.missedLabel.toLowerCase()}
          </div>
        </div>
      </div>

      <p className="text-[11px] font-medium text-[#cbd5e1]">
        {totals.payroll_approved ? (
          <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-[#dcfce7] text-[#166534] font-bold">
            {L('Approved', 'അംഗീകരിച്ചു')}
          </span>
        ) : (
          t.estimatedUntilApproved
        )}
      </p>
    </div>
  );
};
