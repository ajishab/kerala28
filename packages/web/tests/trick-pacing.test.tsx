import { render, screen } from '@testing-library/preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CUE_MS,
  REVEAL_MS,
  STAGE_MS,
  SWEEP_MS,
  TRICK_HOLD_MS,
  TrickArea,
  cueHoldMs,
} from '../src/components/TrickArea';
import { TrumpBox } from '../src/components/TrumpBox';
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

/** A trick_won cue with its own trick record attached, exactly as the
 *  tableStore reducer creates it (Cue.trick, set once at cue creation). */
function trickWonCue(id: number, seat: 0 | 1 | 2 | 3, points: number, trick: TrickRecord | undefined): Cue {
  return { id, event: { type: 'trick_won', seat, points }, trick };
}

function mount(cues: Cue[]) {
  const onCueDone = vi.fn();
  const r = render(<TrickArea self={0} trick={[]} cues={cues} seats={seats} onCueDone={onCueDone} />);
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
  const cue: Cue = trickWonCue(3, 2, 5, lastTrick);

  it('paints the trick record attached to the cue (snapshot trick is already empty), rings the winner, dims the rest', () => {
    vi.useFakeTimers();
    const { container } = mount([cue]);
    expect(container.querySelectorAll('.trick-card')).toHaveLength(4);
    expect(container.querySelector('.trick-card.won .card')?.getAttribute('aria-label')).toBe('A♥');
    expect(container.querySelectorAll('.trick-card.spent')).toHaveLength(3);
    expect(screen.getByRole('status').textContent).toContain('takes the trick (+5)');
  });

  it('holds TRICK_HOLD_MS, sweeps toward the winner for SWEEP_MS, then dismisses', () => {
    vi.useFakeTimers();
    const { container, onCueDone } = mount([cue]);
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
    const { container, onCueDone } = mount([cue]);
    act(() => (container.querySelector('.trick-area') as HTMLElement).click());
    expect(onCueDone).toHaveBeenCalledWith(3);
  });

  it('without a trick record attached (reload mid-burst) it degrades to the plain CUE_MS banner', () => {
    vi.useFakeTimers();
    const noData = trickWonCue(3, 2, 5, undefined);
    const { onCueDone } = mount([noData]);
    act(() => {
      vi.advanceTimersByTime(CUE_MS + 10);
    });
    expect(onCueDone).toHaveBeenCalledWith(3);
  });

  it('regression: a SECOND queued trick_won cue does not bleed its cards/winner into the FIRST cue while the first is still current (the finding this closes)', () => {
    vi.useFakeTimers();
    const trick1: TrickRecord = lastTrick; // winner seat 2, A♥ on top
    const trick2: TrickRecord = {
      plays: [
        { seat: 0, card: '9C' },
        { seat: 1, card: 'KC' },
        { seat: 2, card: '8C' },
        { seat: 3, card: 'QC' },
      ],
      winner: 3, // a DIFFERENT winner/cards than trick1
      points: 3,
    };
    const cue1 = trickWonCue(10, 2, 5, trick1);
    const cue2 = trickWonCue(11, 3, 3, trick2);
    // Both cues are already queued (as they would be once the reducer has
    // processed a burst carrying two completed tricks) while cue1 is current.
    const { container, rerender } = mount([cue1, cue2]);
    expect(container.querySelector('.trick-card.won .card')?.getAttribute('aria-label')).toBe('A♥');
    expect(screen.getByRole('status').textContent).toContain('takes the trick (+5)');

    // Re-render with the SAME cue1 still current (identity/id unchanged) —
    // simulates more frames landing (and lastTrick moving on) while cue1's
    // own hold has not yet elapsed. The painted trick must not change.
    act(() => {
      vi.advanceTimersByTime(TRICK_HOLD_MS - 100);
    });
    rerender(
      <TrickArea self={0} trick={[]} cues={[cue1, cue2, trickWonCue(12, 1, 2, trick2)]} seats={seats} onCueDone={() => {}} />,
    );
    expect(container.querySelector('.trick-card.won .card')?.getAttribute('aria-label')).toBe('A♥');
    expect(screen.getByRole('status').textContent).toContain('takes the trick (+5)');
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

describe('TrumpBox reveal pop', () => {
  it('adds just-revealed while a trump_revealed cue is in flight', () => {
    const view = playingView({ trumpRevealed: true, trumpSuit: 'D' });
    const { container } = render(<TrumpBox view={view} justRevealed={true} />);
    expect(container.querySelector('.trump-glyph.just-revealed')).not.toBeNull();
    expect(container.querySelector('[data-testid="trump-revealed"]')!.textContent).toBe('♦');
  });
});

describe('staged reveals — plays buffered under a hold never land at once (the burst fix)', () => {
  const p1 = { seat: 1, card: '9C', afterReveal: false } as const;
  const p2 = { seat: 2, card: 'KC', afterReveal: false } as const;
  const p3 = { seat: 3, card: 'QC', afterReveal: false } as const;

  it('replays the diagnosed timeline: two plays buffered under a trick_won hold reveal one per STAGE_MS after the hold releases', () => {
    vi.useFakeTimers();
    const cue = trickWonCue(20, 2, 5, lastTrick);
    const onCueDone = vi.fn();
    // t=0: the trick-completing frame — snapshot trick already [], hold starts
    const { container, rerender } = render(
      <TrickArea self={0} trick={[]} cues={[cue]} seats={seats} onCueDone={onCueDone} />,
    );
    // t≈650 and t≈1300: two bot plays of the NEXT trick arrive under the hold
    act(() => {
      vi.advanceTimersByTime(650);
    });
    rerender(<TrickArea self={0} trick={[p1]} cues={[cue]} seats={seats} onCueDone={onCueDone} />);
    act(() => {
      vi.advanceTimersByTime(650);
    });
    rerender(<TrickArea self={0} trick={[p1, p2]} cues={[cue]} seats={seats} onCueDone={onCueDone} />);
    // still the held trick — buffered plays stay invisible
    expect(container.querySelectorAll('.trick-card')).toHaveLength(4);
    // t=2220: hold + sweep elapse; the parent dismisses the cue (reducer cueDone)
    act(() => {
      vi.advanceTimersByTime(TRICK_HOLD_MS + SWEEP_MS - 1300 + 10);
    });
    expect(onCueDone).toHaveBeenCalledWith(20);
    rerender(<TrickArea self={0} trick={[p1, p2]} cues={[]} seats={seats} onCueDone={onCueDone} />);
    // TODAY both buffered cards mount in this one commit. Staged: exactly ONE.
    expect(container.querySelectorAll('.trick-card')).toHaveLength(1);
    expect(container.querySelector('.trick-card.pos-left')).not.toBeNull(); // seat 1 for self 0
    act(() => {
      vi.advanceTimersByTime(STAGE_MS);
    });
    expect(container.querySelectorAll('.trick-card')).toHaveLength(2);
    expect(container.querySelector('.trick-card.pos-top')).not.toBeNull(); // seat 2
  });

  it('a live play arriving just after the catch-up finishes is itself staged — catch-up completion never re-opens the burst', () => {
    // The most common post-hold shape: exactly 2 plays buffer under the hold
    // (TRICK_HOLD_MS + SWEEP_MS = 2220ms vs the 650ms bot cadence), and the
    // 3rd, genuinely live play lands moments after the 2nd staged reveal.
    // A length-based "catch-up complete" reset paints it in the same breath
    // as card 2 — the exact burst symptom this task exists to fix.
    vi.useFakeTimers();
    const cue = trickWonCue(21, 2, 5, lastTrick);
    const onCueDone = vi.fn();
    const { container, rerender } = render(
      <TrickArea self={0} trick={[]} cues={[cue]} seats={seats} onCueDone={onCueDone} />,
    );
    rerender(<TrickArea self={0} trick={[p1]} cues={[cue]} seats={seats} onCueDone={onCueDone} />);
    rerender(<TrickArea self={0} trick={[p1, p2]} cues={[cue]} seats={seats} onCueDone={onCueDone} />);
    act(() => {
      vi.advanceTimersByTime(TRICK_HOLD_MS + SWEEP_MS + 10);
    });
    rerender(<TrickArea self={0} trick={[p1, p2]} cues={[]} seats={seats} onCueDone={onCueDone} />);
    expect(container.querySelectorAll('.trick-card')).toHaveLength(1); // burst: card 1 paints now
    act(() => {
      vi.advanceTimersByTime(STAGE_MS);
    });
    expect(container.querySelectorAll('.trick-card')).toHaveLength(2); // card 2 at +STAGE_MS
    // 50ms later — inside the pacing window — the live 3rd play arrives
    act(() => {
      vi.advanceTimersByTime(50);
    });
    rerender(<TrickArea self={0} trick={[p1, p2, p3]} cues={[]} seats={seats} onCueDone={onCueDone} />);
    // It must NOT paint in this commit: that would land it 50ms behind card 2.
    expect(container.querySelectorAll('.trick-card')).toHaveLength(2);
    act(() => {
      vi.advanceTimersByTime(STAGE_MS - 50); // a full STAGE_MS after card 2
    });
    expect(container.querySelectorAll('.trick-card')).toHaveLength(3);
  });

  it('degrades to zero added latency: a lone new play with nothing buffered paints in the same commit, no timer', () => {
    vi.useFakeTimers();
    const { container, rerender } = render(
      <TrickArea self={0} trick={[]} cues={[]} seats={seats} onCueDone={vi.fn()} />,
    );
    rerender(<TrickArea self={0} trick={[p1]} cues={[]} seats={seats} onCueDone={vi.fn()} />);
    expect(container.querySelectorAll('.trick-card')).toHaveLength(1);
    rerender(<TrickArea self={0} trick={[p1, p2]} cues={[]} seats={seats} onCueDone={vi.fn()} />);
    expect(container.querySelectorAll('.trick-card')).toHaveLength(2); // still instant — one at a time is live
  });

  it('tap-to-skip during catch-up snaps straight to the live trick', () => {
    vi.useFakeTimers();
    const { container, rerender } = render(
      <TrickArea self={0} trick={[]} cues={[]} seats={seats} onCueDone={vi.fn()} />,
    );
    rerender(<TrickArea self={0} trick={[p1, p2, p3]} cues={[]} seats={seats} onCueDone={vi.fn()} />);
    expect(container.querySelectorAll('.trick-card')).toHaveLength(1); // burst → staged
    act(() => (container.querySelector('.trick-area') as HTMLElement).click());
    expect(container.querySelectorAll('.trick-card')).toHaveLength(3); // skip-to-live
  });

  it('initial mount paints the whole trick — a welcome/resync snapshot is not a burst', () => {
    const { container } = render(
      <TrickArea self={0} trick={[p1, p2]} cues={[]} seats={seats} onCueDone={vi.fn()} />,
    );
    expect(container.querySelectorAll('.trick-card')).toHaveLength(2);
  });

  it('a wholesale trick reset (trick_won arrives mid-catch-up) snaps the stage down, never paints ghosts', () => {
    vi.useFakeTimers();
    const { container, rerender } = render(
      <TrickArea self={0} trick={[]} cues={[]} seats={seats} onCueDone={vi.fn()} />,
    );
    rerender(<TrickArea self={0} trick={[p1, p2, p3]} cues={[]} seats={seats} onCueDone={vi.fn()} />);
    rerender(<TrickArea self={0} trick={[]} cues={[]} seats={seats} onCueDone={vi.fn()} />);
    expect(container.querySelectorAll('.trick-card')).toHaveLength(0);
    act(() => {
      vi.advanceTimersByTime(STAGE_MS * 4); // no stale timers resurrect anything
    });
    expect(container.querySelectorAll('.trick-card')).toHaveLength(0);
  });
});

describe('trick context — who led and the suit to follow', () => {
  it('names the leader and shows the lead suit from the first painted play', () => {
    const { container } = render(
      <TrickArea
        self={0}
        trick={[{ seat: 1, card: '9H', afterReveal: false }]}
        cues={[]}
        seats={seats}
        leader={1}
        onCueDone={vi.fn()}
      />,
    );
    const ctx = screen.getByTestId('trick-context');
    expect(ctx.textContent).toContain('Thankachen led');
    expect(container.querySelector('.trick-context .lead-suit')!.textContent).toBe('♥');
    expect(container.querySelector('.trick-context .lead-suit.red')).not.toBeNull();
  });

  it('empty felt: says who leads next (server-said trickLeader), no suit yet', () => {
    const { container } = render(
      <TrickArea self={0} trick={[]} cues={[]} seats={seats} leader={2} onCueDone={vi.fn()} />,
    );
    expect(screen.getByTestId('trick-context').textContent).toContain('Kuriakose leads');
    expect(container.querySelector('.lead-suit')).toBeNull();
  });

  it('first-person copy when you lead', () => {
    render(<TrickArea self={0} trick={[]} cues={[]} seats={seats} leader={0} onCueDone={vi.fn()} />);
    expect(screen.getByTestId('trick-context').textContent).toContain('You lead');
  });

  it('during a trick_won hold it reflects the HELD trick, not buffered next-trick plays', () => {
    vi.useFakeTimers();
    const cue = trickWonCue(30, 2, 5, lastTrick); // lastTrick: led by seat 0 (You), hearts
    render(
      <TrickArea
        self={0}
        trick={[{ seat: 1, card: '9C', afterReveal: false }]}
        cues={[cue]}
        seats={seats}
        leader={1}
        onCueDone={vi.fn()}
      />,
    );
    const ctx = screen.getByTestId('trick-context');
    expect(ctx.textContent).toContain('You led');
    expect(ctx.querySelector('.lead-suit')!.textContent).toBe('♥'); // not the buffered club
  });

  it('hidden with no leader and an empty felt (pre-playing phases)', () => {
    render(<TrickArea self={0} trick={[]} cues={[]} seats={seats} onCueDone={vi.fn()} />);
    expect(screen.queryByTestId('trick-context')).toBeNull();
  });
});
