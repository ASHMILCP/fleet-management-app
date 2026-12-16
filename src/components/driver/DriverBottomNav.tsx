'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useDriverLang } from '@/lib/i18n/driver';
import { Home, FileText, Wallet, User, Sparkles, X } from 'lucide-react';

export interface DriverToastPayload {
  id?: string;
  message: string;
  subtext?: string;
  tone?: 'info' | 'success' | 'amber';
}

export function emitDriverToast(payload: DriverToastPayload) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('fleetpro-driver-toast', { detail: payload }));
}

export async function checkAndNotifyPayUpdate(params: {
  driverId: string;
  month?: string;
  todayDate?: string;
  showLogoutSummary?: boolean;
}) {
  if (typeof window === 'undefined' || !params.driverId) return;
  try {
    const todayStr = params.todayDate || new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
    const monthStr = params.month || todayStr.slice(0, 7);
    const cacheKey = `fleet_last_slab_pct_${params.driverId}_${todayStr}`;
    const prevPct = Number(localStorage.getItem(cacheKey) || '0');

    const res = await fetch(
      `/api/accounts/pay-summary?driverId=${encodeURIComponent(
        params.driverId
      )}&month=${encodeURIComponent(monthStr)}&view=driver_mtd`
    );
    if (!res.ok) return;
    const summary = await res.json();
    const isCurrentDay = !summary?.today?.date || summary.today.date === todayStr;
    const matchedDay = Array.isArray(summary?.days)
      ? summary.days.find((d: any) => d.date === todayStr)
      : null;

    const todayEarned = Math.round(
      Number(isCurrentDay ? summary?.today?.uber_earnings : matchedDay?.uber_earnings || 0)
    );
    const todayInc = Math.round(
      Number(isCurrentDay ? summary?.today?.incentive : matchedDay?.incentive || 0)
    );
    const monthEarned = Math.round(Number(summary?.totals?.earned_so_far || 0));

    let newPct = isCurrentDay ? Number(summary?.today?.current_pct || 0) : 0;
    if (!isCurrentDay && matchedDay) {
      const isNavyDay = matchedDay.day_type === 'NAVY';
      const amt = Number(matchedDay.uber_earnings || 0);
      if (isNavyDay) {
        newPct = amt >= 1500 ? 50 : amt >= 1250 ? 40 : amt >= 1000 ? 25 : amt >= 500 ? 20 : 0;
      } else {
        const slabs = Array.isArray(summary?.plan?.uber_day_slabs) ? summary.plan.uber_day_slabs : [];
        for (const s of slabs) {
          if (amt > Number(s.from || 0) && Number(s.pct || 0) > newPct) {
            newPct = Number(s.pct || 0);
          }
        }
      }
    }

    const isMl = localStorage.getItem('fleet_driver_lang_v1') === 'ml';

    if (newPct > prevPct && newPct > 0) {
      localStorage.setItem(cacheKey, String(newPct));
      emitDriverToast({
        tone: 'amber',
        message: isMl ? `നിങ്ങൾ ${newPct}% സ്ലാബിൽ എത്തി` : `You reached ${newPct}%`,
        subtext: isMl
          ? `ഇന്നത്തെ ഇൻസെന്റീവ് ₹${todayInc.toLocaleString('en-IN')}`
          : `Today incentive ₹${todayInc.toLocaleString('en-IN')}`,
      });
    } else if (newPct > 0) {
      localStorage.setItem(cacheKey, String(newPct));
    }

    if (params.showLogoutSummary) {
      emitDriverToast({
        tone: 'info',
        message: isMl
          ? `ഇന്ന് ₹${todayEarned.toLocaleString('en-IN')} വരുമാനം, ₹${todayInc.toLocaleString('en-IN')} ഇൻസെന്റീവ്, മാസ ആകെ ₹${monthEarned.toLocaleString('en-IN')}`
          : `Today ₹${todayEarned.toLocaleString('en-IN')} earned, ₹${todayInc.toLocaleString(
              'en-IN'
            )} incentive, month total ₹${monthEarned.toLocaleString('en-IN')}`,
      });
    }
  } catch {
    // offline safe
  }
}

