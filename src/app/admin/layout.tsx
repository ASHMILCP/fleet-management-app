import React from 'react';
import { Navbar } from '@/components/shared/Navbar';
import { AdminSidebar } from '@/components/admin/AdminSidebar';
import { ServiceDueAlert } from '@/components/shared/ServiceDueAlert';

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen shrink-0 bg-fp-bgDetailed text-fp-text">
      <AdminSidebar />
      <ServiceDueAlert mode="ADMIN" />
      <div className="min-w-0 min-h-screen flex flex-col">
        {/* Phones and tablets keep the existing top menu */}
        <div className="lg:hidden">
          <Navbar />
        </div>
        <main className="flex-1 w-full max-w-7xl lg:max-w-none mx-auto px-4 sm:px-6 lg:pl-36 lg:pr-10 py-6">{children}</main>
        <footer className="py-4 border-t border-fp-border bg-fp-card text-center text-xs text-fp-muted">
          FleetPro Administration Portal &bull; Timezone: Asia/Kolkata (IST)
        </footer>
      </div>
    </div>
  );
}
