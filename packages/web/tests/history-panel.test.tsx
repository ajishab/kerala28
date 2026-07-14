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

const base = { code: 'ABC234', view: playingView(), seats: mkSeats() };

describe('SidePanel — Moves tab (default)', () => {
  it('keeps the history testids and copy: hand rows, trick rows, honesty line', () => {
    render(<SidePanel {...base} hands={[hand]} currentTricks={[]} />);
    const row = screen.getByTestId('history-hand-1');
    expect(row.textContent).toContain('Thankachen bid 20');
    expect(row.textContent).toContain('11 pts');
    expect(row.textContent).toContain('failed');
    expect(row.textContent).toContain('doubled');
    expect(row.textContent).toContain('-3');
    const panel = screen.getByTestId('history-panel');
    expect(panel.textContent).toContain('J♥');
    expect(panel.textContent).toContain('since you joined');
    // the bidder avatar rides the hand row as a sibling of the pinned copy span
    expect(row.querySelector('svg.avatar')).not.toBeNull();
  });

  it('trick rows: index, four cream mini-cards, winner avatar with accessible name, points', () => {
    const { container } = render(<SidePanel {...base} hands={[]} currentTricks={[trick, trick2]} />);
    const rows = container.querySelectorAll('[data-testid="history-current"] .history-trick');
    expect(rows).toHaveLength(2);
    expect(rows[0]!.textContent).toContain('+3'); // newest first
    expect(rows[1]!.textContent).toContain('+6');
    expect(rows[0]!.querySelectorAll('.mini-card')).toHaveLength(4);
    expect(rows[0]!.querySelector('.winner')!.getAttribute('aria-label')).toBe('won by Thankamma');
    expect(rows[1]!.querySelector('.winner')!.getAttribute('aria-label')).toBe('won by You');
  });

  it('empty state', () => {
    render(<SidePanel {...base} hands={[]} currentTricks={[]} />);
    expect(screen.getByTestId('history-panel').textContent).toContain('No completed tricks yet');
  });
});

describe('SidePanel — tabs (aria pattern)', () => {
  it('tablist wiring: roles, aria-selected, aria-controls, roving tabindex', () => {
    render(<SidePanel {...base} hands={[hand]} currentTricks={[]} />);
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
    render(<SidePanel {...base} seats={seats} view={playingView({ target: 6 })} hands={[]} currentTricks={[]} />);
    fireEvent.click(screen.getByTestId('panel-tab-info'));
    expect(screen.getByTestId('info-code').textContent).toBe('ABC234');
    const infoPane = document.getElementById('tabpanel-info')!;
    expect(infoPane.textContent).toContain('First to 6');
    expect(infoPane.querySelectorAll('svg.avatar')).toHaveLength(4);
    expect(infoPane.textContent).toContain('BOT (left)'); // status chips, no regression
    expect(document.getElementById('tabpanel-moves')!.hasAttribute('hidden')).toBe(true);
  });

  it('keyboard: ArrowRight/ArrowLeft/Home/End move selection AND focus (automatic activation)', () => {
    render(<SidePanel {...base} hands={[]} currentTricks={[]} />);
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

  it('panel-toggle flips aria-expanded and data-expanded (collapse itself is media CSS)', () => {
    render(<SidePanel {...base} hands={[]} currentTricks={[]} />);
    const toggle = screen.getByTestId('panel-toggle');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByTestId('history-panel').getAttribute('data-expanded')).toBe('0');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByTestId('history-panel').getAttribute('data-expanded')).toBe('1');
  });
});

describe('TableView docked panel', () => {
  it('always present in the table DOM — tab strip, Moves content, sound tool intact', () => {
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
    expect(screen.getByTestId('panel-tab-moves')).toBeTruthy();
    expect(screen.getByTestId('history-current').textContent).toContain('This hand');
    expect(screen.getByTestId('history-hand-1')).toBeTruthy();
    expect(screen.getByTestId('sound-toggle')).toBeTruthy();
  });
});
