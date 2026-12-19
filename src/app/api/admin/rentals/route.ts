import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient, requireAdminSession } from '@/lib/supabase/admin';
import { isMonthLocked, lockedMessage } from '@/lib/server/monthLock';
import { syncRentalToLedger } from '@/lib/server/ledgerSync';

export const runtime = 'nodejs';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TABLE_MISSING = (msg?: string) => !!msg && /vehicle_rentals|schema cache|does not exist/i.test(msg);

function numOrNull(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function cleanBody(body: any) {
  const amount = Number(body.amount);
  const startOdo = numOrNull(body.start_odometer);
  const endOdo = numOrNull(body.end_odometer);
  return {
    vehicle_id: typeof body.vehicle_id === 'string' && body.vehicle_id ? body.vehicle_id : null,
    rental_date: typeof body.rental_date === 'string' ? body.rental_date.trim() : '',
    renter_name: typeof body.renter_name === 'string' ? body.renter_name.trim() || null : null,
    renter_phone: typeof body.renter_phone === 'string' ? body.renter_phone.trim() || null : null,
    amount,
    start_odometer: startOdo,
    end_odometer: endOdo,
    payment_method: typeof body.payment_method === 'string' ? body.payment_method.trim() || 'cash' : 'cash',
    notes: typeof body.notes === 'string' ? body.notes.trim() || null : null,
  };
}

function validate(r: ReturnType<typeof cleanBody>): string | null {
  if (!DATE_RE.test(r.rental_date)) return 'Pick the date of the rental.';
  if (!Number.isFinite(r.amount) || r.amount <= 0) return 'Enter the rent amount.';
  if (r.start_odometer !== null && r.start_odometer < 0) return 'Start odometer cannot be negative.';
  if (r.start_odometer !== null && r.end_odometer !== null && r.end_odometer < r.start_odometer)
    return 'End odometer must be the same or more than the start odometer.';
  if (r.renter_phone && !/^[+\d][\d\s-]{5,15}$/.test(r.renter_phone)) return 'Phone number looks wrong.';
  return null;
}

/** GET /api/admin/rentals?from=YYYY-MM-DD&to=YYYY-MM-DD */
export async function GET(req: NextRequest) {
  const gate = await requireAdminSession();
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status });
  const { searchParams } = new URL(req.url);
  const from = (searchParams.get('from') || '').trim();
  const to = (searchParams.get('to') || '').trim();
  const admin = createAdminClient();
  let q = admin.from('vehicle_rentals').select('*').neq('status', 'void').order('rental_date', { ascending: true });
  if (DATE_RE.test(from)) q = q.gte('rental_date', from);
  if (DATE_RE.test(to)) q = q.lte('rental_date', to);
  const { data, error } = await q;
  if (error) {
    if (TABLE_MISSING(error.message)) return NextResponse.json({ rentals: [], setup_needed: true });
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  return NextResponse.json({ rentals: data || [] });
}

export async function POST(req: NextRequest) {
  const gate = await requireAdminSession();
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status });
  try {
    const row = cleanBody(await req.json());
    const err = validate(row);
    if (err) return NextResponse.json({ error: err }, { status: 400 });
    const admin = createAdminClient();
    if (await isMonthLocked(admin, row.rental_date)) {
      return NextResponse.json({ error: lockedMessage(row.rental_date) }, { status: 423 });
    }
    const { data, error } = await admin
      .from('vehicle_rentals')
      .insert({ ...row, status: 'approved', entered_by: gate.admin.userId, entered_by_role: 'admin' })
      .select()
      .single();
    if (error) {
      if (TABLE_MISSING(error.message))
        return NextResponse.json({ error: 'Night rent is not set up in the database yet (run supabase/vehicle_rentals.sql).' }, { status: 400 });
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    await syncRentalToLedger(data.id).catch(() => null);
    return NextResponse.json({ rental: data });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || 'Failed to save night rent' }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  const gate = await requireAdminSession();
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status });
  try {
    const body = await req.json();
    const id = typeof body.id === 'string' ? body.id : '';
    if (!id) return NextResponse.json({ error: 'id is required' }, { status: 400 });
    const row = cleanBody(body);
    const err = validate(row);
    if (err) return NextResponse.json({ error: err }, { status: 400 });
    const admin = createAdminClient();
    const { data: existing } = await admin.from('vehicle_rentals').select('rental_date').eq('id', id).maybeSingle();
    for (const d of [existing?.rental_date, row.rental_date]) {
      if (d && (await isMonthLocked(admin, d))) return NextResponse.json({ error: lockedMessage(d) }, { status: 423 });
    }
    const { data, error } = await admin
      .from('vehicle_rentals')
      .update({ ...row, updated_at: new Date().toISOString() })
      .eq('id', id)
      .select()
      .single();
    if (error) return NextResponse.json({ error: error.message }, { status: 400 });
    await syncRentalToLedger(id).catch(() => null);
    return NextResponse.json({ rental: data });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || 'Failed to update night rent' }, { status: 500 });
  }
}

/** DELETE /api/admin/rentals?id=... (soft delete: status = void, so the record stays for audit) */
export async function DELETE(req: NextRequest) {
  const gate = await requireAdminSession();
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status });
  const id = (new URL(req.url).searchParams.get('id') || '').trim();
  if (!id) return NextResponse.json({ error: 'id is required' }, { status: 400 });
  const admin = createAdminClient();
  const { data: existing } = await admin.from('vehicle_rentals').select('rental_date').eq('id', id).maybeSingle();
  if (existing?.rental_date && (await isMonthLocked(admin, existing.rental_date))) {
    return NextResponse.json({ error: lockedMessage(existing.rental_date) }, { status: 423 });
  }
  const { error } = await admin
    .from('vehicle_rentals')
    .update({ status: 'void', updated_at: new Date().toISOString() })
    .eq('id', id);
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  await syncRentalToLedger(id).catch(() => null);
  return NextResponse.json({ ok: true });
}
