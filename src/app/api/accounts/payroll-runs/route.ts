import { NextRequest, NextResponse } from 'next/server';
import { isMonthLocked, lockedMessage } from '@/lib/server/monthLock';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient, requireAdminSession } from '@/lib/supabase/admin';
import { fetchAndComputeDriverMonthlyPay } from '@/lib/server/payEngine';
import { getTodayDateIST } from '@/lib/timezone';

export const runtime = 'nodejs';

function round2(n: number): number {
  return parseFloat(Number(n || 0).toFixed(2));
}

async function computeUnsettledDriverCash(
  admin: ReturnType<typeof createAdminClient>,
  driverId: string,
  month?: string
): Promise<number> {
  if (!driverId) return 0;
  let suggestedMonthCash = 0;
  if (month && /^\d{4}-\d{2}$/.test(month)) {
    const [yStr, mStr] = month.split('-');
    const daysInMonth = new Date(Date.UTC(Number(yStr), Number(mStr), 0)).getUTCDate();
    const { data: cashRes } = await admin
      .from('uber_earnings')
      .select('cash_collected, category')
      .eq('driver_id', driverId)
      .gte('earnings_date', `${month}-01`)
      .lte('earnings_date', `${month}-${String(daysInMonth).padStart(2, '0')}`);

    suggestedMonthCash = round2(
      (cashRes || [])
        .filter((r: any) => (r.category || 'UBER_EARNINGS') === 'UBER_EARNINGS')
        .reduce((s: number, r: any) => s + Number(r.cash_collected || 0), 0)
    );
  }

  const { data: driverCashAcc } = await admin
    .from('money_accounts')
    .select('id, opening_balance')
    .eq('type', 'driver_cash')
    .eq('driver_id', driverId)
    .limit(1)
    .maybeSingle();

  if (!driverCashAcc?.id) return suggestedMonthCash;

  const { data: cashTxns } = await admin
    .from('account_transactions')
    .select('amount, status, source_table, from_account_id, to_account_id')
    .eq('status', 'posted')
    .or(`from_account_id.eq.${driverCashAcc.id},to_account_id.eq.${driverCashAcc.id}`);

  const nonAdvanceTxns = (cashTxns || []).filter((ct: any) => ct.source_table !== 'driver_advances');
  if (nonAdvanceTxns.length === 0) return suggestedMonthCash;

  let ledgerCashBal = round2(Number(driverCashAcc.opening_balance || 0));
  for (const ct of nonAdvanceTxns) {
    if (ct.to_account_id === driverCashAcc.id) {
      ledgerCashBal = round2(ledgerCashBal + Number(ct.amount || 0));
    }
    if (ct.from_account_id === driverCashAcc.id) {
      ledgerCashBal = round2(ledgerCashBal - Number(ct.amount || 0));
    }
  }
  return Math.max(0, ledgerCashBal);
}

