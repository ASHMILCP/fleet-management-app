import React from 'react';
import { Navbar } from '@/components/shared/Navbar';
import { DriverLangProvider } from '@/lib/i18n/driver';

export default function DriverLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <DriverLangProvider>
      <div className="min-h-screen flex flex-col bg-slate-100">
        <Navbar />
        <main className="flex-1 max-w-7xl w-full mx-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-6">
          {children}
        </main>
        <footer className="py-4 border-t border-slate-200 bg-white text-center text-xs text-slate-500">
          FleetPro Driver Portal &bull; Standard Time: Asia/Kolkata (IST) &bull; Connected to Supabase
        </footer>
      </div>
    </DriverLangProvider>
  );
}
