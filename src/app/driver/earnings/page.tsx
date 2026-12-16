'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { FleetStore } from '@/lib/store';
import { Profile } from '@/types';
import type { DriverMonthlyPaySummary } from '@/lib/server/payEngine';
import { formatCurrencyINR, getTodayDateIST } from '@/lib/timezone';
import { ApplyLeaveDialog } from '@/components/driver/ApplyLeaveDialog';
import { RegulariseDayDialog } from '@/components/driver/RegulariseDayDialog';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import {
  Award,
  CalendarOff,
  Clock,
  IndianRupee,
  Loader2,
  Wallet,
} from 'lucide-react';

interface DriverPayResponse extends DriverMonthlyPaySummary {
  leave_quota?: {
    allowed: number;
    used_paid: number;
    used_lop: number;
    remaining_paid: number;
  };
  reg_quota?: {
    limit: number;
    used: number;
    remaining: number;
  };
  advances_list?: Array<{ id: string; advance_date: string; amount: number; note?: string | null }>;
}

export default function DriverMyEarningsPage() {
  const router = useRouter();
  const [user, setUser] = useState<Profile | null>(null);
  const [month, setMonth] = useState<string>(getTodayDateIST().slice(0, 7));
  const [summary, setSummary] = useState<DriverPayResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string>('');
  const [isLeaveOpen, setIsLeaveOpen] = useState<boolean>(false);
  const [isRegOpen, setIsRegOpen] = useState<boolean>(false);

  const loadSummary = useCallback(async (driverId: string, targetMonth: string) => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch(
        `/api/accounts/pay-summary?driverId=${encodeURIComponent(
          driverId
        )}&month=${encodeURIComponent(targetMonth)}&view=driver_mtd`
      );
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error || 'Could not load monthly earnings');
      } else {
        setSummary(data);
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to load earnings');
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
      await loadSummary(cur.id, month);
    })();
  }, [month, loadSummary, router]);

  return (
    <div className="space-y-6 pb-20 max-w-4xl mx-auto">
      {/* Header */}
      <div className="bg-white rounded-3xl p-5 sm:p-6 border border-slate-200/80 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 flex items-center gap-2">
            <Wallet className="w-6 h-6 text-emerald-600" />
            My Earnings
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            Month-to-date server salary calculation, incentives, bonus &amp; leave summary
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            className="h-11 px-3 rounded-xl border border-slate-300 text-sm font-bold text-slate-900 bg-white"
          />
          <Button
            type="button"
            variant="outline"
            onClick={() => setIsLeaveOpen(true)}
            className="h-11 px-3 text-xs font-bold"
          >
            <CalendarOff className="w-4 h-4 mr-1.5 text-orange-600" />
            Apply leave
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => setIsRegOpen(true)}
            className="h-11 px-3 text-xs font-bold"
          >
            <Clock className="w-4 h-4 mr-1.5 text-indigo-600" />
            Regularise a day
          </Button>
        </div>
      </div>

      {/* Quotas Strip */}
      {summary && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="p-4 rounded-2xl bg-orange-50 border border-orange-200 flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <CalendarOff className="w-5 h-5 text-orange-600" />
              <div>
                <p className="text-xs font-bold text-orange-950">
                  Paid leave left this month: {summary.leave_quota?.remaining_paid ?? summary.totals.paid_leaves_remaining} of {summary.leave_quota?.allowed ?? summary.totals.paid_leaves_allowed}
                </p>
                <p className="text-[11px] text-orange-800">
                  Used Paid: {summary.totals.paid_leave_days} • LOP Days: {summary.totals.lop_days}
                </p>
              </div>
            </div>
          </div>

          <div className="p-4 rounded-2xl bg-indigo-50 border border-indigo-200 flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <Clock className="w-5 h-5 text-indigo-600" />
              <div>
                <p className="text-xs font-bold text-indigo-950">
                  Regularisations left this month: {summary.reg_quota?.remaining ?? 5} of {summary.reg_quota?.limit ?? 5}
                </p>
                <p className="text-[11px] text-indigo-800">
                  Used so far: {summary.reg_quota?.used ?? 0} request(s)
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      {loading ? (
        <Card className="p-8 text-center">
          <Loader2 className="w-6 h-6 animate-spin mx-auto text-blue-600 mb-2" />
          <p className="text-sm text-slate-500">Calculating pay on server...</p>
        </Card>
      ) : error ? (
        <Card className="p-6 text-center text-rose-600 text-sm font-semibold">{error}</Card>
      ) : summary ? (
        <>
          {/* Pay Summary Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <Card className="p-4 bg-white">
              <p className="text-[11px] font-bold uppercase text-slate-500">Worked / Eval</p>
              <p className="text-xl font-black text-slate-900 mt-1">
                {summary.totals.days_worked} / {summary.evaluated_days}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {summary.totals.paid_leave_days} Paid • {summary.totals.lop_days} LOP
              </p>
            </Card>

            <Card className="p-4 bg-white">
              <p className="text-[11px] font-bold uppercase text-slate-500">Salary Earned</p>
              <p className="text-xl font-black text-slate-900 mt-1">
                {formatCurrencyINR(summary.totals.salary_earned)}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                MTD Base {formatCurrencyINR(summary.totals.salary_base)}
                {summary.totals.lop_deduction > 0 ? ` − ${formatCurrencyINR(summary.totals.lop_deduction)} LOP` : ''}
              </p>
            </Card>

            <Card className="p-4 bg-white">
              <p className="text-[11px] font-bold uppercase text-slate-500">Incentives</p>
              <p className="text-xl font-black text-emerald-700 mt-1">
                {formatCurrencyINR(summary.totals.incentives)}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">Navy evening + Uber slabs</p>
            </Card>

            <Card className="p-4 bg-white">
              <p className="text-[11px] font-bold uppercase text-slate-500 flex items-center gap-1">
                <Award className="w-3.5 h-3.5 text-amber-500" /> Bonus
              </p>
              <p className="text-xl font-black text-slate-900 mt-1">
                {formatCurrencyINR(summary.totals.bonus_amount)}
              </p>
              <Badge
                size="sm"
                variant={summary.totals.bonus_status === 'ELIGIBLE' ? 'success' : 'danger'}
                className="mt-1"
              >
                {summary.totals.bonus_status === 'ELIGIBLE' ? 'Eligible (0 LOP)' : 'Forfeited (LOP)'}
              </Badge>
            </Card>

            <Card className="p-4 bg-white">
              <p className="text-[11px] font-bold uppercase text-slate-500">Reimb. / Adv.</p>
              <p className="text-base font-bold text-emerald-700 mt-1">
                +{formatCurrencyINR(summary.totals.reimbursements)}
              </p>
              <p className="text-xs font-bold text-rose-600">
                −{formatCurrencyINR(summary.totals.advances)} adv
              </p>
            </Card>

            <Card className="p-4 bg-slate-900 text-white border-slate-900">
              <p className="text-[11px] font-bold uppercase text-slate-300 flex items-center gap-1">
                <IndianRupee className="w-3.5 h-3.5" /> Net Payout
              </p>
              <p className="text-2xl font-black text-emerald-400 mt-1">
                {formatCurrencyINR(summary.totals.total)}
              </p>
              <p className="text-[11px] text-slate-400 mt-0.5">Server verified</p>
            </Card>
          </div>

          {/* Day-wise Breakdown Table */}
          <Card className="overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900">
                Daily Attendance &amp; Incentive Breakdown ({month})
              </h2>
              <span className="text-xs text-slate-500">{summary.days.length} day(s)</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 font-bold uppercase">
                    <th className="py-2.5 px-4">Date (IST)</th>
                    <th className="py-2.5 px-4">Status / Type</th>
                    <th className="py-2.5 px-4 text-right">Uber Earnings</th>
                    <th className="py-2.5 px-4 text-right">Incentive</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {[...summary.days].reverse().map((day) => (
                    <tr key={day.date} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-4 font-mono font-bold text-slate-900">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span>{day.date}</span>
                          {day.is_regularised && (
                            <span className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 text-[10px] font-bold">
                              Regularised
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-4">
                        <Badge
                          size="sm"
                          variant={
                            day.day_type === 'NAVY'
                              ? 'info'
                              : day.day_type === 'UBER'
                              ? 'success'
                              : day.day_type === 'PAID_LEAVE'
                              ? 'warning'
                              : day.day_type === 'LOP'
                              ? 'danger'
                              : 'neutral'
                          }
                        >
                          {day.day_type === 'PAID_LEAVE'
                            ? 'Paid Leave'
                            : day.day_type === 'TODAY'
                            ? 'Today'
                            : day.day_type}
                        </Badge>
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono text-slate-700">
                        {day.uber_earnings > 0 ? formatCurrencyINR(day.uber_earnings) : '—'}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono font-bold text-emerald-700">
                        {day.incentive > 0 ? `+${formatCurrencyINR(day.incentive)}` : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      ) : null}

      {user && (
        <>
          <ApplyLeaveDialog
            driverId={user.id}
            isOpen={isLeaveOpen}
            onClose={() => setIsLeaveOpen(false)}
            onSubmitted={() => loadSummary(user.id, month)}
          />
          <RegulariseDayDialog
            driverId={user.id}
            defaultVehicleId={user.assigned_vehicle_id}
            isOpen={isRegOpen}
            onClose={() => setIsRegOpen(false)}
            onSubmitted={() => loadSummary(user.id, month)}
          />
        </>
      )}
    </div>
  );
}
