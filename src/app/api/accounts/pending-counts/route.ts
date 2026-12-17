import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';

export const runtime = 'nodejs';

export async function GET() {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authErr,
    } = await supabase.auth.getUser();
    if (authErr || !user) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }

    const { data: profile } = await supabase
      .from('profiles')
      .select('id, role, status')
      .eq('id', user.id)
      .maybeSingle();

    if (!profile || (profile.status && profile.status !== 'ACTIVE')) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    if (profile.role !== 'ADMIN') {
      return NextResponse.json({ leave_pending: 0, regularisation_pending: 0, total_pending: 0 });
    }

    const adminClient = createAdminClient();
    const [leaveRes, regRes, expRes] = await Promise.all([
      adminClient
        .from('leave_requests')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'pending'),
      adminClient
        .from('regularisation_requests')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'pending'),
      adminClient
        .from('driver_expenses')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'PENDING'),
    ]);

    const leavePending = leaveRes.count || 0;
    const regPending = regRes.count || 0;
    const reimbursementPending = expRes.error ? 0 : expRes.count || 0;

    return NextResponse.json({
      leave_pending: leavePending,
      regularisation_pending: regPending,
      reimbursement_pending: reimbursementPending,
      total_pending: leavePending + regPending + reimbursementPending,
    });
  } catch {
    return NextResponse.json({ leave_pending: 0, regularisation_pending: 0, total_pending: 0 });
  }
}
