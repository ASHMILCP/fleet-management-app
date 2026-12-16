import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient, requireAdminSession } from '@/lib/supabase/admin';
import { normalizeUsername, resolveAuthEmail } from '@/lib/auth';

export async function POST(req: NextRequest) {
  const gate = await requireAdminSession();
  if (!gate.ok) {
    return NextResponse.json({ error: gate.error }, { status: gate.status });
  }

  try {
    const body = await req.json();
    const id = typeof body.id === 'string' && body.id.trim() ? body.id.trim() : undefined;
    const fullName = typeof body.fullName === 'string' ? body.fullName.trim() : '';
    const rawUsername = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password.trim() : '';
    const phone = typeof body.phone === 'string' && body.phone.trim() ? body.phone.trim() : null;
    const licenseNumber =
      typeof body.licenseNumber === 'string' && body.licenseNumber.trim() ? body.licenseNumber.trim() : null;
    const assignedVehicleId =
      typeof body.assignedVehicleId === 'string' && body.assignedVehicleId.trim()
        ? body.assignedVehicleId.trim()
        : null;
    const isActive = body.isActive !== false;

    if (!fullName) {
      return NextResponse.json({ error: 'Driver full name is required' }, { status: 400 });
    }

    const cleanUsername = normalizeUsername(rawUsername);
    const authEmail = resolveAuthEmail(rawUsername);

    const adminClient = createAdminClient();
    let userId = id;

    if (!userId) {
      if (!cleanUsername || !authEmail) {
        return NextResponse.json({ error: 'Username or email is required for new driver' }, { status: 400 });
      }
      if (password.length < 6) {
        return NextResponse.json({ error: 'Password must be at least 6 characters' }, { status: 400 });
      }

      const { data: created, error: createErr } = await adminClient.auth.admin.createUser({
        email: authEmail,
        password,
        email_confirm: true,
        user_metadata: {
          role: 'DRIVER',
          username: cleanUsername,
          full_name: fullName,
        },
        app_metadata: {
          role: 'DRIVER',
        },
      });

      if (createErr || !created.user) {
        return NextResponse.json(
          { error: createErr?.message || 'Failed to create Auth account for driver' },
          { status: 400 }
        );
      }

      userId = created.user.id;
    } else {
      const updateAuthPayload: {
        email?: string;
        password?: string;
        email_confirm?: boolean;
        ban_duration?: string;
        user_metadata?: Record<string, any>;
      } = {
        email_confirm: true,
        ban_duration: isActive ? 'none' : '876000h',
        user_metadata: {
          role: 'DRIVER',
          username: cleanUsername || undefined,
          full_name: fullName,
        },
      };
      if (authEmail) updateAuthPayload.email = authEmail;
      if (password) {
        if (password.length < 6) {
          return NextResponse.json({ error: 'New password must be at least 6 characters' }, { status: 400 });
        }
        updateAuthPayload.password = password;
      }

      const { data: existingAuth } = await adminClient.auth.admin.getUserById(userId);
      if (existingAuth?.user) {
        const { error: updateAuthErr } = await adminClient.auth.admin.updateUserById(userId, updateAuthPayload);
        if (updateAuthErr) {
          return NextResponse.json({ error: updateAuthErr.message }, { status: 400 });
        }
      } else if (authEmail) {
        if (password.length < 6) {
          return NextResponse.json(
            { error: 'This existing profile is not yet linked to Supabase Auth. Provide a password (min 6 chars) or run the user migration.' },
            { status: 400 }
          );
        }
        const { error: linkErr } = await adminClient.auth.admin.createUser({
          id: userId,
          email: authEmail,
          password,
          email_confirm: true,
          ban_duration: isActive ? 'none' : '876000h',
          user_metadata: {
            role: 'DRIVER',
            username: cleanUsername,
            full_name: fullName,
          },
          app_metadata: {
            role: 'DRIVER',
          },
        });
        if (linkErr) {
          return NextResponse.json({ error: linkErr.message }, { status: 400 });
        }
      }
    }

    const coreProfile: Record<string, any> = {
      id: userId,
      name: fullName,
      phone,
      role: 'DRIVER',
      status: isActive ? 'ACTIVE' : 'INACTIVE',
      ...(id ? {} : { created_at: new Date().toISOString() }),
    };
    if (cleanUsername) coreProfile.username = cleanUsername;

    const fullProfile: Record<string, any> = {
      ...coreProfile,
      is_active: isActive,
      license_number: licenseNumber,
      assigned_vehicle_id: assignedVehicleId,
    };

    const { error: pFullErr } = await adminClient.from('profiles').upsert(fullProfile, { onConflict: 'id' });
    if (pFullErr) {
      const { error: pCoreErr } = await adminClient.from('profiles').upsert(coreProfile, { onConflict: 'id' });
      if (pCoreErr) {
        return NextResponse.json({ error: pCoreErr.message }, { status: 500 });
      }
    }

    const driverCode =
      'DRV-' +
      ((cleanUsername || fullName || userId.slice(0, 6))
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '')
        .slice(0, 10) || userId.slice(0, 6).toUpperCase());

    await adminClient.from('drivers').upsert(
      {
        id: userId,
        user_id: userId,
        driver_id_code: driverCode,
        vehicle_id: assignedVehicleId,
        status: isActive ? 'ACTIVE' : 'INACTIVE',
      },
      { onConflict: 'id' }
    );

    return NextResponse.json({
      driver: {
        id: userId,
        role: 'DRIVER',
        full_name: fullName,
        username: cleanUsername || undefined,
        phone: phone || undefined,
        license_number: licenseNumber || undefined,
        assigned_vehicle_id: assignedVehicleId || undefined,
        is_active: isActive,
      },
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Unexpected error saving driver' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const gate = await requireAdminSession();
  if (!gate.ok) {
    return NextResponse.json({ error: gate.error }, { status: gate.status });
  }

  try {
    const id = req.nextUrl.searchParams.get('id')?.trim();
    if (!id) {
      return NextResponse.json({ error: 'Driver id is required' }, { status: 400 });
    }
    if (id === gate.admin.userId) {
      return NextResponse.json({ error: 'Cannot delete currently signed-in admin account' }, { status: 400 });
    }

    const adminClient = createAdminClient();
    await adminClient.from('drivers').delete().or(`id.eq.${id},user_id.eq.${id}`);
    await adminClient.from('profiles').delete().eq('id', id);
    await adminClient.auth.admin.deleteUser(id).catch(() => null);

    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to delete driver' }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  const gate = await requireAdminSession();
  if (!gate.ok) {
    return NextResponse.json({ error: gate.error }, { status: gate.status });
  }

  try {
    const body = await req.json();
    const id = typeof body.id === 'string' ? body.id.trim() : '';
    const isActive = body.isActive !== false;
    if (!id) {
      return NextResponse.json({ error: 'Driver id is required' }, { status: 400 });
    }

    const adminClient = createAdminClient();
    await Promise.all([
      adminClient
        .from('profiles')
        .update({
          is_active: isActive,
          status: isActive ? 'ACTIVE' : 'INACTIVE',
          updated_at: new Date().toISOString(),
        })
        .eq('id', id),
      adminClient
        .from('drivers')
        .update({ status: isActive ? 'ACTIVE' : 'INACTIVE' })
        .or(`id.eq.${id},user_id.eq.${id}`),
      adminClient.auth.admin
        .updateUserById(id, {
          ban_duration: isActive ? 'none' : '876000h',
        })
        .catch(() => null),
    ]);

    return NextResponse.json({ success: true, isActive });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to update driver status' }, { status: 500 });
  }
}
