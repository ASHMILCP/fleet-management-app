import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient, requireAdminSession } from '@/lib/supabase/admin';
import { isMonthLocked, lockedMessage } from '@/lib/server/monthLock';
import { getTodayDateIST } from '@/lib/timezone';

export const runtime = 'nodejs';

function round2(n: number): number {
  return parseFloat(Number(n || 0).toFixed(2));
}

function computeAccountBalances(
  accounts: any[],
  txns: any[]
): Map<string, { balance: number; inflow: number; outflow: number }> {
  const map = new Map<string, { balance: number; inflow: number; outflow: number }>();
  for (const a of accounts) {
    map.set(a.id, { balance: round2(Number(a.opening_balance || 0)), inflow: 0, outflow: 0 });
  }
  for (const t of txns) {
    if (t.status !== 'posted') continue;
    const amt = Number(t.amount || 0);
    if (t.to_account_id && map.has(t.to_account_id)) {
      const cur = map.get(t.to_account_id)!;
      cur.inflow = round2(cur.inflow + amt);
      cur.balance = round2(cur.balance + amt);
    }
    if (t.from_account_id && map.has(t.from_account_id)) {
      const cur = map.get(t.from_account_id)!;
      cur.outflow = round2(cur.outflow + amt);
      cur.balance = round2(cur.balance - amt);
    }
  }
  return map;
}

