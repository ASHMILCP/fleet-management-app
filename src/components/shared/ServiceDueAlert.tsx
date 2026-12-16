'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, Wrench } from 'lucide-react';
import { FleetStore } from '@/lib/store';
import { computeVehicleServiceStatus } from '@/lib/service';
import { getTodayDateIST } from '@/lib/timezone';

type AlertItem = {
  vehicleId: string;
  reg: string;
  current: number;
  nextDue: number;
  kmLeft: number;
  status: 'DUE_SOON' | 'OVERDUE';
};

const dismissKey = (a: AlertItem, day: string) => `fp_service_alert_${a.vehicleId}_${a.status}_${a.nextDue}_${day}`;

/**
 * Pop-up when a car is within 1,000 km of its next 20,000 km service mark, or past it.
 * Shown once a day per car (until the service is logged, which moves the mark to the next 20,000).
 */
export const ServiceDueAlert: React.FC<{ mode: 'ADMIN' | 'DRIVER' }> = ({ mode }) => {
  const [items, setItems] = useState<AlertItem[]>([]);

  useEffect(() => {
    let alive = true;
    const check = async () => {
      try {
        await FleetStore.syncWithSupabase();
        const user = FleetStore.getCurrentUser() as any;
        let vehicles = FleetStore.getVehicles().filter((v) => v.is_active !== false);
        if (mode === 'DRIVER') {
          const vid = user?.assigned_vehicle_id;
          vehicles = vehicles.filter((v) => v.id === vid);
        }
        const day = getTodayDateIST();
        const found: AlertItem[] = [];
        for (const v of vehicles) {
          const st = computeVehicleServiceStatus(v);
          if (st.status !== 'DUE_SOON' && st.status !== 'OVERDUE') continue;
          const item: AlertItem = {
            vehicleId: v.id,
            reg: v.registration_number,
            current: Number(v.current_odometer || 0),
            nextDue: st.nextDueOdometer,
            kmLeft: st.kmRemaining,
            status: st.status,
          };
          let dismissed = false;
          try {
            dismissed = window.localStorage.getItem(dismissKey(item, day)) === '1';
          } catch {
            // storage unavailable
          }
          if (!dismissed) found.push(item);
        }
        if (alive) setItems(found);
      } catch {
        // offline: try again next time
      }
    };
    check();
    return () => {
      alive = false;
    };
  }, [mode]);

  if (!items.length) return null;
  const a = items[0];
  const overdue = a.status === 'OVERDUE';
  const km = (n: number) => `${Math.round(n).toLocaleString('en-IN')} km`;

  const close = () => {
    try {
      window.localStorage.setItem(dismissKey(a, getTodayDateIST()), '1');
    } catch {
      // ignore
    }
    setItems((prev) => prev.slice(1));
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-slate-900/50" onClick={close} aria-hidden="true" />
      <div
        role="alertdialog"
        aria-labelledby="svc-alert-title"
        className="relative w-full max-w-sm bg-white rounded-3xl shadow-2xl p-6 space-y-4"
      >
        <div
          className={`w-14 h-14 rounded-2xl flex items-center justify-center ${
            overdue ? 'bg-rose-100 text-rose-600' : 'bg-amber-100 text-amber-600'
          }`}
        >
          {overdue ? <AlertTriangle className="w-7 h-7" /> : <Wrench className="w-7 h-7" />}
        </div>
        <div className="space-y-1.5">
          <h2 id="svc-alert-title" className="text-xl font-extrabold text-slate-900">
            {overdue ? 'Service overdue' : 'Service due soon'}
          </h2>
          <p className="text-sm text-slate-600 leading-relaxed">
            <span className="font-bold text-slate-900">{a.reg}</span> is at {km(a.current)}. The 20,000 km service is due at{' '}
            <span className="font-bold text-slate-900">{km(a.nextDue)}</span>
            {overdue ? (
              <> and is <span className="font-bold text-rose-700">{km(Math.abs(a.kmLeft))} overdue</span>.</>
            ) : (
              <>, only <span className="font-bold text-amber-700">{km(a.kmLeft)} left</span>.</>
            )}
          </p>
          {mode === 'DRIVER' && (
            <p className="text-sm text-slate-600">Please tell the admin so the service can be booked.</p>
          )}
        </div>
        <div className="flex flex-col gap-2">
          {mode === 'ADMIN' ? (
            <Link
              href="/admin/vehicles"
              onClick={close}
              className="h-12 rounded-2xl bg-blue-500 text-white text-sm font-bold flex items-center justify-center"
            >
              Log the service
            </Link>
          ) : null}
          <button
            type="button"
            onClick={close}
            className={`h-12 rounded-2xl text-sm font-bold ${
              mode === 'ADMIN' ? 'border border-slate-300 text-slate-700' : 'bg-blue-500 text-white'
            }`}
          >
            {mode === 'ADMIN' ? 'Remind me tomorrow' : 'OK'}
          </button>
        </div>
      </div>
    </div>
  );
};
