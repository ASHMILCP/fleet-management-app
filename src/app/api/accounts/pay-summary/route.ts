import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import {
  computePaidLeavesUsedInMonth,
  fetchAndComputeDriverMonthlyPay,
} from '@/lib/server/payEngine';
import { getTodayDateIST } from '@/lib/timezone';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authErr,
    } = await supabase.auth.getUser();

    if (authErr || !user) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }

    const { data: profile, error: profErr } = await supabase
      .from('profiles')
      .select('id, role, status')
      .eq('id', user.id)
      .maybeSingle();

    if (profErr || !profile || (profile.status && profile.status !== 'ACTIVE')) {
      return NextResponse.json({ error: 'Active profile required' }, { status: 403 });
    }

    const { searchParams } = new URL(req.url);
    const requestedDriverId = (searchParams.get('driverId') || '').trim();
    const month = (searchParams.get('month') || getTodayDateIST().slice(0, 7)).trim();
    const rawView = (searchParams.get('view') || '').trim();

    if (!/^\d{4}-\d{2}$/.test(month)) {
      return NextResponse.json({ error: 'Invalid month format (expected YYYY-MM)' }, { status: 400 });
    }

    const isAdmin = profile.role === 'ADMIN';
    if (!isAdmin && requestedDriverId && requestedDriverId !== user.id) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    const targetDriverId = isAdmin && requestedDriverId ? requestedDriverId : user.id;

    // Drivers are strictly scoped to 'driver_mtd'; only ADMIN can request 'admin' viewMode
    const viewMode: 'admin' | 'driver_mtd' = isAdmin
      ? rawView === 'driver_mtd'
        ? 'driver_mtd'
        : 'admin'
      : 'driver_mtd';

    const summary = await fetchAndComputeDriverMonthlyPay({
      driverId: targetDriverId,
      month,
      viewMode,
    });

    const adminClient = createAdminClient();
    const monthStart = `${month}-01`;
    const monthEnd = `${month}-${String(summary.days_in_month).padStart(2, '0')}`;

    // Compute previous month string (YYYY-MM) for payroll window status
    const [yNum, mNum] = month.split('-').map(Number);
    const prevDate = new Date(Date.UTC(yNum, mNum - 2, 1));
    const prevMonth = prevDate.toISOString().slice(0, 7);

    const [advRes, leaveRes, overrideRes, regCountRes, payrollMonthRes, prevPayrollMonthRes] =
      await Promise.all([
        adminClient
          .from('driver_advances')
          .select('id, driver_id, advance_date, amount, note, created_at')
          .eq('driver_id', targetDriverId)
          .gte('advance_date', monthStart)
          .lte('advance_date', monthEnd)
          .order('advance_date', { ascending: false }),
        adminClient
          .from('leave_requests')
          .select('*')
          .eq('driver_id', targetDriverId)
          .order('created_at', { ascending: false })
          .limit(30),
        adminClient
          .from('day_leave_overrides')
          .select('driver_id, leave_date, leave_type, reason')
          .eq('driver_id', targetDriverId)
          .gte('leave_date', monthStart)
          .lte('leave_date', monthEnd),
        adminClient
          .from('regularisation_requests')
          .select('id, work_date, status')
          .eq('driver_id', targetDriverId)
          .gte('work_date', monthStart)
          .lte('work_date', monthEnd),
        adminClient
          .from('payroll_month_settings')
          .select('month, status, monthly_reg_limit')
          .eq('month', month)
          .maybeSingle(),
        adminClient
          .from('payroll_month_settings')
          .select('month, status, monthly_reg_limit')
          .eq('month', prevMonth)
          .maybeSingle(),
      ]);

    const approvedLeaves = (Array.isArray(leaveRes.data) ? leaveRes.data : []).filter(
      (l: any) => l.status === 'approved'
    );
    const paidLeaveQuota = computePaidLeavesUsedInMonth({
      month,
      paidLeavesAllowed: summary.plan.paid_leaves,
      approvedLeaveRequests: approvedLeaves,
      dayLeaveOverrides: Array.isArray(overrideRes.data) ? overrideRes.data : [],
    });

    const regLimit = Number(
      payrollMonthRes.data?.monthly_reg_limit ?? summary.plan.monthly_reg_limit ?? 5
    );
    const regUsedInMonth = Array.isArray(regCountRes.data) ? regCountRes.data.length : 0;

    const pendingLeavesCount = (Array.isArray(leaveRes.data) ? leaveRes.data : []).filter(
      (l: any) => l.status === 'pending'
    ).length;

    return NextResponse.json({
      ...summary,
      advances_list: Array.isArray(advRes.data) ? advRes.data : [],
      leave_requests: Array.isArray(leaveRes.data) ? leaveRes.data : [],
      regularisations: Array.isArray(regCountRes.data) ? regCountRes.data : [],
      leave_quota: {
        allowed: summary.plan.paid_leaves,
        used_paid: paidLeaveQuota.approvedPaidDates.size,
        used_lop: paidLeaveQuota.approvedLopDates.size,
        remaining_paid: paidLeaveQuota.remainingPaidLeaves,
        pending_count: pendingLeavesCount,
      },
      reg_quota: {
        limit: regLimit,
        used: regUsedInMonth,
        remaining: Math.max(0, regLimit - regUsedInMonth),
      },
      payroll_status: payrollMonthRes.data?.status || 'OPEN',
      prev_month: prevMonth,
      prev_month_payroll_status: prevPayrollMonthRes.data?.status || 'OPEN',
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to compute monthly pay summary' },
      { status: 500 }
    );
  }
}
