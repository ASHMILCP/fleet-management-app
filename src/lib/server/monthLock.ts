import { createAdminClient } from '@/lib/supabase/admin';

type AdminClient = ReturnType<typeof createAdminClient>;

/** Returns true when the YYYY-MM month of `dateOrMonth` has been closed by the admin. */
export async function isMonthLocked(admin: AdminClient, dateOrMonth: string | null | undefined): Promise<boolean> {
  const month = String(dateOrMonth || '').slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(month)) return false;
  const { data, error } = await admin.from('month_locks').select('is_locked').eq('month', month).maybeSingle();
  if (error) return false; // table not created yet → nothing is locked
  return Boolean(data?.is_locked);
}

export function lockedMessage(dateOrMonth: string) {
  return `${String(dateOrMonth).slice(0, 7)} is closed. Unlock the month in Accounts → Bills & Automation (with a reason) before changing it.`;
}
