import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

export async function updateSession(request: NextRequest) {
  let supabaseResponse = NextResponse.next({
    request,
  });

  const pathname = request.nextUrl.pathname;
  const isAdminPath = pathname.startsWith('/admin');
  const isAdminApiPath = pathname.startsWith('/api/admin');
  const isDriverPath = pathname.startsWith('/driver');
  const isProtectedPath = isAdminPath || isAdminApiPath || isDriverPath;

  const DEFAULT_SUPABASE_URL = 'https://fxtjhnpdiheosuvfargg.supabase.co';
  const DEFAULT_SUPABASE_KEY = 'sb_publishable_S-fybHl9ZAnFlzy78y-LCg_vspiZP4K';
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || DEFAULT_SUPABASE_URL;
  const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || DEFAULT_SUPABASE_KEY;

  if (!supabaseUrl || supabaseUrl.includes('sample-fleet-app') || supabaseUrl.includes('your-project-id')) {
    if (isAdminApiPath) {
      return NextResponse.json({ error: 'Supabase not configured' }, { status: 401 });
    }
    if (isProtectedPath || pathname === '/') {
      const url = request.nextUrl.clone();
      url.pathname = '/login';
      return NextResponse.redirect(url);
    }
    return supabaseResponse;
  }

  const supabase = createServerClient(supabaseUrl, supabaseKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet: Array<{ name: string; value: string; options?: any }>) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        supabaseResponse = NextResponse.next({
          request,
        });
        cookiesToSet.forEach(({ name, value, options }) =>
          supabaseResponse.cookies.set(name, value, options)
        );
      },
    },
  });

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    if (isAdminApiPath) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }
    if (isProtectedPath || pathname === '/') {
      const url = request.nextUrl.clone();
      url.pathname = '/login';
      const redirectRes = NextResponse.redirect(url);
      if (request.cookies.has('fleet_demo_role')) {
        redirectRes.cookies.delete('fleet_demo_role');
      }
      return redirectRes;
    }
    return supabaseResponse;
  }

  // Authoritative role & active check strictly from public.profiles (never fall back to mutable user_metadata.role)
  let { data: profile } = await supabase
    .from('profiles')
    .select('role, status')
    .eq('id', user.id)
    .maybeSingle() as { data: { role?: string; status?: string; is_active?: boolean } | null };

  if (!profile) {
    // Fallback query if schema uses only status (without is_active) or only is_active (without status)
    const fallback = await supabase
      .from('profiles')
      .select('role, status')
      .eq('id', user.id)
      .maybeSingle();
    if (fallback.data) {
      profile = { ...fallback.data, is_active: true };
    }
  }

  if (
    !profile ||
    (profile.status && profile.status !== 'ACTIVE') ||
    profile.is_active === false
  ) {
    if (isAdminApiPath) {
      return NextResponse.json({ error: 'Account inactive or profile missing' }, { status: 403 });
    }
    if (pathname === '/login') {
      // Allow /login to render error state without creating a redirect loop
      return supabaseResponse;
    }
    if (isProtectedPath || pathname === '/') {
      const url = request.nextUrl.clone();
      url.pathname = '/login';
      url.searchParams.set('error', !profile ? 'missing_profile' : 'inactive');
      return NextResponse.redirect(url);
    }
    return supabaseResponse;
  }

  const userRole: 'ADMIN' | 'DRIVER' = profile.role === 'ADMIN' ? 'ADMIN' : 'DRIVER';

  if (isAdminApiPath && userRole !== 'ADMIN') {
    return NextResponse.json({ error: 'Admin access required' }, { status: 403 });
  }

  if (isAdminPath && userRole !== 'ADMIN') {
    const url = request.nextUrl.clone();
    url.pathname = '/driver';
    return NextResponse.redirect(url);
  }

  if (pathname === '/login' || pathname === '/') {
    const url = request.nextUrl.clone();
    url.pathname = userRole === 'ADMIN' ? '/admin' : '/driver';
    return NextResponse.redirect(url);
  }

  if (request.cookies.has('fleet_demo_role')) {
    supabaseResponse.cookies.delete('fleet_demo_role');
  }

  return supabaseResponse;
}
