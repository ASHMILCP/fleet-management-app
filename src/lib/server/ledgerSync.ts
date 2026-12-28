import { createAdminClient } from '@/lib/supabase/admin';
import { getDateISTFromTimestamp } from '@/lib/timezone';
import { rentalDays, VehicleRental } from '@/lib/rentals/types';

export type LedgerSourceTable =
  | 'fuel_expenses'
  | 'uber_earnings'
  | 'uber_earnings_cash'
  | 'navy_duty_day'
  | 'vehicle_service_logs'
  | 'driver_expenses'
  | 'vehicle_rentals';

async function getCategoryId(name: string, kind: 'income' | 'expense'): Promise<string | null> {
  const admin = createAdminClient();
  const { data } = await admin
    .from('account_categories')
    .select('id')
    .eq('name', name)
    .eq('kind', kind)
    .limit(1)
    .maybeSingle();
  return data?.id || null;
}

export async function resolveMoneyAccountId(
  type: 'cash' | 'bank' | 'upi' | 'uber_wallet' | 'navy_receivable' | 'driver_cash',
  driverId?: string | null
): Promise<string | null> {
  const admin = createAdminClient();
  try {
    if (type === 'driver_cash' && driverId) {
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
    }

    const { data: sysAcc } = await admin
      .from('money_accounts')
      .select('id')
      .eq('type', type)
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle();
    return sysAcc?.id || null;
  } catch {
    return null;
  }
}

export async function voidLedgerBySource(params: {
  sourceTable: LedgerSourceTable;
  sourceId: string;
  reason: string;
}) {
  const admin = createAdminClient();
  const { error } = await admin
    .from('account_transactions')
    .update({
      status: 'void',
      void_reason: params.reason,
      updated_at: new Date().toISOString(),
    })
    .eq('source_table', params.sourceTable)
    .eq('source_id', params.sourceId)
    .neq('status', 'void');

  if (error && error.code !== '42P01' && error.code !== 'PGRST205') {
    console.warn('voidLedgerBySource warning:', error.message);
  }
}

export async function syncFuelLogToLedger(fuelId: string) {
  const admin = createAdminClient();
  const { data: fuel, error } = await admin
    .from('fuel_expenses')
    .select('*')
    .eq('id', fuelId)
    .maybeSingle();

  if (error) return;
  if (!fuel) {
    await voidLedgerBySource({
      sourceTable: 'fuel_expenses',
      sourceId: fuelId,
      reason: 'Source fuel log deleted',
    });
    return;
  }

  const catName = String(fuel.fuel_type || 'CNG').toUpperCase() === 'PETROL' ? 'Petrol' : 'CNG';
  const [catId, cashAccId] = await Promise.all([
    getCategoryId(catName, 'expense'),
    resolveMoneyAccountId('cash'),
  ]);
  if (!catId) return;

  const txnDate = fuel.expense_date || getDateISTFromTimestamp(fuel.created_at);
  await admin.from('account_transactions').upsert(
    {
      txn_date: txnDate,
      kind: 'expense',
      category_id: catId,
      amount: Number(Number(fuel.amount || 0).toFixed(2)),
      from_account_id: cashAccId,
      vehicle_id: fuel.vehicle_id || null,
      driver_id: fuel.driver_id || null,
      payment_method: 'Cash',
      bill_ref: fuel.bill_number || null,
      status: 'posted',
      void_reason: null,
      source_table: 'fuel_expenses',
      source_id: fuel.id,
      notes: fuel.notes || 'Auto-posted fuel entry',
      created_by: fuel.driver_id || null,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'source_table,source_id' }
  );
}