async function recomputeRunTotals(
  admin: ReturnType<typeof createAdminClient>,
  runId: string
) {
  const { data: lines } = await admin
    .from('payroll_lines')
    .select('*')
    .eq('payroll_run_id', runId)
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true });

  let salary = 0;
  let incentives = 0;
  let bonus = 0;
  let reimbursements = 0;
  let deductions = 0;

  for (const line of lines || []) {
    const amt = Number(line.amount || 0);
    if (line.type === 'earning') {
      if (line.category_key === 'salary') salary += amt;
      else if (line.category_key === 'incentive') incentives += amt;
      else if (line.category_key === 'bonus') bonus += amt;
      else if (line.category_key === 'reimbursement') reimbursements += amt;
      else salary += amt;
    } else if (line.type === 'deduction') {
      deductions += amt;
    }
  }

  const net = Math.max(0, round2(salary + incentives + bonus + reimbursements - deductions));
  const { data: updatedRun } = await admin
    .from('payroll_runs')
    .update({
      salary: round2(salary),
      incentives: round2(incentives),
      bonus: round2(bonus),
      reimbursements: round2(reimbursements),
      deductions: round2(deductions),
      net,
      updated_at: new Date().toISOString(),
    })
    .eq('id', runId)
    .select()
    .single();

  return { run: updatedRun, lines: lines || [] };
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
    const month = (searchParams.get('month') || '').trim();
    const isAdmin = profile.role === 'ADMIN';
    const targetDriverId = isAdmin ? requestedDriverId : user.id;

    if (!isAdmin && requestedDriverId && requestedDriverId !== user.id) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const admin = createAdminClient();
    let query = admin
      .from('payroll_runs')
      .select('*')
      .order('month', { ascending: false });

    if (targetDriverId) query = query.eq('driver_id', targetDriverId);
    if (/^\d{4}-\d{2}$/.test(month)) query = query.eq('month', month);
    if (!isAdmin) query = query.in('status', ['approved', 'paid']);

    const { data: runs, error: runErr } = await query;
    if (runErr) {
      if (runErr.code === '42P01' || runErr.code === 'PGRST205') {
        return NextResponse.json({ tableMissing: true, runs: [] });
      }
      return NextResponse.json({ error: runErr.message }, { status: 400 });
    }

    const runList = Array.isArray(runs) ? runs : [];
    const runIds = runList.map((r: any) => r.id);

    const [linesRes, profRes] = await Promise.all([
      runIds.length > 0
        ? admin
            .from('payroll_lines')
            .select('*')
            .in('payroll_run_id', runIds)
            .order('sort_order', { ascending: true })
            .order('created_at', { ascending: true })
        : Promise.resolve({ data: [] }),
      admin.from('profiles').select('id, full_name:name, username'),
    ]);

    const linesByRun = new Map<string, any[]>();
    for (const l of linesRes.data || []) {
      const arr = linesByRun.get(l.payroll_run_id) || [];
      arr.push(l);
      linesByRun.set(l.payroll_run_id, arr);
    }
    const profMap = new Map((profRes.data || []).map((p: any) => [p.id, p]));

    const enriched = runList.map((r: any) => ({
      ...r,
      salary: Number(r.salary || 0),
      incentives: Number(r.incentives || 0),
      bonus: Number(r.bonus || 0),
      reimbursements: Number(r.reimbursements || 0),
      deductions: Number(r.deductions || 0),
      net: Number(r.net || 0),
      paid_amount: Number(r.paid_amount || 0),
      driver: profMap.get(r.driver_id) || null,
      lines: linesByRun.get(r.id) || [],
    }));

    const unsettledDriverCash = targetDriverId
      ? await computeUnsettledDriverCash(admin, targetDriverId, /^\d{4}-\d{2}$/.test(month) ? month : undefined)
      : 0;

    return NextResponse.json({
      tableMissing: false,
      runs: enriched,
      unsettled_driver_cash: unsettledDriverCash,
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to load payroll runs' },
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
    const driverId = typeof body.driver_id === 'string' ? body.driver_id.trim() : '';
    const month = typeof body.month === 'string' ? body.month.trim() : '';
    const advanceRecoveryInput = Math.max(0, Number(body.advance_recovery || 0));
    const simulateTodayIST =
      typeof body.today_ist_override === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.today_ist_override)
        ? body.today_ist_override
        : undefined;

    if (!driverId || !/^\d{4}-\d{2}$/.test(month)) {
      return NextResponse.json({ error: 'driver_id and valid month (YYYY-MM) are required' }, { status: 400 });
    }

    const admin = createAdminClient();
    if (await isMonthLocked(admin, month)) {
      return NextResponse.json({ error: lockedMessage(month) }, { status: 423 });
    }
    const { data: existing } = await admin
      .from('payroll_runs')
      .select('id, status')
      .eq('driver_id', driverId)
      .eq('month', month)
      .maybeSingle();

    if (existing && (existing.status === 'approved' || existing.status === 'paid')) {
      return NextResponse.json(
        { error: `Payroll for ${month} is already ${existing.status.toUpperCase()} and locked.` },
        { status: 400 }
      );
    }

    // Reuse authoritative server incentive & leave engine
    const summary = await fetchAndComputeDriverMonthlyPay({
      driverId,
      month,
      viewMode: 'admin',
      todayIST: simulateTodayIST,
    });

    const [yearStr, monStr] = month.split('-');
    const daysInMonth = new Date(Date.UTC(Number(yearStr), Number(monStr), 0)).getUTCDate();
    const monthStart = `${month}-01`;
    const monthEnd = `${month}-${String(daysInMonth).padStart(2, '0')}`;

    const [openAdvRes, unsettledDriverCash] = await Promise.all([
      admin
        .from('driver_advances')
        .select('id, amount, recovered_amount, status')
        .eq('driver_id', driverId)
        .in('status', ['open', 'partial']),
      computeUnsettledDriverCash(admin, driverId, month),
    ]);

    const openAdvanceBalance = round2(
      (openAdvRes.data || []).reduce(
        (s: number, a: any) =>
          s + Math.max(0, Number(a.amount || 0) - Number(a.recovered_amount || 0)),
        0
      )
    );

    const includeDriverCash = body.include_driver_cash !== false;
    const uberCashDeduction =
      body.uber_cash_unhanded !== undefined
        ? Math.max(0, round2(Number(body.uber_cash_unhanded || 0)))
        : includeDriverCash
        ? unsettledDriverCash
        : 0;

    const advanceRecovery = Math.min(openAdvanceBalance, round2(advanceRecoveryInput));

    // Upsert draft payroll_runs row
    let runId = existing?.id;
    if (!runId) {
      const { data: created, error: createErr } = await admin
        .from('payroll_runs')
        .insert({
          driver_id: driverId,
          month,
          days_worked: summary.totals.days_worked,
          leave_days: summary.totals.leave_days,
          paid_leave_days: summary.totals.paid_leave_days,
          lop_days: summary.totals.lop_days,
          status: 'draft',
          created_by: gate.admin.userId,
        })
        .select('id')
        .single();
      if (createErr || !created) {
        return NextResponse.json(
          { error: createErr?.message || 'Failed to create payroll run' },
          { status: 400 }
        );
      }
      runId = created.id;
    } else {
      await admin
        .from('payroll_runs')
        .update({
          days_worked: summary.totals.days_worked,
          leave_days: summary.totals.leave_days,
          paid_leave_days: summary.totals.paid_leave_days,
          lop_days: summary.totals.lop_days,
          updated_at: new Date().toISOString(),
        })
        .eq('id', runId);
      await admin.from('payroll_lines').delete().eq('payroll_run_id', runId);
    }

    const linesToInsert: Array<Record<string, any>> = [];
    let sort = 1;

    // 1. Basic Monthly Salary line
    linesToInsert.push({
      payroll_run_id: runId,
      type: 'earning',
      category_key: 'salary',
      label: 'Monthly Basic Salary',
      quantity: 1,
      rate: summary.plan.monthly_salary,
      amount: round2(summary.plan.monthly_salary),
      note: `${summary.totals.days_worked} worked days • ${summary.totals.paid_leave_days} paid leaves`,
      sort_order: sort++,
    });

    // 2. Each day's incentive line
    for (const day of summary.days) {
      if (day.incentive > 0) {
        linesToInsert.push({
          payroll_run_id: runId,
          type: 'earning',
          category_key: 'incentive',
          label: `${day.date} · ${day.day_type === 'NAVY' ? 'Navy Evening' : 'Uber'} Incentive`,
          quantity: 1,
          rate: round2(day.incentive),
          amount: round2(day.incentive),
          note: `Uber earnings ₹${day.uber_earnings.toLocaleString('en-IN')}`,
          sort_order: sort++,
        });
      }
    }

    // 3. Monthly Bonus line (₹1,000 if LOP days = 0)
    if (summary.totals.bonus_amount > 0) {
      linesToInsert.push({
        payroll_run_id: runId,
        type: 'earning',
        category_key: 'bonus',
        label: 'Monthly Attendance Bonus',
        quantity: 1,
        rate: summary.totals.bonus_amount,
        amount: round2(summary.totals.bonus_amount),
        note: 'Zero LOP days in calendar month',
        sort_order: sort++,
      });
    }

    // 4. Approved Reimbursements line
    if (summary.totals.reimbursements > 0) {
      linesToInsert.push({
        payroll_run_id: runId,
        type: 'earning',
        category_key: 'reimbursement',
        label: 'Approved Reimbursements',
        quantity: 1,
        rate: summary.totals.reimbursements,
        amount: round2(summary.totals.reimbursements),
        note: 'Approved driver expenses in month',
        sort_order: sort++,
      });
    }

    // 5. Deductions: LOP (days × lop_per_day)
    if (summary.totals.lop_days > 0) {
      linesToInsert.push({
        payroll_run_id: runId,
        type: 'deduction',
        category_key: 'lop',
        label: `LOP Deduction (${summary.totals.lop_days} day${summary.totals.lop_days > 1 ? 's' : ''})`,
        quantity: summary.totals.lop_days,
        rate: summary.totals.lop_per_day,
        amount: round2(summary.totals.lop_deduction),
        note: 'Absent days without approved leave or approved regularisation',
        sort_order: sort++,
      });
    }

    // 6. Deduction: Advance Recovery (admin editable)
    linesToInsert.push({
      payroll_run_id: runId,
      type: 'deduction',
      category_key: 'advance_recovery',
      label: 'Advance Recovery',
      quantity: 1,
      rate: advanceRecovery,
      amount: advanceRecovery,
      note: `Open advance balance: ₹${openAdvanceBalance.toLocaleString('en-IN')}`,
      sort_order: sort++,
    });

    // 7. Deduction (Optional): Unsettled Driver Cash from Cashbook
    linesToInsert.push({
      payroll_run_id: runId,
      type: 'deduction',
      category_key: 'uber_cash',
      label: 'Unsettled Driver Cash (Optional)',
      quantity: 1,
      rate: uberCashDeduction,
      amount: uberCashDeduction,
      note: `Unsettled balance: ₹${unsettledDriverCash.toLocaleString('en-IN')} (optional — edit to ₹0 to waive/defer)`,
      sort_order: sort++,
    });

    await admin.from('payroll_lines').insert(linesToInsert);
    const result = await recomputeRunTotals(admin, runId);

    return NextResponse.json({
      run: result.run,
      lines: result.lines,
      open_advance_balance: openAdvanceBalance,
      unsettled_driver_cash: unsettledDriverCash,
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to generate payroll run' },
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
    const runId = typeof body.run_id === 'string' ? body.run_id.trim() : '';
    const action = typeof body.action === 'string' ? body.action.trim().toLowerCase() : '';

    if (!runId || !action) {
      return NextResponse.json({ error: 'run_id and action are required' }, { status: 400 });
    }

    const admin = createAdminClient();
    const { data: run, error: runErr } = await admin
      .from('payroll_runs')
      .select('*')
      .eq('id', runId)
      .maybeSingle();

    if (runErr || !run) {
      return NextResponse.json({ error: 'Payroll run not found' }, { status: 404 });
    }

    if (action !== 'mark_paid' && (await isMonthLocked(admin, run.month))) {
      return NextResponse.json({ error: lockedMessage(run.month) }, { status: 423 });
    }

    if (action === 'edit_line' || action === 'add_line' || action === 'remove_line') {
      if (run.status !== 'draft') {
        return NextResponse.json(
          { error: `Payroll run is ${run.status} and locked. Edits are only allowed in draft.` },
          { status: 400 }
        );
      }
      const editReason = typeof body.edit_reason === 'string' ? body.edit_reason.trim() : '';
      if (!editReason || editReason.length < 2) {
        return NextResponse.json(
          { error: 'Please provide an edit reason for this payroll adjustment.' },
          { status: 400 }
        );
      }

      if (action === 'edit_line') {
        const lineId = typeof body.line_id === 'string' ? body.line_id.trim() : '';
        const amount = round2(Number(body.amount ?? 0));
        if (!lineId || amount < 0) {
          return NextResponse.json({ error: 'Valid line_id and amount >= 0 required' }, { status: 400 });
        }
        await admin
          .from('payroll_lines')
          .update({
            amount,
            rate: amount,
            quantity: body.quantity !== undefined ? Number(body.quantity) : 1,
            edit_reason: editReason,
            note: typeof body.note === 'string' ? body.note.trim() : editReason,
            updated_at: new Date().toISOString(),
          })
          .eq('id', lineId)
          .eq('payroll_run_id', runId);
      } else if (action === 'add_line') {
        const type = body.type === 'earning' ? 'earning' : 'deduction';
        const label = typeof body.label === 'string' ? body.label.trim() : '';
        const amount = round2(Number(body.amount ?? 0));
        if (!label || amount <= 0) {
          return NextResponse.json({ error: 'Label and amount > 0 required' }, { status: 400 });
        }
        await admin.from('payroll_lines').insert({
          payroll_run_id: runId,
          type,
          category_key: 'other',
          label,
          quantity: 1,
          rate: amount,
          amount,
          note: editReason,
          edit_reason: editReason,
          sort_order: 99,
        });
      } else if (action === 'remove_line') {
        const lineId = typeof body.line_id === 'string' ? body.line_id.trim() : '';
        if (!lineId) {
          return NextResponse.json({ error: 'line_id is required' }, { status: 400 });
        }
        await admin
          .from('payroll_lines')
          .delete()
          .eq('id', lineId)
          .eq('payroll_run_id', runId);
      }

      const refreshed = await recomputeRunTotals(admin, runId);
      return NextResponse.json(refreshed);
    }

    if (action === 'approve') {
      if (run.status !== 'draft') {
        return NextResponse.json(
          { error: `Payroll run is already ${run.status}.` },
          { status: 400 }
        );
      }
      const nowIso = new Date().toISOString();
      const { data: approvedRun, error: appErr } = await admin
        .from('payroll_runs')
        .update({
          status: 'approved',
          approved_by: gate.admin.userId,
          approved_at: nowIso,
          updated_at: nowIso,
        })
        .eq('id', runId)
        .select()
        .single();

      if (appErr) return NextResponse.json({ error: appErr.message }, { status: 400 });

      // Ensure regularisation window for approved month closes too cleanly if admin opts in
      if (body.lock_month_payroll === true) {
        await admin.from('payroll_month_settings').upsert(
          {
            month: run.month,
            status: 'APPROVED',
            approved_by: gate.admin.userId,
            approved_at: nowIso,
            updated_at: nowIso,
          },
          { onConflict: 'month' }
        );
      }

      const { data: lines } = await admin
        .from('payroll_lines')
        .select('*')
        .eq('payroll_run_id', runId)
        .order('sort_order', { ascending: true });

      return NextResponse.json({ run: approvedRun, lines: lines || [] });
    }

    if (action === 'mark_paid') {
      if (run.status === 'draft') {
        return NextResponse.json(
          { error: 'Please Approve the payroll run before marking it paid.' },
          { status: 400 }
        );
      }
      const currentPaid = Number(run.paid_amount || 0);
      const netTotal = Number(run.net || 0);
      const remainingDue = round2(Math.max(0, netTotal - currentPaid));
      const payAmount =
        body.pay_amount !== undefined ? round2(Number(body.pay_amount)) : remainingDue;
      const method = typeof body.method === 'string' && body.method.trim() ? body.method.trim() : 'Bank Transfer';
      const referenceNo = typeof body.reference_no === 'string' ? body.reference_no.trim() || null : null;
      const paidDate =
        typeof body.paid_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.paid_date)
          ? body.paid_date
          : getTodayDateIST();
      const fromAccountId =
        typeof body.from_account_id === 'string' && body.from_account_id.trim()
          ? body.from_account_id.trim()
          : null;

      if (netTotal > 0 && (payAmount <= 0 || payAmount > remainingDue + 0.01)) {
        return NextResponse.json(
          { error: `Pay amount must be between ₹0.01 and remaining due ₹${remainingDue}` },
          { status: 400 }
        );
      }

      const nextPaidAmount = round2(Math.min(netTotal, currentPaid + payAmount));
      const isFullyPaid = nextPaidAmount >= netTotal - 0.01;
      const nowIso = new Date().toISOString();

      const prevHistory = Array.isArray(run.payment_history) ? run.payment_history : [];
      const nextHistory = [
        ...prevHistory,
        {
          date: paidDate,
          amount: payAmount,
          method,
          reference_no: referenceNo,
          from_account_id: fromAccountId,
          paid_by: gate.admin.userId,
          recorded_at: nowIso,
        },
      ];

      const { data: paidRun, error: paidErr } = await admin
        .from('payroll_runs')
        .update({
          paid_amount: nextPaidAmount,
          status: isFullyPaid ? 'paid' : 'approved',
          paid_by: isFullyPaid ? gate.admin.userId : run.paid_by,
          paid_at: isFullyPaid ? nowIso : run.paid_at,
          payment_history: nextHistory,
          updated_at: nowIso,
        })
        .eq('id', runId)
        .select()
        .single();

      if (paidErr) return NextResponse.json({ error: paidErr.message }, { status: 400 });

      // Load lines cleanly for advance recovery & expense posting
      const { data: runLines } = await admin
        .from('payroll_lines')
        .select('*')
        .eq('payroll_run_id', runId);

      // Apply Advance Recovery FIFO when first settled or fully paid
      const advRecoveryTotal = round2(
        (runLines || [])
          .filter((l: any) => l.type === 'deduction' && l.category_key === 'advance_recovery')
          .reduce((s: number, l: any) => s + Number(l.amount || 0), 0)
      );

      if (isFullyPaid && advRecoveryTotal > 0 && run.status !== 'paid') {
        const { data: openAdvs } = await admin
          .from('driver_advances')
          .select('*')
          .eq('driver_id', run.driver_id)
          .in('status', ['open', 'partial'])
          .order('advance_date', { ascending: true });

        let remToRecover = advRecoveryTotal;
        for (const adv of openAdvs || []) {
          if (remToRecover <= 0) break;
          const advAmt = Number(adv.amount || 0);
          const alreadyRec = Number(adv.recovered_amount || 0);
          const avail = Math.max(0, round2(advAmt - alreadyRec));
          if (avail <= 0) continue;
          const take = Math.min(avail, remToRecover);
          const nextRec = round2(alreadyRec + take);
          const nextStatus = nextRec >= advAmt - 0.01 ? 'recovered' : 'partial';
          await admin
            .from('driver_advances')
            .update({ recovered_amount: nextRec, status: nextStatus })
            .eq('id', adv.id);
          remToRecover = round2(remToRecover - take);
        }
      }

      // Post each installment's proportional Driver Salary, Driver Incentive, Driver Bonus, and Driver Reimbursement expenses
      // using a distinct per-installment source_id so earlier partial payment dates are preserved
      const lopDeductions = round2(
        (runLines || [])
          .filter((l: any) => l.type === 'deduction' && l.category_key === 'lop')
          .reduce((s: number, l: any) => s + Number(l.amount || 0), 0)
      );
      const netSalaryExpense = Math.max(0, round2(Number(run.salary || 0) - lopDeductions));
      const instRatio =
        netTotal > 0 ? Math.min(1, payAmount / netTotal) : prevHistory.length === 0 ? 1 : 0;

      const expenseItems: Array<{
        categoryName: string;
        sourceTable: string;
        amount: number;
      }> = [
        {
          categoryName: 'Driver Salary',
          sourceTable: 'payroll_run_salary',
          amount: round2(netSalaryExpense * instRatio),
        },
        {
          categoryName: 'Driver Incentive',
          sourceTable: 'payroll_run_incentive',
          amount: round2(Number(run.incentives || 0) * instRatio),
        },
        {
          categoryName: 'Driver Bonus',
          sourceTable: 'payroll_run_bonus',
          amount: round2(Number(run.bonus || 0) * instRatio),
        },
        {
          categoryName: 'Driver Reimbursement',
          sourceTable: 'payroll_run_reimbursement',
          amount: round2(Number(run.reimbursements || 0) * instRatio),
        },
      ];

      const { data: cats } = await admin
        .from('account_categories')
        .select('id, name')
        .eq('kind', 'expense');
      const catMap = new Map((cats || []).map((c: any) => [c.name, c.id]));

      const paymentSeqSourceId =
        nextHistory.length <= 1 ? run.id : `${run.id}_p${nextHistory.length}`;

      for (const item of expenseItems) {
        if (item.amount <= 0) continue;
        const catId = catMap.get(item.categoryName);
        if (!catId) continue;
        await admin.from('account_transactions').upsert(
          {
            txn_date: paidDate,
            kind: 'expense',
            category_id: catId,
            amount: item.amount,
            from_account_id: fromAccountId,
            driver_id: run.driver_id,
            payment_method: method,
            reference_no: referenceNo,
            bill_ref: referenceNo,
            status: 'posted',
            void_reason: null,
            source_table: item.sourceTable,
            source_id: paymentSeqSourceId,
            notes: `Payroll ${run.month} · ${item.categoryName} (${isFullyPaid ? 'Paid' : `Installment ${nextHistory.length}`})`,
            created_by: gate.admin.userId,
            updated_at: nowIso,
          },
          { onConflict: 'source_table,source_id' }
        );
      }

      // If payroll included an Unsettled Driver Cash deduction, post settlement transfer from Driver cash -> Cash/Bank
      const settledDriverCashAmt = round2(
        (runLines || [])
          .filter((l: any) => l.type === 'deduction' && l.category_key === 'uber_cash')
          .reduce((s: number, l: any) => s + Number(l.amount || 0), 0)
      );
      if (isFullyPaid && settledDriverCashAmt > 0) {
        const [{ data: drvCashAcc }, { data: fallbackCashAcc }] = await Promise.all([
          admin
            .from('money_accounts')
            .select('id')
            .eq('type', 'driver_cash')
            .eq('driver_id', run.driver_id)
            .limit(1)
            .maybeSingle(),
          admin
            .from('money_accounts')
            .select('id')
            .eq('type', 'cash')
            .limit(1)
            .maybeSingle(),
        ]);
        const targetDestId = fromAccountId || fallbackCashAcc?.id || null;
        if (drvCashAcc?.id && targetDestId) {
          await admin.from('account_transactions').upsert(
            {
              txn_date: paidDate,
              kind: 'transfer',
              category_id: null,
              amount: settledDriverCashAmt,
              from_account_id: drvCashAcc.id,
              to_account_id: targetDestId,
              driver_id: run.driver_id,
              payment_method: 'Payroll Settlement',
              reference_no: referenceNo,
              status: 'posted',
              void_reason: null,
              source_table: 'payroll_run_uber_cash',
              source_id: run.id,
              notes: `Payroll driver cash settlement (${run.month})`,
              created_by: gate.admin.userId,
              updated_at: nowIso,
            },
            { onConflict: 'source_table,source_id' }
          );
        }
      }

      return NextResponse.json({ run: paidRun, lines: runLines || [] });
    }

    return NextResponse.json({ error: 'Unknown payroll action' }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to update payroll run' },
      { status: 500 }
    );
  }
}
