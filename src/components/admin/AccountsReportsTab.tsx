'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { FileDown, FileSpreadsheet, FileText, Loader2, RefreshCw } from 'lucide-react';
import { getTodayDateIST } from '@/lib/timezone';

type ReportType =
  | 'monthly_pnl'
  | 'vehicle_pnl'
  | 'driver_pnl'
  | 'salary_register'
  | 'driver_statement'
  | 'expense_by_category'
  | 'cash_flow'
  | 'day_book';

const REPORTS: Array<{ key: ReportType; label: string; hint: string }> = [
  { key: 'monthly_pnl', label: 'Monthly P&L', hint: 'Income and expense by category, net profit' },
  { key: 'vehicle_pnl', label: 'Vehicle P&L', hint: 'Profit and loss per vehicle' },
  { key: 'driver_pnl', label: 'Driver P&L', hint: 'Revenue brought in vs total pay and fuel' },
  { key: 'salary_register', label: 'Salary register', hint: 'Salary, incentives, bonus, deductions per driver' },
  { key: 'driver_statement', label: 'Driver statement', hint: "One driver's full ledger (pick a driver)" },
  { key: 'expense_by_category', label: 'Expense by category', hint: 'Totals per expense category' },
  { key: 'cash_flow', label: 'Cash flow', hint: 'Opening, in, out and closing per money account' },
  { key: 'day_book', label: 'Day book', hint: 'Every transaction in date order' },
];

interface ReportData {
  tableMissing?: boolean;
  reportType?: string;
  title?: string;
  periodLabel?: string;
  rows?: Array<Record<string, any>>;
  totals?: Record<string, any>;
  summary?: Record<string, any>;
  error?: string;
}

interface FilterOptions {
  vehicles: Array<{ id: string; registration_number: string }>;
  drivers: Array<{ id: string; full_name: string }>;
}

const HIDDEN_KEY = /(^id$|_id$|^source_table$|^source_id$|^category_id$)/;

function humanize(key: string): string {
  return key
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\bpct\b/g, '%')
    .replace(/\bper km\b/g, 'per KM')
    .replace(/\bkm\b/gi, 'KM')
    .replace(/\bpnl\b/gi, 'P&L')
    .replace(/^\w/, (c) => c.toUpperCase());
}

function fmt(value: any): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'number') {
    return value.toLocaleString('en-IN', { maximumFractionDigits: 2 });
  }
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'object') return '';
  return String(value);
}

function slug(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || 'report';
}

