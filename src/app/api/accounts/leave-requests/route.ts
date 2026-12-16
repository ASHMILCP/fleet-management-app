import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient, requireAdminSession } from '@/lib/supabase/admin';
import { isMonthLocked, lockedMessage } from '@/lib/server/monthLock';
import { computePaidLeavesUsedInMonth, enumerateDatesInclusive } from '@/lib/server/payEngine';
import { getTodayDateIST } from '@/lib/timezone';

export const runtime = 'nodejs';

async function getAuthenticatedProfile() {
  const supabase = await createClient();
  const {
    data: { user },
    error: authErr,
  } = await supabase.auth.getUser();
  if (authErr || !user) {
    return { error: 'Authentication required', status: 401 as const };
  }
  const { data: profile, error: profErr } = await supabase
    .from('profiles')
    .select('id, role, status, full_name:name, username')
    .eq('id', user.id)
    .maybeSingle();
  if (profErr || !profile || (profile.status && profile.status !== 'ACTIVE')) {
    return { error: 'Active profile required', status: 403 as const };
  }
  return { user, profile };
}

function enrichLeaveBreakdown(row: any) {
  const breakdown = Array.isArray(row.day_breakdown) ? row.day_breakdown : [];
  let paidDays = 0;
  let lopDays = 0;
  for (const item of breakdown) {
    if (item?.type === 'lop') lopDays += 1;
    else if (item?.type === 'paid') paidDays += 1;
  }
  if (breakdown.length === 0) {
    if (row.leave_type === 'lop') lopDays = Number(row.days || 1);
    else paidDays = Number(row.days || 1);
  }
  return {
    ...row,
    paid_days: paidDays,
    lop_days: lopDays,
  };
}

