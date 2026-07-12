import type { GameEvent } from '@kerala28/engine';
import type { StorageLike } from './auth';

/** Dependency-free WebAudio table sounds. Default OFF; toggle persisted under
 *  k28.sound.v1 ('1'/'0'). The AudioContext is created lazily on the first
 *  play() while enabled and resumed on the first user gesture (autoplay
 *  policy). Synthesis only — no assets, no network. Audio must never break
 *  the game: play() swallows every failure. */

export const SOUND_KEY = 'k28.sound.v1';

export type SoundKind = 'deal' | 'play' | 'trick' | 'reveal' | 'end';

/** Pure event→sound map. Reads event tags only — never re-derives game facts. */
export function soundForEvent(e: GameEvent): SoundKind | null {
  switch (e.type) {
    case 'dealt':
      return 'deal';
    case 'played':
      return 'play';
    case 'trick_won':
      return 'trick';
    case 'trump_revealed':
      return 'reveal';
    case 'match_won':
      return 'end';
    default:
      return null;
  }
}

interface OscLike {
  type: string;
  frequency: { value: number };
  connect(node: unknown): void;
  start(at: number): void;
  stop(at: number): void;
}
interface GainLike {
  gain: {
    setValueAtTime(v: number, at: number): void;
    linearRampToValueAtTime(v: number, at: number): void;
    exponentialRampToValueAtTime(v: number, at: number): void;
  };
  connect(node: unknown): void;
}
export interface AudioContextLike {
  currentTime: number;
  state: string;
  destination: unknown;
  resume(): Promise<void>;
  createOscillator(): OscLike;
  createGain(): GainLike;
}

export interface SoundPlayer {
  enabled(): boolean;
  setEnabled(on: boolean): void;
  play(kind: SoundKind): void;
}

export interface SoundDeps {
  storage?: StorageLike;
  createContext?: () => AudioContextLike;
  win?: Pick<Window, 'addEventListener'>;
}

interface Note {
  at: number; // seconds after now
  freq: number;
  dur: number; // seconds
  peak: number; // gain peak (keep tasteful/quiet)
  type: string;
}

/** Tasteful, quiet synth sketches: riffle, tap, two-note take, brass sting,
 *  end arpeggio. All triangle/square envelopes, peaks <= 0.12. */
const SCHEDULES: Record<SoundKind, Note[]> = {
  deal: [
    { at: 0, freq: 1800, dur: 0.05, peak: 0.06, type: 'square' },
    { at: 0.07, freq: 2100, dur: 0.05, peak: 0.06, type: 'square' },
    { at: 0.14, freq: 1900, dur: 0.05, peak: 0.06, type: 'square' },
    { at: 0.21, freq: 2200, dur: 0.05, peak: 0.06, type: 'square' },
  ],
  play: [{ at: 0, freq: 320, dur: 0.08, peak: 0.12, type: 'triangle' }],
  trick: [
    { at: 0, freq: 392, dur: 0.12, peak: 0.1, type: 'triangle' },
    { at: 0.1, freq: 523, dur: 0.18, peak: 0.1, type: 'triangle' },
  ],
  reveal: [
    { at: 0, freq: 523, dur: 0.45, peak: 0.09, type: 'triangle' },
    { at: 0, freq: 659, dur: 0.45, peak: 0.07, type: 'triangle' },
    { at: 0.1, freq: 784, dur: 0.4, peak: 0.07, type: 'triangle' },
  ],
  end: [
    { at: 0, freq: 523, dur: 0.15, peak: 0.1, type: 'triangle' },
    { at: 0.14, freq: 659, dur: 0.15, peak: 0.1, type: 'triangle' },
    { at: 0.28, freq: 784, dur: 0.15, peak: 0.1, type: 'triangle' },
    { at: 0.42, freq: 1046, dur: 0.3, peak: 0.1, type: 'triangle' },
  ],
};

export function createSoundPlayer(deps: SoundDeps = {}): SoundPlayer {
  const storage = deps.storage ?? localStorage;
  const win = deps.win ?? window;
  let ctx: AudioContextLike | null = null;
  let on = storage.getItem(SOUND_KEY) === '1';

  const ensureCtx = (): AudioContextLike =>
    (ctx ??= (deps.createContext ?? (() => new AudioContext() as unknown as AudioContextLike))());

  // Autoplay policy: a context created outside a gesture starts 'suspended';
  // the first pointer anywhere (including the toggle itself) unlocks it.
  win.addEventListener('pointerdown', () => {
    if (ctx !== null && ctx.state === 'suspended') void ctx.resume();
  });

  return {
    enabled: () => on,
    setEnabled(v: boolean) {
      on = v;
      storage.setItem(SOUND_KEY, v ? '1' : '0');
    },
    play(kind: SoundKind) {
      if (!on) return;
      try {
        const c = ensureCtx();
        if (c.state === 'suspended') void c.resume();
        const now = c.currentTime;
        for (const n of SCHEDULES[kind]) {
          const osc = c.createOscillator();
          const gain = c.createGain();
          osc.type = n.type;
          osc.frequency.value = n.freq;
          gain.gain.setValueAtTime(0, now + n.at);
          gain.gain.linearRampToValueAtTime(n.peak, now + n.at + 0.01);
          gain.gain.exponentialRampToValueAtTime(0.0001, now + n.at + n.dur);
          osc.connect(gain);
          gain.connect(c.destination);
          osc.start(now + n.at);
          osc.stop(now + n.at + n.dur + 0.02);
        }
      } catch {
        // audio must never break the game
      }
    },
  };
}

let singleton: SoundPlayer | null = null;
/** App-wide player (Table's default when no test player is injected). */
export function defaultSoundPlayer(): SoundPlayer {
  return (singleton ??= createSoundPlayer());
}
