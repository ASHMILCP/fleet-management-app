'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { FleetStore } from '@/lib/store';
import { LeaveRequestRecord, Profile, RegularisationRequestRecord, Vehicle } from '@/types';
import type { DriverPayPlan } from '@/lib/server/payEngine';
import type { EarningsLayoutPreference } from '@/app/api/driver/preferences/route';
import { formatCurrencyINR, getTodayDateIST } from '@/lib/timezone';
import { ApplyLeaveDialog } from '@/components/driver/ApplyLeaveDialog';
import { RegulariseDayDialog } from '@/components/driver/RegulariseDayDialog';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { CalendarDays, CalendarOff, Car, Clock, Fuel, IndianRupee, Languages, LayoutGrid, Phone, ShieldCheck, User } from 'lucide-react';
import { useDriverLang } from '@/lib/i18n/driver';

export default function DriverProfilePage() {
  const router = useRouter();
  const [user, setUser] = useState<Profile | null>(null);
  const [vehicle, setVehicle] = useState<Vehicle | null>(null);
  const [plan, setPlan] = useState<DriverPayPlan | null>(null);
  const [leaveQuota, setLeaveQuota] = useState({ allowed: 3, remaining_paid: 3 });
  const [regQuota, setRegQuota] = useState({ limit: 5, used: 0, remaining: 5 });
  const [leaves, setLeaves] = useState<LeaveRequestRecord[]>([]);
  const [regs, setRegs] = useState<RegularisationRequestRecord[]>([]);
  const [isLeaveOpen, setIsLeaveOpen] = useState(false);
  const [isRegOpen, setIsRegOpen] = useState(false);
  const [earningsLayout, setEarningsLayout] = useState<EarningsLayoutPreference>('minimal');
  const [savingPref, setSavingPref] = useState(false);
  const { lang, toggleLang } = useDriverLang();
  const [homeLayout, setHomeLayout] = useState<'simple' | 'classic'>('simple');
  useEffect(() => {
    try {
      setHomeLayout(window.localStorage.getItem('fp_driver_home') === 'classic' ? 'classic' : 'simple');
    } catch {
      // ignore
    }
  }, []);
  const chooseHomeLayout = (v: 'simple' | 'classic') => {
    setHomeLayout(v);
    try {
      if (v === 'classic') window.localStorage.setItem('fp_driver_home', 'classic');
      else window.localStorage.removeItem('fp_driver_home');
    } catch {
      // ignore
    }
  };

  const month = getTodayDateIST().slice(0, 7);

  const loadProfileData = useCallback(
    async (driverId: string) => {
      try {
        const [payRes, leaveRes, regRes, prefRes] = await Promise.all([
          fetch(`/api/accounts/pay-summary?driverId=${encodeURIComponent(driverId)}&month=${encodeURIComponent(month)}&view=driver_mtd`),
          fetch(`/api/accounts/leave-requests?driverId=${encodeURIComponent(driverId)}&month=${encodeURIComponent(month)}`),
          fetch(`/api/accounts/regularisations?driverId=${encodeURIComponent(driverId)}&month=${encodeURIComponent(month)}`),
          fetch('/api/driver/preferences'),
        ]);
        if (prefRes.ok) {
          const pref = await prefRes.json();
          const mode: EarningsLayoutPreference =
            pref.earnings_layout === 'detailed' ? 'detailed' : 'minimal';
          setEarningsLayout(mode);
          if (typeof window !== 'undefined') {
            localStorage.setItem(`fleet_earnings_layout_${driverId}`, mode);
          }
        }
        if (payRes.ok) {
          const p = await payRes.json();
          setPlan(p.plan || null);
        }
        if (leaveRes.ok) {
          const l = await leaveRes.json();
          setLeaves(Array.isArray(l.requests) ? l.requests : []);
          if (l.quota) setLeaveQuota(l.quota);
        }
        if (regRes.ok) {
          const r = await regRes.json();
          setRegs(Array.isArray(r.requests) ? r.requests : []);
          if (r.quota) setRegQuota(r.quota);
        }
      } catch {
        // offline safe
      }
    },
    [month]
  );

  useEffect(() => {
    (async () => {
      await FleetStore.syncWithSupabase();
      const cur = FleetStore.getCurrentUser();
      if (!cur?.id) {
        router.push('/login');
        return;
      }
      setUser(cur);
      const veh = FleetStore.getVehicles().find((v) => v.id === cur.assigned_vehicle_id) || null;
      setVehicle(veh);
      await loadProfileData(cur.id);
    })();
  }, [loadProfileData, router]);

  const handleLayoutPreferenceChange = async (next: EarningsLayoutPreference) => {
    if (!user?.id || savingPref) return;
    const prev = earningsLayout;
    setEarningsLayout(next);
    if (typeof window !== 'undefined') {
      localStorage.setItem(`fleet_earnings_layout_${user.id}`, next);
    }
    setSavingPref(true);
    try {
      const res = await fetch('/api/driver/preferences', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ earnings_layout: next }),
      });
      if (!res.ok) throw new Error('Save failed');
    } catch {
      setEarningsLayout(prev);
      if (typeof window !== 'undefined') {
        localStorage.setItem(`fleet_earnings_layout_${user.id}`, prev);
      }
    } finally {
      setSavingPref(false);
    }
  };

  return (
    <div className="space-y-6 pb-20 max-w-4xl mx-auto">
      {/* Driver Identity & Quick Actions */}
      <Card className="p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="w-14 h-14 rounded-2xl bg-blue-100 text-blue-700 flex items-center justify-center font-black text-xl">
              {(user?.full_name || 'D').charAt(0).toUpperCase()}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl font-extrabold text-slate-900">{user?.full_name || 'Driver'}</h1>
                <Badge variant="info" size="sm">@{user?.username}</Badge>
                <Badge variant={user?.is_active !== false ? 'success' : 'danger'} size="sm">
                  {user?.is_active !== false ? 'ACTIVE' : 'INACTIVE'}
                </Badge>
              </div>
              <div className="flex flex-wrap items-center gap-4 text-xs text-slate-500 mt-1">
                {user?.phone && (
                  <span className="flex items-center gap-1">
                    <Phone className="w-3.5 h-3.5" /> {user.phone}
                  </span>
                )}
                {vehicle && (
                  <span className="flex items-center gap-1 font-mono text-slate-700 font-semibold">
                    <Car className="w-3.5 h-3.5 text-blue-600" /> {vehicle.registration_number} ({vehicle.model})
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setIsLeaveOpen(true)}
              className="h-11 px-4 text-xs font-bold"
            >
              <CalendarOff className="w-4 h-4 mr-1.5 text-orange-600" />
              Apply leave
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => setIsRegOpen(true)}
              className="h-11 px-4 text-xs font-bold"
            >
              <Clock className="w-4 h-4 mr-1.5 text-indigo-600" />
              Regularise a day
            </Button>
          </div>
        </div>
      </Card>

      {/* MORE: rarely used actions and settings */}
      <Card className="p-5">
        <h2 className="text-sm font-bold text-slate-900 mb-3">{lang === 'en' ? 'More' : 'കൂടുതൽ'}</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => router.push('/driver/navy-calendar')}
            className="h-12 px-4 rounded-xl border border-slate-200 bg-white text-left text-sm font-semibold text-slate-800 flex items-center gap-2.5"
          >
            <CalendarDays className="w-4 h-4 text-blue-600" /> {lang === 'en' ? 'Calendar' : 'കലണ്ടർ'}
          </button>
          <button
            type="button"
            onClick={() => router.push('/driver/fuel-history')}
            className="h-12 px-4 rounded-xl border border-slate-200 bg-white text-left text-sm font-semibold text-slate-800 flex items-center gap-2.5"
          >
            <Fuel className="w-4 h-4 text-blue-600" /> {lang === 'en' ? 'Fuel history' : 'ഇന്ധന ചരിത്രം'}
          </button>
          <button
            type="button"
            onClick={toggleLang}
            className="h-12 px-4 rounded-xl border border-slate-200 bg-white text-left text-sm font-semibold text-slate-800 flex items-center gap-2.5"
          >
            <Languages className="w-4 h-4 text-blue-600" /> {lang === 'en' ? 'Language: English → മലയാളം' : 'ഭാഷ: മലയാളം → English'}
          </button>
          <div className="h-12 px-2 rounded-xl border border-slate-200 bg-white flex items-center gap-1.5">
            <LayoutGrid className="w-4 h-4 text-blue-600 ml-2 shrink-0" />
            <span className="text-sm font-semibold text-slate-800 mr-auto">{lang === 'en' ? 'Home screen' : 'ഹോം സ്ക്രീൻ'}</span>
            {(['simple', 'classic'] as const).map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => chooseHomeLayout(v)}
                className={`h-9 px-3 rounded-lg text-xs font-bold ${
                  homeLayout === v ? 'bg-blue-500 text-white' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {v === 'simple' ? (lang === 'en' ? 'Simple' : 'ലളിതം') : lang === 'en' ? 'Classic' : 'പഴയത്'}
              </button>
            ))}
          </div>
        </div>
      </Card>

      {/* Active Pay Plan & Quotas */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Card className="p-5 space-y-3">
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <IndianRupee className="w-4 h-4 text-emerald-600" /> {lang === 'ml' ? 'നിങ്ങളുടെ പേ പ്ലാൻ' : 'Your Active Pay Plan'}
          </h2>
          {plan ? (
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <p className="text-slate-500">{lang === 'ml' ? 'മാസ ശമ്പളം' : 'Monthly Salary'}</p>
                <p className="text-base font-black text-slate-900">{formatCurrencyINR(plan.monthly_salary)}</p>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <p className="text-slate-500">{lang === 'ml' ? 'അറ്റൻഡൻസ് ബോണസ്' : 'Attendance Bonus'}</p>
                <p className="text-base font-black text-emerald-700">{formatCurrencyINR(plan.monthly_bonus)}</p>
                <p className="text-[10px] text-slate-500">{lang === 'ml' ? 'LOP 0 ആണെങ്കിൽ' : 'If 0 LOP days'}</p>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <p className="text-slate-500">{lang === 'ml' ? 'ശമ്പളത്തോടുകൂടിയ ലീവ് / മാസം' : 'Paid Leaves / Month'}</p>
                <p className="text-base font-black text-slate-900">{plan.paid_leaves} {lang === 'ml' ? 'ദിവസം' : 'days'}</p>
                <p className="text-[10px] text-slate-500">{lang === 'ml' ? 'അടുത്ത മാസത്തേക്ക് കയറില്ല' : 'No carry over'}</p>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <p className="text-slate-500">{lang === 'ml' ? 'LOP കുറവ്' : 'LOP Deduction'}</p>
                <p className="text-base font-black text-rose-700">{formatCurrencyINR(plan.lop_per_day)} / {lang === 'ml' ? 'ദിവസം' : 'day'}</p>
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-500">{lang === 'ml' ? 'സ്റ്റാൻഡേർഡ് പേ പ്ലാൻ സജീവമാണ്.' : 'Standard fleet pay plan active.'}</p>
          )}
        </Card>

        <Card className="p-5 space-y-3">
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-blue-600" /> {lang === 'ml' ? 'മാസ ക്വാട്ടകൾ' : 'Monthly Quotas'} ({month})
          </h2>
          <div className="space-y-2.5 text-xs">
            <div className="p-3 rounded-xl bg-orange-50 border border-orange-200 flex items-center justify-between">
              <span className="font-bold text-orange-950">{lang === 'ml' ? 'ഈ മാസം ബാക്കിയുള്ള ശമ്പള ലീവ്' : 'Paid leave left this month'}</span>
              <Badge variant="warning" size="sm">
                {leaveQuota.remaining_paid} / {leaveQuota.allowed}
              </Badge>
            </div>
            <div className="p-3 rounded-xl bg-indigo-50 border border-indigo-200 flex items-center justify-between">
              <span className="font-bold text-indigo-950">{lang === 'ml' ? 'ഈ മാസം ബാക്കിയുള്ള റെഗുലറൈസേഷൻ' : 'Regularisations left this month'}</span>
              <Badge variant="info" size="sm">
                {regQuota.remaining} / {regQuota.limit}
              </Badge>
            </div>
            <p className="text-[11px] text-slate-500">
              {lang === 'ml' ? 'ഈ മാസത്തെ പഴയ തീയതികൾക്കോ അംഗീകരിക്കാത്ത കഴിഞ്ഞ മാസത്തെ തീയതികൾക്കോ മാത്രം.' : 'Regularisations apply only to past dates in this month (or the previous month before payroll approval).'}
            </p>
            <div className="pt-2 border-t border-slate-200 flex items-center justify-between gap-3">
              <div>
                <span className="font-bold text-slate-900 block">{lang === 'ml' ? 'വരുമാന സ്ക്രീൻ' : 'My Earnings Screen View'}</span>
                <span className="text-[11px] text-slate-500">{lang === 'ml' ? 'പ്രൊഫൈലിൽ സേവ് ചെയ്യുന്നു' : 'Saved to your driver profile (default Minimal)'}</span>
              </div>
              <div className="flex rounded-xl border border-slate-200 bg-slate-100 p-1">
                <button
                  type="button"
                  disabled={savingPref}
                  onClick={() => handleLayoutPreferenceChange('minimal')}
                  className={`min-h-[44px] px-3 rounded-lg text-xs font-bold transition-all ${
                    earningsLayout === 'minimal'
                      ? 'bg-white text-blue-700 shadow-xs'
                      : 'text-slate-600'
                  }`}
                >
                  {lang === 'ml' ? 'മിനിമൽ' : 'Minimal'}
                </button>
                <button
                  type="button"
                  disabled={savingPref}
                  onClick={() => handleLayoutPreferenceChange('detailed')}
                  className={`min-h-[44px] px-3 rounded-lg text-xs font-bold transition-all ${
                    earningsLayout === 'detailed'
                      ? 'bg-white text-blue-700 shadow-xs'
                      : 'text-slate-600'
                  }`}
                >
                  {lang === 'ml' ? 'വിശദമായി' : 'Detailed'}
                </button>
              </div>
            </div>
          </div>
        </Card>
      </div>

      {/* Request Histories */}
      <div id="requests" className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Card className="p-5">
          <h3 className="text-sm font-bold text-slate-900 mb-3 flex items-center gap-2">
            <CalendarOff className="w-4 h-4 text-orange-600" /> {lang === 'ml' ? 'ലീവ് അപേക്ഷകൾ' : 'Leave Applications'}
          </h3>
          {leaves.length === 0 ? (
            <p className="text-xs text-slate-500">{lang === 'ml' ? 'ലീവ് അപേക്ഷകൾ ഒന്നും നൽകിയിട്ടില്ല.' : 'No leave requests submitted.'}</p>
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
              {leaves.map((l) => (
                <div key={l.id} className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-slate-900">
                      {l.from_date === l.to_date ? l.from_date : `${l.from_date} → ${l.to_date}`} ({l.days}d)
                    </span>
                    <div className="flex items-center gap-1">
                      <Badge
                        size="sm"
                        variant={
                          l.status === 'approved'
                            ? 'success'
                            : l.status === 'rejected'
                            ? 'danger'
                            : l.status === 'cancelled'
                            ? 'neutral'
                            : 'warning'
                        }
                      >
                        {l.status}
                      </Badge>
                      <Badge size="sm" variant={l.leave_type === 'lop' ? 'danger' : 'info'}>
                        {l.leave_type.toUpperCase()}
                      </Badge>
                    </div>
                  </div>
                  <p className="text-slate-600 mt-1">{l.reason}</p>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card className="p-5">
          <h3 className="text-sm font-bold text-slate-900 mb-3 flex items-center gap-2">
            <User className="w-4 h-4 text-indigo-600" /> {lang === 'ml' ? 'റെഗുലറൈസേഷൻ ചരിത്രം' : 'Regularisation History'}
          </h3>
          {regs.length === 0 ? (
            <p className="text-xs text-slate-500">{lang === 'ml' ? 'റെഗുലറൈസേഷൻ അപേക്ഷകൾ ഇല്ല.' : 'No regularisation requests submitted.'}</p>
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
              {regs.map((r) => (
                <div key={r.id} className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-slate-900">
                      {r.work_date} · {r.duty_type.toUpperCase()}
                    </span>
                    <Badge
                      size="sm"
                      variant={
                        r.status === 'approved'
                          ? 'success'
                          : r.status === 'rejected'
                          ? 'danger'
                          : 'warning'
                      }
                    >
                      {r.status}
                    </Badge>
                  </div>
                  <p className="text-slate-600 mt-1 font-mono">
                    {String(r.start_time).slice(0, 5)}–{String(r.end_time).slice(0, 5)} · Odo {r.start_odometer}→{r.end_odometer}
                  </p>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      {user && (
        <>
          <ApplyLeaveDialog
            driverId={user.id}
            isOpen={isLeaveOpen}
            onClose={() => setIsLeaveOpen(false)}
            onSubmitted={() => loadProfileData(user.id)}
          />
          <RegulariseDayDialog
            driverId={user.id}
            defaultVehicleId={vehicle?.id || user.assigned_vehicle_id}
            isOpen={isRegOpen}
            onClose={() => setIsRegOpen(false)}
            onSubmitted={() => loadProfileData(user.id)}
          />
        </>
      )}
    </div>
  );
}