export async function GET(req: NextRequest) {
  try {
    const auth = await getAuthenticatedProfile();
    if ('error' in auth) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const { searchParams } = new URL(req.url);
    const requestedDriverId = (searchParams.get('driverId') || '').trim();
    const month = (searchParams.get('month') || getTodayDateIST().slice(0, 7)).trim();
    const isAdmin = auth.profile.role === 'ADMIN';

    if (!isAdmin && requestedDriverId && requestedDriverId !== auth.user.id) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const adminClient = createAdminClient();
    let query = adminClient.from('leave_requests').select('*');

    if (!isAdmin) {
      query = query.eq('driver_id', auth.user.id);
    } else if (requestedDriverId) {
      query = query.eq('driver_id', requestedDriverId);
    }

    const { data: rows, error } = await query.order('created_at', { ascending: false });
    if (error) {
      if (error.code === '42P01' || error.code === 'PGRST205') {
        return NextResponse.json({ requests: [], quota: { allowed: 3, used_paid: 0, remaining_paid: 3 } });
      }
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    const driverIds = Array.from(new Set((rows || []).map((r: any) => r.driver_id).filter(Boolean)));
    const driverMap = new Map<string, { id: string; full_name: string; username: string }>();
    if (driverIds.length > 0) {
      const { data: profs } = await adminClient
        .from('profiles')
        .select('id, full_name:name, username')
        .in('id', driverIds);
      for (const p of profs || []) {
        driverMap.set(p.id, p);
      }
    }

    // Sort pending first, then newest
    const sorted = [...(rows || [])].sort((a: any, b: any) => {
      if (a.status === 'pending' && b.status !== 'pending') return -1;
      if (a.status !== 'pending' && b.status === 'pending') return 1;
      return String(b.created_at || '').localeCompare(String(a.created_at || ''));
    });

    const enriched = sorted.map((r: any) => ({
      ...enrichLeaveBreakdown(r),
      driver: driverMap.get(r.driver_id) || undefined,
    }));

    const quotaDriverId = isAdmin ? requestedDriverId || auth.user.id : auth.user.id;
    let quota = { allowed: 3, used_paid: 0, used_lop: 0, remaining_paid: 3 };
    if (/^\d{4}-\d{2}$/.test(month) && quotaDriverId) {
      const monthStart = `${month}-01`;
      const [y, m] = month.split('-').map(Number);
      const monthEnd = `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
      const [planRes, approvedRes, ovRes] = await Promise.all([
        adminClient
          .from('driver_pay_plans')
          .select('paid_leaves')
          .eq('driver_id', quotaDriverId)
          .lte('effective_from', monthEnd)
          .order('effective_from', { ascending: false })
          .limit(1),
        adminClient
          .from('leave_requests')
          .select('id, driver_id, from_date, to_date, status')
          .eq('driver_id', quotaDriverId)
          .eq('status', 'approved')
          .lte('from_date', monthEnd)
          .gte('to_date', monthStart),
        adminClient
          .from('day_leave_overrides')
          .select('driver_id, leave_date, leave_type, reason')
          .eq('driver_id', quotaDriverId)
          .gte('leave_date', monthStart)
          .lte('leave_date', monthEnd),
      ]);
      const allowed = Number(planRes.data?.[0]?.paid_leaves ?? 3);
      const used = computePaidLeavesUsedInMonth({
        month,
        paidLeavesAllowed: allowed,
        approvedLeaveRequests: approvedRes.data || [],
        dayLeaveOverrides: ovRes.data || [],
      });
      quota = {
        allowed,
        used_paid: used.approvedPaidDates.size,
        used_lop: used.approvedLopDates.size,
        remaining_paid: used.remainingPaidLeaves,
      };
    }

    return NextResponse.json({ requests: enriched, quota });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to load leave requests' }, { status: 500 });
  }
}

async function calculateLeaveBreakdownForRange(params: {
  adminClient: ReturnType<typeof createAdminClient>;
  driverId: string;
  fromDate: string;
  toDate: string;
  excludeRequestId?: string;
}) {
  const { adminClient, driverId, fromDate, toDate, excludeRequestId } = params;
  const dates = enumerateDatesInclusive(fromDate, toDate);
  const months = Array.from(new Set(dates.map((d) => d.slice(0, 7))));
  const breakdown: Array<{ date: string; type: 'paid' | 'lop' }> = [];

  for (const month of months) {
    const [y, m] = month.split('-').map(Number);
    const monthStart = `${month}-01`;
    const monthEnd = `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;

    const [planRes, approvedRes, ovRes] = await Promise.all([
      adminClient
        .from('driver_pay_plans')
        .select('paid_leaves')
        .eq('driver_id', driverId)
        .lte('effective_from', monthEnd)
        .order('effective_from', { ascending: false })
        .limit(1),
      adminClient
        .from('leave_requests')
        .select('id, driver_id, from_date, to_date, status')
        .eq('driver_id', driverId)
        .eq('status', 'approved')
        .lte('from_date', monthEnd)
        .gte('to_date', monthStart),
      adminClient
        .from('day_leave_overrides')
        .select('driver_id, leave_date, leave_type, reason')
        .eq('driver_id', driverId)
        .gte('leave_date', monthStart)
        .lte('leave_date', monthEnd),
    ]);

    const allowed = Number(planRes.data?.[0]?.paid_leaves ?? 3);
    const existingApproved = (approvedRes.data || []).filter((r: any) => r.id !== excludeRequestId);
    const quota = computePaidLeavesUsedInMonth({
      month,
      paidLeavesAllowed: allowed,
      approvedLeaveRequests: existingApproved,
      dayLeaveOverrides: ovRes.data || [],
    });

    let paidUsedSoFar = quota.approvedPaidDates.size;
    for (const d of dates.filter((dt) => dt.slice(0, 7) === month)) {
      if (quota.approvedPaidDates.has(d)) {
        breakdown.push({ date: d, type: 'paid' });
      } else if (paidUsedSoFar < allowed) {
        paidUsedSoFar += 1;
        breakdown.push({ date: d, type: 'paid' });
      } else {
        breakdown.push({ date: d, type: 'lop' });
      }
    }
  }

  const paidCount = breakdown.filter((b) => b.type === 'paid').length;
  const lopCount = breakdown.filter((b) => b.type === 'lop').length;
  const leaveType: 'paid' | 'lop' = lopCount > 0 && paidCount === 0 ? 'lop' : 'paid';
  return { breakdown, paidCount, lopCount, leaveType };
}

export async function POST(req: NextRequest) {
  try {
    const auth = await getAuthenticatedProfile();
    if ('error' in auth) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const body = await req.json();
    const isAdmin = auth.profile.role === 'ADMIN';
    const targetDriverId =
      isAdmin && typeof body.driver_id === 'string' && body.driver_id.trim()
        ? body.driver_id.trim()
        : auth.user.id;
    const fromDate = typeof body.from_date === 'string' ? body.from_date.trim() : '';
    const toDate = typeof body.to_date === 'string' ? body.to_date.trim() : fromDate;
    const reason = typeof body.reason === 'string' ? body.reason.trim() : '';

    if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDate) || !/^\d{4}-\d{2}-\d{2}$/.test(toDate)) {
      return NextResponse.json({ error: 'Valid from_date and to_date (YYYY-MM-DD) are required' }, { status: 400 });
    }
    if (toDate < fromDate) {
      return NextResponse.json({ error: 'to_date must be on or after from_date' }, { status: 400 });
    }
    if (!reason || reason.length < 2) {
      return NextResponse.json({ error: 'Please provide a reason for leave' }, { status: 400 });
    }

    const dates = enumerateDatesInclusive(fromDate, toDate);
    if (dates.length === 0 || dates.length > 31) {
      return NextResponse.json({ error: 'Leave request must span between 1 and 31 days' }, { status: 400 });
    }

    const adminClient = createAdminClient();
    const touchedMonths = Array.from(new Set(dates.map((d) => d.slice(0, 7))));
    for (const m of touchedMonths) {
      if (await isMonthLocked(adminClient, m)) {
        return NextResponse.json({ error: lockedMessage(m) }, { status: 423 });
      }
    }

    const { data: overlapping } = await adminClient
      .from('leave_requests')
      .select('id, from_date, to_date, status')
      .eq('driver_id', targetDriverId)
      .in('status', ['pending', 'approved'])
      .lte('from_date', toDate)
      .gte('to_date', fromDate)
      .limit(1);
    if (overlapping && overlapping.length > 0) {
      return NextResponse.json(
        {
          error: `You already have a ${overlapping[0].status} leave request covering ${overlapping[0].from_date} to ${overlapping[0].to_date}.`,
        },
        { status: 400 }
      );
    }

    const { breakdown, paidCount, lopCount, leaveType } = await calculateLeaveBreakdownForRange({
      adminClient,
      driverId: targetDriverId,
      fromDate,
      toDate,
    });

    const { data, error } = await adminClient
      .from('leave_requests')
      .insert({
        driver_id: targetDriverId,
        from_date: fromDate,
        to_date: toDate,
        days: dates.length,
        reason,
        status: 'pending',
        leave_type: leaveType,
        day_breakdown: breakdown,
      })
      .select()
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    return NextResponse.json({
      request: enrichLeaveBreakdown(data),
      paid_days: paidCount,
      lop_days: lopCount,
      will_be_lop: lopCount > 0,
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to submit leave request' }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const auth = await getAuthenticatedProfile();
    if ('error' in auth) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const body = await req.json();
    const id = typeof body.id === 'string' ? body.id.trim() : '';
    const action = typeof body.action === 'string' ? body.action.trim().toLowerCase() : '';
    const adminNote = typeof body.admin_note === 'string' ? body.admin_note.trim() || null : null;

    if (!id) {
      return NextResponse.json({ error: 'id is required' }, { status: 400 });
    }
    if (!['approve', 'reject', 'cancel'].includes(action)) {
      return NextResponse.json({ error: 'action must be approve, reject, or cancel' }, { status: 400 });
    }

    const adminClient = createAdminClient();
    const { data: existing, error: fetchErr } = await adminClient
      .from('leave_requests')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (fetchErr || !existing) {
      return NextResponse.json({ error: 'Leave request not found' }, { status: 404 });
    }

    if (action === 'cancel') {
      const isAdmin = auth.profile.role === 'ADMIN';
      if (!isAdmin && existing.driver_id !== auth.user.id) {
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
      }
      if (existing.status !== 'pending') {
        return NextResponse.json({ error: 'Only pending requests can be cancelled' }, { status: 400 });
      }
      const { data: updated, error: updErr } = await adminClient
        .from('leave_requests')
        .update({ status: 'cancelled' })
        .eq('id', id)
        .select()
        .single();
      if (updErr) return NextResponse.json({ error: updErr.message }, { status: 400 });
      return NextResponse.json({ request: enrichLeaveBreakdown(updated) });
    }

    // Approve / Reject requires Admin
    const adminGate = await requireAdminSession();
    if (!adminGate.ok) {
      return NextResponse.json({ error: adminGate.error }, { status: adminGate.status });
    }
    if (existing.status !== 'pending') {
      return NextResponse.json({ error: `Request already ${existing.status}` }, { status: 400 });
    }
    const existingDates = enumerateDatesInclusive(existing.from_date, existing.to_date);
    for (const m of Array.from(new Set(existingDates.map((d) => d.slice(0, 7))))) {
      if (await isMonthLocked(adminClient, m)) {
        return NextResponse.json({ error: lockedMessage(m) }, { status: 423 });
      }
    }

    const nowIso = new Date().toISOString();
    if (action === 'reject') {
      const { data: updated, error: updErr } = await adminClient
        .from('leave_requests')
        .update({
          status: 'rejected',
          decided_by: adminGate.admin.userId,
          decided_at: nowIso,
          admin_note: adminNote,
        })
        .eq('id', id)
        .select()
        .single();
      if (updErr) return NextResponse.json({ error: updErr.message }, { status: 400 });
      return NextResponse.json({ request: enrichLeaveBreakdown(updated) });
    }

    // Approve: assign first 3 paid leaves in calendar month; further days LOP
    const { breakdown, paidCount, lopCount, leaveType } = await calculateLeaveBreakdownForRange({
      adminClient,
      driverId: existing.driver_id,
      fromDate: existing.from_date,
      toDate: existing.to_date,
      excludeRequestId: existing.id,
    });

    const { data: updated, error: updErr } = await adminClient
      .from('leave_requests')
      .update({
        status: 'approved',
        leave_type: leaveType,
        day_breakdown: breakdown,
        decided_by: adminGate.admin.userId,
        decided_at: nowIso,
        admin_note: adminNote,
      })
      .eq('id', id)
      .select()
      .single();

    if (updErr) {
      return NextResponse.json({ error: updErr.message }, { status: 400 });
    }

    return NextResponse.json({
      request: enrichLeaveBreakdown(updated),
      paid_days: paidCount,
      lop_days: lopCount,
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to update leave request' }, { status: 500 });
  }
}