export async function syncUberEarningToLedger(uberId: string) {
  const admin = createAdminClient();
  const { data: u, error } = await admin
    .from('uber_earnings')
    .select('*')
    .eq('id', uberId)
    .maybeSingle();

  if (error) return;
  if (!u) {
    await Promise.all([
      voidLedgerBySource({
        sourceTable: 'uber_earnings',
        sourceId: uberId,
        reason: 'Source Uber entry deleted',
      }),
      voidLedgerBySource({
        sourceTable: 'uber_earnings_cash',
        sourceId: uberId,
        reason: 'Source Uber entry deleted',
      }),
    ]);
    return;
  }

  const cat = String(u.category || 'UBER_EARNINGS').toUpperCase();
  if (cat === 'CASH_COLLECTED') return;

  const [uberWalletId, driverCashId] = await Promise.all([
    resolveMoneyAccountId('uber_wallet'),
    resolveMoneyAccountId('driver_cash', u.driver_id),
  ]);
  const txnDate = u.earnings_date || getDateISTFromTimestamp(u.created_at);

  if (cat === 'UBER_RENT') {
    const catId = await getCategoryId('Uber Rent/Fee', 'expense');
    if (!catId) return;
    await admin.from('account_transactions').upsert(
      {
        txn_date: txnDate,
        kind: 'expense',
        category_id: catId,
        amount: Number(Number(u.amount || 0).toFixed(2)),
        from_account_id: uberWalletId,
        vehicle_id: u.vehicle_id || null,
        driver_id: u.driver_id || null,
        payment_method: 'Uber Wallet',
        status: 'posted',
        void_reason: null,
        source_table: 'uber_earnings',
        source_id: u.id,
        notes: u.notes || 'Auto-posted Uber rent/fee',
        created_by: u.driver_id || null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'source_table,source_id' }
    );
    return;
  }

  const catId = await getCategoryId('Uber Earnings', 'income');
  if (!catId) return;

  const totalAmt = Number(Math.max(0, Number(u.amount || 0)).toFixed(2));
  const cashAmt = Number(Math.max(0, Number(u.cash_collected || 0)).toFixed(2));
  const walletAmt = Number(Math.max(0, totalAmt - cashAmt).toFixed(2));

  // 1. Cash collected from riders -> driver's cash account
  if (cashAmt > 0) {
    await admin.from('account_transactions').upsert(
      {
        txn_date: txnDate,
        kind: 'income',
        category_id: catId,
        amount: cashAmt,
        to_account_id: driverCashId,
        vehicle_id: u.vehicle_id || null,
        driver_id: u.driver_id || null,
        payment_method: 'Cash from Riders',
        status: 'posted',
        void_reason: null,
        source_table: 'uber_earnings_cash',
        source_id: u.id,
        notes: `Uber rider cash collected (${u.notes || 'Shift Logout'})`,
        created_by: u.driver_id || null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'source_table,source_id' }
    );
  } else {
    await voidLedgerBySource({
      sourceTable: 'uber_earnings_cash',
      sourceId: u.id,
      reason: 'Cash collected reduced to zero',
    });
  }

  // 2. Remainder -> Uber wallet
  if (walletAmt > 0 || cashAmt === 0) {
    await admin.from('account_transactions').upsert(
      {
        txn_date: txnDate,
        kind: 'income',
        category_id: catId,
        amount: walletAmt,
        to_account_id: uberWalletId,
        vehicle_id: u.vehicle_id || null,
        driver_id: u.driver_id || null,
        payment_method: 'Uber Wallet',
        status: 'posted',
        void_reason: null,
        source_table: 'uber_earnings',
        source_id: u.id,
        notes: u.notes || 'Auto-posted Uber wallet share',
        created_by: u.driver_id || null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'source_table,source_id' }
    );
  } else {
    await voidLedgerBySource({
      sourceTable: 'uber_earnings',
      sourceId: u.id,
      reason: 'Full earnings collected in rider cash',
    });
  }
}

export async function syncNavyDayToLedger(driverId: string, dayIST: string) {
  const admin = createAdminClient();
  const sourceId = `${driverId}_${dayIST}`;

  const { data: sessions, error } = await admin
    .from('duty_sessions')
    .select('id, driver_id, vehicle_id, duty_type, start_time, total_working_minutes')
    .eq('driver_id', driverId);

  if (error) return;

  const matching = (sessions || []).filter((s: any) => {
    if (!s.start_time || (s.duty_type || 'NAVY') !== 'NAVY') return false;
    return getDateISTFromTimestamp(s.start_time) === dayIST;
  });

  if (matching.length === 0) {
    await voidLedgerBySource({
      sourceTable: 'navy_duty_day',
      sourceId,
      reason: 'Navy duty session(s) removed for this date',
    });
    return;
  }

  const totalMins = matching.reduce((sum: number, s: any) => sum + Number(s.total_working_minutes || 0), 0);
  const rev = Number((1800 + (Math.max(0, totalMins - 600) / 60) * 200).toFixed(2));
  const vehicleId = matching.find((s: any) => s.vehicle_id)?.vehicle_id || null;
  const [catId, navyAccId] = await Promise.all([
    getCategoryId('Navy Duty', 'income'),
    resolveMoneyAccountId('navy_receivable'),
  ]);
  if (!catId) return;

  await admin.from('account_transactions').upsert(
    {
      txn_date: dayIST,
      kind: 'income',
      category_id: catId,
      amount: rev,
      to_account_id: navyAccId,
      vehicle_id: vehicleId,
      driver_id: driverId,
      payment_method: 'Navy Contract',
      status: 'posted',
      void_reason: null,
      source_table: 'navy_duty_day',
      source_id: sourceId,
      notes: `Auto-posted Navy contract day (${matching.length} shift, ${totalMins} min)`,
      created_by: driverId,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'source_table,source_id' }
  );
}

