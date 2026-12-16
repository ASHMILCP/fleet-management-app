'use client';

import React, { useState } from 'react';
import { AccountsLedgerTab } from '@/components/admin/AccountsLedgerTab';
import { AccountsCashbookTab } from '@/components/admin/AccountsCashbookTab';
import { DriverSalaryTab } from '@/components/admin/DriverSalaryTab';
import { AccountsDashboardTab } from '@/components/admin/AccountsDashboardTab';
import { AccountsReportsTab } from '@/components/admin/AccountsReportsTab';
import { AccountsAutomationTab } from '@/components/admin/AccountsAutomationTab';
import { ArrowDownLeft, ArrowUpRight, BookOpen, CalendarClock, FileBarChart, LayoutDashboard, Users, Wallet } from 'lucide-react';

type AccountsTabKey = 'dashboard' | 'income' | 'expense' | 'cashbook' | 'salary' | 'reports' | 'automation';

const TABS: Array<{ key: AccountsTabKey; label: string; Icon: React.ComponentType<{ className?: string }> }> = [
  { key: 'dashboard', label: 'Dashboard', Icon: LayoutDashboard },
  { key: 'income', label: 'Income', Icon: ArrowDownLeft },
  { key: 'expense', label: 'Expenses', Icon: ArrowUpRight },
  { key: 'cashbook', label: 'Cashbook', Icon: BookOpen },
  { key: 'salary', label: 'Driver Salary', Icon: Users },
  { key: 'reports', label: 'Reports', Icon: FileBarChart },
  { key: 'automation', label: 'Bills & Automation', Icon: CalendarClock },
];

export default function AdminAccountsPage() {
  const [activeTab, setActiveTab] = useState<AccountsTabKey>('dashboard');

  return (
    <div className="space-y-6">
      {/* HEADER */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-blue-700 mb-1">
            <Wallet className="w-4 h-4" />
            <span>FleetPro Accounts</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
            Accounts
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Income, expenses, cash, driver pay, reports and bills · Asia/Kolkata
          </p>
        </div>

        {/* TABS */}
        <div className="flex flex-wrap items-center gap-1.5 bg-white p-1.5 rounded-2xl border border-slate-200 w-fit">
          {TABS.map(({ key, label, Icon }) => (
            <button
              key={key}
              type="button"
              onClick={() => setActiveTab(key)}
              className={`h-11 px-4 rounded-xl text-sm font-semibold flex items-center gap-1.5 transition-all ${
                activeTab === key ? 'bg-blue-500 text-white' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{label}</span>
            </button>
          ))}
        </div>
      </div>

      {activeTab === 'dashboard' && <AccountsDashboardTab />}
      {activeTab === 'income' && <AccountsLedgerTab kind="income" />}
      {activeTab === 'expense' && <AccountsLedgerTab kind="expense" />}
      {activeTab === 'cashbook' && <AccountsCashbookTab />}
      {activeTab === 'salary' && <DriverSalaryTab />}
      {activeTab === 'reports' && <AccountsReportsTab />}
      {activeTab === 'automation' && <AccountsAutomationTab />}
    </div>
  );
}
