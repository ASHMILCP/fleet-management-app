import { NextRequest, NextResponse } from 'next/server';
import { requireAdminSession } from '@/lib/supabase/admin';
import { AccountsReportType, computeAccountsReport } from '@/lib/server/accountsAnalytics';

export const runtime = 'nodejs';

const VALID_REPORT_TYPES = new Set<AccountsReportType>([
  'monthly_pnl',
  'vehicle_pnl',
  'driver_pnl',
  'salary_register',
  'driver_statement',
  'expense_by_category',
  'cash_flow',
  'day_book',
]);

export async function GET(req: NextRequest) {
  const gate = await requireAdminSession();
  if (!gate.ok) {
    return NextResponse.json({ error: gate.error }, { status: gate.status });
  }

  try {
    const { searchParams } = new URL(req.url);
    const rawType = (searchParams.get('type') || 'monthly_pnl').trim() as AccountsReportType;
    const reportType: AccountsReportType = VALID_REPORT_TYPES.has(rawType)
      ? rawType
      : 'monthly_pnl';
    const month = (searchParams.get('month') || '').trim();
    const startDate = (searchParams.get('startDate') || '').trim();
    const endDate = (searchParams.get('endDate') || '').trim();
    const vehicleId = (searchParams.get('vehicleId') || 'ALL').trim();
    const driverId = (searchParams.get('driverId') || 'ALL').trim();

    const data = await computeAccountsReport({
      reportType,
      month: month || undefined,
      startDate: startDate || undefined,
      endDate: endDate || undefined,
      vehicleId,
      driverId,
    });

    return NextResponse.json(data);
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to generate accounts report' },
      { status: 500 }
    );
  }
}
