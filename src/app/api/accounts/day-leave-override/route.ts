import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient, requireAdminSession } from '@/lib/supabase/admin';
import { isMonthLocked, lockedMessage } from '@/lib/server/monthLock';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const gate = await requireAdminSession();
  if (!gate.ok) {
    return NextResponse.json({ error: gate.error }, { status: gate.status });
  }

  try {
    const body = await req.json();
    const driverId = typeof body.driver_id === 'string' ? body.driver_id.trim() : '';
    const leaveDate = typeof body.leave_date === 'string' ? body.leave_date.trim() : '';
    const leaveType = typeof body.leave_type === 'string' ? body.leave_type.trim().toLowerCase() : '';
    const reason = typeof body.reason === 'string' ? body.reason.trim() : '';

    if (!driverId) {
      return NextResponse.json({ error: 'driver_id is required' }, { status: 400 });
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(leaveDate)) {
      return NextResponse.json({ error: 'leave_date must be YYYY-MM-DD' }, { status: 400 });
    }
    if (leaveType !== 'paid' && leaveType !== 'lop') {
      return NextResponse.json({ error: 'leave_type must be paid or lop' }, { status: 400 });
    }
    if (!reason || reason.length < 2) {
      return NextResponse.json({ error: 'A reason is required to switch between Paid and LOP' }, { status: 400 });
    }

    const adminClient = createAdminClient();
    if (await isMonthLocked(adminClient, leaveDate)) {
      return NextResponse.json({ error: lockedMessage(leaveDate) }, { status: 423 });
    }
    const { data, error } = await adminClient
      .from('day_leave_overrides')
      .upsert(
        {
          driver_id: driverId,
          leave_date: leaveDate,
          leave_type: leaveType,
          reason,
          updated_by: gate.admin.userId,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'driver_id,leave_date' }
      )
      .select()
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    return NextResponse.json({ override: data });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to save leave override' }, { status: 500 });
  }
}

/** Clear (undo) a paid-leave / LOP mark the admin set on a day. The day goes back to its normal status. */
export async function DELETE(req: NextRequest) {
  const gate = await requireAdminSession();
  if (!gate.ok) {
    return NextResponse.json({ error: gate.error }, { status: gate.status });
  }

  try {
    const { searchParams } = new URL(req.url);
    const driverId = (searchParams.get('driver_id') || '').trim();
    const leaveDate = (searchParams.get('leave_date') || '').trim();
    if (!driverId) {
      return NextResponse.json({ error: 'driver_id is required' }, { status: 400 });
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(leaveDate)) {
      return NextResponse.json({ error: 'leave_date must be YYYY-MM-DD' }, { status: 400 });
    }

    const adminClient = createAdminClient();
    if (await isMonthLocked(adminClient, leaveDate)) {
      return NextResponse.json({ error: lockedMessage(leaveDate) }, { status: 423 });
    }
    const { error } = await adminClient
      .from('day_leave_overrides')
      .delete()
      .eq('driver_id', driverId)
      .eq('leave_date', leaveDate);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    return NextResponse.json({ cleared: true });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to clear leave mark' }, { status: 500 });
  }
}
