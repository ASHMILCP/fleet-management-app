'use client';

import React from 'react';
import Link from 'next/link';
import { NavyDutyCalendar } from '@/components/shared/NavyDutyCalendar';
import { CalendarDays, ArrowLeft, FileSpreadsheet } from 'lucide-react';
import { Button } from '@/components/ui/Button';

export default function AdminNavyCalendarPage() {
  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-4 sm:p-5 rounded-2xl border border-slate-200/80 shadow-xs">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight flex items-center gap-2">
            <CalendarDays className="w-6 h-6 text-blue-600" />
            <span>Navy Duty Calendar (Admin)</span>
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Mark or edit Navy Contract duty days with exact Start &amp; End times (₹1,800 min + ₹200/hr extra after 10h)
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Link href="/admin">
            <Button variant="outline" size="sm" leftIcon={<ArrowLeft className="w-4 h-4" />}>
              Overview
            </Button>
          </Link>
          <Link href="/admin/reports">
            <Button variant="primary" size="sm" leftIcon={<FileSpreadsheet className="w-4 h-4" />}>
              Reports &amp; Export
            </Button>
          </Link>
        </div>
      </div>

      <NavyDutyCalendar mode="ADMIN" />
    </div>
  );
}

