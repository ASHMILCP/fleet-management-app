import { computeNextServiceMilestone } from '@/lib/service';
import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient, requireAdminSession } from '@/lib/supabase/admin';
import { isMonthLocked, lockedMessage } from '@/lib/server/monthLock';
import { getDateISTFromTimestamp, getTodayDateIST } from '@/lib/timezone';
import { normVehicle } from '@/lib/server/rowNormalize';

export const runtime = 'nodejs';

const SERVICE_WARN_KM = 1000;

function isMissing(err: any) {
  const msg = String(err?.message || '');
  return err?.code === '42P01' || err?.code === 'PGRST205' || /does not exist|schema cache/i.test(msg);
}

function monthBounds(month: string) {
  const [y, m] = month.split('-').map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { start: `${month}-01`, end: `${month}-${String(days).padStart(2, '0')}` };
}

async function computeNavyPreview(admin: ReturnType<typeof createAdminClient>, month: string) {
  const { start, end } = monthBounds(month);
  const [{ data: txns }, { data: sessions }, { data: settings }] = await Promise.all([
    admin
      .from('account_transactions')
      .select('txn_date, driver_id, amount, status, source_table')
      .eq('source_table', 'navy_duty_day')
      .eq('status', 'posted')
      .gte('txn_date', start)
      .lte('txn_date', end),
    admin
      .from('duty_sessions')
      .select('*')
      .gte('start_time', `${start}T00:00:00+05:30`)
      .lte('start_time', `${end}T23:59:59+05:30`),
    admin.from('navy_contract_settings').select('base_hours').eq('id', 1).maybeSingle(),
  ]);
  const baseMinutes = Math.round(Number(settings?.base_hours ?? 10) * 60);
  const navyRows = (txns || []) as any[];
  const amount = Math.round(navyRows.reduce((s, t) => s + Number(t.amount || 0), 0) * 100) / 100;

  // Group minutes per (driver_id, day) so multi-driver days don't merge overtime or collapse day counts
  const minutesByDriverDay = new Map<string, number>();
  const minutesByDay = new Map<string, number>();
  for (const s of (sessions || []) as any[]) {
    if (String(s.duty_type || 'NAVY').toUpperCase() !== 'NAVY') continue;
    let mins = Number(s.total_working_minutes || 0);
    if (!mins && s.start_time && s.end_time) {
      mins = Math.max(0, Math.round((Date.parse(s.end_time) - Date.parse(s.start_time)) / 60000));
    }
    const day = getDateISTFromTimestamp(s.start_time);
    const dk = `${s.driver_id || 'drv'}|${day}`;
    minutesByDriverDay.set(dk, (minutesByDriverDay.get(dk) || 0) + mins);
    minutesByDay.set(day, (minutesByDay.get(day) || 0) + mins);
  }
  let totalMinutes = 0;
  let extraMinutes = 0;
  for (const mins of minutesByDriverDay.values()) {
    totalMinutes += mins;
    extraMinutes += Math.max(0, mins - baseMinutes);
  }
  const days = new Set(navyRows.map((t) => `${t.driver_id || 'drv'}|${t.txn_date}`)).size;
  return {
    month,
    duty_days: days,
    total_minutes: totalMinutes,
    extra_minutes: extraMinutes,
    amount,
    lines: navyRows
      .map((t) => ({
        date: t.txn_date,
        amount: Number(t.amount || 0),
        minutes: minutesByDriverDay.get(`${t.driver_id || 'drv'}|${t.txn_date}`) ?? minutesByDay.get(t.txn_date) ?? 0,
      }))
      .sort((a, b) => a.date.localeCompare(b.date)),
  };
}

