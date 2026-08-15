/*
 * Stands in for the kind of "app context" composable most apps grow: a single
 * function that exposes every cookie the UI needs, called from anywhere that
 * needs one of them.
 */
export const COOKIE_NAMES = [
  'session',
  'device',
  'app_version',
  'locale',
  'currency',
  'region',
  'theme',
  'consent',
  'ab_variant',
  'referrer',
  'user_id',
  'access_token',
  'refresh_token',
  'last_search',
  'recent_view',
  'feature_flags',
  'timezone',
  'onboarding_seen',
  'banner_dismissed',
  'cart_id',
] as const;

export function useAppCookies() {
  return Object.fromEntries(
    COOKIE_NAMES.map(name => [name, useCookie<string | null>(name)]),
  );
}
