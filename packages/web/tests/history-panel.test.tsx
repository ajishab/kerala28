import { fireEvent, render, screen } from '@testing-library/preact';
import { describe, expect, it } from 'vitest';
import { SidePanel } from '../src/components/SidePanel';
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

/** The Moves tab is revealed only at match end (R1) — these fixtures set a
 *  match_complete view (winner !== null) so the Moves tab and its content exist. */
const doneView = (over = {}) => playingView({ phase: 'match_complete', winner: 0, ...over });
const doneBase = { code: 'ABC234', view: doneView(), seats: mkSeats() };

describe('SidePanel — Moves tab (revealed at match end)', () => {
  it('keeps the history testids and copy: hand rows, trick rows, honesty line, Honours label', () => {
    render(<SidePanel {...doneBase} hands={[hand]} currentTricks={[]} />);
    const row = screen.getByTestId('history-hand-1');
    expect(row.textContent).toContain('Thankachen bid 20');
    expect(row.textContent).toContain('(Honours)'); // R2: 20–24 label on the history row
    expect(row.textContent).toContain('11 pts');
    expect(row.textContent).toContain('failed');
    expect(row.textContent).toContain('doubled');
    expect(row.textContent).toContain('-3');
    const panel = screen.getByTestId('history-panel');
    expect(panel.textContent).toContain('J♥');
    expect(panel.textContent).toContain('since you joined');
    expect(row.querySelector('svg.avatar')).not.toBeNull();
  });

  it('trick rows: index, four cream mini-cards, winner avatar with accessible name, points', () => {
    const { container } = render(<SidePanel {...doneBase} hands={[]} currentTricks={[trick, trick2]} />);
    const rows = container.querySelectorAll('[data-testid="history-current"] .history-trick');
    expect(rows).toHaveLength(2);
    expect(rows[0]!.textContent).toContain('+3'); // newest first
    expect(rows[1]!.textContent).toContain('+6');
    expect(rows[0]!.querySelectorAll('.mini-card')).toHaveLength(4);
    expect(rows[0]!.querySelector('.winner')!.getAttribute('aria-label')).toBe('won by Thankamma');
    expect(rows[1]!.querySelector('.winner')!.getAttribute('aria-label')).toBe('won by You');
  });

  it('empty state', () => {
    render(<SidePanel {...doneBase} hands={[]} currentTricks={[]} />);
    expect(screen.getByTestId('history-panel').textContent).toContain('No completed tricks yet');
  });
});

describe('SidePanel — R1 hides Moves during play', () => {
  it('during a live match only the Info tab exists; the Moves tab (button + panel) is gone', () => {
    render(<SidePanel code="ABC234" view={playingView()} seats={mkSeats()} hands={[hand]} currentTricks={[trick]} />);
    expect(screen.getByTestId('history-panel')).toBeTruthy(); // root probe always present
    expect(screen.getByTestId('panel-tab-info')).toBeTruthy();
    expect(screen.queryByTestId('panel-tab-moves')).toBeNull();
    expect(document.getElementById('tabpanel-moves')).toBeNull();
    // Info is selected by default (never a hidden Moves panel with no visible content)
    expect(screen.getByTestId('panel-tab-info').getAttribute('aria-selected')).toBe('true');
    expect(screen.getByTestId('info-code').textContent).toBe('ABC234');
  });

  it('at match end the Moves tab reappears and is auto-selected', () => {
    render(<SidePanel {...doneBase} hands={[hand]} currentTricks={[]} />);
    const moves = screen.getByTestId('panel-tab-moves');
    expect(moves.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByTestId('history-hand-1')).toBeTruthy();
  });
});

describe('SidePanel — tabs (aria pattern, at match end)', () => {
  it('tablist wiring: roles, aria-selected, aria-controls, roving tabindex', () => {
    render(<SidePanel {...doneBase} hands={[hand]} currentTricks={[]} />);
    const moves = screen.getByTestId('panel-tab-moves');
    const info = screen.getByTestId('panel-tab-info');
    expect(moves.getAttribute('role')).toBe('tab');
    expect(moves.getAttribute('aria-selected')).toBe('true');
    expect(moves.getAttribute('tabindex')).toBe('0');
    expect(info.getAttribute('aria-selected')).toBe('false');
    expect(info.getAttribute('tabindex')).toBe('-1');
    const panelId = moves.getAttribute('aria-controls')!;
    expect(document.getElementById(panelId)!.getAttribute('role')).toBe('tabpanel');
  });

  it('click switches to Info: code, format, player list with avatars + status chips', () => {
    const seats = mkSeats([{ seat: 3, isBot: false, botControlled: true, resigned: true }]);
    render(<SidePanel {...doneBase} seats={seats} view={doneView({ target: 6 })} hands={[]} currentTricks={[]} />);
    fireEvent.click(screen.getByTestId('panel-tab-info'));
    expect(screen.getByTestId('info-code').textContent).toBe('ABC234');
    const infoPane = document.getElementById('tabpanel-info')!;
    expect(infoPane.textContent).toContain('First to 6');
    expect(infoPane.querySelectorAll('svg.avatar')).toHaveLength(4);
    expect(infoPane.textContent).toContain('BOT (left)');
    expect(document.getElementById('tabpanel-moves')!.hasAttribute('hidden')).toBe(true);
  });

  it('keyboard: ArrowRight/ArrowLeft/Home/End move selection AND focus (automatic activation)', () => {
    render(<SidePanel {...doneBase} hands={[]} currentTricks={[]} />);
    const moves = screen.getByTestId('panel-tab-moves');
    const info = screen.getByTestId('panel-tab-info');
    moves.focus();
    fireEvent.keyDown(moves, { key: 'ArrowRight' });
    expect(info.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(info);
    fireEvent.keyDown(info, { key: 'ArrowLeft' });
    expect(moves.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(moves);
    fireEvent.keyDown(moves, { key: 'End' });
    expect(info.getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(info, { key: 'Home' });
    expect(moves.getAttribute('aria-selected')).toBe('true');
  });
});

describe('TableView docked panel', () => {
  it('during play: Info only (Moves hidden); at match end: Moves revealed', () => {
    const noop = (): void => undefined;
    const props = {
      code: 'ABC234',
      onMove: noop,
      onSendEmote: () => true,
      onEmoteDone: noop,
      onFillBots: noop,
      onLeave: noop,
      onResign: async () => null,
      onTakeOver: noop,
      onCueDone: noop,
      onToastExpire: noop,
      onRematch: noop,
      rematchSameSeats: true,
      onHomeAfterMatch: noop,
      showSavePrompt: false,
      onSaveStats: noop,
      onDismissSave: noop,
      isOnline: () => true,
      soundOn: false,
      onToggleSound: noop,
    };
    const playing: TableUiState = {
      ...initialTableState, epoch: 1, conn: 'open', view: playingView(), seats: mkSeats(),
      history: { hands: [hand], tricks: [trick] },
    };
    const { rerender } = render(<TableView state={playing} {...props} />);
    expect(screen.getByTestId('history-panel')).toBeTruthy();
    expect(screen.getByTestId('panel-tab-info')).toBeTruthy();
    expect(screen.queryByTestId('panel-tab-moves')).toBeNull();
    expect(screen.getByTestId('sound-toggle')).toBeTruthy();

    const done: TableUiState = { ...playing, view: doneView() };
    rerender(<TableView state={done} {...props} />);
    expect(screen.getByTestId('panel-tab-moves')).toBeTruthy();
    expect(screen.getByTestId('history-hand-1')).toBeTruthy();
  });
});
