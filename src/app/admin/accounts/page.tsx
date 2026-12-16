'use client';

import React, { useState } from 'react';
import { AccountsLedgerTab } from '@/components/admin/AccountsLedgerTab';
import { AccountsCashbookTab } from '@/components/admin/AccountsCashbookTab';
import { DriverSalaryTab } from '@/components/admin/DriverSalaryTab';
import { ArrowDownLeft, ArrowUpRight, BookOpen, Users, Wallet } from 'lucide-react';

type AccountsTabKey = 'income' | 'expense' | 'cashbook' | 'salary';

export default function AdminAccountsPage() {
  const [activeTab, setActiveTab] = useState<AccountsTabKey>('income');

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
            Accounts Ledger, Cashbook &amp; Payroll
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Double-entry ledger, account running balances, transfers, reconciliations &amp; driver payroll (Asia/Kolkata)
          </p>
        </div>

        {/* TABS: Income | Expenses | Cashbook | Driver Salary */}
        <div className="flex flex-wrap items-center gap-1.5 bg-white p-1.5 rounded-2xl border border-slate-200 w-fit">
          <button
            type="button"
            onClick={() => setActiveTab('income')}
            className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all ${
              activeTab === 'income'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <ArrowDownLeft className="w-4 h-4" />
            <span>Income</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('expense')}
            className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all ${
              activeTab === 'expense'
                ? 'bg-rose-600 text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <ArrowUpRight className="w-4 h-4" />
            <span>Expenses</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('cashbook')}
            className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all ${
              activeTab === 'cashbook'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <BookOpen className="w-4 h-4" />
            <span>Cashbook</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('salary')}
            className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all ${
              activeTab === 'salary'
                ? 'bg-slate-900 text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <Users className="w-4 h-4" />
            <span>Driver Salary</span>
          </button>
        </div>
      </div>

      {activeTab === 'income' && <AccountsLedgerTab kind="income" />}
      {activeTab === 'expense' && <AccountsLedgerTab kind="expense" />}
      {activeTab === 'cashbook' && <AccountsCashbookTab />}
      {activeTab === 'salary' && <DriverSalaryTab />}
    </div>
  );
}
