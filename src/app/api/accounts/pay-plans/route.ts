import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient, requireAdminSession } from '@/lib/supabase/admin';
import { isMonthLocked, lockedMessage } from '@/lib/server/monthLock';
import {
  DEFAULT_NAVY_EVENING_RULES,
  DEFAULT_UBER_DAY_SLABS,
  NavyEveningRules,
  UberDaySlab,
} from '@/lib/server/payEngine';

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

    const { data: profile } = await supabase
      .from('profiles')
      .select('id, role, status')
      .eq('id', user.id)
      .maybeSingle();
    if (!profile || (profile.status && profile.status !== 'ACTIVE')) {
      return NextResponse.json({ error: 'Active profile required' }, { status: 403 });
    }

    const { searchParams } = new URL(req.url);
    const driverId = (searchParams.get('driverId') || '').trim();
    const isAdmin = profile.role === 'ADMIN';

    if (!isAdmin && driverId && driverId !== user.id) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const adminClient = createAdminClient();
    let query = adminClient
      .from('driver_pay_plans')
      .select('*')
      .order('effective_from', { ascending: false });

    if (!isAdmin) {
      query = query.eq('driver_id', user.id);
    } else if (driverId) {
      query = query.eq('driver_id', driverId);
    }

    const { data: plans, error: planErr } = await query;
    if (planErr && planErr.code !== '42P01' && planErr.code !== 'PGRST205') {
      return NextResponse.json({ error: planErr.message }, { status: 400 });
    }

    return NextResponse.json({
      plans: Array.isArray(plans) ? plans : [],
      tableMissing: Boolean(planErr && (planErr.code === '42P01' || planErr.code === 'PGRST205')),
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to load pay plans' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const gate = await requireAdminSession();
  if (!gate.ok) {
    return NextResponse.json({ error: gate.error }, { status: gate.status });
  }

  try {
    const body = await req.json();
    const driverId = typeof body.driver_id === 'string' ? body.driver_id.trim() : '';
    const effectiveFrom = typeof body.effective_from === 'string' ? body.effective_from.trim() : '';
    const monthlySalary = Number(body.monthly_salary);
    const paidLeaves = Number(body.paid_leaves);
    const lopPerDay = Number(body.lop_per_day ?? body.extra_leave_deduction ?? 500);
    const carryOverLeave = Boolean(body.carry_over_leave ?? false);
    const monthlyRegLimit = Number(body.monthly_reg_limit ?? 5);
    const monthlyBonus = Number(body.monthly_bonus);
    const notes = typeof body.notes === 'string' ? body.notes.trim() || null : null;

    if (!driverId) {
      return NextResponse.json({ error: 'driver_id is required' }, { status: 400 });
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveFrom)) {
      return NextResponse.json({ error: 'effective_from must be YYYY-MM-DD' }, { status: 400 });
    }
    if (!Number.isFinite(monthlySalary) || monthlySalary < 0) {
      return NextResponse.json({ error: 'monthly_salary must be >= 0' }, { status: 400 });
    }
    if (!Number.isFinite(paidLeaves) || paidLeaves < 0) {
      return NextResponse.json({ error: 'paid_leaves must be >= 0' }, { status: 400 });
    }
    if (!Number.isFinite(lopPerDay) || lopPerDay < 0) {
      return NextResponse.json({ error: 'lop_per_day must be >= 0' }, { status: 400 });
    }
    if (!Number.isFinite(monthlyRegLimit) || monthlyRegLimit < 0) {
      return NextResponse.json({ error: 'monthly_reg_limit must be >= 0' }, { status: 400 });
    }
    if (!Number.isFinite(monthlyBonus) || monthlyBonus < 0) {
      return NextResponse.json({ error: 'monthly_bonus must be >= 0' }, { status: 400 });
    }

    const rawSlabs = Array.isArray(body.uber_day_slabs) ? body.uber_day_slabs : DEFAULT_UBER_DAY_SLABS;
    const uberDaySlabs: UberDaySlab[] = rawSlabs.map((s: any) => ({
      from: Number(s?.from ?? 0),
      to: s?.to === null || s?.to === undefined || s?.to === '' ? null : Number(s.to),
      pct: Number(s?.pct ?? 0),
    }));

    const rawNavy =
      body.navy_evening_rules && typeof body.navy_evening_rules === 'object'
        ? body.navy_evening_rules
        : DEFAULT_NAVY_EVENING_RULES;
    const navyEveningRules: NavyEveningRules = {
      below_min: Number(rawNavy.below_min ?? 500),
      mid_to: Number(rawNavy.mid_to ?? 1000),
      mid_pct: Number(rawNavy.mid_pct ?? 20),
      high_from: Number(rawNavy.high_from ?? 1000),
      high_first_cap: Number(rawNavy.high_first_cap ?? 1250),
      high_first_pct: Number(rawNavy.high_first_pct ?? 25),
      high_mid_to: Number(rawNavy.high_mid_to ?? 1500),
      high_mid_pct: Number(rawNavy.high_mid_pct ?? 40),
      high_above_pct: Number(rawNavy.high_above_pct ?? 50),
    };

    const adminClient = createAdminClient();
    if (await isMonthLocked(adminClient, effectiveFrom)) {
      return NextResponse.json({ error: lockedMessage(effectiveFrom) }, { status: 423 });
    }
    const { data, error } = await adminClient
      .from('driver_pay_plans')
      .upsert(
        {
          driver_id: driverId,
          effective_from: effectiveFrom,
          monthly_salary: monthlySalary,
          paid_leaves: Math.round(paidLeaves),
          lop_per_day: lopPerDay,
          carry_over_leave: carryOverLeave,
          monthly_reg_limit: Math.round(monthlyRegLimit),
          uber_day_slabs: uberDaySlabs,
          navy_evening_rules: navyEveningRules,
          monthly_bonus: monthlyBonus,
          notes,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'driver_id,effective_from' }
      )
      .select()
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    return NextResponse.json({ plan: data });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to save pay plan' }, { status: 500 });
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
    const { data: existingPlan } = await adminClient
      .from('driver_pay_plans')
      .select('effective_from')
      .eq('id', id)
      .maybeSingle();
    if (existingPlan?.effective_from && (await isMonthLocked(adminClient, existingPlan.effective_from))) {
      return NextResponse.json({ error: lockedMessage(existingPlan.effective_from) }, { status: 423 });
    }
    const { error } = await adminClient.from('driver_pay_plans').delete().eq('id', id);
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    return NextResponse.json({ ok: true });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to delete pay plan' }, { status: 500 });
  }
}
