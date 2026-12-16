'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Building2,
  CalendarDays,
  ClipboardCheck,
  FileSpreadsheet,
  Gauge,
  LogOut,
  Truck,
  Users,
  Wallet,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { FleetStore } from '@/lib/store';
import { NotificationBell, NotificationToastContainer } from '@/components/notifications/NotificationManager';

const ITEMS = [
  { label: 'Overview', href: '/admin', Icon: Gauge },
  { label: 'Calendar', href: '/admin/navy-calendar', Icon: CalendarDays },
  { label: 'Drivers', href: '/admin/drivers', Icon: Users },
  { label: 'Vehicles', href: '/admin/vehicles', Icon: Truck },
  { label: 'Reports', href: '/admin/reports', Icon: FileSpreadsheet },
  { label: 'Accounts', href: '/admin/accounts', Icon: Wallet },
  { label: 'Requests', href: '/admin/requests', Icon: ClipboardCheck, badgeKey: 'requests' as const },
  { label: 'Contracts', href: '/admin/companies', Icon: Building2 },
];

/** Desktop-only navy sidebar for the admin portal (phones keep the top menu). */
export const AdminSidebar: React.FC = () => {
  const pathname = usePathname() || '';
  const [pending, setPending] = useState(0);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const res = await fetch('/api/accounts/pending-counts');
        if (!res.ok) return;
        const json = await res.json();
        if (active && typeof json.total_pending === 'number') setPending(json.total_pending);
      } catch {
        // offline
      }
    };
    load();
    window.addEventListener('fleetpro-pending-updated', load);
    return () => {
      active = false;
      window.removeEventListener('fleetpro-pending-updated', load);
    };
  }, [pathname]);

  const logout = async () => {
    FleetStore.logout();
    try {
      await createClient().auth.signOut();
    } catch {
      // ignore
    }
    window.location.href = '/login';
  };

  const isActive = (href: string) => (href === '/admin' ? pathname === '/admin' : pathname.startsWith(href));

  return (
    <aside className="hidden lg:flex w-60 bg-fp-hero text-white flex-col fixed inset-y-0 left-0 z-30 overflow-y-auto px-4 py-6 gap-1.5">
      <NotificationToastContainer />
      <div className="flex items-center justify-between px-2 pb-5">
        <Link href="/admin" className="flex items-center gap-2.5">
          <span className="w-9 h-9 rounded-[10px] bg-fp-basic flex items-center justify-center">
            <Truck className="w-5 h-5" />
          </span>
          <span className="text-lg font-extrabold">
            FLEET<span className="text-blue-300">PRO</span>
          </span>
        </Link>
        <div className="text-slate-900">
          <NotificationBell />
        </div>
      </div>
      <nav aria-label="Admin menu" className="flex flex-col gap-1.5">
        {ITEMS.map(({ label, href, Icon, badgeKey }) => {
          const active = isActive(href);
          const badge = badgeKey === 'requests' ? pending : 0;
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? 'page' : undefined}
              className={`h-11 flex items-center justify-between px-3 rounded-[10px] text-sm ${
                active ? 'bg-fp-heroTile text-white font-semibold' : 'text-fp-heroLabel hover:bg-fp-heroTile hover:text-white'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Icon className="w-4 h-4" />
                {label}
              </span>
              {badge > 0 && (
                <span className="text-[11px] font-bold text-slate-900 bg-fp-incentive px-2 py-0.5 rounded-full">
                  {badge}
                </span>
              )}
            </Link>
          );
        })}
      </nav>
      <div className="mt-auto pt-4 border-t border-fp-heroTile flex flex-col gap-1">
        <span className="px-3 text-xs text-fp-heroLabel">Asia/Kolkata (IST)</span>
        <button
          type="button"
          onClick={logout}
          className="h-11 flex items-center gap-2.5 px-3 rounded-[10px] text-sm text-fp-heroLabel hover:bg-fp-heroTile hover:text-white"
        >
          <LogOut className="w-4 h-4" /> Logout
        </button>
      </div>
    </aside>
  );
};