export const AccountsReportsTab: React.FC = () => {
  const todayIST = getTodayDateIST();
  const [reportType, setReportType] = useState<ReportType>('monthly_pnl');
  const [month, setMonth] = useState<string>(todayIST.slice(0, 7));
  const [vehicleId, setVehicleId] = useState('ALL');
  const [driverId, setDriverId] = useState('ALL');
  const [options, setOptions] = useState<FilterOptions>({ vehicles: [], drivers: [] });
  const [data, setData] = useState<ReportData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    fetch(`/api/admin/accounts/dashboard?month=${todayIST.slice(0, 7)}`)
      .then((r) => r.json())
      .then((j) => {
        if (j?.filters) setOptions({ vehicles: j.filters.vehicles || [], drivers: j.filters.drivers || [] });
      })
      .catch(() => undefined);
  }, [todayIST]);

  const needsDriver = reportType === 'driver_statement';

  const load = useCallback(async () => {
    if (needsDriver && driverId === 'ALL') {
      setData(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({ type: reportType, month, vehicleId, driverId });
      const res = await fetch(`/api/admin/accounts/reports?${qs.toString()}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Failed to load report');
      setData(json);
    } catch (e: any) {
      setError(e?.message || 'Failed to load report');
    } finally {
      setLoading(false);
    }
  }, [reportType, month, vehicleId, driverId, needsDriver]);

  useEffect(() => {
    load();
  }, [load]);

  const rows = useMemo(() => (data?.rows || []).filter((r) => r && typeof r === 'object'), [data]);

  const columns = useMemo(() => {
    const keys: string[] = [];
    for (const r of rows) {
      for (const [k, v] of Object.entries(r)) {
        if (HIDDEN_KEY.test(k)) continue;
        if (v !== null && typeof v === 'object') continue;
        if (!keys.includes(k)) keys.push(k);
      }
    }
    return keys;
  }, [rows]);

  const summaryEntries = useMemo(() => {
    const src = { ...(data?.summary || {}), ...(data?.totals || {}) };
    return Object.entries(src).filter(([, v]) => typeof v === 'number' || typeof v === 'string');
  }, [data]);

  const title = data?.title || REPORTS.find((r) => r.key === reportType)?.label || 'Report';
  const fileBase = `FleetPro-${slug(title)}`;

  const exportCSV = () => {
    if (!rows.length) return;
    const esc = (v: any) => `"${fmt(v).replace(/"/g, '""')}"`;
    const lines = [columns.map((c) => esc(humanize(c))).join(',')];
    for (const r of rows) lines.push(columns.map((c) => esc(r[c])).join(','));
    if (summaryEntries.length) {
      lines.push('');
      for (const [k, v] of summaryEntries) lines.push(`${esc(humanize(k))},${esc(v)}`);
    }
    const blob = new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${fileBase}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const exportExcel = async () => {
    if (!rows.length) return;
    const XLSX = await import('xlsx');
    const sheetRows = rows.map((r) => {
      const o: Record<string, any> = {};
      for (const c of columns) o[humanize(c)] = typeof r[c] === 'number' ? r[c] : fmt(r[c]);
      return o;
    });
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sheetRows), 'Report');
    if (summaryEntries.length) {
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.json_to_sheet(summaryEntries.map(([k, v]) => ({ Item: humanize(k), Value: v }))),
        'Totals'
      );
    }
    XLSX.writeFile(wb, `${fileBase}.xlsx`);
  };

  const exportPDF = async () => {
    if (!rows.length) return;
    const { default: jsPDF } = await import('jspdf');
    const { default: autoTable } = await import('jspdf-autotable');
    const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
    doc.setFontSize(14);
    doc.text(title, 40, 40);
    doc.setFontSize(9);
    doc.text(`FleetPro · ${data?.periodLabel || month} · generated ${todayIST} (IST)`, 40, 56);
    autoTable(doc, {
      startY: 70,
      head: [columns.map(humanize)],
      body: rows.map((r) => columns.map((c) => fmt(r[c]).replace(/₹/g, 'Rs '))),
      styles: { fontSize: 8, cellPadding: 4 },
      headStyles: { fillColor: [15, 23, 42] },
    });
    if (summaryEntries.length) {
      autoTable(doc, {
        head: [['Totals', 'Value']],
        body: summaryEntries.map(([k, v]) => [humanize(k), fmt(v)]),
        styles: { fontSize: 9 },
        headStyles: { fillColor: [59, 130, 246] },
      });
    }
    doc.save(`${fileBase}.pdf`);
  };

  const btn =
    'h-11 px-4 rounded-xl border border-slate-200 bg-white text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 flex items-center gap-2';

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-[20px] border border-slate-200 p-5 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <label className="flex flex-col gap-1 text-xs font-semibold text-slate-600">
            Report
            <select
              value={reportType}
              onChange={(e) => setReportType(e.target.value as ReportType)}
              className="h-11 rounded-xl border border-slate-200 px-3 text-sm text-slate-900 bg-white"
            >
              {REPORTS.map((r) => (
                <option key={r.key} value={r.key}>
                  {r.label}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs font-semibold text-slate-600">
            Month
            <input
              type="month"
              value={month}
              onChange={(e) => setMonth(e.target.value || todayIST.slice(0, 7))}
              className="h-11 rounded-xl border border-slate-200 px-3 text-sm text-slate-900"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs font-semibold text-slate-600">
            Vehicle
            <select
              value={vehicleId}
              onChange={(e) => setVehicleId(e.target.value)}
              className="h-11 rounded-xl border border-slate-200 px-3 text-sm text-slate-900 bg-white"
            >
              <option value="ALL">All vehicles</option>
              {options.vehicles.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.registration_number}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs font-semibold text-slate-600">
            Driver{needsDriver ? ' (required)' : ''}
            <select
              value={driverId}
              onChange={(e) => setDriverId(e.target.value)}
              className="h-11 rounded-xl border border-slate-200 px-3 text-sm text-slate-900 bg-white"
            >
              <option value="ALL">{needsDriver ? 'Pick a driver' : 'All drivers'}</option>
              {options.drivers.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.full_name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="text-sm text-slate-500">{REPORTS.find((r) => r.key === reportType)?.hint}</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={btn} onClick={load} disabled={loading}>
            <RefreshCw className="w-4 h-4" /> Refresh
          </button>
          <button type="button" className={btn} onClick={exportCSV} disabled={!rows.length}>
            <FileText className="w-4 h-4" /> CSV
          </button>
          <button type="button" className={btn} onClick={exportExcel} disabled={!rows.length}>
            <FileSpreadsheet className="w-4 h-4" /> Excel
          </button>
          <button type="button" className={btn} onClick={exportPDF} disabled={!rows.length}>
            <FileDown className="w-4 h-4" /> PDF
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-sm px-4 py-3">{error}</div>
      )}

      {needsDriver && driverId === 'ALL' ? (
        <div className="bg-white rounded-[20px] border border-slate-200 p-8 text-center text-sm text-slate-500">
          Pick a driver to see their statement.
        </div>
      ) : loading ? (
        <div className="bg-white rounded-[20px] border border-slate-200 p-5 space-y-3">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="h-9 rounded-lg bg-slate-100 animate-pulse" />
          ))}
          <div className="flex items-center gap-2 text-sm text-slate-500">
            <Loader2 className="w-4 h-4 animate-spin" /> Loading report…
          </div>
        </div>
      ) : data?.tableMissing ? (
        <div className="bg-white rounded-[20px] border border-slate-200 p-8 text-center text-sm text-slate-500">
          The Accounts tables are not set up yet. Run the Accounts SQL in Supabase first.
        </div>
      ) : (
        <div className="bg-white rounded-[20px] border border-slate-200 overflow-hidden">
          <div className="px-5 pt-5 pb-3 flex flex-col gap-1">
            <h2 className="text-lg font-extrabold text-slate-900">{title}</h2>
            {data?.periodLabel && <span className="text-xs text-slate-500">{data.periodLabel}</span>}
          </div>
          {summaryEntries.length > 0 && (
            <div className="px-5 pb-4 grid grid-cols-2 md:grid-cols-4 gap-2">
              {summaryEntries.map(([k, v]) => (
                <div key={k} className="rounded-xl bg-slate-50 border border-slate-100 px-3 py-2">
                  <div className="text-[11px] font-semibold text-slate-500">{humanize(k)}</div>
                  <div className="text-sm font-bold text-slate-900">{fmt(v)}</div>
                </div>
              ))}
            </div>
          )}
          {rows.length === 0 ? (
            <div className="px-5 pb-8 text-sm text-slate-500">No entries for this period.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm min-w-[640px]">
                <thead>
                  <tr className="text-left text-xs text-slate-500 border-y border-slate-100 bg-slate-50">
                    {columns.map((c) => (
                      <th key={c} className="px-4 py-2.5 font-semibold whitespace-nowrap">
                        {humanize(c)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => (
                    <tr key={i} className="border-b border-slate-100">
                      {columns.map((c) => (
                        <td
                          key={c}
                          className={`px-4 py-2.5 whitespace-nowrap ${
                            typeof r[c] === 'number' ? 'text-right tabular-nums' : 'text-slate-700'
                          }`}
                        >
                          {fmt(r[c])}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
