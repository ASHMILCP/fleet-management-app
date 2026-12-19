import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient, requireAdminSession } from '@/lib/supabase/admin';
import { isMonthLocked, lockedMessage } from '@/lib/server/monthLock';
import { recalculateOdometerChain } from '@/lib/odometer';
import {
  syncFuelLogToLedger,
  syncNavyDayToLedger,
  syncUberEarningToLedger,
} from '@/lib/server/ledgerSync';
import { getDateISTFromTimestamp, getTodayDateIST } from '@/lib/timezone';

export const runtime = 'nodejs';

async function getAuthenticatedProfile() {
  const supabase = await createClient();
  const {
    data: { user },
    error: authErr,
  } = await supabase.auth.getUser();
  if (authErr || !user) {
    return { error: 'Authentication required', status: 401 as const };
  }
  const { data: profile, error: profErr } = await supabase
    .from('profiles')
    .select('id, role, status, full_name:name, username')
    .eq('id', user.id)
    .maybeSingle();
  if (profErr || !profile || (profile.status && profile.status !== 'ACTIVE')) {
    return { error: 'Active profile required', status: 403 as const };
  }
  return { user, profile };
}

function getPreviousMonth(monthStr: string): string {
  const [y, m] = monthStr.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 2, 1));
  return d.toISOString().slice(0, 7);
}

function parseHHMM(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (/^\d{2}:\d{2}(:\d{2})?$/.test(trimmed)) {
    return trimmed.length === 5 ? `${trimmed}:00` : trimmed;
  }
  throw new Error(`Invalid time format "${raw}" (expected HH:MM)`);
}

function buildISTTimestamps(workDate: string, startHHMM: string, endHHMM: string) {
  const sTime = parseHHMM(startHHMM);
  const eTime = parseHHMM(endHHMM);
  const startDate = new Date(`${workDate}T${sTime}+05:30`);
  let endDate = new Date(`${workDate}T${eTime}+05:30`);
  if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) {
    throw new Error('Invalid start or end time');
  }
  // If shift crosses midnight (e.g. 10:27 to 01:05), end_time is the next calendar date
  if (endDate.getTime() <= startDate.getTime()) {
    endDate = new Date(endDate.getTime() + 24 * 60 * 60 * 1000);
  }
  const totalMinutes = Math.max(0, Math.round((endDate.getTime() - startDate.getTime()) / 60000));
  return {
    startIso: startDate.toISOString(),
    endIso: endDate.toISOString(),
    totalMinutes,
    startTime24: sTime.slice(0, 5),
  };
}

function computeNavyRevenueServer(totalMinutes: number) {
  const baseHours = 10;
  const baseRevenue = 1800;
  const extraHourRate = 200;
  const baseMinutes = baseHours * 60;
  const safeTotal = Math.max(0, Math.floor(totalMinutes || 0));
  const extraMinutes = Math.max(0, safeTotal - baseMinutes);
  const extraRevenue = parseFloat(((extraMinutes / 60) * extraHourRate).toFixed(2));
  const totalRevenue = parseFloat((baseRevenue + extraRevenue).toFixed(2));
  return {
    baseRevenue,
    extraMinutes,
    extraRevenue,
    totalRevenue,
  };
}

