export const FLEET_AUTH_DOMAIN = 'fleetpro.local';

const LEGACY_LOCAL_USERNAMES = new Set(['admin', 'ramesh']);

export function normalizeUsername(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/[^a-z0-9._-]/g, '');
}

/**
 * Resolves either an explicit email address or a plain username into
 * the Supabase Auth login email (`<username>@fleetpro.local`).
 */
export function resolveAuthEmail(usernameOrEmail: string): string {
  const trimmed = usernameOrEmail.trim().toLowerCase();
  if (!trimmed) return '';
  if (trimmed.includes('@')) return trimmed;
  const cleanUser = normalizeUsername(trimmed);
  return cleanUser ? `${cleanUser}@${FLEET_AUTH_DOMAIN}` : '';
}

export function extractUsernameFromEmail(email?: string | null): string {
  if (!email) return '';
  const trimmed = email.trim().toLowerCase();
  const atIndex = trimmed.indexOf('@');
  if (atIndex === -1) return trimmed;
  return trimmed.slice(0, atIndex);
}

export function isLegacySeedUsername(username?: string | null): boolean {
  if (!username) return false;
  return LEGACY_LOCAL_USERNAMES.has(username.trim().toLowerCase());
}
