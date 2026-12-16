import React from 'react';
import { Navbar } from '@/components/shared/Navbar';
import { DriverLangProvider } from '@/lib/i18n/driver';
import { DriverBottomNav } from '@/components/driver/DriverBottomNav';
import { ServiceDueAlert } from '@/components/shared/ServiceDueAlert';

export default function DriverLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <DriverLangProvider>
      <div className="min-h-screen flex flex-col bg-[#f4f6fb]">
        <Navbar />
        <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-4 sm:py-6 pb-28 lg:pb-8">
          {children}
        </main>
        <DriverBottomNav />
        <ServiceDueAlert mode="DRIVER" />
      </div>
    </DriverLangProvider>
  );
}
