import { NextRequest, NextResponse } from 'next/server';
import { requireAdminSession } from '@/lib/supabase/admin';
import { computeAccountsDashboard } from '@/lib/server/accountsAnalytics';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const gate = await requireAdminSession();
  if (!gate.ok) {
    return NextResponse.json({ error: gate.error }, { status: gate.status });
  }

  try {
    const { searchParams } = new URL(req.url);
    const month = (searchParams.get('month') || '').trim();
    const vehicleId = (searchParams.get('vehicleId') || 'ALL').trim();
    const driverId = (searchParams.get('driverId') || 'ALL').trim();

    const data = await computeAccountsDashboard({
      month: month || undefined,
      vehicleId,
      driverId,
    });

    return NextResponse.json(data);
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to compute accounts dashboard' },
      { status: 500 }
    );
  }
}