export const DriverBottomNav: React.FC = () => {
  const pathname = usePathname();
  const { t } = useDriverLang();
  const [toasts, setToasts] = useState<Array<DriverToastPayload & { id: string }>>([]);

  useEffect(() => {
    const handler = (ev: Event) => {
      const custom = ev as CustomEvent<DriverToastPayload>;
      const detail = custom.detail;
      if (!detail?.message) return;
      const id = detail.id || `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setToasts((prev) => [...prev.slice(-2), { ...detail, id }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((item) => item.id !== id));
      }, 6500);
    };
    window.addEventListener('fleetpro-driver-toast', handler);
    return () => window.removeEventListener('fleetpro-driver-toast', handler);
  }, []);

  const navItems = [
    {
      label: t.navHome,
      href: '/driver',
      icon: Home,
      isActive: pathname === '/driver',
    },
    {
      label: t.navLog,
      href: '/driver/history',
      icon: FileText,
      isActive: pathname.startsWith('/driver/history') || pathname.startsWith('/driver/fuel-history'),
    },
    {
      label: t.navEarnings,
      href: '/driver/earnings',
      icon: Wallet,
      isActive: pathname.startsWith('/driver/earnings'),
    },
    {
      label: t.navProfile,
      href: '/driver/profile',
      icon: User,
      isActive: pathname.startsWith('/driver/profile') || pathname.startsWith('/driver/navy-calendar'),
    },
  ];

  return (
    <>
      {/* Driver Toast Notifications (Slab crossed / Uber logout summary) */}
      {toasts.length > 0 && (
        <div className="fixed bottom-24 left-4 right-4 z-50 flex flex-col items-center gap-2 pointer-events-none">
          {toasts.map((toast) => (
            <div
              key={toast.id}
              role="status"
              className={`pointer-events-auto max-w-md w-full rounded-2xl px-4 py-3 shadow-lg border flex items-center justify-between gap-3 animate-slideUp ${
                toast.tone === 'amber'
                  ? 'bg-[#fff7ed] border-amber-300 text-[#7c2d12]'
                  : 'bg-[#0f172a] border-slate-700 text-white'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <Sparkles
                  className={`w-4 h-4 shrink-0 ${
                    toast.tone === 'amber' ? 'text-[#b45309]' : 'text-[#f59e0b]'
                  }`}
                />
                <div className="min-w-0">
                  <p className="text-sm font-bold leading-snug">{toast.message}</p>
                  {toast.subtext && (
                    <p
                      className={`text-xs mt-0.5 ${
                        toast.tone === 'amber' ? 'text-[#7c2d12]/80' : 'text-[#cbd5e1]'
                      }`}
                    >
                      {toast.subtext}
                    </p>
                  )}
                </div>
              </div>
              <button
                type="button"
                aria-label="Dismiss notification"
                onClick={() => setToasts((prev) => prev.filter((i) => i.id !== toast.id))}
                className="p-1 rounded-lg opacity-75 hover:opacity-100 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* White Rounded Bottom Navigation Bar (44px+ tap targets) */}
      <nav
        aria-label="Driver Navigation"
        className="fixed bottom-3 left-4 right-4 z-40 max-w-lg mx-auto lg:hidden"
      >
        <div className="bg-white border border-[#e2e8f0] rounded-[20px] shadow-md px-2 py-1.5 grid grid-cols-4 gap-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`min-h-[44px] px-2 py-1.5 rounded-[14px] flex flex-col items-center justify-center gap-0.5 transition-colors ${
                  item.isActive
                    ? 'bg-[#eff6ff] text-[#1d4ed8] font-bold'
                    : 'text-[#475569] hover:text-[#0f172a] hover:bg-slate-50 font-medium'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="text-[11px] leading-tight truncate max-w-full">
                  {item.label}
                </span>
              </Link>
            );
          })}
        </div>
      </nav>
    </>
  );
};
