import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient, requireAdminSession } from '@/lib/supabase/admin';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const gate = await requireAdminSession();
  if (!gate.ok) {
    return NextResponse.json({ error: gate.error }, { status: gate.status });
  }

  try {
    const body = await req.json();
    const driverId = typeof body.driver_id === 'string' ? body.driver_id.trim() : '';
    const advanceDate = typeof body.advance_date === 'string' ? body.advance_date.trim() : '';
    const amount = Number(body.amount);
    const note = typeof body.note === 'string' ? body.note.trim() || null : null;

    if (!driverId) {
      return NextResponse.json({ error: 'driver_id is required' }, { status: 400 });
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(advanceDate)) {
      return NextResponse.json({ error: 'advance_date must be YYYY-MM-DD' }, { status: 400 });
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      return NextResponse.json({ error: 'amount must be greater than 0' }, { status: 400 });
    }

    const adminClient = createAdminClient();
    const { data, error } = await adminClient
      .from('driver_advances')
      .insert({
        driver_id: driverId,
        advance_date: advanceDate,
        amount,
        note,
        created_by: gate.admin.userId,
      })
      .select()
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    return NextResponse.json({ advance: data });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to save advance' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const gate = await requireAdminSession();
  if (!gate.ok) {
    return NextResponse.json({ error: gate.error }, { status: gate.status });
  }

  try {
    const { searchParams } = new URL(req.url);
    const id = (searchParams.get('id') || '').trim();
    if (!id) {
      return NextResponse.json({ error: 'id is required' }, { status: 400 });
    }
    const adminClient = createAdminClient();
    const { error } = await adminClient.from('driver_advances').delete().eq('id', id);
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    return NextResponse.json({ ok: true });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to delete advance' }, { status: 500 });
  }
}
