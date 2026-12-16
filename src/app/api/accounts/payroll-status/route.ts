import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient, requireAdminSession } from '@/lib/supabase/admin';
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

    const { searchParams } = new URL(req.url);
    const month = (searchParams.get('month') || getTodayDateIST().slice(0, 7)).trim();
    if (!/^\d{4}-\d{2}$/.test(month)) {
      return NextResponse.json({ error: 'Invalid month format (expected YYYY-MM)' }, { status: 400 });
    }

    const adminClient = createAdminClient();
    const { data, error } = await adminClient
      .from('payroll_month_settings')
      .select('*')
      .eq('month', month)
      .maybeSingle();

    if (error && error.code !== '42P01' && error.code !== 'PGRST205') {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    return NextResponse.json({
      month,
      status: data?.status || 'OPEN',
      monthly_reg_limit: Number(data?.monthly_reg_limit ?? 5),
      approved_at: data?.approved_at || null,
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to fetch payroll status' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const gate = await requireAdminSession();
  if (!gate.ok) {
    return NextResponse.json({ error: gate.error }, { status: gate.status });
  }

  try {
    const body = await req.json();
    const month = typeof body.month === 'string' ? body.month.trim() : '';
    const status = body.status === 'APPROVED' ? 'APPROVED' : 'OPEN';
    const monthlyRegLimit = Number(body.monthly_reg_limit ?? 5);

    if (!/^\d{4}-\d{2}$/.test(month)) {
      return NextResponse.json({ error: 'month must be YYYY-MM' }, { status: 400 });
    }
    if (!Number.isFinite(monthlyRegLimit) || monthlyRegLimit < 0) {
      return NextResponse.json({ error: 'monthly_reg_limit must be >= 0' }, { status: 400 });
    }

    const adminClient = createAdminClient();
    const { data, error } = await adminClient
      .from('payroll_month_settings')
      .upsert(
        {
          month,
          status,
          monthly_reg_limit: Math.round(monthlyRegLimit),
          approved_by: status === 'APPROVED' ? gate.admin.userId : null,
          approved_at: status === 'APPROVED' ? new Date().toISOString() : null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'month' }
      )
      .select()
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    return NextResponse.json({ settings: data });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to update payroll status' }, { status: 500 });
  }
}
