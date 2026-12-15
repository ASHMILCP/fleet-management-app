'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { FleetStore } from '@/lib/store';
import { Profile } from '@/types';
import { INITIAL_ADMIN, INITIAL_DRIVERS } from '@/lib/mockData';
import {
  Truck,
  Users,
  Building2,
  FileSpreadsheet,
  Gauge,
  LogOut,
  UserCheck,
  ShieldAlert,
  Menu,
  X,
  Compass,
  Repeat,
  KeyRound,
  Smartphone,
  Download,
  Fuel,
  CalendarDays,
} from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { AdminProfileModal } from '@/components/admin/AdminProfileModal';
import { usePwa } from '@/components/pwa/PwaContext';
import { NotificationBell, NotificationToastContainer } from '@/components/notifications/NotificationManager';

export const Navbar: React.FC = () => {
  const pathname = usePathname();
  const router = useRouter();
  const [currentUser, setCurrentUser] = useState<Profile | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [isAdminModalOpen, setIsAdminModalOpen] = useState(false);
  const { openInstallModal, isInstalled, isIos } = usePwa();

  useEffect(() => {
    let active = true;
    const loadUser = async () => {
      const localUser = FleetStore.getCurrentUser();
      if (localUser && active) setCurrentUser(localUser);

      try {
        const supabase = createClient();
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (!active) return;
        if (!user) {
          setCurrentUser(null);
          return;
        }
        const { data: profile } = await supabase
          .from('profiles')
          .select('id, role, name, username, phone, status, created_at')
          .eq('id', user.id)
          .maybeSingle();
        if (!active || !profile) return;
        const resolved: Profile = {
          id: profile.id,
          role: profile.role === 'ADMIN' ? 'ADMIN' : 'DRIVER',
          full_name: profile.name || profile.username || 'User',
          username: profile.username || undefined,
          phone: profile.phone || undefined,
          is_active: profile.status ? profile.status === 'ACTIVE' : true,
          created_at: profile.created_at || new Date().toISOString(),
        };
        FleetStore.setCurrentUser(resolved);
        setCurrentUser(resolved);
      } catch {
        // Ignore transient network errors
      }
    };
    loadUser();
    return () => {
      active = false;
    };
  }, [pathname]);

  const isAdmin = currentUser?.role === 'ADMIN' || pathname.startsWith('/admin');

  const handleLogout = async () => {
    FleetStore.logout();
    setCurrentUser(null);
    try {
      const supabase = createClient();
      await supabase.auth.signOut();
    } catch {
      // Ignore fallback
    }
    if (typeof window !== 'undefined') {
      window.location.href = '/login';
    }
  };

  const adminNavItems = [
    { label: 'Overview', href: '/admin', icon: <Gauge className="w-4 h-4" /> },
    { label: 'Navy Calendar', href: '/admin/navy-calendar', icon: <CalendarDays className="w-4 h-4" /> },
    { label: 'Drivers', href: '/admin/drivers', icon: <Users className="w-4 h-4" /> },
    { label: 'Vehicles', href: '/admin/vehicles', icon: <Truck className="w-4 h-4" /> },
    { label: 'Contracts', href: '/admin/companies', icon: <Building2 className="w-4 h-4" /> },
    { label: 'Reports', href: '/admin/reports', icon: <FileSpreadsheet className="w-4 h-4" /> },
  ];

  const driverNavItems = [
    { label: 'Driver Dashboard', href: '/driver', icon: <Compass className="w-4 h-4" /> },
    { label: 'Navy Calendar', href: '/driver/navy-calendar', icon: <CalendarDays className="w-4 h-4" /> },
    { label: 'Fuel History', href: '/driver/fuel-history', icon: <Fuel className="w-4 h-4" /> },
    { label: 'Trip History', href: '/driver/history', icon: <FileSpreadsheet className="w-4 h-4" /> },
  ];

  const navItems = isAdmin ? adminNavItems : driverNavItems;

  return (
    <nav className="sticky top-0 z-40 bg-white/90 backdrop-blur-md border-b border-slate-200/80 shadow-xs">
      {isAdmin && <NotificationToastContainer />}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-16">
          <div className="flex items-center gap-8">
            <Link href={isAdmin ? '/admin' : '/driver'} className="flex items-center gap-2.5 group">
              <div className="w-10 h-10 rounded-xl overflow-hidden shadow-md shadow-blue-500/20 group-hover:scale-105 transition-transform border border-slate-200/60">
                <img src="/icons/icon-192x192.png" alt="FleetPro" className="w-full h-full object-cover" />
              </div>
              <div>
                <span className="text-lg font-black tracking-tight text-slate-900 flex items-center gap-1">
                  FLEET<span className="text-blue-600">PRO</span>
                </span>
                <span className="block text-[10px] font-semibold text-slate-400 tracking-wider uppercase">
                  IST (UTC+05:30)
                </span>
              </div>
            </Link>

            {/* DESKTOP NAV LINKS */}
            <div className="hidden md:flex items-center gap-1">
              {navItems.map((item) => {
                const isActive = pathname === item.href;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition-all ${
                      isActive
                        ? 'bg-blue-50 text-blue-700 shadow-xs border border-blue-100'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                    }`}
                  >
                    {item.icon}
                    <span>{item.label}</span>
                  </Link>
                );
              })}
            </div>
          </div>

          {/* RIGHT ACTIONS: ROLE BADGE, SWITCHER, PROFILE */}
          <div className="hidden md:flex items-center gap-2 lg:gap-3">
            {/* ROLE BADGE */}
            <Badge
              variant={isAdmin ? 'purple' : 'success'}
              size="md"
              className="gap-1.5 font-bold hidden xl:inline-flex"
            >
              {isAdmin ? <ShieldAlert className="w-3.5 h-3.5" /> : <UserCheck className="w-3.5 h-3.5" />}
              {isAdmin ? 'ADMIN PORTAL' : 'DRIVER PORTAL'}
            </Badge>

            {/* USER INFO */}
            <div className="text-right pl-2 border-l border-slate-200">
              <div className="text-xs font-bold text-slate-800 leading-tight max-w-[120px] truncate">
                {currentUser?.full_name || (isAdmin ? 'Admin' : 'Driver')}
              </div>
              <div className="text-[10px] text-slate-400 max-w-[120px] truncate">
                {currentUser?.username ? `@${currentUser.username}` : (currentUser?.phone || 'Fleet Associate')}
              </div>
            </div>

            {/* INSTALL WEB APP BUTTON (DESKTOP) */}
            {!isInstalled && (
              <button
                onClick={openInstallModal}
                title="Add FleetPro to Home Screen"
                className="hidden lg:flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-xl border border-blue-200 transition-colors shadow-xs"
              >
                {isIos ? <Smartphone className="w-3.5 h-3.5" /> : <Download className="w-3.5 h-3.5" />}
                <span>Install App</span>
              </button>
            )}

            {/* NOTIFICATION BELL FOR ADMIN */}
            {isAdmin && <NotificationBell />}

            {/* ADMIN CREDENTIALS BUTTON */}
            {isAdmin && (
              <button
                onClick={() => setIsAdminModalOpen(true)}
                title="Admin Account & Credentials"
                className="flex items-center gap-1.5 px-2.5 lg:px-3 py-1.5 text-xs font-bold text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-xl border border-slate-200 transition-colors"
              >
                <KeyRound className="w-3.5 h-3.5 text-slate-500" />
                <span className="hidden xl:inline">Admin Account</span>
              </button>
            )}

            {/* LOGOUT */}
            <button
              onClick={handleLogout}
              title="Sign Out"
              className="flex items-center gap-1.5 px-2.5 lg:px-3 py-1.5 text-xs font-bold text-rose-600 hover:bg-rose-50 rounded-xl border border-rose-200 transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out</span>
            </button>
          </div>

          {/* MOBILE MENU TOGGLE & QUICK INSTALL */}
          <div className="flex md:hidden items-center gap-2">
            {/* MOBILE NOTIFICATION BELL */}
            {isAdmin && <NotificationBell />}

            {!isInstalled && (
              <button
                onClick={openInstallModal}
                className="flex items-center gap-1 px-2.5 py-1.5 text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-xl text-xs font-bold transition-all shadow-xs"
                title="Add to Home Screen"
              >
                {isIos ? <Smartphone className="w-3.5 h-3.5" /> : <Download className="w-3.5 h-3.5" />}
                <span>Install</span>
              </button>
            )}
            <button
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              className="p-2 text-slate-600 hover:bg-slate-100 rounded-lg"
              aria-label="Toggle menu"
            >
              {mobileMenuOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
            </button>
          </div>
        </div>
      </div>

      {/* MOBILE NAV DROPDOWN */}
      {mobileMenuOpen && (
        <div className="md:hidden border-t border-slate-100 bg-white px-4 pt-3 pb-4 space-y-2 animate-fadeIn shadow-lg">
          <div className="pb-2 border-b border-slate-100 flex items-center justify-between">
            <Badge variant={isAdmin ? 'purple' : 'success'} size="sm">
              {isAdmin ? 'ADMIN' : 'DRIVER'}
            </Badge>
            <span className="text-xs text-slate-500">{currentUser?.full_name}</span>
          </div>

          <div className="space-y-1">
            {/* ADD TO HOME SCREEN PROMINENT MOBILE ITEM */}
            {!isInstalled && (
              <button
                onClick={() => {
                  setMobileMenuOpen(false);
                  openInstallModal();
                }}
                className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-sm font-bold text-blue-700 bg-gradient-to-r from-blue-50 to-indigo-50 border border-blue-200/80 shadow-xs hover:from-blue-100 hover:to-indigo-100 transition-all mb-2"
              >
                <div className="flex items-center gap-2.5">
                  <div className="w-7 h-7 rounded-lg bg-blue-600 text-white flex items-center justify-center shadow-xs">
                    {isIos ? <Smartphone className="w-4 h-4" /> : <Download className="w-4 h-4" />}
                  </div>
                  <div className="text-left">
                    <span className="block leading-tight">Add to Home Screen</span>
                    <span className="text-[10px] text-blue-500/90 font-medium block">
                      {isIos ? 'iPhone / Safari 1-tap webapp' : 'Android App Install'}
                    </span>
                  </div>
                </div>
                <span className="text-[10px] uppercase font-black bg-blue-600 text-white px-2 py-0.5 rounded-full">
                  Install
                </span>
              </button>
            )}

            {navItems.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setMobileMenuOpen(false)}
                className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-semibold ${
                  pathname === item.href
                    ? 'bg-blue-50 text-blue-700'
                    : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </Link>
            ))}
            {isAdmin && (
              <button
                onClick={() => {
                  setMobileMenuOpen(false);
                  setIsAdminModalOpen(true);
                }}
                className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                <KeyRound className="w-4 h-4 text-slate-500" />
                <span>Admin Account &amp; Password</span>
              </button>
            )}
          </div>

          <div className="pt-2 border-t border-slate-100 flex items-center justify-end">
            <button
              onClick={handleLogout}
              className="text-xs text-rose-600 font-semibold py-1.5 flex items-center gap-1"
            >
              <LogOut className="w-3.5 h-3.5" />
              Logout
            </button>
          </div>
        </div>
      )}

      {/* ADMIN PROFILE MODAL */}
      <AdminProfileModal
        isOpen={isAdminModalOpen}
        onClose={() => setIsAdminModalOpen(false)}
        onSaved={() => setCurrentUser(FleetStore.getCurrentUser())}
      />
    </nav>
  );
};
