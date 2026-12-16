import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';

export const runtime = 'nodejs';

export type EarningsLayoutPreference = 'minimal' | 'detailed';

export async function GET() {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authErr,
    } = await supabase.auth.getUser();
    if (authErr || !user) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }

    const adminClient = createAdminClient();
    const { data: profile, error: profErr } = await adminClient
      .from('profiles')
      .select('id, earnings_layout')
      .eq('id', user.id)
      .maybeSingle();

    let layout: EarningsLayoutPreference = 'minimal';
    if (!profErr && profile?.earnings_layout === 'detailed') {
      layout = 'detailed';
    } else if (profErr && user.user_metadata?.earnings_layout === 'detailed') {
      layout = 'detailed';
    } else if (user.user_metadata?.earnings_layout === 'detailed') {
      layout = 'detailed';
    }

    return NextResponse.json({ earnings_layout: layout });
  } catch {
    return NextResponse.json({ earnings_layout: 'minimal' });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authErr,
    } = await supabase.auth.getUser();
    if (authErr || !user) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }

    const body = await req.json();
    const layout: EarningsLayoutPreference =
      body.earnings_layout === 'detailed' ? 'detailed' : 'minimal';

    const adminClient = createAdminClient();

    // Update Auth user metadata (always works without schema drift)
    await adminClient.auth.admin.updateUserById(user.id, {
      user_metadata: {
        ...(user.user_metadata || {}),
        earnings_layout: layout,
      },
    });

    // Also update profiles.earnings_layout if column exists
    const { error: profUpdErr } = await adminClient
      .from('profiles')
      .update({ earnings_layout: layout })
      .eq('id', user.id);

    if (profUpdErr && profUpdErr.code !== '42703' && profUpdErr.code !== 'PGRST204') {
      // ignore missing column gracefully; metadata still persisted
    }

    return NextResponse.json({ earnings_layout: layout });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to save earnings view preference' },
      { status: 500 }
    );
  }
}
