import { render, screen } from '@testing-library/preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CUE_MS,
  REVEAL_MS,
  SWEEP_MS,
  TRICK_HOLD_MS,
  TrickArea,
  cueHoldMs,
} from '../src/components/TrickArea';
import { StatusStrip } from '../src/components/StatusStrip';
import type { Cue, TrickRecord } from '../src/tableStore';
import { mkSeats, playingView } from './fixtures/server-msgs';

afterEach(() => vi.useRealTimers());

const seats = mkSeats();
const lastTrick: TrickRecord = {
  plays: [
    { seat: 0, card: 'JH' },
    { seat: 1, card: '9H' },
    { seat: 2, card: 'AH' },
    { seat: 3, card: '7H' },
  ],
  winner: 2, // partner of self(0) → top → sweep direction 'top'
  points: 5,
};

function mount(cues: Cue[], last: TrickRecord | null = null) {
  const onCueDone = vi.fn();
  const r = render(
    <TrickArea self={0} trick={[]} lastTrick={last} cues={cues} seats={seats} onCueDone={onCueDone} />,
  );
  return { ...r, onCueDone };
}

describe('cueHoldMs — the per-event pacing contract', () => {
  it('holds trick_won for TRICK_HOLD_MS + SWEEP_MS, manual reveals for REVEAL_MS, the rest for CUE_MS', () => {
    expect(cueHoldMs({ type: 'trick_won', seat: 0, points: 5 })).toBe(TRICK_HOLD_MS + SWEEP_MS);
    expect(cueHoldMs({ type: 'trump_revealed', card: 'JD', by: 1, auto: false })).toBe(REVEAL_MS);
    expect(cueHoldMs({ type: 'trump_revealed', card: 'JD', by: 1, auto: true })).toBe(CUE_MS);
    expect(cueHoldMs({ type: 'bid', seat: 1, value: 16 })).toBe(CUE_MS);
  });
});

describe('ordinary and silent cues', () => {
  it('a bid banner auto-dismisses after CUE_MS', () => {
    vi.useFakeTimers();
    const { onCueDone } = mount([{ id: 1, event: { type: 'bid', seat: 1, value: 16 } }]);
    expect(screen.getByRole('status').textContent).toContain('Thankachen bids 16');
    act(() => {
      vi.advanceTimersByTime(CUE_MS + 10);
    });
    expect(onCueDone).toHaveBeenCalledWith(1);
  });

  it('played cues stay silent — fast-forwarded immediately (the landing card IS the cue)', () => {
    const { onCueDone } = mount([{ id: 2, event: { type: 'played', seat: 1, card: '9H' } }]);
    expect(onCueDone).toHaveBeenCalledWith(2);
  });
});

describe('trick_won hold — the held-trick render buffer', () => {
  const cue: Cue = { id: 3, event: { type: 'trick_won', seat: 2, points: 5 } };

  it('paints lastTrick (snapshot trick is already empty), rings the winner, dims the rest', () => {
    vi.useFakeTimers();
    const { container } = mount([cue], lastTrick);
    expect(container.querySelectorAll('.trick-card')).toHaveLength(4);
    expect(container.querySelector('.trick-card.won .card')?.getAttribute('aria-label')).toBe('A♥');
    expect(container.querySelectorAll('.trick-card.spent')).toHaveLength(3);
    expect(screen.getByRole('status').textContent).toContain('takes the trick (+5)');
  });

  it('holds TRICK_HOLD_MS, sweeps toward the winner for SWEEP_MS, then dismisses', () => {
    vi.useFakeTimers();
    const { container, onCueDone } = mount([cue], lastTrick);
    act(() => {
      vi.advanceTimersByTime(TRICK_HOLD_MS - 10);
    });
    expect(container.querySelector('.trick-area')?.getAttribute('data-sweep')).toBeNull();
    expect(onCueDone).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(20);
    });
    expect(container.querySelector('.trick-area')?.getAttribute('data-sweep')).toBe('top');
    act(() => {
      vi.advanceTimersByTime(SWEEP_MS);
    });
    expect(onCueDone).toHaveBeenCalledWith(3);
  });

  it('tap-to-skip: a click during the hold dismisses immediately', () => {
    vi.useFakeTimers();
    const { container, onCueDone } = mount([cue], lastTrick);
    act(() => (container.querySelector('.trick-area') as HTMLElement).click());
    expect(onCueDone).toHaveBeenCalledWith(3);
  });

  it('without a lastTrick (reload mid-burst) it degrades to the plain CUE_MS banner', () => {
    vi.useFakeTimers();
    const { onCueDone } = mount([cue], null);
    act(() => {
      vi.advanceTimersByTime(CUE_MS + 10);
    });
    expect(onCueDone).toHaveBeenCalledWith(3);
  });
});

describe('trump reveal — nilavilakku for manual calls, quiet for auto', () => {
  it('manual reveal renders the actual card + caller, held REVEAL_MS', () => {
    vi.useFakeTimers();
    const { onCueDone } = mount([{ id: 4, event: { type: 'trump_revealed', card: 'JD', by: 1, auto: false } }]);
    const reveal = screen.getByTestId('trump-reveal');
    expect(reveal.textContent).toContain('J♦');
    expect(reveal.textContent).toContain('Thankachen calls trump');
    act(() => {
      vi.advanceTimersByTime(REVEAL_MS - 10);
    });
    expect(onCueDone).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(20);
    });
    expect(onCueDone).toHaveBeenCalledWith(4);
  });

  it('auto reveal uses the plain banner at CUE_MS — no lamp flare', () => {
    vi.useFakeTimers();
    const { onCueDone } = mount([{ id: 5, event: { type: 'trump_revealed', card: 'JD', by: 1, auto: true } }]);
    expect(screen.queryByTestId('trump-reveal')).toBeNull();
    expect(screen.getByRole('status').textContent).toContain('calls trump');
    act(() => {
      vi.advanceTimersByTime(CUE_MS + 10);
    });
    expect(onCueDone).toHaveBeenCalledWith(5);
  });
});

describe('hand_scored stays overlay-owned', () => {
  it('TrickArea neither times out nor click-dismisses a hand_scored cue', () => {
    vi.useFakeTimers();
    const result = { hand: 1, bidder: 0 as const, bid: 16, points: 19, made: true, delta: 1, cot: false };
    const { container, onCueDone } = mount([{ id: 6, event: { type: 'hand_scored', result } }]);
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    act(() => (container.querySelector('.trick-area') as HTMLElement).click());
    expect(onCueDone).not.toHaveBeenCalled();
  });
});

describe('StatusStrip reveal pop', () => {
  it('adds just-revealed while a trump_revealed cue is in flight', () => {
    const view = playingView({ trumpRevealed: true, trumpSuit: 'D' });
    const { container } = render(<StatusStrip view={view} seats={seats} justRevealed={true} />);
    expect(container.querySelector('.trump-glyph.just-revealed')).not.toBeNull();
  });
});
