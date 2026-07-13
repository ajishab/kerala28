import { render, screen } from '@testing-library/preact';
import { describe, expect, it } from 'vitest';
import { HistoryPanel } from '../src/components/HistoryPanel';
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
const trick2: TrickRecord = {
  plays: [
    { seat: 0, card: '9C' },
    { seat: 1, card: 'KC' },
    { seat: 2, card: '8C' },
    { seat: 3, card: 'QC' },
  ],
  winner: 3,
  points: 3,
};
const hand: HandRecord = {
  result: { hand: 1, bidder: 1, bid: 20, points: 11, made: false, delta: -3, cot: true },
  tricks: [trick],
};

describe('HistoryPanel', () => {
  const base = { view: playingView(), seats: mkSeats() };

  it('renders per-hand rows (bidder, bid, points, made/failed, doubled, delta) and per-trick cards + winner', () => {
    render(<HistoryPanel hands={[hand]} currentTricks={[]} {...base} />);
    const row = screen.getByTestId('history-hand-1');
    expect(row.textContent).toContain('Thankachen bid 20');
    expect(row.textContent).toContain('11 pts');
    expect(row.textContent).toContain('failed');
    expect(row.textContent).toContain('doubled');
    expect(row.textContent).toContain('-3');
    const panel = screen.getByTestId('history-panel');
    expect(panel.textContent).toContain('J♥');
    expect(panel.textContent).toContain('→ You +6'); // winner + points from trick_won, never re-derived
  });

  it('states the since-you-joined honesty line and an empty state', () => {
    render(<HistoryPanel hands={[]} currentTricks={[]} {...base} />);
    expect(screen.getByTestId('history-panel').textContent).toContain('since you joined');
    expect(screen.getByTestId('history-panel').textContent).toContain('No completed tricks yet');
  });

  it('live tricks of the hand in progress render newest first', () => {
    const { container } = render(<HistoryPanel hands={[]} currentTricks={[trick, trick2]} {...base} />);
    const rows = container.querySelectorAll('[data-testid="history-current"] .history-trick');
    expect(rows).toHaveLength(2);
    expect(rows[0]!.textContent).toContain('+3'); // trick2 (newest) on top
    expect(rows[1]!.textContent).toContain('+6');
  });
});

describe('TableView docked history', () => {
  it('the panel is always present — no toggle, no close; the sound tool stays', () => {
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
        onResign={async () => null}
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
    expect(screen.getByTestId('history-panel')).toBeTruthy();
    expect(screen.getByTestId('history-current').textContent).toContain('This hand');
    expect(screen.getByTestId('history-hand-1')).toBeTruthy();
    expect(screen.queryByTestId('history-open')).toBeNull();
    expect(screen.queryByTestId('history-close')).toBeNull();
    expect(screen.getByTestId('sound-toggle')).toBeTruthy();
  });
});
