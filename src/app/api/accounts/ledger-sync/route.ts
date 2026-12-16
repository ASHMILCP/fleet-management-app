import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient, requireActiveUserSession } from '@/lib/supabase/admin';
import {
  syncDriverExpenseToLedger,
  syncFuelLogToLedger,
  syncNavyDayToLedger,
  syncServiceLogToLedger,
  syncUberEarningToLedger,
} from '@/lib/server/ledgerSync';
import { getDateISTFromTimestamp } from '@/lib/timezone';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  try {
    const gate = await requireActiveUserSession();
    if (!gate.ok) {
      return NextResponse.json({ error: gate.error }, { status: gate.status });
    }

    const isAdmin = gate.user.role === 'ADMIN';
    const body = await req.json();
    const sourceTable = typeof body.source_table === 'string' ? body.source_table : '';
    const sourceId = typeof body.source_id === 'string' ? body.source_id : '';
    const requestedDriverId = typeof body.driver_id === 'string' ? body.driver_id.trim() : '';

    if (!isAdmin && requestedDriverId && requestedDriverId !== gate.user.userId) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    const driverId = isAdmin && requestedDriverId ? requestedDriverId : gate.user.userId;

    const dayIST =
      typeof body.day_ist === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.day_ist)
        ? body.day_ist
        : body.start_time
        ? getDateISTFromTimestamp(body.start_time)
        : '';

    const admin = createAdminClient();

    // Enforce row ownership for non-admin callers before syncing/voiding source rows
    if (!isAdmin && sourceId && sourceTable !== 'navy_duty_day') {
      const tableMap: Record<string, string> = {
        fuel_expenses: 'fuel_expenses',
        uber_earnings: 'uber_earnings',
        vehicle_service_logs: 'vehicle_service_logs',
        driver_expenses: 'driver_expenses',
      };
      const table = tableMap[sourceTable];
      if (!table) {
        return NextResponse.json({ error: 'Invalid source_table' }, { status: 400 });
      }
      const { data: srcRow } = await admin
        .from(table)
        .select('id, driver_id')
        .eq('id', sourceId)
        .maybeSingle();

      if (srcRow && srcRow.driver_id && srcRow.driver_id !== gate.user.userId) {
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
      }
      if (!srcRow) {
        // Also check existing ledger transaction ownership before allowing a void sync
        const { data: existingLedger } = await admin
          .from('account_transactions')
          .select('driver_id')
          .eq('source_table', sourceTable)
          .eq('source_id', sourceId)
          .maybeSingle();
        if (existingLedger?.driver_id && existingLedger.driver_id !== gate.user.userId) {
          return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
        }
      }
    }

    if (sourceTable === 'fuel_expenses' && sourceId) {
      await syncFuelLogToLedger(sourceId);
    } else if (sourceTable === 'uber_earnings' && sourceId) {
      await syncUberEarningToLedger(sourceId);
    } else if (sourceTable === 'navy_duty_day' && driverId && dayIST) {
      await syncNavyDayToLedger(driverId, dayIST);
    } else if (sourceTable === 'vehicle_service_logs' && sourceId) {
      await syncServiceLogToLedger(sourceId);
    } else if (sourceTable === 'driver_expenses' && sourceId) {
      await syncDriverExpenseToLedger(sourceId);
    }

    return NextResponse.json({ ok: true });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Sync skipped' }, { status: 500 });
  }
}
