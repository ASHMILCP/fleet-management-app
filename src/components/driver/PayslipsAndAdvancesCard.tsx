'use client';

import React, { useEffect, useState } from 'react';
import { formatINRWhole, getMonthDisplayName } from '@/components/driver/MonthEarningsBarCard';
import { useDriverLang } from '@/lib/i18n/driver';
import { FileDown, Receipt, Wallet } from 'lucide-react';

interface DriverPayslipItem {
  id: string;
  month: string;
  net: number;
  paid_amount: number;
  status: 'draft' | 'approved' | 'paid';
  days_worked: number;
  lop_days: number;
}

interface DriverAdvanceItem {
  id: string;
  given_date?: string;
  advance_date: string;
  amount: number;
  method?: string;
  reason?: string | null;
  note?: string | null;
  recovered_amount?: number;
  status?: 'open' | 'partial' | 'recovered' | 'void';
}

interface PayslipsAndAdvancesCardProps {
  driverId: string;
  variant?: 'detailed' | 'minimal';
}

export const PayslipsAndAdvancesCard: React.FC<PayslipsAndAdvancesCardProps> = ({
  driverId,
  variant = 'detailed',
}) => {
  const { lang } = useDriverLang();
  const L = (en: string, ml: string) => (lang === 'ml' ? ml : en);
  const [payslips, setPayslips] = useState<DriverPayslipItem[]>([]);
  const [advances, setAdvances] = useState<DriverAdvanceItem[]>([]);
  const [openBalance, setOpenBalance] = useState<number>(0);
  const [advFetchError, setAdvFetchError] = useState<boolean>(false);

  useEffect(() => {
    if (!driverId) return;
    let active = true;
    setAdvFetchError(false);
    Promise.all([
      fetch(`/api/accounts/payroll-runs?driverId=${encodeURIComponent(driverId)}`)
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error('runs fetch failed'))))
        .catch(() => ({ runs: [], __error: true })),
      fetch(`/api/accounts/advances?driverId=${encodeURIComponent(driverId)}`)
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error('advances fetch failed'))))
        .catch(() => ({ advances: [], open_balance: 0, __error: true })),
    ]).then(([runsRes, advRes]) => {
      if (!active) return;
      setPayslips(Array.isArray(runsRes.runs) ? runsRes.runs : []);
      setAdvances(
        (Array.isArray(advRes.advances) ? advRes.advances : []).filter(
          (a: DriverAdvanceItem) => a.status !== 'void'
        )
      );
      setAdvFetchError(Boolean((advRes as any).__error));
      setOpenBalance(Number(advRes.open_balance || 0));
    });
    return () => {
      active = false;
    };
  }, [driverId]);

  const cardShellClass =
    variant === 'detailed'
      ? 'fp-card space-y-4'
      : 'pt-4 border-t border-[#e2e8f0] space-y-4';

  return (
    <div className={cardShellClass}>
      {/* PAYSLIPS */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-bold uppercase tracking-wider text-[#475569] flex items-center gap-1.5">
            <Receipt className="w-3.5 h-3.5 text-[#3b82f6]" />
            <span>{L('Payslips', 'പേസ്ലിപ്പുകൾ')}</span>
          </h2>
          <span className="text-[11px] font-medium text-[#475569]">
            {payslips.length} {L('approved', 'അംഗീകരിച്ചത്')}
          </span>
        </div>

        {payslips.length === 0 ? (
          <p className="text-xs text-[#475569]">{L('No approved payslips yet.', 'അംഗീകരിച്ച പേസ്ലിപ്പുകൾ ഇതുവരെ ഇല്ല.')}</p>
        ) : (
          <div className="divide-y divide-[#e2e8f0]">
            {payslips.map((run) => {
              const balDue = Math.max(0, Number(run.net) - Number(run.paid_amount || 0));
              return (
                <div
                  key={run.id}
                  className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-3"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-bold text-[#0f172a]">
                        {getMonthDisplayName(run.month)} {run.month.slice(0, 4)}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          run.status === 'paid'
                            ? 'bg-[#dcfce7] text-[#166534]'
                            : 'bg-[#eff6ff] text-[#1d4ed8]'
                        }`}
                      >
                        {run.status === 'paid' ? L('Paid', 'നൽകി') : L('Approved', 'അംഗീകരിച്ചു')}
                      </span>
                    </div>
                    <p className="text-xs text-[#475569] mt-0.5 tabular-nums">
                      {L('Net', 'ആകെ')} {formatINRWhole(run.net)} &middot; {L('Paid', 'നൽകിയത്')} {formatINRWhole(run.paid_amount)}
                      {balDue > 0 ? ` · ${L('Due', 'ബാക്കി')} ${formatINRWhole(balDue)}` : ''}
                    </p>
                  </div>

                  <a
                    href={`/api/accounts/payroll-runs/${run.id}/payslip`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[44px] px-3 rounded-[12px] border border-[#e2e8f0] bg-white hover:bg-slate-50 text-xs font-bold text-[#0f172a] inline-flex items-center gap-1.5 shrink-0"
                  >
                    <FileDown className="w-3.5 h-3.5 text-[#3b82f6]" />
                    <span>PDF</span>
                  </a>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* ADVANCES & RUNNING BALANCE */}
      <div className="pt-3 border-t border-[#e2e8f0] space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-[#475569] flex items-center gap-1.5">
            <Wallet className="w-3.5 h-3.5 text-[#b45309]" />
            <span>{L('Advances & Running Balance', 'അഡ്വാൻസും ബാലൻസും')}</span>
          </h3>
          <span
            className={`text-xs font-extrabold tabular-nums ${
              advFetchError
                ? 'text-[#475569]'
                : openBalance > 0
                ? 'text-[#b45309]'
                : 'text-[#166534]'
            }`}
          >
            {advFetchError
              ? L('Offline / Unavailable', 'ഓഫ്‌ലൈൻ / ലഭ്യമല്ല')
              : openBalance > 0
              ? `${L('Balance', 'ബാക്കി')} ${formatINRWhole(openBalance)}`
              : L('Cleared (₹0)', 'ബാക്കി ഇല്ല (₹0)')}
          </span>
        </div>

        {advances.length === 0 ? (
          <p className="text-xs text-[#475569]">{L('No salary advances taken.', 'സാലറി അഡ്വാൻസ് എടുത്തിട്ടില്ല.')}</p>
        ) : (
          <div className="divide-y divide-[#e2e8f0]">
            {advances.map((adv) => {
              const rec = Number(adv.recovered_amount || 0);
              const rem = Math.max(0, Number(adv.amount) - rec);
              return (
                <div
                  key={adv.id}
                  className="py-2 first:pt-0 last:pb-0 flex items-center justify-between gap-2 text-xs"
                >
                  <div>
                    <div className="font-semibold text-[#0f172a]">
                      {adv.given_date || adv.advance_date} &middot; {adv.method || 'Cash'}
                    </div>
                    <div className="text-[11px] text-[#475569]">
                      {adv.reason || adv.note || 'Salary advance'}
                      {rec > 0 ? ` • Recovered ${formatINRWhole(rec)}` : ''}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-bold text-[#0f172a] tabular-nums">
                      {formatINRWhole(adv.amount)}
                    </div>
                    <div
                      className={`text-[10px] font-bold ${
                        rem <= 0 ? 'text-[#166534]' : 'text-[#b45309]'
                      }`}
                    >
                      {rem <= 0 ? 'Recovered' : `${formatINRWhole(rem)} open`}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
