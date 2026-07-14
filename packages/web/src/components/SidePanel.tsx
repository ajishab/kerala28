import { suitOf, teamOf, type Seat, type SeatView } from '@kerala28/engine';
import { useRef, useState } from 'preact/hooks';
import { cardLabel, SUIT_COLOR } from '../cards';
import type { SeatInfo } from '../protocol';
import { type ReplayAction } from '../replay';
import type { HandRecord, TrickRecord } from '../tableStore';
import { Avatar } from './Avatar';

export type PanelTab = 'moves' | 'info';

export interface SidePanelProps {
  code: string;
  /** Completed hands, oldest→newest (reducer order); rendered newest-first. */
  hands: HandRecord[];
  /** Completed tricks of the hand in progress; rendered newest-first. */
  currentTricks: TrickRecord[];
  view: SeatView;
  seats: SeatInfo[] | null;
  /** R4 selection (index into replayList) or null = live. */
  replay?: number | null;
  onReplay?(action: ReplayAction): void;
}

const seatChip = (s: SeatInfo): string | null =>
  !s.occupied
    ? 'open seat'
    : s.isBot
      ? 'BOT'
      : s.botControlled
        ? s.resigned === true
          ? 'BOT (left)'
          : 'BOT (away)'
        : !s.connected
          ? 'away'
          : null;

/** The persistent tabbed panel (R3, chess.com pattern): Moves (the reducer's
 *  L7 history, restyled with mini-cards + avatars) and Info. Root keeps the
 *  history-panel testid — it is mobile.spec's docked-panel probe. Desktop
 *  (>=900px): sticky right column. Phones: in-flow dock; collapse below
 *  760px height is pure media CSS (jsdom ignores it, so unit tests always
 *  see content), driven by data-expanded from the chevron. Tabs follow the
 *  WAI-ARIA pattern: roving tabindex, arrow/Home/End, automatic activation,
 *  selection never color-only (zari underline + weight + aria-selected). */
