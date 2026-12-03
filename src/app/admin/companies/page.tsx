'use client';

import React, { useState, useEffect } from 'react';
import { FleetStore, calculateNavyContractRevenue, DEFAULT_NAVY_CONTRACT_SETTINGS } from '@/lib/store';
import { Company, NavyContractSettings, NavyOvertimeMode } from '@/types';
import { formatCurrencyINR } from '@/lib/timezone';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { CompanyModal } from '@/components/admin/CompanyModal';
import {
  Building2,
  Plus,
  Edit2,
  Power,
  Trash2,
  Search,
  ShieldCheck,
  Car,
  Save,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
} from 'lucide-react';

export default function AdminCompaniesPage() {
  const [companies, setCompanies] = useState<Company[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingCompany, setEditingCompany] = useState<Company | null>(null);
  const [showLegacyCompanies, setShowLegacyCompanies] = useState(false);

  // Navy Contract Rate Settings
  const [baseHours, setBaseHours] = useState<string>(String(DEFAULT_NAVY_CONTRACT_SETTINGS.baseHours));
  const [baseRevenue, setBaseRevenue] = useState<string>(String(DEFAULT_NAVY_CONTRACT_SETTINGS.baseRevenue));
  const [extraHourRate, setExtraHourRate] = useState<string>(String(DEFAULT_NAVY_CONTRACT_SETTINGS.extraHourRate));
  const [overtimeMode, setOvertimeMode] = useState<NavyOvertimeMode>(DEFAULT_NAVY_CONTRACT_SETTINGS.overtimeMode);
  const [isSavingNavy, setIsSavingNavy] = useState(false);
  const [saveSuccessMsg, setSaveSuccessMsg] = useState<string | null>(null);

  const loadData = async () => {
    setCompanies(FleetStore.getCompanies());
    const localNavy = FleetStore.getNavyContractSettings();
    setBaseHours(String(localNavy.baseHours));
    setBaseRevenue(String(localNavy.baseRevenue));
    setExtraHourRate(String(localNavy.extraHourRate));
    setOvertimeMode(localNavy.overtimeMode);

    await FleetStore.syncWithSupabase();
    const cloudNavy = await FleetStore.fetchNavyContractSettingsAsync();
    setBaseHours(String(cloudNavy.baseHours));
    setBaseRevenue(String(cloudNavy.baseRevenue));
    setExtraHourRate(String(cloudNavy.extraHourRate));
    setOvertimeMode(cloudNavy.overtimeMode);
    setCompanies(FleetStore.getCompanies());
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleSaveNavySettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSavingNavy(true);
    setSaveSuccessMsg(null);
    try {
      const next: NavyContractSettings = {
        baseHours: parseFloat(baseHours) > 0 ? parseFloat(baseHours) : 10,
        baseRevenue: parseFloat(baseRevenue) >= 0 ? parseFloat(baseRevenue) : 1800,
        extraHourRate: parseFloat(extraHourRate) >= 0 ? parseFloat(extraHourRate) : 200,
        overtimeMode,
      };
      await FleetStore.saveNavyContractSettingsAsync(next);
      setSaveSuccessMsg('Navy Contract billing rules saved! Admin revenue & reports updated.');
      setTimeout(() => setSaveSuccessMsg(null), 4000);
    } finally {
      setIsSavingNavy(false);
    }
  };

  const previewSettings: NavyContractSettings = {
    baseHours: parseFloat(baseHours) > 0 ? parseFloat(baseHours) : 10,
    baseRevenue: parseFloat(baseRevenue) >= 0 ? parseFloat(baseRevenue) : 1800,
    extraHourRate: parseFloat(extraHourRate) >= 0 ? parseFloat(extraHourRate) : 200,
    overtimeMode,
  };
  const ex6h = calculateNavyContractRevenue(6 * 60, previewSettings);
  const ex10h = calculateNavyContractRevenue(10 * 60, previewSettings);
  const ex12h = calculateNavyContractRevenue(12 * 60, previewSettings);

  const handleOpenAdd = () => {
    setEditingCompany(null);
    setIsModalOpen(true);
  };

  const handleOpenEdit = (company: Company) => {
    setEditingCompany(company);
    setIsModalOpen(true);
  };

  const handleToggleStatus = (id: string) => {
    FleetStore.toggleCompanyStatus(id);
    loadData();
  };

  const handleDeleteCompany = (company: Company) => {
    if (confirm(`Are you sure you want to delete company "${company.name}"?`)) {
      FleetStore.deleteCompany(company.id);
      loadData();
    }
  };

  const filteredCompanies = companies.filter((c) => {
    if (!c) return false;
    const query = searchQuery.toLowerCase();
    const name = c.name || '';
    const contact = c.contact_person || '';
    const phone = c.phone || '';
    return (
      name.toLowerCase().includes(query) ||
      contact.toLowerCase().includes(query) ||
      phone.toLowerCase().includes(query)
    );
  });

  return (
    <div className="space-y-6">
      {/* HEADER */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-4 sm:p-5 rounded-2xl border border-slate-200/80 shadow-xs">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight flex items-center gap-2">
            <ShieldCheck className="w-6 h-6 text-blue-600" />
            <span>Fleet Contracts &amp; Active Modes</span>
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Vehicles run in 2 active modes: Navy Contract Duty &amp; Uber Platform. All historical corporate records remain archived below.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="info" size="md">1. Navy Contract</Badge>
          <Badge variant="success" size="md">2. Uber Platform</Badge>
        </div>
      </div>

      {/* ACTIVE TWO MODES GRID */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* MODE 1: NAVY CONTRACT BILLING CONFIGURATION */}
        <div className="lg:col-span-2">
          <Card
            title={
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-blue-600" />
                <span className="font-bold text-slate-900">1. Navy Contract Revenue Rules (Admin Only)</span>
              </div>
            }
            subtitle="Guaranteed minimum daily revenue for any Navy duty, plus extra hourly billing beyond base hours"
          >
            <form onSubmit={handleSaveNavySettings} className="space-y-4">
              {saveSuccessMsg && (
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>{saveSuccessMsg}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                    Base Shift (Hours)
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    min="1"
                    value={baseHours}
                    onChange={(e) => setBaseHours(e.target.value)}
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-sm font-mono font-bold text-slate-900 focus:ring-2 focus:ring-blue-500 focus:outline-none"
                    required
                  />
                  <span className="text-[10px] text-slate-400 mt-1 block">Default: 10 hrs/day</span>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                    Min Daily Revenue (₹)
                  </label>
                  <input
                    type="number"
                    step="1"
                    min="0"
                    value={baseRevenue}
                    onChange={(e) => setBaseRevenue(e.target.value)}
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-sm font-mono font-bold text-emerald-800 focus:ring-2 focus:ring-blue-500 focus:outline-none"
                    required
                  />
                  <span className="text-[10px] text-slate-400 mt-1 block">Guaranteed even &lt; {previewSettings.baseHours}h</span>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                    Extra Hour Rate (₹/Hr)
                  </label>
                  <input
                    type="number"
                    step="1"
                    min="0"
                    value={extraHourRate}
                    onChange={(e) => setExtraHourRate(e.target.value)}
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-sm font-mono font-bold text-blue-800 focus:ring-2 focus:ring-blue-500 focus:outline-none"
                    required
                  />
                  <span className="text-[10px] text-slate-400 mt-1 block">Default: ₹200 / extra hr</span>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                    Overtime Calculation
                  </label>
                  <select
                    value={overtimeMode}
                    onChange={(e) => setOvertimeMode(e.target.value as NavyOvertimeMode)}
                    className="w-full px-3 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-900 focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  >
                    <option value="PRO_RATA">Exact Minutes (Pro-rata)</option>
                    <option value="HALF_HOUR">Round Up 30-Min</option>
                    <option value="FULL_HOUR">Round Up Full Hour</option>
                  </select>
                  <span className="text-[10px] text-slate-400 mt-1 block">Partial extra hour rule</span>
                </div>
              </div>

              {/* LIVE EXAMPLE PREVIEW */}
              <div className="p-3.5 rounded-2xl bg-blue-50/70 border border-blue-200/80 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div className="bg-white p-2.5 rounded-xl border border-blue-100">
                  <div className="text-[10px] uppercase font-bold text-slate-500 flex items-center gap-1">
                    <Clock className="w-3 h-3 text-blue-500" />
                    6h Duty (&lt; {previewSettings.baseHours}h)
                  </div>
                  <div className="font-mono font-black text-slate-900 text-sm mt-0.5">
                    {formatCurrencyINR(ex6h.totalRevenue)}
                  </div>
                  <div className="text-[10px] text-emerald-700 font-medium">Minimum base applied</div>
                </div>
                <div className="bg-white p-2.5 rounded-xl border border-blue-100">
                  <div className="text-[10px] uppercase font-bold text-slate-500 flex items-center gap-1">
                    <Clock className="w-3 h-3 text-blue-500" />
                    {previewSettings.baseHours}h Standard Duty
                  </div>
                  <div className="font-mono font-black text-slate-900 text-sm mt-0.5">
                    {formatCurrencyINR(ex10h.totalRevenue)}
                  </div>
                  <div className="text-[10px] text-blue-700 font-medium">Standard daily contract</div>
                </div>
                <div className="bg-white p-2.5 rounded-xl border border-emerald-200">
                  <div className="text-[10px] uppercase font-bold text-slate-500 flex items-center gap-1">
                    <Clock className="w-3 h-3 text-emerald-600" />
                    12h Duty (2h Extra)
                  </div>
                  <div className="font-mono font-black text-emerald-800 text-sm mt-0.5">
                    {formatCurrencyINR(ex12h.totalRevenue)}
                  </div>
                  <div className="text-[10px] text-emerald-700 font-medium">
                    ₹{ex12h.baseRevenue} + ₹{ex12h.extraRevenue} extra
                  </div>
                </div>
              </div>

              <div className="flex justify-end pt-2 border-t border-slate-100">
                <Button
                  type="submit"
                  variant="primary"
                  isLoading={isSavingNavy}
                  leftIcon={<Save className="w-4 h-4" />}
                >
                  Save Navy Contract Rules
                </Button>
              </div>
            </form>
          </Card>
        </div>

        {/* MODE 2: UBER PLATFORM SUMMARY */}
        <div className="lg:col-span-1">
          <div className="h-full bg-gradient-to-br from-slate-900 via-slate-800 to-emerald-950 rounded-3xl p-6 text-white shadow-lg border border-slate-700 flex flex-col justify-between">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[10px] uppercase font-bold tracking-wider px-2.5 py-1 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                  Active Mode 2
                </span>
                <Car className="w-6 h-6 text-emerald-400" />
              </div>
              <h2 className="text-xl font-black tracking-tight">Uber Platform Operations</h2>
              <p className="text-xs text-slate-300 leading-relaxed">
                When Navy duty is unavailable or ended, drivers switch to Uber Login (auto-closing any active Navy duty).
              </p>
              <ul className="text-xs text-slate-200 space-y-2 pt-2 border-t border-slate-700/80">
                <li className="flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  <span>Drivers log <strong>Uber Earnings</strong> &amp; <strong>Uber Rent</strong> (editable for Today or Yesterday only).</span>
                </li>
                <li className="flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  <span>Mandatory <strong>Daily Total KM</strong> logged on Uber logout.</span>
                </li>
                <li className="flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  <span>All Uber &amp; Navy revenue combined automatically in Admin Reports.</span>
                </li>
              </ul>
            </div>
            <div className="mt-4 pt-3 border-t border-slate-700/80 text-[11px] text-emerald-300/90 font-mono">
              Driver Portal visibility: Operational metrics &amp; Uber logs only
            </div>
          </div>
        </div>
      </div>

      {/* ARCHIVED / LEGACY CLIENT COMPANIES TOGGLE BAR */}
      <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-slate-800 flex items-center gap-2">
            <Building2 className="w-4 h-4 text-slate-500" />
            <span>Archived Legacy Corporate Clients ({companies.length})</span>
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Preserved so all historical trip reports and old billing calculations stay 100% intact.
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => setShowLegacyCompanies((prev) => !prev)}
          leftIcon={showLegacyCompanies ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        >
          {showLegacyCompanies ? 'Hide Legacy Directory' : `View Legacy Directory (${companies.length})`}
        </Button>
      </div>

      {showLegacyCompanies && (
        <div className="space-y-4">
          {/* FILTER & STATS BAR */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative w-full sm:max-w-sm">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search archived company name, contact..."
                className="w-full pl-10 pr-4 py-2 bg-white border border-slate-200 rounded-xl text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
            <div className="flex items-center gap-3">
              <span className="text-xs text-slate-500 font-medium">
                Showing {filteredCompanies.length} of {companies.length} archived accounts
              </span>
              <Button
                variant="outline"
                size="sm"
                onClick={handleOpenAdd}
                leftIcon={<Plus className="w-3.5 h-3.5" />}
              >
                Add Legacy Client
              </Button>
            </div>
          </div>

          {/* COMPANIES LIST / TABLE */}
          <Card>
        {/* DESKTOP TABLE VIEW (>= md) */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-slate-600 text-xs uppercase font-bold tracking-wider border-b border-slate-200">
              <tr>
                <th className="py-3.5 px-4">Company Name</th>
                <th className="py-3.5 px-4">Contact Person</th>
                <th className="py-3.5 px-4">Phone / Email</th>
                <th className="py-3.5 px-4 text-right">Billing Rate</th>
                <th className="py-3.5 px-4 text-center">Status</th>
                <th className="py-3.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredCompanies.map((company) => (
                <tr key={company.id} className="hover:bg-slate-50/60 transition-colors">
                  <td className="py-4 px-4 font-bold text-slate-900">
                    <div className="flex items-center gap-2.5">
                      <div className="p-2 rounded-xl bg-indigo-50 text-indigo-700 border border-indigo-200">
                        <Building2 className="w-4 h-4" />
                      </div>
                      <span>{company.name}</span>
                    </div>
                  </td>

                  <td className="py-4 px-4 text-slate-700 font-medium">
                    {company.contact_person || <span className="text-slate-400">-</span>}
                  </td>

                  <td className="py-4 px-4 text-slate-600 text-xs font-mono">
                    <div>{company.phone || 'N/A'}</div>
                    {company.email && <div className="text-[11px] text-slate-400 truncate">{company.email}</div>}
                  </td>

                  <td className="py-4 px-4 text-right font-mono font-bold text-slate-900">
                    {company.billing_rate_per_km ? (
                      <span className="text-emerald-700 bg-emerald-50 px-2 py-1 rounded-lg border border-emerald-200">
                        ₹{company.billing_rate_per_km}/KM
                      </span>
                    ) : (
                      <span className="text-slate-400">Standard</span>
                    )}
                  </td>

                  <td className="py-4 px-4 text-center">
                    <Badge variant={company.is_active ? 'success' : 'neutral'} size="sm">
                      {company.is_active ? 'Active Client' : 'Inactive'}
                    </Badge>
                  </td>

                  <td className="py-4 px-4 text-right">
                    <div className="flex items-center justify-end gap-2">
                      <button
                        onClick={() => handleOpenEdit(company)}
                        title="Edit Company"
                        className="p-1.5 text-slate-500 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors"
                      >
                        <Edit2 className="w-4 h-4" />
                      </button>

                      <button
                        onClick={() => handleToggleStatus(company.id)}
                        title={company.is_active ? 'Deactivate Company' : 'Activate Company'}
                        className={`p-1.5 rounded-lg transition-colors ${
                          company.is_active
                            ? 'text-slate-400 hover:text-amber-600 hover:bg-amber-50'
                            : 'text-slate-400 hover:text-emerald-600 hover:bg-emerald-50'
                        }`}
                      >
                        <Power className="w-4 h-4" />
                      </button>

                      <button
                        onClick={() => handleDeleteCompany(company)}
                        title="Delete Company"
                        className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* MOBILE CARDS VIEW (< md) */}
        <div className="block md:hidden divide-y divide-slate-100">
          {filteredCompanies.map((company) => (
            <div key={company.id} className="py-4 first:pt-0 last:pb-0 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="p-2 rounded-xl bg-indigo-50 text-indigo-700 border border-indigo-200 shrink-0">
                    <Building2 className="w-4 h-4" />
                  </div>
                  <div className="font-bold text-slate-900 text-sm truncate">{company.name}</div>
                </div>
                <Badge variant={company.is_active ? 'success' : 'neutral'} size="sm">
                  {company.is_active ? 'Active' : 'Inactive'}
                </Badge>
              </div>

              <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-200/70 flex items-center justify-between text-xs">
                <span className="text-slate-500 font-medium">Billing Rate:</span>
                {company.billing_rate_per_km ? (
                  <span className="text-emerald-700 font-mono font-bold bg-emerald-50 px-2 py-0.5 rounded-lg border border-emerald-200">
                    ₹{company.billing_rate_per_km}/KM
                  </span>
                ) : (
                  <span className="text-slate-400 font-medium">Standard</span>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs text-slate-600">
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Contact</span>
                  <span className="font-medium text-slate-800">{company.contact_person || '-'}</span>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Phone</span>
                  {company.phone ? (
                    <a href={`tel:${company.phone}`} className="text-blue-600 font-mono font-medium hover:underline">
                      {company.phone}
                    </a>
                  ) : (
                    <span className="text-slate-400">N/A</span>
                  )}
                </div>
                {company.email && (
                  <div className="col-span-2 pt-1 border-t border-slate-100">
                    <span className="text-[10px] uppercase font-bold text-slate-400 block">Email</span>
                    <a href={`mailto:${company.email}`} className="text-blue-600 text-xs truncate hover:underline block">
                      {company.email}
                    </a>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-1 border-t border-slate-50">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => handleOpenEdit(company)}
                  leftIcon={<Edit2 className="w-3.5 h-3.5" />}
                >
                  Edit
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => handleToggleStatus(company.id)}
                  leftIcon={<Power className="w-3.5 h-3.5" />}
                  className={company.is_active ? 'text-amber-700 hover:bg-amber-50' : 'text-emerald-700 hover:bg-emerald-50'}
                >
                  {company.is_active ? 'Deactivate' : 'Activate'}
                </Button>
                <button
                  onClick={() => handleDeleteCompany(company)}
                  title="Delete Company"
                  className="p-2 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-xl transition-colors border border-slate-200 hover:border-rose-200"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
        </div>

        {filteredCompanies.length === 0 && (
          <div className="p-8 text-center space-y-3">
            <div className="w-12 h-12 bg-slate-100 rounded-full flex items-center justify-center mx-auto text-slate-400">
              <Building2 className="w-6 h-6" />
            </div>
            <p className="text-sm font-semibold text-slate-700">No Companies Found</p>
            <p className="text-xs text-slate-400 max-w-sm mx-auto">
              Your client company directory is empty. Click &quot;Add Client Company&quot; above to register corporate accounts.
            </p>
            <Button variant="primary" size="sm" onClick={handleOpenAdd} leftIcon={<Plus className="w-3.5 h-3.5" />}>
              Add First Company
            </Button>
          </div>
        )}
      </Card>
        </div>
      )}

      <CompanyModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        company={editingCompany}
        onSave={loadData}
      />
    </div>
  );
}