export async function GET(req: NextRequest) {
  const gate = await requireAdminSession();
  if (!gate.ok) {
    return NextResponse.json({ error: gate.error }, { status: gate.status });
  }

  try {
    const { searchParams } = new URL(req.url);
    const accountId = (searchParams.get('accountId') || '').trim();

    const admin = createAdminClient();
    const [accRes, txnRes, catRes, profRes, recRes] = await Promise.all([
      admin.from('money_accounts').select('*').eq('is_active', true).order('type').order('name'),
      admin
        .from('account_transactions')
        .select('*')
        .order('txn_date', { ascending: true })
        .order('created_at', { ascending: true }),
      admin.from('account_categories').select('id, name, kind'),
      admin.from('profiles').select('id, full_name:name, username'),
      admin
        .from('money_account_reconciliations')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(30),
    ]);

    if (accRes.error && (accRes.error.code === '42P01' || accRes.error.code === 'PGRST205')) {
      return NextResponse.json({
        tableMissing: true,
        accounts: [],
        transactions: [],
        reconciliations: [],
      });
    }

    const accounts = Array.isArray(accRes.data) ? accRes.data : [];
    const allTxns = Array.isArray(txnRes.data) ? txnRes.data : [];
    const catMap = new Map((catRes.data || []).map((c: any) => [c.id, c]));
    const accMap = new Map(accounts.map((a: any) => [a.id, a]));
    const profMap = new Map((profRes.data || []).map((p: any) => [p.id, p]));

    const balMap = computeAccountBalances(accounts, allTxns);
    const enrichedAccounts = accounts.map((a: any) => {
      const stats = balMap.get(a.id) || { balance: 0, inflow: 0, outflow: 0 };
      return {
        ...a,
        opening_balance: round2(Number(a.opening_balance || 0)),
        running_balance: stats.balance,
        total_inflow: stats.inflow,
        total_outflow: stats.outflow,
      };
    });

    const selectedAccount =
      (accountId && accounts.find((a: any) => a.id === accountId)) || accounts[0] || null;

    let running = selectedAccount ? round2(Number(selectedAccount.opening_balance || 0)) : 0;
    const registerRows: any[] = [];
    if (selectedAccount) {
      for (const t of allTxns) {
        if (t.from_account_id !== selectedAccount.id && t.to_account_id !== selectedAccount.id) {
          continue;
        }
        const amt = Number(t.amount || 0);
        const isInflow = t.to_account_id === selectedAccount.id;
        const delta = t.status === 'posted' ? (isInflow ? amt : -amt) : 0;
        running = round2(running + delta);

        const cat = t.category_id ? catMap.get(t.category_id) : null;
        const drv = t.driver_id ? profMap.get(t.driver_id) : null;
        const counterpartAccId = isInflow ? t.from_account_id : t.to_account_id;
        const counterpartAcc = counterpartAccId ? accMap.get(counterpartAccId) : null;

        registerRows.push({
          ...t,
          amount: amt,
          direction: isInflow ? 'IN' : 'OUT',
          running_balance: running,
          category_name: cat?.name || (t.kind === 'transfer' ? 'Transfer' : 'Adjustment'),
          counterpart_account_name: counterpartAcc?.name || null,
          driver_name: drv?.full_name || null,
        });
      }
    }

    const reconciliations = (!recRes.error && Array.isArray(recRes.data) ? recRes.data : []).map(
      (r: any) => ({
        ...r,
        account_name: accMap.get(r.account_id)?.name || 'Account',
      })
    );

    return NextResponse.json({
      tableMissing: false,
      accounts: enrichedAccounts,
      selected_account_id: selectedAccount?.id || null,
      transactions: registerRows.reverse(), // newest first cleanly with exact cumulative balance preserved!
      reconciliations,
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to load cashbook' },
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
    const action = typeof body.action === 'string' ? body.action.trim().toLowerCase() : '';
    const admin = createAdminClient();

    if (action === 'transfer') {
      const fromAccountId = typeof body.from_account_id === 'string' ? body.from_account_id.trim() : '';
      const toAccountId = typeof body.to_account_id === 'string' ? body.to_account_id.trim() : '';
      const amount = round2(Number(body.amount));
      const txnDate =
        typeof body.txn_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.txn_date.trim())
          ? body.txn_date.trim()
          : getTodayDateIST();
      const paymentMethod =
        typeof body.payment_method === 'string' && body.payment_method.trim()
          ? body.payment_method.trim()
          : 'Transfer';
      const referenceNo =
        typeof body.reference_no === 'string' && body.reference_no.trim()
          ? body.reference_no.trim()
          : null;
      const notes =
        typeof body.notes === 'string' && body.notes.trim() ? body.notes.trim() : 'Account transfer';

      if (!fromAccountId || !toAccountId) {
        return NextResponse.json(
          { error: 'Both From Account and To Account are required' },
          { status: 400 }
        );
      }
      if (fromAccountId === toAccountId) {
        return NextResponse.json(
          { error: 'From Account and To Account must be different' },
          { status: 400 }
        );
      }
      if (!Number.isFinite(amount) || amount <= 0) {
        return NextResponse.json({ error: 'Amount must be greater than ₹0' }, { status: 400 });
      }
      if (await isMonthLocked(admin, txnDate)) {
        return NextResponse.json({ error: lockedMessage(txnDate) }, { status: 423 });
      }

      const { data: involvedAccs } = await admin
        .from('money_accounts')
        .select('id, driver_id, type')
        .in('id', [fromAccountId, toAccountId]);
      const linkedDriverId =
        (involvedAccs || []).find((a: any) => a.type === 'driver_cash' && a.driver_id)?.driver_id ||
        null;

      const { data: created, error: insErr } = await admin
        .from('account_transactions')
        .insert({
          txn_date: txnDate,
          kind: 'transfer',
          category_id: null,
          amount,
          from_account_id: fromAccountId,
          to_account_id: toAccountId,
          driver_id: linkedDriverId,
          payment_method: paymentMethod,
          reference_no: referenceNo,
          bill_ref: referenceNo,
          status: 'posted',
          source_table: 'cashbook_transfer',
          source_id: null,
          notes,
          created_by: gate.admin.userId,
        })
        .select()
        .single();

      if (insErr) {
        return NextResponse.json({ error: insErr.message }, { status: 400 });
      }
      return NextResponse.json({ transaction: created });
    }

    if (action === 'reconcile') {
      const accountId = typeof body.account_id === 'string' ? body.account_id.trim() : '';
      const realBalance = round2(Number(body.real_balance));
      const reconcileDate =
        typeof body.reconcile_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.reconcile_date.trim())
          ? body.reconcile_date.trim()
          : getTodayDateIST();
      const notes = typeof body.notes === 'string' ? body.notes.trim() || null : null;
      const postAdjustment = Boolean(body.post_adjustment);

      if (!accountId || !Number.isFinite(realBalance)) {
        return NextResponse.json(
          { error: 'account_id and numeric real_balance are required' },
          { status: 400 }
        );
      }
      if (postAdjustment && (await isMonthLocked(admin, reconcileDate))) {
        return NextResponse.json({ error: lockedMessage(reconcileDate) }, { status: 423 });
      }

      const [{ data: acc }, { data: txns }] = await Promise.all([
        admin.from('money_accounts').select('*').eq('id', accountId).single(),
        admin
          .from('account_transactions')
          .select('id, amount, status, from_account_id, to_account_id')
          .or(`from_account_id.eq.${accountId},to_account_id.eq.${accountId}`),
      ]);

      if (!acc) {
        return NextResponse.json({ error: 'Account not found' }, { status: 404 });
      }

      const balMap = computeAccountBalances([acc], txns || []);
      const systemBalance = balMap.get(accountId)?.balance ?? 0;
      const difference = round2(realBalance - systemBalance);

      const { data: rec, error: recErr } = await admin
        .from('money_account_reconciliations')
        .insert({
          account_id: accountId,
          reconcile_date: reconcileDate,
          system_balance: systemBalance,
          real_balance: realBalance,
          difference,
          notes,
          reconciled_by: gate.admin.userId,
        })
        .select()
        .single();

      if (recErr) {
        return NextResponse.json({ error: recErr.message }, { status: 400 });
      }

      if (postAdjustment && Math.abs(difference) >= 0.01) {
        const isSurplus = difference > 0;
        const { data: cat } = await admin
          .from('account_categories')
          .select('id')
          .eq('name', isSurplus ? 'Other Income' : 'Other')
          .eq('kind', isSurplus ? 'income' : 'expense')
          .limit(1)
          .maybeSingle();

        await admin.from('account_transactions').insert({
          txn_date: reconcileDate,
          kind: isSurplus ? 'income' : 'expense',
          category_id: cat?.id || null,
          amount: Math.abs(difference),
          to_account_id: isSurplus ? accountId : null,
          from_account_id: isSurplus ? null : accountId,
          payment_method: 'Reconciliation',
          status: 'posted',
          notes: `Reconciliation adjustment (${notes || `Real ${realBalance} vs System ${systemBalance}`})`,
          created_by: gate.admin.userId,
        });
      }

      return NextResponse.json({ reconciliation: rec, system_balance: systemBalance, difference });
    }

    return NextResponse.json({ error: 'Unknown cashbook action' }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Cashbook operation failed' },
      { status: 500 }
    );
  }
}