export async function GET(req: NextRequest) {
  try {
    const auth = await getAuthenticatedProfile();
    if ('error' in auth) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const { searchParams } = new URL(req.url);
    const requestedDriverId = (searchParams.get('driverId') || '').trim();
    const month = (searchParams.get('month') || getTodayDateIST().slice(0, 7)).trim();
    const isAdmin = auth.profile.role === 'ADMIN';

    if (!isAdmin && requestedDriverId && requestedDriverId !== auth.user.id) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const adminClient = createAdminClient();
    let query = adminClient.from('regularisation_requests').select('*');
    if (!isAdmin) {
      query = query.eq('driver_id', auth.user.id);
    } else if (requestedDriverId) {
      query = query.eq('driver_id', requestedDriverId);
    }

    const { data: rows, error } = await query.order('created_at', { ascending: false });
    if (error) {
      if (error.code === '42P01' || error.code === 'PGRST205') {
        return NextResponse.json({
          requests: [],
          quota: { limit: 5, used: 0, remaining: 5 },
          prev_month: getPreviousMonth(month),
          prev_month_payroll_status: 'OPEN',
        });
      }
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    const driverIds = Array.from(new Set((rows || []).map((r: any) => r.driver_id).filter(Boolean)));
    const driverMap = new Map<string, { id: string; full_name: string; username: string }>();
    if (driverIds.length > 0) {
      const { data: profs } = await adminClient
        .from('profiles')
        .select('id, full_name:name, username')
        .in('id', driverIds);
      for (const p of profs || []) {
        driverMap.set(p.id, p);
      }
    }

    const sorted = [...(rows || [])].sort((a: any, b: any) => {
      if (a.status === 'pending' && b.status !== 'pending') return -1;
      if (a.status !== 'pending' && b.status === 'pending') return 1;
      return String(b.created_at || '').localeCompare(String(a.created_at || ''));
    });

    const enriched = sorted.map((r: any) => ({
      ...r,
      driver: driverMap.get(r.driver_id) || undefined,
    }));

    const quotaDriverId = isAdmin ? requestedDriverId || auth.user.id : auth.user.id;
    const todayIST = getTodayDateIST();
    const curMonth = todayIST.slice(0, 7);
    const prevMonth = getPreviousMonth(curMonth);
    const targetMonth = /^\d{4}-\d{2}$/.test(month) ? month : curMonth;
    const monthStart = `${targetMonth}-01`;
    const [y, m] = targetMonth.split('-').map(Number);
    const monthEnd = `${targetMonth}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;

    const [planRes, payrollTargetRes, payrollPrevRes, countRes] = await Promise.all([
      quotaDriverId
        ? adminClient
            .from('driver_pay_plans')
            .select('monthly_reg_limit')
            .eq('driver_id', quotaDriverId)
            .lte('effective_from', monthEnd)
            .order('effective_from', { ascending: false })
            .limit(1)
        : Promise.resolve({ data: [] }),
      adminClient
        .from('payroll_month_settings')
        .select('month, status, monthly_reg_limit')
        .eq('month', targetMonth)
        .maybeSingle(),
      adminClient
        .from('payroll_month_settings')
        .select('month, status, monthly_reg_limit')
        .eq('month', prevMonth)
        .maybeSingle(),
      quotaDriverId
        ? adminClient
            .from('regularisation_requests')
            .select('id')
            .eq('driver_id', quotaDriverId)
            .gte('work_date', monthStart)
            .lte('work_date', monthEnd)
        : Promise.resolve({ data: [] }),
    ]);

    const limit = Number(
      payrollTargetRes.data?.monthly_reg_limit ?? planRes.data?.[0]?.monthly_reg_limit ?? 5
    );
    const used = Array.isArray(countRes.data) ? countRes.data.length : 0;

    return NextResponse.json({
      requests: enriched,
      quota: {
        limit,
        used,
        remaining: Math.max(0, limit - used),
      },
      prev_month: prevMonth,
      prev_month_payroll_status: payrollPrevRes.data?.status || 'OPEN',
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to load regularisations' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await getAuthenticatedProfile();
    if ('error' in auth) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const body = await req.json();
    const isAdmin = auth.profile.role === 'ADMIN';
    const targetDriverId =
      isAdmin && typeof body.driver_id === 'string' && body.driver_id.trim()
        ? body.driver_id.trim()
        : auth.user.id;

    const workDate = typeof body.work_date === 'string' ? body.work_date.trim() : '';
    const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
    const dutyType = typeof body.duty_type === 'string' ? body.duty_type.trim().toLowerCase() : '';
    const startTime = typeof body.start_time === 'string' ? body.start_time.trim() : '';
    const endTime = typeof body.end_time === 'string' ? body.end_time.trim() : '';
    const startOdo = Number(body.start_odometer);
    const endOdo = Number(body.end_odometer);
    const uberEarnings =
      body.uber_earnings !== undefined && body.uber_earnings !== null && body.uber_earnings !== ''
        ? Number(body.uber_earnings)
        : null;
    const cashCollected =
      body.cash_collected !== undefined && body.cash_collected !== null && body.cash_collected !== ''
        ? Number(body.cash_collected)
        : null;
    const fuelAmount =
      body.fuel_amount !== undefined && body.fuel_amount !== null && body.fuel_amount !== ''
        ? Number(body.fuel_amount)
        : null;
    const notes = typeof body.notes === 'string' ? body.notes.trim() || null : null;
    const entrySource = body.entry_source === 'ai_scan' ? 'ai_scan' : 'manual';
    const vehicleId = typeof body.vehicle_id === 'string' && body.vehicle_id.trim() ? body.vehicle_id.trim() : null;
    const existingSessionId =
      typeof body.existing_session_id === 'string' && body.existing_session_id.trim()
        ? body.existing_session_id.trim()
        : null;

    if (!/^\d{4}-\d{2}-\d{2}$/.test(workDate)) {
      return NextResponse.json({ error: 'Valid work_date (YYYY-MM-DD) is required' }, { status: 400 });
    }
    if (!['forgot_start', 'forgot_logout', 'app_problem', 'other'].includes(reason)) {
      return NextResponse.json({ error: 'Invalid regularisation reason' }, { status: 400 });
    }
    if (dutyType !== 'navy' && dutyType !== 'uber') {
      return NextResponse.json({ error: 'duty_type must be navy or uber' }, { status: 400 });
    }
    if (!Number.isFinite(startOdo) || startOdo < 0 || !Number.isFinite(endOdo) || endOdo < startOdo) {
      return NextResponse.json(
        { error: 'Odometer end must be >= start odometer (both >= 0)' },
        { status: 400 }
      );
    }
    if (uberEarnings !== null && (!Number.isFinite(uberEarnings) || uberEarnings < 0)) {
      return NextResponse.json({ error: 'uber_earnings cannot be negative' }, { status: 400 });
    }
    if (cashCollected !== null && (!Number.isFinite(cashCollected) || cashCollected < 0)) {
      return NextResponse.json({ error: 'cash_collected cannot be negative' }, { status: 400 });
    }
    if (fuelAmount !== null && (!Number.isFinite(fuelAmount) || fuelAmount < 0)) {
      return NextResponse.json({ error: 'fuel_amount cannot be negative' }, { status: 400 });
    }
    if (dutyType === 'uber' && (uberEarnings === null || !Number.isFinite(uberEarnings) || uberEarnings < 0)) {
      return NextResponse.json(
        { error: 'Uber earnings must be provided (>= 0) for Uber shifts' },
        { status: 400 }
      );
    }

    let parsedStartTime: string;
    let parsedEndTime: string;
    try {
      parsedStartTime = parseHHMM(startTime);
      parsedEndTime = parseHHMM(endTime);
    } catch (e: any) {
      return NextResponse.json({ error: e?.message || 'Invalid start or end time' }, { status: 400 });
    }

    const todayIST = getTodayDateIST();
    if (workDate >= todayIST) {
      return NextResponse.json(
        { error: 'Regularisation is only allowed for past dates (up to yesterday).' },
        { status: 400 }
      );
    }

    const workMonth = workDate.slice(0, 7);
    const currentMonth = todayIST.slice(0, 7);
    const prevMonth = getPreviousMonth(currentMonth);

    const adminClient = createAdminClient();
    const { data: existingForDate } = await adminClient
      .from('regularisation_requests')
      .select('id, status')
      .eq('driver_id', targetDriverId)
      .eq('work_date', workDate)
      .in('status', ['pending', 'approved'])
      .limit(1);
    if (existingForDate && existingForDate.length > 0) {
      return NextResponse.json(
        { error: `A regularisation request for ${workDate} is already ${existingForDate[0].status}.` },
        { status: 400 }
      );
    }
    const [y, m] = workMonth.split('-').map(Number);
    const workMonthStart = `${workMonth}-01`;
    const workMonthEnd = `${workMonth}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;

    const [payrollRes, planRes, countRes] = await Promise.all([
      adminClient
        .from('payroll_month_settings')
        .select('status, monthly_reg_limit')
        .eq('month', workMonth)
        .maybeSingle(),
      adminClient
        .from('driver_pay_plans')
        .select('monthly_reg_limit')
        .eq('driver_id', targetDriverId)
        .lte('effective_from', workMonthEnd)
        .order('effective_from', { ascending: false })
        .limit(1),
      adminClient
        .from('regularisation_requests')
        .select('id')
        .eq('driver_id', targetDriverId)
        .gte('work_date', workMonthStart)
        .lte('work_date', workMonthEnd),
    ]);

    if (workMonth !== currentMonth) {
      if (workMonth !== prevMonth) {
        return NextResponse.json(
          { error: 'Regularisation is only allowed for the current month or unapproved previous month.' },
          { status: 400 }
        );
      }
      if (payrollRes.data?.status === 'APPROVED') {
        return NextResponse.json(
          { error: `Payroll for ${workMonth} is already approved; regularisation window is closed.` },
          { status: 400 }
        );
      }
    }

    const limit = Number(payrollRes.data?.monthly_reg_limit ?? planRes.data?.[0]?.monthly_reg_limit ?? 5);
    const used = Array.isArray(countRes.data) ? countRes.data.length : 0;
    if (used >= limit) {
      return NextResponse.json(
        { error: `Regularisation limit reached for ${workMonth} (${used} of ${limit} used).` },
        { status: 400 }
      );
    }

    const { data, error } = await adminClient
      .from('regularisation_requests')
      .insert({
        driver_id: targetDriverId,
        vehicle_id: vehicleId,
        duty_session_id: existingSessionId,
        work_date: workDate,
        reason,
        duty_type: dutyType,
        start_time: parsedStartTime,
        end_time: parsedEndTime,
        start_odometer: startOdo,
        end_odometer: endOdo,
        uber_earnings: uberEarnings,
        cash_collected: cashCollected,
        fuel_amount: fuelAmount,
        notes,
        entry_source: entrySource,
        status: 'pending',
      })
      .select()
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    return NextResponse.json({
      request: data,
      quota: {
        limit,
        used: used + 1,
        remaining: Math.max(0, limit - (used + 1)),
      },
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to submit regularisation request' }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  const adminGate = await requireAdminSession();
  if (!adminGate.ok) {
    return NextResponse.json({ error: adminGate.error }, { status: adminGate.status });
  }

  try {
    const body = await req.json();
    const id = typeof body.id === 'string' ? body.id.trim() : '';
    const action = typeof body.action === 'string' ? body.action.trim().toLowerCase() : '';
    const adminNote = typeof body.admin_note === 'string' ? body.admin_note.trim() || null : null;

    if (!id) {
      return NextResponse.json({ error: 'id is required' }, { status: 400 });
    }
    if (action !== 'approve' && action !== 'reject') {
      return NextResponse.json({ error: 'action must be approve or reject' }, { status: 400 });
    }

    const adminClient = createAdminClient();
    const { data: regReq, error: fetchErr } = await adminClient
      .from('regularisation_requests')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (fetchErr || !regReq) {
      return NextResponse.json({ error: 'Regularisation request not found' }, { status: 404 });
    }
    if (regReq.status !== 'pending') {
      return NextResponse.json({ error: `Request is already ${regReq.status}` }, { status: 400 });
    }
    if (action === 'approve' && (await isMonthLocked(adminClient, regReq.work_date))) {
      return NextResponse.json({ error: lockedMessage(regReq.work_date) }, { status: 423 });
    }

    const nowIso = new Date().toISOString();
    if (action === 'reject') {
      const { data: updated, error: updErr } = await adminClient
        .from('regularisation_requests')
        .update({
          status: 'rejected',
          decided_by: adminGate.admin.userId,
          decided_at: nowIso,
          admin_note: adminNote,
        })
        .eq('id', id)
        .select()
        .single();
      if (updErr) return NextResponse.json({ error: updErr.message }, { status: 400 });
      return NextResponse.json({ request: updated });
    }

    // Approve: create/close duty_session, vehicle_odometer_logs, and Uber/Navy entries
    const { startIso, endIso, totalMinutes, startTime24 } = buildISTTimestamps(
      regReq.work_date,
      regReq.start_time,
      regReq.end_time
    );
    const totalKm = Math.max(0, Number((Number(regReq.end_odometer) - Number(regReq.start_odometer)).toFixed(1)));
    const upperDutyType = regReq.duty_type === 'navy' ? 'NAVY' : 'UBER';

    // Ensure driver row exists in `drivers` table for foreign key compatibility
    const { data: drvRow } = await adminClient
      .from('drivers')
      .select('id')
      .eq('id', regReq.driver_id)
      .maybeSingle();
    if (!drvRow) {
      await adminClient.from('drivers').insert({
        id: regReq.driver_id,
        user_id: regReq.driver_id,
        driver_id_code: `DRV-${String(regReq.driver_id).slice(0, 6).toUpperCase()}`,
        status: 'ACTIVE',
      });
    }

    // Resolve vehicleId
    let vehicleId: string | null = regReq.vehicle_id || null;
    if (!vehicleId && regReq.duty_session_id) {
      const { data: sessRow } = await adminClient
        .from('duty_sessions')
        .select('vehicle_id')
        .eq('id', regReq.duty_session_id)
        .maybeSingle();
      vehicleId = sessRow?.vehicle_id || null;
    }
    if (!vehicleId) {
      // The driver's car lives on drivers.vehicle_id (vehicles has no current_driver_id column)
      const { data: assignedVeh } = await adminClient
        .from('drivers')
        .select('vehicle_id')
        .or(`id.eq.${regReq.driver_id},user_id.eq.${regReq.driver_id}`)
        .limit(1)
        .maybeSingle();
      vehicleId = assignedVeh?.vehicle_id || null;
    }
    if (!vehicleId) {
      const { data: anyVeh } = await adminClient.from('vehicles').select('id').limit(1).maybeSingle();
      vehicleId = anyVeh?.id || null;
    }

    const navyRev = upperDutyType === 'NAVY' ? computeNavyRevenueServer(totalMinutes) : null;
    const regNoteTag = `[Regularised]${regReq.notes ? ` ${regReq.notes}` : ''}`;

    let finalSessionId: string | null = regReq.duty_session_id || null;
    if (finalSessionId) {
      const { data: existingSess } = await adminClient
        .from('duty_sessions')
        .select('id, start_time')
        .eq('id', finalSessionId)
        .maybeSingle();

      if (existingSess) {
        const sessDate = getDateISTFromTimestamp(existingSess.start_time);
        const effectiveStartIso = sessDate !== regReq.work_date ? startIso : existingSess.start_time;
        const sessDuration = Math.max(
          0,
          Math.round((new Date(endIso).getTime() - new Date(effectiveStartIso).getTime()) / 60000)
        );
        const updNavyRev =
          upperDutyType === 'NAVY' ? computeNavyRevenueServer(sessDuration) : null;
        const { error: sessUpdErr } = await adminClient
          .from('duty_sessions')
          .update({
            duty_type: upperDutyType,
            ...(sessDate !== regReq.work_date ? { start_time: startIso } : {}),
            end_time: endIso,
            total_working_minutes: sessDuration || totalMinutes,
            odometer_start: Number(regReq.start_odometer),
            odometer_end: Number(regReq.end_odometer),
            total_km: totalKm,
            session_date: regReq.work_date,
            source: 'regularised',
            regularisation_request_id: regReq.id,
            entry_source: regReq.entry_source || 'manual',
            notes: regNoteTag,
            ...(updNavyRev
              ? {
                  base_revenue: updNavyRev.baseRevenue,
                  extra_minutes: updNavyRev.extraMinutes,
                  extra_revenue: updNavyRev.extraRevenue,
                  total_revenue: updNavyRev.totalRevenue,
                }
              : {}),
          })
          .eq('id', existingSess.id);
        if (sessUpdErr) {
          return NextResponse.json({ error: `Failed to close session: ${sessUpdErr.message}` }, { status: 400 });
        }
      } else {
        finalSessionId = null;
      }
    }

    if (!finalSessionId) {
      const { data: insertedSess, error: sessInsErr } = await adminClient
        .from('duty_sessions')
        .insert({
          driver_id: regReq.driver_id,
          vehicle_id: vehicleId,
          duty_type: upperDutyType,
          start_time: startIso,
          end_time: endIso,
          total_working_minutes: totalMinutes,
          odometer_start: Number(regReq.start_odometer),
          odometer_end: Number(regReq.end_odometer),
          total_km: totalKm,
          session_date: regReq.work_date,
          source: 'regularised',
          regularisation_request_id: regReq.id,
          entry_source: regReq.entry_source || 'manual',
          notes: regNoteTag,
          ...(navyRev
            ? {
                base_revenue: navyRev.baseRevenue,
                extra_minutes: navyRev.extraMinutes,
                extra_revenue: navyRev.extraRevenue,
                total_revenue: navyRev.totalRevenue,
              }
            : {}),
        })
        .select('id')
        .single();

      if (sessInsErr || !insertedSess) {
        return NextResponse.json(
          { error: `Failed to create duty session: ${sessInsErr?.message || 'unknown'}` },
          { status: 400 }
        );
      }
      finalSessionId = insertedSess.id;
    }

    // Upsert odometer log for (vehicle_id, work_date)
    if (vehicleId) {
      const { data: existingOdo } = await adminClient
        .from('vehicle_odometer_logs')
        .select('id, opening_odometer, closing_odometer')
        .eq('vehicle_id', vehicleId)
        .eq('log_date', regReq.work_date)
        .maybeSingle();

      const openOdo =
        existingOdo?.opening_odometer !== null && existingOdo?.opening_odometer !== undefined
          ? Math.min(Number(existingOdo.opening_odometer), Number(regReq.start_odometer))
          : Number(regReq.start_odometer);
      const closeOdo = existingOdo
        ? Math.max(Number(existingOdo.closing_odometer || 0), Number(regReq.end_odometer))
        : Number(regReq.end_odometer);
      const dailyKm = Math.max(0, Number((closeOdo - openOdo).toFixed(1)));

      await adminClient.from('vehicle_odometer_logs').upsert(
        {
          vehicle_id: vehicleId,
          driver_id: regReq.driver_id,
          duty_session_id: finalSessionId,
          log_date: regReq.work_date,
          opening_odometer: openOdo,
          closing_odometer: closeOdo,
          daily_km: dailyKm,
          source: 'REGULARISED',
          regularisation_request_id: regReq.id,
          entry_source: regReq.entry_source || 'manual',
          notes: `Regularised (${upperDutyType}) | ${regNoteTag}`,
          updated_at: nowIso,
        },
        { onConflict: 'vehicle_id,log_date' }
      );

      // Recalculate downstream odometer chain and update vehicles.current_odometer
      const { data: vehLogs } = await adminClient
        .from('vehicle_odometer_logs')
        .select('*')
        .eq('vehicle_id', vehicleId)
        .order('log_date', { ascending: true });
      if (vehLogs && vehLogs.length > 0) {
        const chain = recalculateOdometerChain(vehLogs as any);
        for (const ch of chain.changedLogs) {
          await adminClient
            .from('vehicle_odometer_logs')
            .update({
              opening_odometer: ch.opening_odometer ?? null,
              daily_km: ch.daily_km,
              updated_at: nowIso,
            })
            .eq('id', ch.id);
        }
        if (chain.latestClosingOdometer !== null) {
          await adminClient
            .from('vehicles')
            .update({ current_odometer: chain.latestClosingOdometer, updated_at: nowIso })
            .eq('id', vehicleId);
        }
      }
    }

    // Create trips & uber_earnings entries linked to this regularisation
    const { data: comps } = await adminClient.from('companies').select('id, company_name');
    const uberComp = (comps || []).find((c: any) =>
      String(c.company_name || '').toLowerCase().includes('uber')
    );
    const uberCompId = uberComp?.id || '9047dffb-994d-459f-a221-334cb5296a38';

    if (regReq.duty_type === 'uber' && totalKm > 0) {
      await adminClient.from('trips').insert({
        driver_id: regReq.driver_id,
        company_id: uberCompId,
        vehicle_id: vehicleId,
        entered_km: totalKm,
        trip_type: 'TWO_SIDE',
        km_multiplier: 1,
        total_km: totalKm,
        trip_date: regReq.work_date,
        trip_time: startTime24,
        source: 'regularised',
        regularisation_request_id: regReq.id,
        entry_source: regReq.entry_source || 'manual',
        notes: `Daily Total KM Run (Regularised Uber Shift: ${regReq.start_time.slice(0, 5)} - ${regReq.end_time.slice(0, 5)}) | Odo: ${regReq.end_odometer}`,
      });
    }

    if (
      regReq.duty_type === 'uber' ||
      (regReq.uber_earnings !== null && Number(regReq.uber_earnings) > 0)
    ) {
      const earningsAmt = Number(regReq.uber_earnings || 0);
      const cashAmt = Number(regReq.cash_collected || 0);
      const noTrips = earningsAmt === 0;
      const encodedNotes = `[UBER_EARNINGS:${JSON.stringify({
        amount: earningsAmt,
        cash_collected: cashAmt,
        no_trips_today: noTrips,
        rides: noTrips ? 0 : 1,
        category: 'UBER_EARNINGS',
        notes: regNoteTag,
      })}]`;

      const { data: uRow, error: uErr } = await adminClient
        .from('uber_earnings')
        .insert({
          driver_id: regReq.driver_id,
          vehicle_id: vehicleId,
          duty_session_id: finalSessionId,
          amount: earningsAmt,
          cash_collected: cashAmt,
          no_trips_today: noTrips,
          rides_count: noTrips ? 0 : 1,
          category: 'UBER_EARNINGS',
          earnings_date: regReq.work_date,
          source: 'regularised',
          regularisation_request_id: regReq.id,
          entry_source: regReq.entry_source || 'manual',
          notes: encodedNotes,
        })
        .select('id')
        .single();

      if (earningsAmt > 0) {
        await adminClient.from('trips').insert({
          ...(uRow?.id ? { id: uRow.id } : {}),
          driver_id: regReq.driver_id,
          company_id: uberCompId,
          vehicle_id: vehicleId,
          entered_km: 1,
          trip_type: 'TWO_SIDE',
          km_multiplier: 1,
          total_km: earningsAmt,
          trip_date: regReq.work_date,
          trip_time: startTime24,
          source: 'regularised',
          regularisation_request_id: regReq.id,
          entry_source: regReq.entry_source || 'manual',
          notes: encodedNotes,
        });
      }

      if (uErr) {
        console.warn('uber_earnings regularisation insert warning:', uErr.message);
      } else if (uRow?.id) {
        await syncUberEarningToLedger(uRow.id).catch(() => null);
      }
    }

    if (upperDutyType === 'NAVY') {
      await syncNavyDayToLedger(regReq.driver_id, regReq.work_date).catch(() => null);
    }

    if (regReq.fuel_amount !== null && Number(regReq.fuel_amount) > 0) {
      const { data: fRow } = await adminClient
        .from('fuel_expenses')
        .insert({
          driver_id: regReq.driver_id,
          vehicle_id: vehicleId,
          fuel_type: 'CNG',
          amount: Number(regReq.fuel_amount),
          expense_date: regReq.work_date,
          odometer_reading: Number(regReq.end_odometer),
          entry_source: regReq.entry_source || 'manual',
          notes: regNoteTag,
        })
        .select('id')
        .single();
      if (fRow?.id) {
        await syncFuelLogToLedger(fRow.id).catch(() => null);
      }
    }

    const { data: updatedReq, error: finalUpdErr } = await adminClient
      .from('regularisation_requests')
      .update({
        status: 'approved',
        duty_session_id: finalSessionId,
        vehicle_id: vehicleId,
        decided_by: adminGate.admin.userId,
        decided_at: nowIso,
        admin_note: adminNote,
      })
      .eq('id', regReq.id)
      .select()
      .single();

    if (finalUpdErr) {
      return NextResponse.json({ error: finalUpdErr.message }, { status: 400 });
    }

    return NextResponse.json({
      request: updatedReq,
      created_session_id: finalSessionId,
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to update regularisation request' },
      { status: 500 }
    );
  }
}
