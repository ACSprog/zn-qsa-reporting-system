/**
 * Which environment this build belongs to: "test" (zn-qsa-reporting-system-test, for trying
 * changes) or "live" (qsareport.zambia-airways.com, real reports).
 *
 * Set by VITE_APP_ENV in the environment file the site is built with (.env.test or .env.live,
 * see docs/ENVIRONMENTS.md). Anything that is not exactly "live" is treated as test, so a build
 * with a missing setting can never pass itself off as the live system.
 */
export type AppEnvironment = 'test' | 'live';

export const APP_ENV: AppEnvironment = import.meta.env.VITE_APP_ENV === 'live' ? 'live' : 'test';
export const IS_LIVE = APP_ENV === 'live';

/** Name shown in authenticator apps, so test and live codes are never confused on a phone */
export const AUTHENTICATOR_ISSUER = IS_LIVE ? 'Zambia Airways QSA' : 'Zambia Airways QSA (Test)';

/** Public address of the live system (used in documentation and as a fallback for links) */
export const LIVE_SITE_URL = 'https://qsareport.zambia-airways.com';

/** Address of the site the user is on now (links in e-mails point back to it) */
export function siteUrl(): string {
  return typeof window !== 'undefined' ? window.location.origin : LIVE_SITE_URL;
}
