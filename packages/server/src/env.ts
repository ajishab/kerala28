import type { GameTableV2 } from './table-do';
import type { Matchmaker } from './matchmaker-do';

export interface Env {
  GAME_TABLE_V2: DurableObjectNamespace<GameTableV2>;
  MATCHMAKER: DurableObjectNamespace<Matchmaker>;
  DEV_AUTH_SECRET: string;
  /** Supabase project URL + service_role key. Both optional: when absent the
   *  server runs database-less (all persistence no-ops). Set via wrangler
   *  secrets in deployment, .dev.vars locally. */
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_KEY?: string;
  /** Matchmaker tuning overrides (strings; parsed with defaults). Tests set these. */
  MM_WINDOW_BASE?: string;
  MM_WINDOW_STEP?: string;
  MM_WINDOW_STEP_MS?: string;
}
