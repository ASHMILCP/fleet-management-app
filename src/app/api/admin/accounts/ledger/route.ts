import { NextRequest, NextResponse } from 'next/server';
import { isMonthLocked, lockedMessage } from '@/lib/server/monthLock';
import { createAdminClient, requireAdminSession } from '@/lib/supabase/admin';
import { getTodayDateIST } from '@/lib/timezone';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const gate = await requireAdminSession();
  if (!gate.ok) {
    return NextResponse.json({ error: gate.error }, { status: gate.status });
  }

  try {
    const { searchParams } = new URL(req.url);
    const kind = (searchParams.get('kind') || 'all').trim().toLowerCase();
    const startDate = (searchParams.get('startDate') || '').trim();
    const endDate = (searchParams.get('endDate') || '').trim();
    const categoryId = (searchParams.get('categoryId') || '').trim();
    const vehicleId = (searchParams.get('vehicleId') || '').trim();
    const driverId = (searchParams.get('driverId') || '').trim();
    const status = (searchParams.get('status') || 'all').trim().toLowerCase();

    const admin = createAdminClient();
    const [catRes, accRes] = await Promise.all([
      admin.from('account_categories').select('*').order('kind').order('name'),
      admin.from('money_accounts').select('*').order('name'),
    ]);

    if (
      catRes.error &&
      (catRes.error.code === '42P01' || catRes.error.code === 'PGRST205')
    ) {
      return NextResponse.json({
        tableMissing: true,
        transactions: [],
        categories: [],
        accounts: [],
        totals: { income: 0, expense: 0, net: 0, void_count: 0 },
      });
    }

    let query = admin
      .from('account_transactions')
      .select('*')
      .order('txn_date', { ascending: false })
      .order('created_at', { ascending: false });

    if (kind === 'income' || kind === 'expense' || kind === 'transfer') {
      query = query.eq('kind', kind);
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
      query = query.gte('txn_date', startDate);
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
      query = query.lte('txn_date', endDate);
    }
    if (categoryId && categoryId !== 'ALL') {
      query = query.eq('category_id', categoryId);
    }
    if (vehicleId && vehicleId !== 'ALL') {
      query = query.eq('vehicle_id', vehicleId);
    }
    if (driverId && driverId !== 'ALL') {
      query = query.eq('driver_id', driverId);
    }
    if (status === 'posted' || status === 'void' || status === 'pending') {
      query = query.eq('status', status);
    }

    const { data: txns, error: txnErr } = await query;
    if (txnErr) {
      if (txnErr.code === '42P01' || txnErr.code === 'PGRST205') {
        return NextResponse.json({
          tableMissing: true,
          transactions: [],
          categories: catRes.data || [],
          accounts: accRes.data || [],
          totals: { income: 0, expense: 0, net: 0, void_count: 0 },
        });
      }
      return NextResponse.json({ error: txnErr.message }, { status: 400 });
    }

    const categories = Array.isArray(catRes.data) ? catRes.data : [];
    const accounts = Array.isArray(accRes.data) ? accRes.data : [];
    const catMap = new Map(categories.map((c: any) => [c.id, c]));
    const accMap = new Map(accounts.map((a: any) => [a.id, a]));

    const [profRes, vehRes] = await Promise.all([
      admin.from('profiles').select('id, full_name:name, username'),
      admin.from('vehicles').select('id, registration_number, model'),
    ]);
    const profMap = new Map((profRes.data || []).map((p: any) => [p.id, p]));
    const vehMap = new Map((vehRes.data || []).map((v: any) => [v.id, v]));

    let incomeSum = 0;
    let expenseSum = 0;
    let voidCount = 0;

    const enriched = (txns || []).map((t: any) => {
      const amt = Number(t.amount || 0);
      if (t.status === 'posted') {
        if (t.kind === 'income') incomeSum += amt;
        else if (t.kind === 'expense') expenseSum += amt;
      } else if (t.status === 'void') {
        voidCount += 1;
      }
      const cat = catMap.get(t.category_id);
      const drv = t.driver_id ? profMap.get(t.driver_id) : null;
      const veh = t.vehicle_id ? vehMap.get(t.vehicle_id) : null;
      const fromAcc = t.from_account_id ? accMap.get(t.from_account_id) : null;
      const toAcc = t.to_account_id ? accMap.get(t.to_account_id) : null;

      return {
        ...t,
        amount: amt,
        category_name: cat?.name || 'Uncategorized',
        category_group: cat?.group || null,
        driver_name: drv?.full_name || null,
        driver_username: drv?.username || null,
        vehicle_reg: veh?.registration_number || null,
        from_account_name: fromAcc?.name || null,
        to_account_name: toAcc?.name || null,
        is_auto: Boolean(t.source_table && t.source_id),
      };
    });

    return NextResponse.json({
      tableMissing: false,
      transactions: enriched,
      categories,
      accounts,
      totals: {
        income: parseFloat(incomeSum.toFixed(2)),
        expense: parseFloat(expenseSum.toFixed(2)),
        net: parseFloat((incomeSum - expenseSum).toFixed(2)),
        void_count: voidCount,
      },
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to load ledger transactions' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const gate = await requireAdminSession();
  if (!gate.ok) {
    return NextResponse.json({ error: gate.error }, { status: gate.status });
  }

  try {
    const body = await req.json();
    const kind = body.kind === 'income' || body.kind === 'expense' ? body.kind : '';
    const txnDate =
      typeof body.txn_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.txn_date.trim())
        ? body.txn_date.trim()
        : getTodayDateIST();
    const categoryId = typeof body.category_id === 'string' ? body.category_id.trim() : '';
    const amount = Number(body.amount);
    const vehicleId = typeof body.vehicle_id === 'string' && body.vehicle_id.trim() ? body.vehicle_id.trim() : null;
    const driverId = typeof body.driver_id === 'string' && body.driver_id.trim() ? body.driver_id.trim() : null;
    const accountId = typeof body.account_id === 'string' && body.account_id.trim() ? body.account_id.trim() : null;
    const paymentMethod =
      typeof body.payment_method === 'string' && body.payment_method.trim()
        ? body.payment_method.trim()
        : null;
    const referenceNo =
      typeof body.reference_no === 'string' && body.reference_no.trim()
        ? body.reference_no.trim()
        : null;
    const billRef =
      typeof body.bill_ref === 'string' && body.bill_ref.trim() ? body.bill_ref.trim() : null;
    const rawNotes = typeof body.notes === 'string' ? body.notes.trim() : '';
    const entrySource = body.entry_source === 'ai_scan' ? 'ai_scan' : 'manual';
    const status =
      kind === 'expense' && body.status === 'pending' ? 'pending' : 'posted';
    {
      const lockAdmin = createAdminClient();
      if (await isMonthLocked(lockAdmin, txnDate)) {
        return NextResponse.json({ error: lockedMessage(txnDate) }, { status: 423 });
      }
    }
    const notes =
      entrySource === 'ai_scan'
        ? rawNotes
          ? `${rawNotes} [AI Scan]`
          : '[AI Scan]'
        : rawNotes || null;

    if (!kind) {
      return NextResponse.json({ error: 'kind must be income or expense' }, { status: 400 });
    }
    if (!categoryId) {
      return NextResponse.json({ error: 'category_id is required' }, { status: 400 });
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      return NextResponse.json({ error: 'amount must be greater than 0' }, { status: 400 });
    }

    const admin = createAdminClient();
    const { data, error } = await admin
      .from('account_transactions')
      .insert({
        txn_date: txnDate,
        kind,
        category_id: categoryId,
        amount: parseFloat(amount.toFixed(2)),
        from_account_id: kind === 'expense' ? accountId : null,
        to_account_id: kind === 'income' ? accountId : null,
        vehicle_id: vehicleId,
        driver_id: driverId,
        payment_method: paymentMethod,
        reference_no: referenceNo,
        bill_ref: billRef,
        status,
        source_table: null,
        source_id: null,
        notes,
        created_by: gate.admin.userId,
      })
      .select()
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    return NextResponse.json({ transaction: data });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to add transaction' },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  const gate = await requireAdminSession();
  if (!gate.ok) {
    return NextResponse.json({ error: gate.error }, { status: gate.status });
  }

  try {
    const body = await req.json();
    const id = typeof body.id === 'string' ? body.id.trim() : '';
    const action = typeof body.action === 'string' ? body.action.trim().toLowerCase() : 'edit';

    if (!id) {
      return NextResponse.json({ error: 'id is required' }, { status: 400 });
    }

    const admin = createAdminClient();
    const { data: existing, error: fetchErr } = await admin
      .from('account_transactions')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (fetchErr || !existing) {
      return NextResponse.json({ error: 'Transaction not found' }, { status: 404 });
    }

    if (action !== 'mark_paid' && (await isMonthLocked(admin, existing.txn_date))) {
      return NextResponse.json({ error: lockedMessage(existing.txn_date) }, { status: 423 });
    }
    if (
      typeof body.txn_date === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(body.txn_date.trim()) &&
      (await isMonthLocked(admin, body.txn_date.trim()))
    ) {
      return NextResponse.json({ error: lockedMessage(body.txn_date.trim()) }, { status: 423 });
    }

    if (action === 'mark_paid') {
      if (existing.status !== 'pending') {
        return NextResponse.json(
          { error: 'Only pending bills can be marked as paid.' },
          { status: 400 }
        );
      }
      const paidTxnDate =
        typeof body.txn_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.txn_date.trim())
          ? body.txn_date.trim()
          : getTodayDateIST();
      if (await isMonthLocked(admin, paidTxnDate)) {
        return NextResponse.json({ error: lockedMessage(paidTxnDate) }, { status: 423 });
      }
      const { data: updated, error: updErr } = await admin
        .from('account_transactions')
        .update({
          status: 'posted',
          from_account_id:
            body.from_account_id !== undefined
              ? body.from_account_id || null
              : existing.from_account_id,
          payment_method:
            body.payment_method !== undefined
              ? body.payment_method || null
              : existing.payment_method,
          txn_date: paidTxnDate,
          updated_at: new Date().toISOString(),
        })
        .eq('id', id)
        .select()
        .single();
      if (updErr) return NextResponse.json({ error: updErr.message }, { status: 400 });
      return NextResponse.json({ transaction: updated });
    }

    if (action === 'void') {
      const reason = typeof body.void_reason === 'string' ? body.void_reason.trim() : '';
      if (!reason || reason.length < 2) {
        return NextResponse.json(
          { error: 'Please provide a reason to void this transaction.' },
          { status: 400 }
        );
      }
      if (existing.source_table && existing.source_id) {
        return NextResponse.json(
          {
            error:
              'Auto-posted entries cannot be voided manually here — delete or edit at the source entry.',
          },
          { status: 400 }
        );
      }
      const { data: updated, error: updErr } = await admin
        .from('account_transactions')
        .update({
          status: 'void',
          void_reason: reason,
          updated_at: new Date().toISOString(),
        })
        .eq('id', id)
        .select()
        .single();
      if (updErr) return NextResponse.json({ error: updErr.message }, { status: 400 });
      return NextResponse.json({ transaction: updated });
    }

    // Standard edit: forbidden for auto-posted transactions
    if (existing.source_table && existing.source_id) {
      return NextResponse.json(
        {
          error: 'Auto-posted transactions can only be edited at their source.',
        },
        { status: 400 }
      );
    }

    const txnDate =
      typeof body.txn_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.txn_date.trim())
        ? body.txn_date.trim()
        : existing.txn_date;
    const categoryId =
      typeof body.category_id === 'string' && body.category_id.trim()
        ? body.category_id.trim()
        : existing.category_id;
    const amount = body.amount !== undefined ? Number(body.amount) : Number(existing.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      return NextResponse.json({ error: 'amount must be > 0' }, { status: 400 });
    }

    const accountUpdate =
      body.account_id !== undefined
        ? existing.kind === 'income'
          ? { to_account_id: body.account_id || null }
          : existing.kind === 'expense'
          ? { from_account_id: body.account_id || null }
          : {}
        : {};

    const { data: updated, error: updErr } = await admin
      .from('account_transactions')
      .update({
        txn_date: txnDate,
        category_id: categoryId,
        amount: parseFloat(amount.toFixed(2)),
        ...accountUpdate,
        vehicle_id:
          body.vehicle_id !== undefined ? body.vehicle_id || null : existing.vehicle_id,
        driver_id:
          body.driver_id !== undefined ? body.driver_id || null : existing.driver_id,
        payment_method:
          body.payment_method !== undefined
            ? body.payment_method || null
            : existing.payment_method,
        reference_no:
          body.reference_no !== undefined ? body.reference_no || null : existing.reference_no,
        bill_ref: body.bill_ref !== undefined ? body.bill_ref || null : existing.bill_ref,
        status:
          existing.kind === 'expense' && (body.status === 'pending' || body.status === 'posted')
            ? body.status
            : existing.status,
        notes: body.notes !== undefined ? body.notes || null : existing.notes,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .select()
      .single();

    if (updErr) return NextResponse.json({ error: updErr.message }, { status: 400 });
    return NextResponse.json({ transaction: updated });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to update transaction' },
      { status: 500 }
    );
  }
}
