import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient, requireAdminSession } from '@/lib/supabase/admin';
import { isMonthLocked, lockedMessage } from '@/lib/server/monthLock';

export const runtime = 'nodejs';

async function ensureDriverWalletAccount(
  admin: ReturnType<typeof createAdminClient>,
  driverId: string
): Promise<string | null> {
  try {
    const { data: existing } = await admin
      .from('money_accounts')
      .select('id')
      .eq('type', 'driver_cash')
      .eq('driver_id', driverId)
      .limit(1)
      .maybeSingle();

    if (existing?.id) return existing.id;

    const { data: prof } = await admin
      .from('profiles')
      .select('full_name:name, username')
      .eq('id', driverId)
      .maybeSingle();
    const label = `Driver cash – ${prof?.full_name?.trim() || prof?.username || driverId.slice(0, 6)}`;

    const { data: created } = await admin
      .from('money_accounts')
      .insert({
        name: label,
        type: 'driver_cash',
        driver_id: driverId,
        opening_balance: 0,
        is_active: true,
      })
      .select('id')
      .single();
    return created?.id || null;
  } catch {
    return null;
  }
}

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
    const requestedDriverId = (searchParams.get('driverId') || '').trim();
    const isAdmin = profile.role === 'ADMIN';
    if (!isAdmin && requestedDriverId && requestedDriverId !== user.id) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    const targetDriverId = isAdmin && requestedDriverId ? requestedDriverId : user.id;

    const admin = createAdminClient();
    const { data: advances, error } = await admin
      .from('driver_advances')
      .select('*')
      .eq('driver_id', targetDriverId)
      .order('advance_date', { ascending: false })
      .order('created_at', { ascending: false });

    if (error && error.code !== '42P01' && error.code !== 'PGRST205') {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    const list = Array.isArray(advances) ? advances : [];
    const openBalance = parseFloat(
      list
        .filter((a: any) => a.status !== 'void' && a.status !== 'recovered')
        .reduce(
          (sum: number, a: any) =>
            sum + Math.max(0, Number(a.amount || 0) - Number(a.recovered_amount || 0)),
          0
        )
        .toFixed(2)
    );

    return NextResponse.json({
      advances: list,
      open_balance: openBalance,
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to load advances' }, { status: 500 });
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
    const givenDate =
      typeof (body.given_date || body.advance_date) === 'string'
        ? String(body.given_date || body.advance_date).trim()
        : '';
    const amount = Number(body.amount);
    const method = typeof body.method === 'string' && body.method.trim() ? body.method.trim() : 'Cash';
    const reason =
      typeof (body.reason || body.note) === 'string'
        ? String(body.reason || body.note).trim() || null
        : null;
    let fromAccountId =
      typeof body.from_account_id === 'string' && body.from_account_id.trim()
        ? body.from_account_id.trim()
        : null;

    if (!driverId) {
      return NextResponse.json({ error: 'driver_id is required' }, { status: 400 });
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(givenDate)) {
      return NextResponse.json({ error: 'given_date must be YYYY-MM-DD' }, { status: 400 });
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      return NextResponse.json({ error: 'amount must be greater than 0' }, { status: 400 });
    }

    const adminClient = createAdminClient();
    if (await isMonthLocked(adminClient, givenDate)) {
      return NextResponse.json({ error: lockedMessage(givenDate) }, { status: 423 });
    }
    const fullInsert: Record<string, any> = {
      driver_id: driverId,
      advance_date: givenDate,
      given_date: givenDate,
      amount: parseFloat(amount.toFixed(2)),
      method,
      reason,
      note: reason,
      recovered_amount: 0,
      status: 'open',
      from_account_id: fromAccountId,
      created_by: gate.admin.userId,
    };

    let { data, error } = await adminClient
      .from('driver_advances')
      .insert(fullInsert)
      .select()
      .single();

    if (error && (error.code === '42703' || error.code === 'PGRST204')) {
      const retry = await adminClient
        .from('driver_advances')
        .insert({
          driver_id: driverId,
          advance_date: givenDate,
          amount: parseFloat(amount.toFixed(2)),
          note: reason,
          created_by: gate.admin.userId,
        })
        .select()
        .single();
      data = retry.data;
      error = retry.error;
    }

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    // Post TRANSFER from cash/bank to driver's ledger wallet (NOT an expense)
    try {
      if (!fromAccountId) {
        const defaultType = method.toLowerCase().includes('upi')
          ? 'upi'
          : method.toLowerCase().includes('bank')
          ? 'bank'
          : 'cash';
        const { data: defAcc } = await adminClient
          .from('money_accounts')
          .select('id')
          .eq('type', defaultType)
          .limit(1)
          .maybeSingle();
        fromAccountId = defAcc?.id || null;
      }

      const driverWalletId = await ensureDriverWalletAccount(adminClient, driverId);
      await adminClient.from('account_transactions').upsert(
        {
          txn_date: givenDate,
          kind: 'transfer',
          category_id: null,
          amount: parseFloat(amount.toFixed(2)),
          from_account_id: fromAccountId,
          to_account_id: driverWalletId,
          driver_id: driverId,
          payment_method: method,
          status: 'posted',
          void_reason: null,
          source_table: 'driver_advances',
          source_id: data.id,
          notes: `Salary advance transfer (${method})${reason ? `: ${reason}` : ''}`,
          created_by: gate.admin.userId,
        },
        { onConflict: 'source_table,source_id' }
      );
    } catch {
      // ignore cleanly if accounts_ledger hasn't been created yet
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
    const { data: existing } = await adminClient
      .from('driver_advances')
      .select('id, recovered_amount, given_date, advance_date')
      .eq('id', id)
      .maybeSingle();

    const advDate = existing?.given_date || existing?.advance_date || null;
    if (advDate && (await isMonthLocked(adminClient, advDate))) {
      return NextResponse.json({ error: lockedMessage(advDate) }, { status: 423 });
    }

    if (existing && Number(existing.recovered_amount || 0) > 0) {
      return NextResponse.json(
        { error: 'Cannot delete an advance that already has payroll recoveries.' },
        { status: 400 }
      );
    }

    const { error } = await adminClient.from('driver_advances').delete().eq('id', id);
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    // Void matching transfer row in account_transactions
    await adminClient
      .from('account_transactions')
      .update({
        status: 'void',
        void_reason: 'Advance record deleted by admin',
        updated_at: new Date().toISOString(),
      })
      .eq('source_table', 'driver_advances')
      .eq('source_id', id);

    return NextResponse.json({ ok: true });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to delete advance' }, { status: 500 });
  }
}
