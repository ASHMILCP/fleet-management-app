#!/usr/bin/env node
/**
 * One-time migration script: provisions existing FleetPro users (drivers + admin)
 * in Supabase Auth (`auth.users`) while preserving exact `public.profiles.id` UUIDs
 * so all trips, duty_sessions, fuel_expenses, and vehicle_odometer_logs remain linked.
 *
 * Usage:
 *   ADMIN_PASSWORD="StrongAdminPassword123" node scripts/migrate-users-to-auth.mjs
 *
 * Optional flags / env:
 *   ADMIN_EMAIL=admin@fleetpro.local
 *   ADMIN_USERNAME=admin
 *   DEFAULT_DRIVER_PASSWORD=FleetDriver@2026 (only used if a profile has missing or <6 char password)
 */

import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';

function loadEnvLocal() {
  const envPath = path.resolve(process.cwd(), '.env.local');
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim();
    if (!process.env[key]) process.env[key] = val;
  }
}

loadEnvLocal();

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const adminUsername = (process.env.ADMIN_USERNAME || 'admin').trim().toLowerCase();
const adminEmail = (process.env.ADMIN_EMAIL || `${adminUsername}@fleetpro.local`).trim().toLowerCase();
const adminPassword = (process.env.ADMIN_PASSWORD || '').trim();
const fallbackDriverPassword = (process.env.DEFAULT_DRIVER_PASSWORD || '').trim();

if (!supabaseUrl || !serviceRoleKey) {
  console.error('ERROR: NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in .env.local or env.');
  process.exit(1);
}

const adminClient = createClient(supabaseUrl, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

function toAuthEmail(usernameOrId) {
  const clean = String(usernameOrId || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/[^a-z0-9._@-]/g, '');
  return clean.includes('@') ? clean : `${clean}@fleetpro.local`;
}

async function main() {
  const { data: profiles, error: pErr } = await adminClient
    .from('profiles')
    .select('id, role, username, name, phone, status, password');

  if (pErr) {
    console.error('Failed reading public.profiles:', pErr.message);
    process.exit(1);
  }

  console.log(`Found ${(profiles || []).length} existing profile(s) in public.profiles.`);

  // 1. Migrate existing driver (or admin) profiles preserving exact UUIDs
  for (const profile of profiles || []) {
    const email = profile.role === 'ADMIN' && !profile.username
      ? adminEmail
      : toAuthEmail(profile.username || profile.id);

    const candidatePass =
      typeof profile.password === 'string' && profile.password.trim().length >= 6
        ? profile.password.trim()
        : profile.role === 'ADMIN'
        ? adminPassword
        : fallbackDriverPassword;

    const { data: existingAuth } = await adminClient.auth.admin.getUserById(profile.id);
    if (existingAuth?.user) {
      console.log(`SKIP (already in auth.users): ${profile.name || profile.username || profile.id} -> ${existingAuth.user.email}`);
      continue;
    }

    if (!candidatePass || candidatePass.length < 6) {
      console.warn(
        `WARN: Profile ${profile.username || profile.id} has no >=6 char password and no fallback env password was supplied; skipping.`
      );
      continue;
    }

    const { data: created, error: createErr } = await adminClient.auth.admin.createUser({
      id: profile.id,
      email,
      password: candidatePass,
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
      console.error(`FAIL (${profile.username || profile.id}):`, createErr.message);
    } else {
      console.log(`MIGRATED: ${profile.name || profile.username} (${created.user.id}) -> ${created.user.email}`);
    }
  }

  // 2. Ensure at least one ADMIN profile exists in both auth.users and public.profiles
  const hasAdmin = (profiles || []).some((p) => p.role === 'ADMIN');
  if (!hasAdmin) {
    if (!adminPassword || adminPassword.length < 6) {
      console.warn(
        'WARN: No ADMIN row exists in public.profiles. Re-run with ADMIN_PASSWORD="<min-6-chars>" to provision your admin Auth account.'
      );
      return;
    }

    const { data: createdAdmin, error: adminErr } = await adminClient.auth.admin.createUser({
      email: adminEmail,
      password: adminPassword,
      email_confirm: true,
      user_metadata: {
        role: 'ADMIN',
        username: adminUsername,
        full_name: 'Fleet Administrator',
      },
      app_metadata: {
        role: 'ADMIN',
      },
    });

    if (adminErr || !createdAdmin?.user) {
      console.error('Failed creating ADMIN Auth account:', adminErr?.message);
      process.exit(1);
    }

    const { error: upsertErr } = await adminClient.from('profiles').upsert(
      {
        id: createdAdmin.user.id,
        role: 'ADMIN',
        username: adminUsername,
        name: 'Fleet Administrator',
        status: 'ACTIVE',
      },
      { onConflict: 'id' }
    );

    if (upsertErr) {
      console.error('Created ADMIN Auth user, but public.profiles upsert failed:', upsertErr.message);
      process.exit(1);
    }

    console.log(`PROVISIONED ADMIN: ${createdAdmin.user.id} -> ${adminEmail}`);
  }
}

main().catch((err) => {
  console.error('Migration error:', err);
  process.exit(1);
});