export async function syncServiceLogToLedger(serviceId: string) {
  const admin = createAdminClient();
  const { data: s, error } = await admin
    .from('vehicle_service_logs')
    .select('*')
    .eq('id', serviceId)
    .maybeSingle();

  if (error) return;
  if (!s) {
    await voidLedgerBySource({
      sourceTable: 'vehicle_service_logs',
      sourceId: serviceId,
      reason: 'Source service log deleted',
    });
    return;
  }

  const st = String(s.service_type || '').toUpperCase();
  const catName = st.includes('TYRE')
    ? 'Tyres'
    : st.includes('BATTERY')
    ? 'Battery'
    : st.includes('REPAIR')
    ? 'Repairs'
    : 'Service';
  const [catId, cashAccId] = await Promise.all([
    getCategoryId(catName, 'expense'),
    resolveMoneyAccountId('cash'),
  ]);
  if (!catId) return;

  const txnDate = s.service_date || getDateISTFromTimestamp(s.created_at);
  await admin.from('account_transactions').upsert(
    {
      txn_date: txnDate,
      kind: 'expense',
      category_id: catId,
      amount: Number(Number(s.bill_amount || 0).toFixed(2)),
      from_account_id: cashAccId,
      vehicle_id: s.vehicle_id || null,
      driver_id: s.driver_id || null,
      payment_method: 'Cash',
      bill_ref: s.bill_number || null,
      status: 'posted',
      void_reason: null,
      source_table: 'vehicle_service_logs',
      source_id: s.id,
      notes: s.workshop_name || 'Vehicle service log',
      created_by: s.driver_id || null,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'source_table,source_id' }
  );
}

export async function syncDriverExpenseToLedger(expenseId: string) {
  const admin = createAdminClient();
  const { data: exp, error } = await admin
    .from('driver_expenses')
    .select('*')
    .eq('id', expenseId)
    .maybeSingle();

  if (error) return;
  if (!exp) {
    await voidLedgerBySource({
      sourceTable: 'driver_expenses',
      sourceId: expenseId,
      reason: 'Source driver expense deleted',
    });
    return;
  }

  if (String(exp.status || '').toUpperCase() !== 'APPROVED') {
    await voidLedgerBySource({
      sourceTable: 'driver_expenses',
      sourceId: expenseId,
      reason: `Driver expense status: ${exp.status}`,
    });
    return;
  }

  const typeMap: Record<string, string> = {
    TOLL: 'Toll/FASTag',
    PARKING: 'Parking',
    CAR_WASH: 'Car Wash',
    SMALL_REPAIR: 'Repairs',
  };
  const catName = typeMap[String(exp.expense_type || '').toUpperCase()] || 'Driver Reimbursement';
  const [catId, cashAccId] = await Promise.all([
    getCategoryId(catName, 'expense'),
    resolveMoneyAccountId('cash'),
  ]);
  if (!catId) return;

  const txnDate = exp.expense_date || getDateISTFromTimestamp(exp.created_at);
  await admin.from('account_transactions').upsert(
    {
      txn_date: txnDate,
      kind: 'expense',
      category_id: catId,
      amount: Number(Number(exp.amount || 0).toFixed(2)),
      from_account_id: cashAccId,
      vehicle_id: exp.vehicle_id || null,
      driver_id: exp.driver_id || null,
      payment_method: 'Reimbursement',
      bill_ref: exp.bill_number || null,
      status: 'posted',
      void_reason: null,
      source_table: 'driver_expenses',
      source_id: exp.id,
      notes: exp.note || 'Approved driver expense',
      created_by: exp.driver_id || null,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'source_table,source_id' }
  );
}


/**
 * Rentals -> company income in the ledger.
 *   NIGHT   : one row (source_id = rental id), category "Vehicle Rent"
 *   DAILY   : one row per rented day (source_id = rental id + "_" + date), category "Vehicle Rent"
 *   PACKAGE : one row per package day (total split evenly), category "Package Trip"
 * Money goes to Cash / UPI / Bank by how it was paid. Void or deleted rentals, and days that
 * are no longer covered (e.g. a daily rent returned earlier), are voided.
 */