export async function GET(req: NextRequest) {
  const gate = await requireAdminSession();
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status });

  try {
    const admin = createAdminClient();
    const { searchParams } = new URL(req.url);
    const today = getTodayDateIST();
    const navyMonth = /^\d{4}-\d{2}$/.test(searchParams.get('navyMonth') || '')
      ? (searchParams.get('navyMonth') as string)
      : today.slice(0, 7);

    // Create any bills that are now due (no cron job needed)
    const gen = await admin.rpc('fn_generate_due_bills');
    const automationMissing = Boolean(gen.error && isMissing(gen.error));

    const [recRes, billRes, catRes, vehRes, accRes, invRes, lockRes, odoRes] = await Promise.all([
      admin.from('recurring_expenses').select('*').order('next_due_date', { ascending: true, nullsFirst: false }),
      admin
        .from('account_transactions')
        .select('*')
        .eq('kind', 'expense')
        .eq('status', 'pending')
        .order('txn_date', { ascending: true }),
      admin.from('account_categories').select('id, name, kind').eq('kind', 'expense').order('name'),
      admin.from('vehicles').select('*'),
      admin.from('money_accounts').select('id, name, type, is_active').eq('is_active', true),
      admin.from('navy_invoices').select('*').order('month', { ascending: false }),
      admin.from('month_locks').select('*').order('month', { ascending: false }),
      admin
        .from('vehicle_odometer_logs')
        .select('vehicle_id, closing_odometer, log_date')
        .order('closing_odometer', { ascending: false })
        .limit(500),
    ]);

    const catMap = new Map((catRes.data || []).map((c: any) => [c.id, c.name]));
    const vehicles = (vehRes.data || []).map((v: any) => normVehicle(v));
    const vehMap = new Map(vehicles.map((v: any) => [v.id, v.registration_number]));

    const recurring = (recRes.data || []).map((r: any) => ({
      ...r,
      category_name: catMap.get(r.category_id) || null,
      vehicle_reg: vehMap.get(r.vehicle_id) || null,
    }));

    const bills = (billRes.data || []).map((b: any) => ({
      ...b,
      category_name: catMap.get(b.category_id) || 'Bill',
      vehicle_reg: vehMap.get(b.vehicle_id) || null,
      overdue: String(b.txn_date) < today,
      days_left: Math.round((Date.parse(b.txn_date) - Date.parse(today)) / 86400000),
    }));

    const maxOdoByVehicle = new Map<string, number>();
    for (const l of (odoRes.data || []) as any[]) {
      const val = Number(l.closing_odometer || 0);
      if (l.vehicle_id && val > (maxOdoByVehicle.get(l.vehicle_id) || 0)) maxOdoByVehicle.set(l.vehicle_id, val);
    }

    // Latest service per vehicle (services fall on fixed 20,000 km marks: 20k, 40k, 60k...)
    const latestSvcByVehicle = new Map<string, any>();
    try {
      const { data: svcRows } = await admin
        .from('vehicle_service_logs')
        .select('id, vehicle_id, service_odometer, next_due_odometer, service_date, reset_service_cycle')
        .order('service_odometer', { ascending: false });
      for (const r of (svcRows || []) as any[]) {
        if (r.reset_service_cycle === false) continue;
        if (r.vehicle_id && !latestSvcByVehicle.has(r.vehicle_id)) latestSvcByVehicle.set(r.vehicle_id, r);
      }
    } catch {
      // service log table missing: fall back to vehicle fields
    }

    const serviceReminders: any[] = [];
    for (const v of vehicles.filter((x: any) => x.is_active) as any[]) {
      const fromLogs = maxOdoByVehicle.get(v.id) ?? null;
      const stored = v.current_odometer != null ? Number(v.current_odometer) : null;
      const current = stored != null || fromLogs != null ? Math.max(stored ?? 0, fromLogs ?? 0) : null;
      const interval = Number(v.service_interval_km || 20000);
      const lastSvc = latestSvcByVehicle.get(v.id);
      const lastOdo = Number(lastSvc?.service_odometer || v.last_service_odometer || 0);
      let next: number | null = null;
      if (lastOdo > 0) next = computeNextServiceMilestone(lastOdo, interval);
      else if (current != null) next = (Math.floor(current / interval) + 1) * interval;

      // Self-heal: correct a wrong stored "next service" (e.g. a bill scanned as 4,00,001 km)
      if (next != null && Number(v.next_service_odometer || 0) !== next) {
        await admin.from('vehicles').update({ next_service_odometer: next }).eq('id', v.id);
      }
      if (lastSvc && next != null && Number(lastSvc.next_due_odometer || 0) !== next) {
        await admin.from('vehicle_service_logs').update({ next_due_odometer: next }).eq('id', lastSvc.id);
      }

      const kmLeft = current != null && next != null ? next - current : null;
      serviceReminders.push({
        vehicle_id: v.id,
        registration_number: v.registration_number,
        current_odometer: current,
        next_service_odometer: next,
        km_left: kmLeft,
        status: kmLeft == null ? 'unknown' : kmLeft <= 0 ? 'overdue' : kmLeft <= SERVICE_WARN_KM ? 'due_soon' : 'ok',
      });
    }

    const navyPreview = await computeNavyPreview(admin, navyMonth);

    return NextResponse.json({
      today,
      automationMissing,
      recurring,
      bills,
      categories: catRes.data || [],
      vehicles: vehicles.map((v: any) => ({ id: v.id, registration_number: v.registration_number })),
      accounts: accRes.data || [],
      navyInvoices: invRes.data || [],
      navyPreview,
      locks: lockRes.data || [],
      serviceReminders,
      serviceWarnKm: SERVICE_WARN_KM,
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to load automation' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const gate = await requireAdminSession();
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status });

  try {
    const admin = createAdminClient();
    const body = await req.json();
    const action = String(body.action || '');
    const today = getTodayDateIST();
    const str = (v: any) => (typeof v === 'string' && v.trim() ? v.trim() : null);

    if (action === 'save_recurring') {
      const amount = body.amount === '' || body.amount == null ? null : Number(body.amount);
      if (amount != null && (!isFinite(amount) || amount < 0)) {
        return NextResponse.json({ error: 'Amount must be 0 or more' }, { status: 400 });
      }
      const nextDue = str(body.next_due_date);
      const isActive = Boolean(body.is_active);
      if (isActive && (!amount || !nextDue)) {
        return NextResponse.json({ error: 'Set an amount and next due date before switching a bill on.' }, { status: 400 });
      }
      const row = {
        title: str(body.title) || 'Bill',
        category_id: str(body.category_id),
        vehicle_id: str(body.vehicle_id),
        amount,
        frequency: ['monthly', 'quarterly', 'yearly'].includes(body.frequency) ? body.frequency : 'monthly',
        next_due_date: nextDue,
        reminder_days: Math.min(90, Math.max(0, Number(body.reminder_days ?? 15) || 0)),
        is_active: isActive,
        notes: str(body.notes),
        updated_at: new Date().toISOString(),
      };
      const q = body.id
        ? admin.from('recurring_expenses').update(row).eq('id', body.id).select().single()
        : admin.from('recurring_expenses').insert(row).select().single();
      const { data, error } = await q;
      if (error) return NextResponse.json({ error: error.message }, { status: 400 });
      await admin.rpc('fn_generate_due_bills');
      return NextResponse.json({ recurring: data });
    }

    if (action === 'generate_navy_invoice') {
      const month = String(body.month || '');
      if (!/^\d{4}-\d{2}$/.test(month)) return NextResponse.json({ error: 'month must be YYYY-MM' }, { status: 400 });
      const { data: existing } = await admin.from('navy_invoices').select('*').eq('month', month).maybeSingle();
      if (existing && existing.status !== 'draft') {
        return NextResponse.json({ error: `Invoice for ${month} is already ${existing.status}.` }, { status: 400 });
      }
      const p = await computeNavyPreview(admin, month);
      if (!p.duty_days) return NextResponse.json({ error: `No Navy duty days found in ${month}.` }, { status: 400 });
      const row = {
        month,
        invoice_no: existing?.invoice_no || `NAVY-${month.replace('-', '')}`,
        duty_days: p.duty_days,
        total_minutes: p.total_minutes,
        extra_minutes: p.extra_minutes,
        amount: p.amount,
        status: 'draft',
        updated_at: new Date().toISOString(),
      };
      const { data, error } = await admin.from('navy_invoices').upsert(row, { onConflict: 'month' }).select().single();
      if (error) return NextResponse.json({ error: error.message }, { status: 400 });
      return NextResponse.json({ invoice: data, preview: p });
    }

    if (action === 'set_navy_status') {
      const id = str(body.id);
      const status = body.status;
      if (!id || !['sent', 'received'].includes(status)) {
        return NextResponse.json({ error: 'id and status (sent|received) required' }, { status: 400 });
      }
      const { data: inv } = await admin.from('navy_invoices').select('*').eq('id', id).maybeSingle();
      if (!inv) return NextResponse.json({ error: 'Invoice not found' }, { status: 404 });

      if (status === 'sent') {
        const { data, error } = await admin
          .from('navy_invoices')
          .update({ status: 'sent', sent_date: str(body.date) || today, updated_at: new Date().toISOString() })
          .eq('id', id)
          .select()
          .single();
        if (error) return NextResponse.json({ error: error.message }, { status: 400 });
        return NextResponse.json({ invoice: data });
      }

      // received → move the money from Navy receivable into the chosen account (default Bank)
      const { data: accs } = await admin.from('money_accounts').select('id, type').eq('is_active', true);
      const navyAcc = (accs || []).find((a: any) => a.type === 'navy_receivable');
      const toAcc = str(body.received_account_id) || (accs || []).find((a: any) => a.type === 'bank')?.id || null;
      if (!navyAcc || !toAcc) {
        return NextResponse.json({ error: 'Navy receivable or Bank account is missing. Run the cashbook SQL first.' }, { status: 400 });
      }
      const receivedDate = str(body.date) || today;
      if (await isMonthLocked(admin, receivedDate)) {
        return NextResponse.json({ error: lockedMessage(receivedDate) }, { status: 423 });
      }
      const txRow = {
          txn_date: receivedDate,
          kind: 'transfer',
          amount: Number(inv.amount || 0),
          from_account_id: navyAcc.id,
          to_account_id: toAcc,
          payment_method: 'Bank transfer',
          reference_no: str(body.reference_no),
          status: 'posted',
          source_table: 'navy_invoice_received',
          source_id: inv.id,
          notes: `Navy payment received for ${inv.invoice_no}`,
          created_by: gate.admin.userId,
          updated_at: new Date().toISOString(),
        };
      const { data: prevTx } = await admin
        .from('account_transactions')
        .select('id')
        .eq('source_table', 'navy_invoice_received')
        .eq('source_id', inv.id)
        .maybeSingle();
      const { error: txErr } = prevTx
        ? await admin.from('account_transactions').update(txRow).eq('id', prevTx.id)
        : await admin.from('account_transactions').insert(txRow);
      if (txErr) return NextResponse.json({ error: txErr.message }, { status: 400 });
      const { data, error } = await admin
        .from('navy_invoices')
        .update({
          status: 'received',
          received_date: receivedDate,
          received_account_id: toAcc,
          reference_no: str(body.reference_no),
          updated_at: new Date().toISOString(),
        })
        .eq('id', id)
        .select()
        .single();
      if (error) return NextResponse.json({ error: error.message }, { status: 400 });
      return NextResponse.json({ invoice: data });
    }

    if (action === 'lock_month' || action === 'unlock_month') {
      const month = String(body.month || '');
      if (!/^\d{4}-\d{2}$/.test(month)) return NextResponse.json({ error: 'month must be YYYY-MM' }, { status: 400 });
      const reason = str(body.reason);
      if (action === 'unlock_month' && (!reason || reason.length < 3)) {
        return NextResponse.json({ error: 'Give a reason to unlock the month.' }, { status: 400 });
      }
      const { data: existing } = await admin.from('month_locks').select('*').eq('month', month).maybeSingle();
      const history = Array.isArray(existing?.history) ? existing.history : [];
      history.push({
        action: action === 'lock_month' ? 'locked' : 'unlocked',
        by: gate.admin.username,
        at: new Date().toISOString(),
        reason,
      });
      const row: Record<string, any> =
        action === 'lock_month'
          ? { month, is_locked: true, locked_at: new Date().toISOString(), locked_by: gate.admin.userId, history }
          : {
              month,
              is_locked: false,
              unlocked_at: new Date().toISOString(),
              unlocked_by: gate.admin.userId,
              unlock_reason: reason,
              history,
            };
      const { data, error } = await admin.from('month_locks').upsert(row, { onConflict: 'month' }).select().single();
      if (error) return NextResponse.json({ error: error.message }, { status: 400 });
      return NextResponse.json({ lock: data });
    }

    return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Automation action failed' }, { status: 500 });
  }
}
