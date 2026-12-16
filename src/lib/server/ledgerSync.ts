import { createAdminClient } from '@/lib/supabase/admin';
import { getDateISTFromTimestamp } from '@/lib/timezone';

export type LedgerSourceTable =
  | 'fuel_expenses'
  | 'uber_earnings'
  | 'navy_duty_day'
  | 'vehicle_service_logs'
  | 'driver_expenses';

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
  const catId = await getCategoryId(catName, 'expense');
  if (!catId) return;

  const txnDate = fuel.expense_date || getDateISTFromTimestamp(fuel.created_at);
  await admin.from('account_transactions').upsert(
    {
      txn_date: txnDate,
      kind: 'expense',
      category_id: catId,
      amount: Number(Number(fuel.amount || 0).toFixed(2)),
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
    await voidLedgerBySource({
      sourceTable: 'uber_earnings',
      sourceId: uberId,
      reason: 'Source Uber entry deleted',
    });
    return;
  }

  const cat = String(u.category || 'UBER_EARNINGS').toUpperCase();
  if (cat === 'CASH_COLLECTED') return;

  const isRent = cat === 'UBER_RENT';
  const kind: 'income' | 'expense' = isRent ? 'expense' : 'income';
  const catId = await getCategoryId(isRent ? 'Uber Rent/Fee' : 'Uber Earnings', kind);
  if (!catId) return;

  const txnDate = u.earnings_date || getDateISTFromTimestamp(u.created_at);
  await admin.from('account_transactions').upsert(
    {
      txn_date: txnDate,
      kind,
      category_id: catId,
      amount: Number(Number(u.amount || 0).toFixed(2)),
      vehicle_id: u.vehicle_id || null,
      driver_id: u.driver_id || null,
      payment_method: isRent ? 'Online' : 'Uber Wallet',
      status: 'posted',
      void_reason: null,
      source_table: 'uber_earnings',
      source_id: u.id,
      notes: u.notes || 'Auto-posted Uber entry',
      created_by: u.driver_id || null,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'source_table,source_id' }
  );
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
  const catId = await getCategoryId('Navy Duty', 'income');
  if (!catId) return;

  await admin.from('account_transactions').upsert(
    {
      txn_date: dayIST,
      kind: 'income',
      category_id: catId,
      amount: rev,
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
  const catId = await getCategoryId(catName, 'expense');
  if (!catId) return;

  const txnDate = s.service_date || getDateISTFromTimestamp(s.created_at);
  await admin.from('account_transactions').upsert(
    {
      txn_date: txnDate,
      kind: 'expense',
      category_id: catId,
      amount: Number(Number(s.bill_amount || 0).toFixed(2)),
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
  const catId = await getCategoryId(catName, 'expense');
  if (!catId) return;

  const txnDate = exp.expense_date || getDateISTFromTimestamp(exp.created_at);
  await admin.from('account_transactions').upsert(
    {
      txn_date: txnDate,
      kind: 'expense',
      category_id: catId,
      amount: Number(Number(exp.amount || 0).toFixed(2)),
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
