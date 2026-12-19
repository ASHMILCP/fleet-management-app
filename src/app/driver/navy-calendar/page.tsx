'use client';

import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { FleetStore } from '@/lib/store';
import { Profile } from '@/types';
import { NavyDutyCalendar } from '@/components/shared/NavyDutyCalendar';
import { ArrowLeft, CalendarDays } from 'lucide-react';
import { Button } from '@/components/ui/Button';

export default function DriverNavyCalendarPage() {
  const router = useRouter();
  const [currentUser, setCurrentUser] = useState<Profile | null>(null);

  useEffect(() => {
    const init = async () => {
      await FleetStore.syncWithSupabase();
      const user = FleetStore.getCurrentUser();
      if (!user || !user.id) {
        router.push('/login');
        return;
      }
      setCurrentUser(user);
    };
    init();
  }, [router]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs">
        <div>
          <div className="flex items-center gap-2">
            <CalendarDays className="w-6 h-6 text-blue-600" />
            <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
              My Calendar
            </h1>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Your Navy, Uber, leave and LOP days. Tap a day to apply leave or regularise a missed shift.
          </p>
        </div>

        <Button
          variant="outline"
          size="sm"
          onClick={() => router.push('/driver')}
          leftIcon={<ArrowLeft className="w-4 h-4" />}
        >
          Back to Dashboard
        </Button>
      </div>

      {currentUser && (
        <NavyDutyCalendar
          mode="DRIVER"
          driverId={currentUser.id}
        />
      )}
    </div>
  );
}

