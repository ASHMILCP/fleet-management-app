import { createClient as createSupabaseAdminClient, type SupabaseClient } from '@supabase/supabase-js';
import { createClient as createServerSupabaseClient } from './server';

const DEFAULT_SUPABASE_URL = 'https://fxtjhnpdiheosuvfargg.supabase.co';

export function createAdminClient(): SupabaseClient {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || DEFAULT_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!serviceRoleKey) {
    throw new Error(
      'SUPABASE_SERVICE_ROLE_KEY is missing from server environment variables. Add it in .env.local to manage Auth users and reset passwords.'
    );
  }

  return createSupabaseAdminClient(supabaseUrl, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

export interface VerifiedUserContext {
  userId: string;
  email: string;
  role: 'ADMIN' | 'DRIVER';
  username: string;
  fullName: string;
}

export interface VerifiedAdminContext {
  userId: string;
  email: string;
  username: string;
  fullName: string;
}

export async function requireActiveUserSession(): Promise<
  | { ok: true; user: VerifiedUserContext }
  | { ok: false; status: 401 | 403; error: string }
> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return { ok: false, status: 401, error: 'Authentication required' };
  }

  // Use service role if available to tolerate schema drift between status/is_active and name/full_name,
  // falling back to user's own SSR client.
  const queryClient = process.env.SUPABASE_SERVICE_ROLE_KEY
    ? createAdminClient()
    : supabase;

  const { data: profile, error: profileError } = await queryClient
    .from('profiles')
    .select('*')
    .eq('id', user.id)
    .maybeSingle();

  if (profileError || !profile) {
    return { ok: false, status: 403, error: 'Profile not found' };
  }

  const isInactive =
    (profile.status && profile.status !== 'ACTIVE') ||
    profile.is_active === false;

  if (isInactive) {
    return { ok: false, status: 403, error: 'Account is deactivated' };
  }

  return {
    ok: true,
    user: {
      userId: user.id,
      email: user.email || '',
      role: profile.role === 'ADMIN' ? 'ADMIN' : 'DRIVER',
      username: profile.username || user.email?.split('@')[0] || 'user',
      fullName: profile.full_name || profile.name || 'Fleet User',
    },
  };
}

export async function requireAdminSession(): Promise<
  | { ok: true; admin: VerifiedAdminContext }
  | { ok: false; status: 401 | 403; error: string }
> {
  const gate = await requireActiveUserSession();
  if (!gate.ok) return gate;

  if (gate.user.role !== 'ADMIN') {
    return { ok: false, status: 403, error: 'Admin access required' };
  }

  return {
    ok: true,
    admin: {
      userId: gate.user.userId,
      email: gate.user.email,
      username: gate.user.username,
      fullName: gate.user.fullName,
    },
  };
}
