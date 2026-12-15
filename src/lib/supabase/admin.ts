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

export interface VerifiedAdminContext {
  userId: string;
  email: string;
  username: string;
  fullName: string;
}

export async function requireAdminSession(): Promise<
  | { ok: true; admin: VerifiedAdminContext }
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

  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('id, role, status, name, username')
    .eq('id', user.id)
    .maybeSingle();

  if (profileError || !profile) {
    return { ok: false, status: 403, error: 'Profile not found' };
  }

  if (profile.status && profile.status !== 'ACTIVE') {
    return { ok: false, status: 403, error: 'Account is deactivated' };
  }

  if (profile.role !== 'ADMIN') {
    return { ok: false, status: 403, error: 'Admin access required' };
  }

  return {
    ok: true,
    admin: {
      userId: user.id,
      email: user.email || '',
      username: profile.username || 'admin',
      fullName: profile.name || 'Fleet Administrator',
    },
  };
}
