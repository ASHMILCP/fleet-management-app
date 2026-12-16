'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Building2,
  ChevronRight,
  Menu,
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

  // Hidden by default on desktop; slides in when the mouse reaches the left edge
  const [open, setOpen] = useState(false);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const show = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    setOpen(true);
  };
  const hideSoon = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => setOpen(false), 250);
  };
  useEffect(() => {
    setOpen(false);
  }, [pathname]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const isActive = (href: string) => (href === '/admin' ? pathname === '/admin' : pathname.startsWith(href));

  return (
    <>
    <NotificationToastContainer />
    {/* Left-edge hover zone + small handle (desktop only) */}
    <div
      aria-hidden="true"
      onMouseEnter={show}
      className="hidden lg:block fixed inset-y-0 left-0 w-3 z-40"
    />
    {/* Always-visible Menu button (top-left) so the hidden sidebar is easy to find */}
    <button
      type="button"
      aria-label="Open menu"
      onClick={show}
      onMouseEnter={show}
      className={`hidden lg:flex fixed top-4 left-4 z-40 h-11 pl-3 pr-4 items-center gap-2 rounded-xl bg-fp-hero text-white text-sm font-semibold shadow-lg hover:bg-slate-800 transition-all duration-300 ${
        open ? 'opacity-0 -translate-x-4 pointer-events-none' : 'opacity-100 translate-x-0'
      }`}
    >
      <Menu className="w-5 h-5" />
      <span>Menu</span>
    </button>
    {/* Edge handle with arrow */}
    <button
      type="button"
      aria-label="Open menu from the side"
      onClick={show}
      onMouseEnter={show}
      className={`hidden lg:flex fixed top-1/2 -translate-y-1/2 left-0 z-40 h-20 w-4 items-center justify-center rounded-r-xl bg-fp-hero/80 hover:bg-fp-hero text-white transition-opacity ${
        open ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
    >
      <ChevronRight className="w-3.5 h-3.5" />
    </button>
    {/* Dim the page while the menu is open */}
    <div
      aria-hidden="true"
      onClick={() => setOpen(false)}
      className={`hidden lg:block fixed inset-0 z-40 bg-slate-900/20 transition-opacity duration-300 ${
        open ? 'opacity-100' : 'opacity-0 pointer-events-none'
      }`}
    />
    <aside
      onMouseEnter={show}
      onMouseLeave={hideSoon}
      className={`hidden lg:flex fixed inset-y-0 left-0 z-50 w-60 h-screen overflow-y-auto bg-fp-hero text-white flex-col px-4 py-6 gap-1.5 shadow-2xl transition-transform duration-300 ease-out ${
        open ? 'translate-x-0' : '-translate-x-full'
      }`}
    >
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
    </>
  );
};
