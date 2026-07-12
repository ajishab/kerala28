import { useEffect, useState } from 'preact/hooks';
import { EMOTE_KINDS, type EmoteKind } from '../protocol';

/** Mirrors the server's 1-per-2s-per-seat limit so players see the constraint
 *  instead of having frames silently dropped at the DO. */
export const EMOTE_COOLDOWN_MS = 2_000;

export const EMOTE_GLYPH: Record<EmoteKind, string> = {
  clap: '👏',
  laugh: '😂',
  cry: '😢',
  angry: '😠',
  wow: '😮',
  nice: '👍',
};

export interface EmotePickerProps {
  /** Returns true when the emote actually went out (socket open). */
  onEmote(kind: EmoteKind): boolean;
}

/** Exactly the six fixed kinds (spec §1.6/§4) — no free-form input exists
 *  anywhere in the app. */
export function EmotePicker({ onEmote }: EmotePickerProps) {
  const [cooling, setCooling] = useState(false);
  useEffect(() => {
    if (!cooling) return;
    const id = setTimeout(() => setCooling(false), EMOTE_COOLDOWN_MS);
    return () => clearTimeout(id);
  }, [cooling]);
  return (
    <div class="emote-picker" data-testid="emote-picker">
      {EMOTE_KINDS.map((kind) => (
        <button
          key={kind}
          class="emote-btn"
          data-testid={`emote-${kind}`}
          aria-label={`Send ${kind}`}
          disabled={cooling}
          onClick={() => {
            if (!cooling && onEmote(kind)) setCooling(true);
          }}
        >
          {EMOTE_GLYPH[kind]}
        </button>
      ))}
    </div>
  );
}
