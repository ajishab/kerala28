/** Build-time configuration. All values arrive via Vite's VITE_* env vars;
 *  readConfig is pure so tests can exercise every combination. */

export interface AppConfig {
  /** Server origin, no trailing slash. '' = same-origin (Vite dev proxy). */
  apiBase: string;
  supabaseUrl: string | null;
  supabaseKey: string | null;
  /** Continue-with-Google gate. Off unless VITE_OAUTH_GOOGLE === 'true', so a
   *  build never renders the button before the Google provider is configured. */
  oauthGoogle: boolean;
}

export function readConfig(env: Record<string, string | undefined>): AppConfig {
  const apiBase = (env.VITE_API_URL ?? '').trim().replace(/\/+$/, '');
  const supabaseUrl = (env.VITE_SUPABASE_URL ?? '').trim() || null;
  const supabaseKey = (env.VITE_SUPABASE_PUBLISHABLE_KEY ?? '').trim() || null;
  const oauthGoogle = (env.VITE_OAUTH_GOOGLE ?? '').trim() === 'true';
  return { apiBase, supabaseUrl, supabaseKey, oauthGoogle };
}

/** True when the Supabase anonymous-auth path is configured; otherwise the
 *  guest dev-token fallback (POST /api/guest) is used. Build-env-driven —
 *  never a runtime fallback on error. */
export function hasSupabase(cfg: AppConfig): boolean {
  return cfg.supabaseUrl !== null && cfg.supabaseKey !== null;
}

export function httpUrl(cfg: AppConfig, path: string): string {
  return `${cfg.apiBase}${path}`;
}

/** ws(s):// URL for a server path. Uses apiBase when set, else the page
 *  origin (dev proxy). http→ws, https→wss. */
export function wsUrl(cfg: AppConfig, path: string, locationOrigin: string): string {
  const base = cfg.apiBase || locationOrigin;
  return `${base.replace(/^http/, 'ws')}${path}`;
}

export const CONFIG: AppConfig = readConfig(import.meta.env as Record<string, string | undefined>);
