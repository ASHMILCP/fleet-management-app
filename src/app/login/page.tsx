'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient, isLiveSupabaseConfigured } from '@/lib/supabase/client';
import { resolveAuthEmail, extractUsernameFromEmail } from '@/lib/auth';
import { FleetStore } from '@/lib/store';
import { Profile } from '@/types';
import { Truck, Key, Lock, Smartphone, Download } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { usePwa } from '@/components/pwa/PwaContext';

export default function LoginPage() {
  const router = useRouter();
  const [usernameOrEmail, setUsernameOrEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const { openInstallModal, isInstalled, isIos } = usePwa();
  const isLiveSupabase = isLiveSupabaseConfigured();

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setErrorMsg('');

    const inputUser = usernameOrEmail.trim();
    const inputPass = password.trim();

    if (!inputUser || !inputPass) {
      setErrorMsg('Please enter both Username/Email and Password');
      setIsLoading(false);
      return;
    }

    if (!isLiveSupabase) {
      setErrorMsg('Authentication service is not configured.');
      setIsLoading(false);
      return;
    }

    const getDeviceInfo = () => {
      if (typeof navigator === 'undefined') return 'Web Browser';
      const ua = navigator.userAgent;
      const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
      const isPwa =
        typeof window !== 'undefined' &&
        window.matchMedia &&
        window.matchMedia('(display-mode: standalone)').matches;
      let os = 'Device';
      if (/iPhone|iPad|iPod/i.test(ua)) os = 'Apple iOS';
      else if (/Android/i.test(ua)) os = 'Android';
      else if (/Mac/i.test(ua)) os = 'Mac Desktop';
      else if (/Windows/i.test(ua)) os = 'Windows PC';
      else if (/Linux/i.test(ua)) os = 'Linux';

      return `${os} ${isMobile ? 'Mobile' : ''} ${isPwa ? '• Installed PWA' : '• Browser'}`.trim();
    };

    try {
      const supabase = createClient();
      const email = resolveAuthEmail(inputUser);
      const { data, error: signInErr } = email
        ? await supabase.auth.signInWithPassword({
            email,
            password: inputPass,
          })
        : { data: { user: null }, error: new Error('Invalid username or email') };

      const signedInUser = !signInErr ? data?.user : null;

      if (!signedInUser) {
        setErrorMsg('Invalid Username/Email or Password.');
        setIsLoading(false);
        return;
      }

      const { data: profile, error: profileErr } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', signedInUser.id)
        .maybeSingle();

      if (profileErr || !profile) {
        await supabase.auth.signOut();
        setErrorMsg('Account profile not found. Please contact the fleet administrator.');
        setIsLoading(false);
        return;
      }

      if (profile.status && profile.status !== 'ACTIVE') {
        await supabase.auth.signOut();
        setErrorMsg('This account has been deactivated by the administrator.');
        setIsLoading(false);
        return;
      }

      const role: 'ADMIN' | 'DRIVER' = profile.role === 'ADMIN' ? 'ADMIN' : 'DRIVER';
      let assignedVehicleId: string | undefined = profile.assigned_vehicle_id || undefined;

      if (role === 'DRIVER') {
        const { data: drvRow } = await supabase
          .from('drivers')
          .select('id, vehicle_id, driver_id_code')
          .or(`id.eq.${profile.id},user_id.eq.${profile.id}`)
          .maybeSingle();

        if (drvRow?.vehicle_id) {
          assignedVehicleId = drvRow.vehicle_id;
        } else if (!drvRow) {
          await supabase
            .from('drivers')
            .upsert({
              id: profile.id,
              user_id: profile.id,
              driver_id_code: 'DRV-' + profile.id.slice(0, 6).toUpperCase(),
              vehicle_id: assignedVehicleId || null,
              status: 'ACTIVE',
            })
            .then(() => null, () => null);
        }
      }

      const resolvedUsername =
        profile.username ||
        signedInUser.user_metadata?.username ||
        extractUsernameFromEmail(signedInUser.email) ||
        inputUser.toLowerCase();

      const userProfile: Profile = {
        id: profile.id,
        role,
        full_name: profile.name || profile.full_name || resolvedUsername,
        username: resolvedUsername,
        phone: profile.phone || undefined,
        license_number: profile.license_number || undefined,
        assigned_vehicle_id: assignedVehicleId,
        is_active: true,
        created_at: profile.created_at || new Date().toISOString(),
      };

      FleetStore.setCurrentUser(userProfile);
      FleetStore.recordLoginAuditAsync(userProfile, { device: getDeviceInfo() });

      const targetPath = role === 'ADMIN' ? '/admin' : '/driver';
      router.replace(targetPath);
      router.refresh();
    } catch (err) {
      console.error('Supabase auth error:', err);
      setErrorMsg('Unable to sign in right now. Please try again.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-900 flex flex-col justify-center py-12 sm:px-6 lg:px-8 relative overflow-hidden">
      {/* Background Glows */}
      <div className="absolute top-0 left-1/4 w-96 h-96 bg-blue-600/20 rounded-full blur-3xl pointer-events-none"></div>
      <div className="absolute bottom-0 right-1/4 w-96 h-96 bg-indigo-600/20 rounded-full blur-3xl pointer-events-none"></div>

      <div className="sm:mx-auto sm:w-full sm:max-w-md text-center relative z-10 px-4">
        <div className="inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-gradient-to-tr from-blue-600 to-indigo-600 text-white shadow-xl shadow-blue-500/25 mb-4">
          <Truck className="w-8 h-8" />
        </div>
        <h1 className="text-3xl font-black text-white tracking-tight">
          FLEET<span className="text-blue-500">PRO</span>
        </h1>
        <p className="mt-2 text-sm text-slate-400">
          Smart Fleet Tracking &amp; Driver Operations Portal
        </p>
      </div>

      <div className="mt-8 sm:mx-auto sm:w-full sm:max-w-md px-4 relative z-10">
        <div className="bg-slate-800/90 backdrop-blur-xl border border-slate-700/80 py-8 px-6 shadow-2xl rounded-3xl sm:px-10">
          <div className="mb-6 text-center">
            <h2 className="text-xl font-bold text-white flex items-center justify-center gap-2">
              <Lock className="w-5 h-5 text-blue-400" />
              Sign In to Your Account
            </h2>
            <p className="text-xs text-slate-400 mt-1">
              Enter your assigned username/email and password
            </p>
          </div>

          {errorMsg && (
            <div className="mb-5 p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-400 text-xs font-medium flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-rose-500"></span>
              {errorMsg}
            </div>
          )}

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5">
                Username or Email
              </label>
              <input
                type="text"
                value={usernameOrEmail}
                onChange={(e) => setUsernameOrEmail(e.target.value)}
                placeholder="Username or email"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                className="w-full px-4 py-3 bg-slate-900 border border-slate-700 rounded-xl text-white text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none placeholder:text-slate-500 font-mono"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5">
                Password
              </label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                className="w-full px-4 py-3 bg-slate-900 border border-slate-700 rounded-xl text-white text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none placeholder:text-slate-500 font-mono"
                required
              />
            </div>

            <Button
              type="submit"
              variant="primary"
              size="lg"
              className="w-full mt-3"
              isLoading={isLoading}
              leftIcon={<Key className="w-4 h-4" />}
            >
              Sign In
            </Button>
          </form>

          {/* INSTALL AS WEB APP OPTION */}
          {!isInstalled && (
            <div className="mt-6 pt-5 border-t border-slate-800 text-center">
              <button
                type="button"
                onClick={openInstallModal}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-slate-800/90 hover:bg-slate-800 text-slate-300 hover:text-white border border-slate-700/80 text-xs font-semibold transition-all shadow-xs hover:border-blue-500/50"
              >
                {isIos ? (
                  <Smartphone className="w-3.5 h-3.5 text-blue-400" />
                ) : (
                  <Download className="w-3.5 h-3.5 text-blue-400" />
                )}
                <span>Add FleetPro to Mobile Home Screen</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