export function SidePanel({ code, hands, currentTricks, view, seats, replay = null, onReplay }: SidePanelProps) {
  const [tab, setTab] = useState<PanelTab>('moves');
  const [expanded, setExpanded] = useState(false);
  const movesRef = useRef<HTMLButtonElement>(null);
  const infoRef = useRef<HTMLButtonElement>(null);
  const order: PanelTab[] = ['moves', 'info'];
  const refFor = (t: PanelTab) => (t === 'moves' ? movesRef : infoRef);
  const activate = (t: PanelTab): void => {
    setTab(t);
    refFor(t).current?.focus();
  };
  const onKey = (e: KeyboardEvent): void => {
    const i = order.indexOf(tab);
    let next: PanelTab | null = null;
    if (e.key === 'ArrowRight') next = order[(i + 1) % order.length]!;
    else if (e.key === 'ArrowLeft') next = order[(i + order.length - 1) % order.length]!;
    else if (e.key === 'Home') next = order[0]!;
    else if (e.key === 'End') next = order[order.length - 1]!;
    if (next === null) return;
    e.preventDefault();
    activate(next);
  };
  const nameOf = (s: Seat): string =>
    s === view.seat ? 'You' : (seats?.find((x) => x.seat === s)?.handle ?? `Seat ${s}`);
  const infoFor = (s: Seat): SeatInfo | null => seats?.find((x) => x.seat === s) ?? null;

  const len = hands.reduce((n, h) => n + h.tricks.length, 0) + currentTricks.length;
  const handStart = (hi: number): number => hands.slice(0, hi).reduce((n, h) => n + h.tricks.length, 0);
  const currentStart = len - currentTricks.length;

  const trickRow = (t: TrickRecord, index: number, flat: number) => (
    <div
      class="history-trick"
      key={`${flat}-${t.plays.map((p) => p.card).join('-')}`}
      aria-current={replay === flat ? 'true' : undefined}
    >
      <span class="trick-idx">{index + 1}</span>
      {t.plays.map((p) => (
        <span key={`${p.seat}-${p.card}`} class={`mini-card ${SUIT_COLOR[suitOf(p.card)]}`} title={nameOf(p.seat)}>
          {cardLabel(p.card)}
        </span>
      ))}
      <span class="winner" role="img" aria-label={`won by ${nameOf(t.winner)}`}>
        <Avatar handle={infoFor(t.winner)?.handle ?? `Seat ${t.winner}`} isBot={infoFor(t.winner)?.isBot ?? false} size={20} />
      </span>
      <span class="trick-winner">+{t.points}</span>
    </div>
  );

  const tabBtn = (t: PanelTab, testid: string, label: string) => (
    <button
      role="tab"
      id={`tab-${t}`}
      data-testid={testid}
      ref={refFor(t)}
      aria-selected={tab === t ? 'true' : 'false'}
      aria-controls={`tabpanel-${t}`}
      tabIndex={tab === t ? 0 : -1}
      class={`panel-tab${tab === t ? ' active' : ''}`}
      onClick={() => setTab(t)}
      onKeyDown={onKey}
    >
      {label}
    </button>
  );

  return (
    <aside class="side-panel" data-testid="history-panel" data-expanded={expanded ? '1' : '0'} aria-label="Game panel">
      <div class="tab-strip">
        <div role="tablist" aria-label="Table panel" class="tablist">
          {tabBtn('moves', 'panel-tab-moves', 'Moves')}
          {tabBtn('info', 'panel-tab-info', 'Info')}
        </div>
        <button
          class="tool-btn icon panel-toggle"
          data-testid="panel-toggle"
          aria-expanded={expanded ? 'true' : 'false'}
          aria-label={expanded ? 'Collapse panel' : 'Expand panel'}
          onClick={() => setExpanded(!expanded)}
        >
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            {expanded ? <path d="M6 15l6-6 6 6" transform="rotate(180 12 12)" /> : <path d="M6 15l6-6 6 6" />}
          </svg>
        </button>
      </div>
      <div role="tabpanel" id="tabpanel-moves" aria-labelledby="tab-moves" tabIndex={0} hidden={tab !== 'moves'} class="tabpanel">
        <p class="muted history-note">Showing play since you joined — earlier hands aren't available.</p>
        {hands.length === 0 && currentTricks.length === 0 && <p class="muted">No completed tricks yet.</p>}
        {currentTricks.length > 0 && (
          <section data-testid="history-current">
            <div class="history-row">
              <span>This hand — tricks so far</span>
            </div>
            {[...currentTricks].map((t, i) => trickRow(t, i, currentStart + i)).reverse()}
          </section>
        )}
        {[...hands].reverse().map((h, ri) => {
          const hi = hands.length - 1 - ri; // chronological index into `hands` — ri is newest-first
          const r = h.result;
          const signed = `${r.delta >= 0 ? '+' : ''}${r.delta}`;
          const bidder = infoFor(r.bidder);
          return (
            <section key={r.hand}>
              <div class={`history-row ${r.made ? 'made' : 'failed'}`} data-testid={`history-hand-${r.hand}`}>
                <Avatar handle={bidder?.handle ?? `Seat ${r.bidder}`} isBot={bidder?.isBot ?? false} size={20} />
                <span>
                  Hand {r.hand} · {nameOf(r.bidder)} bid {r.bid} → {r.points} pts · {r.made ? 'made' : 'failed'}
                </span>
                {r.cot && !r.made && <span class="seat-chip">doubled</span>}
                <span class={`delta ${r.delta >= 0 ? 'pos' : 'neg'}`}>{signed}</span>
              </div>
              {h.tricks.map((t, i) => trickRow(t, i, handStart(hi) + i))}
            </section>
          );
        })}
        <div class="replay-bar">
          <button
            class="tool-btn icon"
            data-testid="replay-first"
            aria-label="First trick"
            disabled={len === 0 || replay === 0}
            onClick={() => onReplay?.('first')}
          >
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="currentColor"><path d="M6 5h2v14H6zM20 5v14l-9-7z" /></svg>
          </button>
          <button
            class="tool-btn icon"
            data-testid="replay-prev"
            aria-label="Previous trick"
            disabled={len === 0 || replay === 0}
            onClick={() => onReplay?.('prev')}
          >
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="currentColor"><path d="M17 5v14l-9-7z" /></svg>
          </button>
          <button
            class="tool-btn icon"
            data-testid="replay-next"
            aria-label="Next trick"
            disabled={replay === null}
            onClick={() => onReplay?.('next')}
          >
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="currentColor"><path d="M7 5v14l9-7z" /></svg>
          </button>
          <button
            class="tool-btn icon"
            data-testid="replay-last"
            aria-label="Last trick"
            disabled={len === 0 || replay === len - 1}
            onClick={() => onReplay?.('last')}
          >
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="currentColor"><path d="M16 5h2v14h-2zM4 5v14l9-7z" /></svg>
          </button>
          {replay !== null && (
            <button class="btn primary replay-live" data-testid="replay-live" onClick={() => onReplay?.('live')}>
              Live
            </button>
          )}
        </div>
      </div>
      <div role="tabpanel" id="tabpanel-info" aria-labelledby="tab-info" tabIndex={0} hidden={tab !== 'info'} class="tabpanel">
        <dl class="info-rows">
          <div class="info-row">
            <dt>Table code</dt>
            <dd data-testid="info-code">{code}</dd>
          </div>
          <div class="info-row">
            <dt>Format</dt>
            <dd>First to {view.target}</dd>
          </div>
          {/* rated/casual: no client-visible field; needs protocol work */}
        </dl>
        <ul class="info-players">
          {(seats ?? []).map((s) => (
            <li key={s.seat}>
              <Avatar handle={s.handle} isBot={s.isBot} size={20} />
              <span class="info-name">{s.seat === view.seat ? 'You' : s.handle}</span>
              <span class="seat-chip">Team {teamOf(s.seat) + 1}</span>
              {seatChip(s) !== null && <span class="seat-chip">{seatChip(s)}</span>}
            </li>
          ))}
        </ul>
        <a class="btn ghost" href="#/how">
          How to play
        </a>
      </div>
    </aside>
  );
}
