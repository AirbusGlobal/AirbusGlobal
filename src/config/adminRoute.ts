/**
 * Unified Admin Console Route Configuration
 *
 * Admin lives at /admin and /admin/* inside the single AirBus web application.
 * Legacy /admin-portal-k7x2q9 paths redirect to /admin.
 */
export const ADMIN_PORTAL_PATH = '/admin';
export const ADMIN_ALIAS_PATH = '/admin';
export const LEGACY_ADMIN_PORTAL_PATH = '/admin-portal-k7x2q9';

export type AdminSubTab =
  | 'queue'
  | 'review-queue'
  | 'wallets'
  | 'ads'
  | 'plans'
  | 'listings'
  | 'media'
  | 'users'
  | 'reports'
  | 'reviews'
  | 'audit'
  | 'posts'
  | 'withdrawals'
  | 'settings'
  | 'treasury'
  | 'dormant'
  | 'negotiations'
  | 'trip-dating'
  | 'plus-local';

const VALID_ADMIN_SUBTABS = new Set<AdminSubTab>([
  'queue',
  'review-queue',
  'wallets',
  'ads',
  'plans',
  'listings',
  'media',
  'users',
  'reports',
  'reviews',
  'audit',
  'posts',
  'withdrawals',
  'settings',
  'treasury',
  'dormant',
  'negotiations',
  'trip-dating',
  'plus-local',
]);

/**
 * Checks whether the current pathname targets /admin or /admin/* (or /AirbusGlobal/admin/*).
 */
export function isAdminRoute(pathname: string = typeof window !== 'undefined' ? window.location.pathname : '/'): boolean {
  const cleanPath = ('/' + pathname.replace(/^\/+/, '')).replace(/\/+$/, '') || '/';
  return /^\/(?:AirbusGlobal\/)?admin(?:\/|$)/i.test(cleanPath);
}

/**
 * Checks whether the pathname is the retired standalone /admin-portal-k7x2q9* path.
 */
export function isLegacyAdminPortalRoute(pathname: string = typeof window !== 'undefined' ? window.location.pathname : '/'): boolean {
  const cleanPath = ('/' + pathname.replace(/^\/+/, '')).replace(/\/+$/, '') || '/';
  return /^\/(?:AirbusGlobal\/)?admin-portal-k7x2q9(?:\/|$)/i.test(cleanPath);
}

/**
 * Parses /admin/<subTab> into a valid AdminDashboard tab identifier.
 */
export function getAdminTabFromPath(pathname: string = typeof window !== 'undefined' ? window.location.pathname : '/'): AdminSubTab {
  const cleanPath = ('/' + pathname.replace(/^\/+/, '')).replace(/\/+$/, '');
  const match = cleanPath.match(/^\/(?:AirbusGlobal\/)?admin\/([^/]+)/i);
  if (!match) return 'queue';
  const seg = match[1].toLowerCase();
  if (seg === 'payments') return 'queue';
  if (VALID_ADMIN_SUBTABS.has(seg as AdminSubTab)) {
    return seg as AdminSubTab;
  }
  return 'queue';
}

/**
 * Returns the root-normalized base prefix (never a relative './' prefix) so /admin resolves cleanly.
 */
export function getNormalizedBasePrefix(pathname: string = typeof window !== 'undefined' ? window.location.pathname : '/'): string {
  if (pathname.startsWith('/AirbusGlobal')) {
    return '/AirbusGlobal';
  }
  const base = import.meta.env.BASE_URL || '/';
  if (!base || base === '/' || base === './' || base === '.') {
    return '';
  }
  const leading = base.startsWith('/') ? base : `/${base}`;
  return leading.replace(/\/+$/, '');
}

/**
 * Returns the full navigation path for the unified /admin route or /admin/<subTab>.
 */
export function getAdminPortalHref(subTab?: string): string {
  const prefix = getNormalizedBasePrefix();
  if (subTab && subTab !== 'queue') {
    return `${prefix}${ADMIN_PORTAL_PATH}/${encodeURIComponent(subTab)}`;
  }
  return `${prefix}${ADMIN_PORTAL_PATH}`;
}
