import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient, requireAdminSession } from '@/lib/supabase/admin';

export const runtime = 'nodejs';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** GET /api/admin/drivers/last-day?driver_id=… → { last_working_day: 'YYYY-MM-DD' | null } */
export async function GET(req: NextRequest) {
  const gate = await requireAdminSession();
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status });
  const id = (req.nextUrl.searchParams.get('driver_id') || '').trim();
  if (!id) return NextResponse.json({ error: 'driver_id is required' }, { status: 400 });
  const admin = createAdminClient();
  const { data, error } = await admin
    .from('drivers')
    .select('last_working_day')
    .or(`id.eq.${id},user_id.eq.${id}`)
    .limit(1)
    .maybeSingle();
  if (error) return NextResponse.json({ last_working_day: null, setup_needed: /last_working_day/.test(error.message) });
  return NextResponse.json({ last_working_day: data?.last_working_day || null });
}

/** POST { driver_id, last_working_day: 'YYYY-MM-DD' | null } — set or clear the day a driver left. */
export async function POST(req: NextRequest) {
  const gate = await requireAdminSession();
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status });
  const body = await req.json().catch(() => ({}));
  const id = typeof body.driver_id === 'string' ? body.driver_id.trim() : '';
  const day = typeof body.last_working_day === 'string' && body.last_working_day.trim() ? body.last_working_day.trim() : null;
  if (!id) return NextResponse.json({ error: 'driver_id is required' }, { status: 400 });
  if (day && !DATE_RE.test(day)) return NextResponse.json({ error: 'Pick a valid date' }, { status: 400 });
  const admin = createAdminClient();
  const { error } = await admin
    .from('drivers')
    .update({ last_working_day: day })
    .or(`id.eq.${id},user_id.eq.${id}`);
  if (error) {
    if (/last_working_day/.test(error.message))
      return NextResponse.json({ error: 'Run supabase/driver_last_working_day_2026_12_29.sql first.' }, { status: 400 });
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  return NextResponse.json({ ok: true, last_working_day: day });
}