export async function syncRentalToLedger(rentalId: string) {
  const admin = createAdminClient();
  const { data: r, error } = await admin.from('vehicle_rentals').select('*').eq('id', rentalId).maybeSingle();
  if (error) return;

  // All ledger rows this rental has (single-row NIGHT form and per-day form)
  const { data: existingRows } = await admin
    .from('account_transactions')
    .select('id, source_id, status')
    .eq('source_table', 'vehicle_rentals')
    .like('source_id', `${rentalId}%`);
  const existing = new Map<string, { id: string; status: string }>(
    ((existingRows || []) as any[]).map((x) => [x.source_id, { id: x.id, status: x.status }])
  );

  const voidAll = async (reason: string) => {
    for (const [, row] of existing) {
      if (row.status !== 'void') {
        await admin
          .from('account_transactions')
          .update({ status: 'void', void_reason: reason, updated_at: new Date().toISOString() })
          .eq('id', row.id);
      }
    }
  };

  if (!r || r.status !== 'approved') {
    await voidAll(!r ? 'Rental deleted' : `Rental status: ${r.status}`);
    return;
  }

  const type = (r.rental_type || 'NIGHT') as 'NIGHT' | 'PACKAGE' | 'DAILY';
  const catName = type === 'PACKAGE' ? 'Package Trip' : 'Vehicle Rent';
  let catId = await getCategoryId(catName, 'income');
  if (!catId) {
    const { data: created } = await admin
      .from('account_categories')
      .insert({ name: catName, kind: 'income', group: 'Vehicle Rental', is_system: true })
      .select('id')
      .single();
    catId = created?.id || null;
  }
  if (!catId) return;

  const method = String(r.payment_method || 'cash').toLowerCase();
  const accType = method === 'upi' ? 'upi' : method === 'bank' ? 'bank' : 'cash';
  const toAccId = (await resolveMoneyAccountId(accType)) || (await resolveMoneyAccountId('cash'));
  const who = [r.renter_name, r.renter_phone].filter(Boolean).join(', ');
  const label = type === 'PACKAGE' ? 'Package trip' : type === 'DAILY' ? 'Daily rent' : 'Night rent';

  const days = rentalDays(r as VehicleRental, getDateISTFromTimestamp(new Date().toISOString()));
  const wanted = new Map<string, { date: string; amount: number }>();
  if (type === 'NIGHT') {
    wanted.set(r.id, { date: r.rental_date, amount: Number(r.amount || 0) });
  } else {
    for (const d of days) wanted.set(`${r.id}_${d.date}`, d);
  }

  for (const [sourceId, d] of wanted) {
    const row = {
      txn_date: d.date,
      kind: 'income',
      category_id: catId,
      amount: Number(d.amount.toFixed(2)),
      to_account_id: toAccId,
      vehicle_id: r.vehicle_id || null,
      driver_id: type === 'PACKAGE' ? r.driver_id || null : null,
      payment_method: accType === 'upi' ? 'UPI' : accType === 'bank' ? 'Bank' : 'Cash',
      status: 'posted',
      void_reason: null,
      source_table: 'vehicle_rentals',
      source_id: sourceId,
      notes: `${label}${who ? ` – ${who}` : ''}${type !== 'NIGHT' ? ` · ${d.date}` : ''}${r.km ? ` · ${r.km} km` : ''}${r.notes ? ` · ${r.notes}` : ''}`,
      updated_at: new Date().toISOString(),
    };
    // The (source_table, source_id) unique index is partial, which PostgREST upsert can't target,
    // so update the existing ledger row if there is one, else insert.
    const ex = existing.get(sourceId);
    const res = ex
      ? await admin.from('account_transactions').update(row).eq('id', ex.id)
      : await admin.from('account_transactions').insert(row);
    if (res.error) console.warn('syncRentalToLedger:', res.error.message);
  }

  // Days no longer covered (type changed, dates shortened, car returned early) -> void
  for (const [sourceId, row] of existing) {
    if (!wanted.has(sourceId) && row.status !== 'void') {
      await admin
        .from('account_transactions')
        .update({ status: 'void', void_reason: 'Rental day no longer covered', updated_at: new Date().toISOString() })
        .eq('id', row.id);
    }
  }
}
