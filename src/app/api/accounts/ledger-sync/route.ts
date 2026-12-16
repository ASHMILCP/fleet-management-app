import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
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
      .select('id, role')
      .eq('id', user.id)
      .maybeSingle();

    const isAdmin = profile?.role === 'ADMIN';
    const body = await req.json();
    const sourceTable = typeof body.source_table === 'string' ? body.source_table : '';
    const sourceId = typeof body.source_id === 'string' ? body.source_id : '';
    const driverId = isAdmin && typeof body.driver_id === 'string' ? body.driver_id : user.id;
    const dayIST =
      typeof body.day_ist === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.day_ist)
        ? body.day_ist
        : body.start_time
        ? getDateISTFromTimestamp(body.start_time)
        : '';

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
