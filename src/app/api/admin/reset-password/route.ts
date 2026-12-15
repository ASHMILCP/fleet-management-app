import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient, requireAdminSession } from '@/lib/supabase/admin';
import { resolveAuthEmail } from '@/lib/auth';

export async function POST(req: NextRequest) {
  const gate = await requireAdminSession();
  if (!gate.ok) {
    return NextResponse.json({ error: gate.error }, { status: gate.status });
  }

  try {
    const body = await req.json();
    const userId = typeof body.userId === 'string' ? body.userId.trim() : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword.trim() : '';

    if (!userId) {
      return NextResponse.json({ error: 'Driver userId is required' }, { status: 400 });
    }
    if (newPassword.length < 6) {
      return NextResponse.json({ error: 'New password must be at least 6 characters' }, { status: 400 });
    }

    const adminClient = createAdminClient();
    const { data: profile, error: pErr } = await adminClient
      .from('profiles')
      .select('id, role, username, name, status')
      .eq('id', userId)
      .maybeSingle();

    if (pErr || !profile) {
      return NextResponse.json({ error: 'Target user profile not found' }, { status: 404 });
    }

    const { data: existingAuth } = await adminClient.auth.admin.getUserById(userId);
    if (existingAuth?.user) {
      const { error: updErr } = await adminClient.auth.admin.updateUserById(userId, {
        password: newPassword,
      });
      if (updErr) {
        return NextResponse.json({ error: updErr.message }, { status: 400 });
      }
    } else {
      const email = resolveAuthEmail(profile.username || profile.id);
      const { error: createErr } = await adminClient.auth.admin.createUser({
        id: userId,
        email,
        password: newPassword,
        email_confirm: true,
        ban_duration: profile.status && profile.status !== 'ACTIVE' ? '876000h' : 'none',
        user_metadata: {
          role: profile.role || 'DRIVER',
          username: profile.username || undefined,
          full_name: profile.name || undefined,
        },
        app_metadata: {
          role: profile.role || 'DRIVER',
        },
      });
      if (createErr) {
        return NextResponse.json({ error: createErr.message }, { status: 400 });
      }
    }

    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to reset password' }, { status: 500 });
  }
}
