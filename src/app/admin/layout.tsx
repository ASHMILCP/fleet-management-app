import React from 'react';
import { Navbar } from '@/components/shared/Navbar';
import { AdminSidebar } from '@/components/admin/AdminSidebar';

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-fp-bgDetailed text-fp-text">
      <AdminSidebar />
      <div className="min-h-screen min-w-0 flex flex-col lg:pl-60">
        {/* Phones and tablets keep the existing top menu */}
        <div className="lg:hidden">
          <Navbar />
        </div>
        <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">{children}</main>
        <footer className="py-4 border-t border-fp-border bg-fp-card text-center text-xs text-fp-muted">
          FleetPro Administration Portal &bull; Timezone: Asia/Kolkata (IST)
        </footer>
      </div>
    </div>
  );
}
