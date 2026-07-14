import { render, screen } from '@testing-library/preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SWEEP_MS, TRICK_HOLD_MS, TrickArea } from '../src/components/TrickArea';
import type { Cue, TrickRecord } from '../src/tableStore';
import { mkSeats } from './fixtures/server-msgs';

afterEach(() => vi.useRealTimers());

const seats = mkSeats();
const heldTrick: TrickRecord = {
  plays: [
    { seat: 0, card: 'JH' },
    { seat: 1, card: '9H' },
    { seat: 2, card: 'AH' },
    { seat: 3, card: '7H' },
  ],
  winner: 2,
  points: 5,
};
const oldTrick: TrickRecord = {
  plays: [
    { seat: 0, card: '9C' },
    { seat: 1, card: 'KC' },
    { seat: 2, card: '8C' },
    { seat: 3, card: 'QC' },
  ],
  winner: 3,
  points: 3,
};
const wonCue = (id: number): Cue => ({ id, event: { type: 'trick_won', seat: 2, points: 5 }, trick: heldTrick });
const replayProp = { trick: oldTrick, label: 'Trick 1 — Hand 1' };

describe('replay on the felt — composes with the staging machine, never forks it', () => {
  it('STEPPING BACK DURING AN ACTIVE HOLD: paints the replayed trick, not the held one — and the hold timer still expires underneath', () => {
    vi.useFakeTimers();
    const onCueDone = vi.fn();
    const { container } = render(
      <TrickArea self={0} trick={[]} cues={[wonCue(7)]} seats={seats} onCueDone={onCueDone} replay={replayProp} />,
    );
    // the felt belongs to the REPLAYED trick (clubs), not the held hearts
    expect(screen.getByLabelText('K♣')).toBeTruthy();
    expect(screen.queryByLabelText('A♥')).toBeNull();
    expect(container.querySelector('.trick-area')!.getAttribute('data-replay')).toBe('1');
    // replayed winner ringed, rest spent (the permanent held look)
    expect(container.querySelector('.trick-card.won .card')!.getAttribute('aria-label')).toBe('Q♣');
    expect(container.querySelectorAll('.trick-card.spent')).toHaveLength(3);
    // no sweep is ever painted in replay…
    act(() => {
      vi.advanceTimersByTime(TRICK_HOLD_MS + 10);
    });
    expect(container.querySelector('.trick-area')!.getAttribute('data-sweep')).toBeNull();
    // …but the cue machinery kept running underneath: the hold expires on time
    act(() => {
      vi.advanceTimersByTime(SWEEP_MS);
    });
    expect(onCueDone).toHaveBeenCalledWith(7);
  });

  it('exiting replay lands on the correct live paint (held trick while its cue is still queued)', () => {
    vi.useFakeTimers();
    const { container, rerender } = render(
      <TrickArea self={0} trick={[]} cues={[wonCue(8)]} seats={seats} onCueDone={vi.fn()} replay={replayProp} />,
    );
    rerender(<TrickArea self={0} trick={[]} cues={[wonCue(8)]} seats={seats} onCueDone={vi.fn()} replay={null} />);
    expect(screen.getByLabelText('A♥')).toBeTruthy(); // the held trick again
    expect(container.querySelector('.trick-area')!.getAttribute('data-replay')).toBeNull();
  });

  it('cue banners and the trump reveal are suppressed while replaying', () => {
    const bidCue: Cue = { id: 9, event: { type: 'bid', seat: 1, value: 16 } };
    const { rerender } = render(
      <TrickArea self={0} trick={[]} cues={[bidCue]} seats={seats} onCueDone={vi.fn()} replay={replayProp} />,
    );
    expect(screen.queryByText('Thankachen bids 16')).toBeNull();
    rerender(<TrickArea self={0} trick={[]} cues={[bidCue]} seats={seats} onCueDone={vi.fn()} replay={null} />);
    expect(screen.getByText('Thankachen bids 16')).toBeTruthy();
  });

  it('the replay chip names the trick and hand (text + icon, never color-only); a felt tap exits', () => {
    const onExitReplay = vi.fn();
    const { container } = render(
      <TrickArea self={0} trick={[]} cues={[]} seats={seats} onCueDone={vi.fn()} replay={replayProp} onExitReplay={onExitReplay} />,
    );
    const ctx = screen.getByTestId('trick-context');
    expect(ctx.textContent).toContain('Replay · Trick 1 — Hand 1');
    expect(ctx.textContent).toContain('Live ↗');
    act(() => (container.querySelector('.trick-area') as HTMLElement).click());
    expect(onExitReplay).toHaveBeenCalled();
  });

  it('replay prop absent: felt tap still skips cues exactly as before (default path untouched)', () => {
    const onCueDone = vi.fn();
    const bidCue: Cue = { id: 10, event: { type: 'bid', seat: 1, value: 16 } };
    const { container } = render(<TrickArea self={0} trick={[]} cues={[bidCue]} seats={seats} onCueDone={onCueDone} />);
    act(() => (container.querySelector('.trick-area') as HTMLElement).click());
    expect(onCueDone).toHaveBeenCalledWith(10);
  });
});
