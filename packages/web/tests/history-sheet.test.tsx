import { render, screen } from '@testing-library/preact';
import { act } from 'preact/test-utils';
import { describe, expect, it, vi } from 'vitest';
import { HistorySheet } from '../src/components/HistorySheet';
import { TableView } from '../src/screens/Table';
import { initialTableState, type HandRecord, type TableUiState, type TrickRecord } from '../src/tableStore';
import { mkSeats, playingView } from './fixtures/server-msgs';

const trick: TrickRecord = {
  plays: [
    { seat: 0, card: 'JH' },
    { seat: 1, card: '9H' },
    { seat: 2, card: 'AH' },
    { seat: 3, card: '7H' },
  ],
  winner: 0,
  points: 6,
};
const hand: HandRecord = {
  result: { hand: 1, bidder: 1, bid: 20, points: 11, made: false, delta: -3, cot: true },
  tricks: [trick],
};

describe('HistorySheet', () => {
  const base = { view: playingView(), seats: mkSeats(), onClose: vi.fn() };

  it('renders per-hand rows (bidder, bid, points, made/failed, doubled, delta) and per-trick cards + winner', () => {
    render(<HistorySheet open={true} hands={[hand]} currentTricks={[]} {...base} />);
    const row = screen.getByTestId('history-hand-1');
    expect(row.textContent).toContain('Thankachen bid 20');
    expect(row.textContent).toContain('11 pts');
    expect(row.textContent).toContain('failed');
    expect(row.textContent).toContain('doubled');
    expect(row.textContent).toContain('-3');
    const sheet = screen.getByTestId('history-sheet');
    expect(sheet.textContent).toContain('J♥');
    expect(sheet.textContent).toContain('→ You +6'); // winner + points from trick_won, never re-derived
  });

  it('states the since-you-joined honesty line and an empty state', () => {
    render(<HistorySheet open={true} hands={[]} currentTricks={[]} {...base} />);
    expect(screen.getByTestId('history-sheet').textContent).toContain('since you joined');
    expect(screen.getByTestId('history-sheet').textContent).toContain('No completed tricks yet');
  });

  it('renders nothing when closed', () => {
    const { container } = render(<HistorySheet open={false} hands={[hand]} currentTricks={[]} {...base} />);
    expect(container.firstChild).toBeNull();
  });
});

describe('TableView history entry point', () => {
  it('the History tool opens the sheet with the accumulated record', () => {
    const state: TableUiState = {
      ...initialTableState,
      epoch: 1,
      conn: 'open',
      view: playingView(),
      seats: mkSeats(),
      history: { hands: [hand], tricks: [trick] },
    };
    const noop = (): void => undefined;
    render(
      <TableView
        state={state}
        code="ABC234"
        onMove={noop}
        onSendEmote={() => true}
        onEmoteDone={noop}
        onFillBots={noop}
        onLeave={noop}
        onTakeOver={noop}
        onCueDone={noop}
        onToastExpire={noop}
        onRematch={noop}
        rematchSameSeats={true}
        onHomeAfterMatch={noop}
        showSavePrompt={false}
        onSaveStats={noop}
        onDismissSave={noop}
        isOnline={() => true}
        soundOn={false}
        onToggleSound={noop}
      />,
    );
    expect(screen.queryByTestId('history-sheet')).toBeNull();
    act(() => screen.getByTestId('history-open').click());
    expect(screen.getByTestId('history-sheet')).toBeTruthy();
    expect(screen.getByTestId('history-current').textContent).toContain('This hand');
    act(() => screen.getByTestId('history-close').click());
    expect(screen.queryByTestId('history-sheet')).toBeNull();
  });
});
