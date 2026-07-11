import type { GameTable } from './table-do';
import type { Matchmaker } from './matchmaker-do';

export interface Env {
  GAME_TABLE: DurableObjectNamespace<GameTable>;
  MATCHMAKER: DurableObjectNamespace<Matchmaker>;
  DEV_AUTH_SECRET: string;
  /** Matchmaker tuning overrides (strings; parsed with defaults). Tests set these. */
  MM_WINDOW_BASE?: string;
  MM_WINDOW_STEP?: string;
  MM_WINDOW_STEP_MS?: string;
}
