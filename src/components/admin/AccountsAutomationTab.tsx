'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CalendarClock, CheckCircle2, FileDown, Lock, Plus, Unlock, Wrench } from 'lucide-react';
import { getTodayDateIST } from '@/lib/timezone';

const inr = (n: any) =>
  n === null || n === undefined || n === '' ? '—' : `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const hm = (mins: number) => `${Math.floor((mins || 0) / 60)}h ${String((mins || 0) % 60).padStart(2, '0')}m`;

const card = 'bg-white rounded-[20px] border border-slate-200 p-5';
const input = 'h-11 rounded-xl border border-slate-200 px-3 text-sm text-slate-900 bg-white w-full';
const btn = 'h-11 px-4 rounded-xl text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-40';
const btnPrimary = `${btn} bg-blue-500 text-white hover:bg-blue-600`;
const btnGhost = `${btn} border border-slate-200 bg-white text-slate-700 hover:bg-slate-50`;

const EMPTY_FORM = {
  id: '',
  title: '',
  category_id: '',
  vehicle_id: '',
  amount: '',
  frequency: 'monthly',
  next_due_date: '',
  reminder_days: 15,
  is_active: true,
  notes: '',
};

export const AccountsAutomationTab: React.FC = () => {
  const today = getTodayDateIST();
  const [navyMonth, setNavyMonth] = useState(today.slice(0, 7));
  const [lockMonth, setLockMonth] = useState(today.slice(0, 7));
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [form, setForm] = useState<any>(null);
  const [payFor, setPayFor] = useState<{ id: string; account: string; method: string } | null>(null);
  const [receiveFor, setReceiveFor] = useState<{ id: string; account: string; ref: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/accounts/automation?navyMonth=${navyMonth}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Failed to load');
      setData(json);
    } catch (e: any) {
      setMsg({ type: 'err', text: e?.message || 'Failed to load' });
    } finally {
      setLoading(false);
    }
  }, [navyMonth]);

  useEffect(() => {
    load();
  }, [load]);

  const post = async (body: any, okText: string) => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch('/api/admin/accounts/automation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Action failed');
      setMsg({ type: 'ok', text: okText });
      await load();
      return json;
    } catch (e: any) {
      setMsg({ type: 'err', text: e?.message || 'Action failed' });
      return null;
    } finally {
      setBusy(false);
    }
  };

  const markBillPaid = async () => {
    if (!payFor) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch('/api/admin/accounts/ledger', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: payFor.id,
          action: 'mark_paid',
          from_account_id: payFor.account || null,
          payment_method: payFor.method || null,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Could not mark paid');
      setPayFor(null);
      setMsg({ type: 'ok', text: 'Bill marked as paid.' });
      await load();
    } catch (e: any) {
      setMsg({ type: 'err', text: e?.message || 'Could not mark paid' });
    } finally {
      setBusy(false);
    }
  };

  const downloadNavyPdf = async (inv: any) => {
    const res = await fetch(`/api/admin/accounts/automation?navyMonth=${inv.month}`);
    const json = await res.json();
    const p = json?.navyPreview || { lines: [] };
    const { default: jsPDF } = await import('jspdf');
    const { default: autoTable } = await import('jspdf-autotable');
    const doc = new jsPDF({ unit: 'pt', format: 'a4' });
    doc.setFontSize(16);
    doc.text('INVOICE', 40, 50);
    doc.setFontSize(10);
    doc.text(`Invoice no: ${inv.invoice_no}`, 40, 72);
    doc.text(`Period: ${inv.month}`, 40, 86);
    doc.text(`Date: ${today}`, 40, 100);
    doc.text('Bill to: Navy contract (vehicle hire)', 40, 120);
    autoTable(doc, {
      startY: 140,
      head: [['Date', 'Duty hours', 'Amount (Rs)']],
      body: (p.lines || []).map((l: any) => [l.date, hm(l.minutes), Number(l.amount).toFixed(2)]),
      headStyles: { fillColor: [15, 23, 42] },
      styles: { fontSize: 9 },
    });
    autoTable(doc, {
      body: [
        ['Duty days', String(inv.duty_days)],
        ['Total hours', hm(inv.total_minutes)],
        ['Extra hours (over 10h/day)', hm(inv.extra_minutes)],
        ['Total amount (Rs)', Number(inv.amount).toFixed(2)],
      ],
      styles: { fontSize: 10, fontStyle: 'bold' },
    });
    doc.save(`${inv.invoice_no}.pdf`);
  };

  if (loading && !data) {
    return (
      <div className="space-y-4">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-40 rounded-[20px] bg-slate-100 animate-pulse" />
        ))}
      </div>
    );
  }

  if (data?.automationMissing) {
    return (
      <div className={`${card} text-sm text-slate-600`}>
        Bills & Automation isn&apos;t set up yet. Run <strong>supabase/accounts_automation.sql</strong> in the Supabase SQL
        Editor, then refresh this page.
      </div>
    );
  }

  const accounts = data?.accounts || [];
  const bills = data?.bills || [];
  const recurring = data?.recurring || [];
  const service = data?.serviceReminders || [];
  const invoices = data?.navyInvoices || [];
  const preview = data?.navyPreview;
  const locks = data?.locks || [];
  const thisLock = locks.find((l: any) => l.month === lockMonth);

  return (
    <div className="space-y-6">
      {msg && (
        <div
          className={`rounded-xl px-4 py-3 text-sm border ${
            msg.type === 'ok' ? 'bg-green-50 border-green-200 text-green-800' : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          {msg.text}
        </div>
      )}

      {/* BILLS DUE */}
      <section className={card}>
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <CalendarClock className="w-5 h-5 text-blue-500" /> Bills due
          </h2>
          <span className="text-sm text-slate-500">{bills.length} open</span>
        </div>
        {bills.length === 0 ? (
          <p className="text-sm text-slate-500">No bills due. Switch on a recurring bill below to get reminders.</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {bills.map((b: any) => (
              <div key={b.id} className="py-3 flex flex-col md:flex-row md:items-center gap-3 justify-between">
                <div className="flex flex-col">
                  <span className="font-semibold text-slate-900">{b.notes || b.category_name}</span>
                  <span className={`text-sm ${b.overdue ? 'text-rose-700 font-semibold' : 'text-slate-500'}`}>
                    {b.overdue ? `Overdue since ${b.txn_date}` : `Due ${b.txn_date} · ${b.days_left} days left`}
                    {b.vehicle_reg ? ` · ${b.vehicle_reg}` : ''}
                  </span>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-bold text-slate-900 mr-2">{inr(b.amount)}</span>
                  {payFor?.id === b.id ? (
                    <>
                      <select
                        className={`${input} w-44`}
                        value={payFor?.account ?? ''}
                        onChange={(e) => setPayFor((p) => p && { ...p, account: e.target.value })}
                      >
                        <option value="">Paid from…</option>
                        {accounts.map((a: any) => (
                          <option key={a.id} value={a.id}>
                            {a.name}
                          </option>
                        ))}
                      </select>
                      <input
                        className={`${input} w-32`}
                        placeholder="Method"
                        value={payFor?.method ?? ''}
                        onChange={(e) => setPayFor((p) => p && { ...p, method: e.target.value })}
                      />
                      <button className={btnPrimary} disabled={busy} onClick={markBillPaid}>
                        Confirm
                      </button>
                      <button className={btnGhost} onClick={() => setPayFor(null)}>
                        Cancel
                      </button>
                    </>
                  ) : (
                    <button
                      className={btnGhost}
                      onClick={() =>
                        setPayFor({
                          id: b.id,
                          account:
                            accounts.find((a: any) => a.type === 'cash')?.id ||
                            accounts[0]?.id ||
                            '',
                          method: 'Cash',
                        })
                      }
                    >
                      <CheckCircle2 className="w-4 h-4" /> Mark paid
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* RECURRING BILLS */}
      <section className={card}>
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-base font-bold text-slate-900">Recurring bills</h2>
          <button className={btnGhost} onClick={() => setForm({ ...EMPTY_FORM })}>
            <Plus className="w-4 h-4" /> Add bill
          </button>
        </div>

        {form && (
          <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 mb-4 grid grid-cols-1 md:grid-cols-4 gap-3">
            <label className="text-xs font-semibold text-slate-600 flex flex-col gap-1 md:col-span-2">
              Name
              <input className={input} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
            </label>
            <label className="text-xs font-semibold text-slate-600 flex flex-col gap-1">
              Category
              <select
                className={input}
                value={form.category_id || ''}
                onChange={(e) => setForm({ ...form, category_id: e.target.value })}
              >
                <option value="">Choose…</option>
                {(data?.categories || []).map((c: any) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs font-semibold text-slate-600 flex flex-col gap-1">
              Vehicle
              <select
                className={input}
                value={form.vehicle_id || ''}
                onChange={(e) => setForm({ ...form, vehicle_id: e.target.value })}
              >
                <option value="">None</option>
                {(data?.vehicles || []).map((v: any) => (
                  <option key={v.id} value={v.id}>
                    {v.registration_number}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs font-semibold text-slate-600 flex flex-col gap-1">
              Amount (₹)
              <input
                className={input}
                inputMode="decimal"
                value={form.amount ?? ''}
                onChange={(e) => setForm({ ...form, amount: e.target.value })}
              />
            </label>
            <label className="text-xs font-semibold text-slate-600 flex flex-col gap-1">
              Repeats
              <select
                className={input}
                value={form.frequency}
                onChange={(e) => setForm({ ...form, frequency: e.target.value })}
              >
                <option value="monthly">Monthly</option>
                <option value="quarterly">Quarterly</option>
                <option value="yearly">Yearly</option>
              </select>
            </label>
            <label className="text-xs font-semibold text-slate-600 flex flex-col gap-1">
              Next due date
              <input
                type="date"
                className={input}
                value={form.next_due_date || ''}
                onChange={(e) => setForm({ ...form, next_due_date: e.target.value })}
              />
            </label>
            <label className="text-xs font-semibold text-slate-600 flex flex-col gap-1">
              Remind days before
              <input
                className={input}
                inputMode="numeric"
                value={form.reminder_days}
                onChange={(e) => setForm({ ...form, reminder_days: e.target.value })}
              />
            </label>
            <label className="flex items-center gap-2 text-sm text-slate-700 md:col-span-2">
              <input
                type="checkbox"
                className="w-5 h-5"
                checked={!!form.is_active}
                onChange={(e) => setForm({ ...form, is_active: e.target.checked })}
              />
              Switched on (creates a bill reminder before each due date)
            </label>
            <div className="flex gap-2 md:col-span-2 md:justify-end">
              <button className={btnGhost} onClick={() => setForm(null)}>
                Cancel
              </button>
              <button
                className={btnPrimary}
                disabled={busy}
                onClick={async () => {
                  const ok = await post({ action: 'save_recurring', ...form, id: form.id || undefined }, 'Bill saved.');
                  if (ok) setForm(null);
                }}
              >
                Save
              </button>
            </div>
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[640px]">
            <thead>
              <tr className="text-left text-xs text-slate-500 border-b border-slate-100">
                <th className="py-2 pr-3 font-semibold">Bill</th>
                <th className="py-2 pr-3 font-semibold">Repeats</th>
                <th className="py-2 pr-3 font-semibold">Next due</th>
                <th className="py-2 pr-3 font-semibold text-right">Amount</th>
                <th className="py-2 pr-3 font-semibold">Status</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody>
              {recurring.map((r: any) => (
                <tr key={r.id} className="border-b border-slate-100">
                  <td className="py-2.5 pr-3">
                    <div className="font-semibold text-slate-900">{r.title}</div>
                    <div className="text-xs text-slate-500">{r.category_name || '—'}</div>
                  </td>
                  <td className="py-2.5 pr-3 capitalize">{r.frequency}</td>
                  <td className="py-2.5 pr-3">{r.next_due_date || '—'}</td>
                  <td className="py-2.5 pr-3 text-right tabular-nums">{inr(r.amount)}</td>
                  <td className="py-2.5 pr-3">
                    {r.is_active ? (
                      <span className="text-xs font-semibold text-green-800 bg-green-100 px-2 py-1 rounded-lg">On</span>
                    ) : (
                      <span className="text-xs font-semibold text-amber-800 bg-amber-50 px-2 py-1 rounded-lg">
                        {r.amount ? 'Off' : 'Needs amount'}
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 text-right">
                    <button
                      className="text-sm font-semibold text-blue-700 hover:underline px-2 h-11"
                      onClick={() =>
                        setForm({
                          ...EMPTY_FORM,
                          ...r,
                          amount: r.amount ?? '',
                          is_active: r.is_active || !r.amount,
                        })
                      }
                    >
                      Edit
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* SERVICE REMINDERS */}
      <section className={card}>
        <h2 className="text-base font-bold text-slate-900 flex items-center gap-2 mb-3">
          <Wrench className="w-5 h-5 text-blue-500" /> Service reminders
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {service.map((s: any) => (
            <div
              key={s.vehicle_id}
              className={`rounded-2xl border p-4 ${
                s.status === 'overdue'
                  ? 'border-rose-200 bg-rose-50'
                  : s.status === 'due_soon'
                  ? 'border-amber-200 bg-amber-50'
                  : 'border-slate-200'
              }`}
            >
              <div className="flex justify-between items-center">
                <span className="font-bold text-slate-900">{s.registration_number}</span>
                {s.status !== 'ok' && s.status !== 'unknown' && <AlertTriangle className="w-5 h-5 text-amber-600" />}
              </div>
              <div className="text-sm text-slate-600 mt-1">
                {s.km_left == null
                  ? 'Set the last service odometer on the Vehicles page.'
                  : s.km_left <= 0
                  ? `Service overdue by ${Math.abs(s.km_left).toLocaleString('en-IN')} km`
                  : `${s.km_left.toLocaleString('en-IN')} km to next service (at ${Number(s.next_service_odometer).toLocaleString('en-IN')} km)`}
              </div>
              {(s.status === 'due_soon' || s.status === 'overdue') && (
                <a href="/admin/vehicles" className="inline-block mt-2 text-sm font-semibold text-blue-700 hover:underline">
                  Mark service done on Vehicles →
                </a>
              )}
            </div>
          ))}
        </div>
        <p className="text-xs text-slate-500 mt-3">
          A warning shows here and on the Overview {data?.serviceWarnKm?.toLocaleString('en-IN')} km before a service is due.
        </p>
      </section>

      {/* NAVY INVOICES */}
      <section className={card}>
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-3 mb-3">
          <h2 className="text-base font-bold text-slate-900">Navy invoices</h2>
          <div className="flex gap-2 items-end">
            <label className="text-xs font-semibold text-slate-600 flex flex-col gap-1">
              Month
              <input type="month" className={input} value={navyMonth} onChange={(e) => setNavyMonth(e.target.value)} />
            </label>
            <button
              className={btnPrimary}
              disabled={busy || !preview?.duty_days}
              onClick={() => post({ action: 'generate_navy_invoice', month: navyMonth }, `Invoice for ${navyMonth} created.`)}
            >
              Generate invoice
            </button>
          </div>
        </div>
        {preview && (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mb-4">
            <div className="rounded-xl bg-slate-50 px-3 py-2">
              <div className="text-xs text-slate-500">Duty days</div>
              <div className="font-bold">{preview.duty_days}</div>
            </div>
            <div className="rounded-xl bg-slate-50 px-3 py-2">
              <div className="text-xs text-slate-500">Hours</div>
              <div className="font-bold">{hm(preview.total_minutes)}</div>
            </div>
            <div className="rounded-xl bg-slate-50 px-3 py-2">
              <div className="text-xs text-slate-500">Extra hours</div>
              <div className="font-bold">{hm(preview.extra_minutes)}</div>
            </div>
            <div className="rounded-xl bg-slate-50 px-3 py-2">
              <div className="text-xs text-slate-500">Amount</div>
              <div className="font-bold">{inr(preview.amount)}</div>
            </div>
          </div>
        )}
        {invoices.length > 0 && (
          <div className="divide-y divide-slate-100">
            {invoices.map((inv: any) => (
              <div key={inv.id} className="py-3 flex flex-col md:flex-row md:items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-slate-900">
                    {inv.invoice_no} · {inr(inv.amount)}
                  </div>
                  <div className="text-sm text-slate-500 capitalize">
                    {inv.status}
                    {inv.sent_date ? ` · sent ${inv.sent_date}` : ''}
                    {inv.received_date ? ` · received ${inv.received_date}` : ''}
                  </div>
                </div>
                <div className="flex gap-2 flex-wrap items-center">
                  <button className={btnGhost} onClick={() => downloadNavyPdf(inv)}>
                    <FileDown className="w-4 h-4" /> PDF
                  </button>
                  {inv.status === 'draft' && (
                    <button
                      className={btnGhost}
                      disabled={busy}
                      onClick={() => post({ action: 'set_navy_status', id: inv.id, status: 'sent' }, 'Marked as sent.')}
                    >
                      Mark sent
                    </button>
                  )}
                  {inv.status !== 'received' &&
                    (receiveFor?.id === inv.id ? (
                      <>
                        <select
                          className={`${input} w-40`}
                          value={receiveFor?.account ?? ''}
                          onChange={(e) => setReceiveFor((p) => p && { ...p, account: e.target.value })}
                        >
                          <option value="">Bank (default)</option>
                          {accounts.map((a: any) => (
                            <option key={a.id} value={a.id}>
                              {a.name}
                            </option>
                          ))}
                        </select>
                        <input
                          className={`${input} w-36`}
                          placeholder="Reference no."
                          value={receiveFor?.ref ?? ''}
                          onChange={(e) => setReceiveFor((p) => p && { ...p, ref: e.target.value })}
                        />
                        <button
                          className={btnPrimary}
                          disabled={busy}
                          onClick={async () => {
                            const ok = await post(
                              {
                                action: 'set_navy_status',
                                id: inv.id,
                                status: 'received',
                                received_account_id: receiveFor?.account || undefined,
                                reference_no: receiveFor?.ref,
                              },
                              'Navy payment recorded.'
                            );
                            if (ok) setReceiveFor(null);
                          }}
                        >
                          Confirm
                        </button>
                      </>
                    ) : (
                      <button className={btnGhost} onClick={() => setReceiveFor({ id: inv.id, account: '', ref: '' })}>
                        Mark received
                      </button>
                    ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* MONTH LOCK */}
      <section className={card}>
        <h2 className="text-base font-bold text-slate-900 mb-1">Close a month</h2>
        <p className="text-sm text-slate-500 mb-3">
          After salary is paid and the bank is reconciled, close the month so its entries and payroll can&apos;t be changed.
        </p>
        <div className="flex flex-wrap gap-2 items-end">
          <label className="text-xs font-semibold text-slate-600 flex flex-col gap-1">
            Month
            <input type="month" className={input} value={lockMonth} onChange={(e) => setLockMonth(e.target.value)} />
          </label>
          {thisLock?.is_locked ? (
            <button
              className={btnGhost}
              disabled={busy}
              onClick={() => {
                const reason = window.prompt(`Why are you unlocking ${lockMonth}?`);
                if (reason) post({ action: 'unlock_month', month: lockMonth, reason }, `${lockMonth} unlocked.`);
              }}
            >
              <Unlock className="w-4 h-4" /> Unlock
            </button>
          ) : (
            <button
              className={btnPrimary}
              disabled={busy}
              onClick={() => {
                if (window.confirm(`Close ${lockMonth}? Entries and payroll for this month will be locked.`)) {
                  post({ action: 'lock_month', month: lockMonth }, `${lockMonth} closed.`);
                }
              }}
            >
              <Lock className="w-4 h-4" /> Close month
            </button>
          )}
        </div>
        {locks.length > 0 && (
          <div className="mt-4 flex flex-wrap gap-2">
            {locks.map((l: any) => (
              <span
                key={l.month}
                className={`text-xs font-semibold px-3 py-1.5 rounded-lg ${
                  l.is_locked ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600'
                }`}
              >
                {l.month} · {l.is_locked ? 'Closed' : 'Open'}
              </span>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
