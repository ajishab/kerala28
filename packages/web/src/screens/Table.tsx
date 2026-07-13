import type { Move, Seat } from '@kerala28/engine';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { apiErrorCopy, type Api, type ApiErrorCode } from '../api';
import type { TokenProvider } from '../auth';
import { isFormat, type Format } from '../format';
import { clientEmote, clientMove, clientRematch, type EmoteKind } from '../protocol';
import type { Route } from '../router';
import { clearSession, loadSession, saveSession } from '../session';
import type { GameSocket, SocketStatus } from '../socket';
import { createStore, useStore } from '../store';
import { initialTableState, reduceTable, type TableInput, type TableUiState } from '../tableStore';
import { seatAt, type TablePos } from '../seats';
import { defaultSoundPlayer, soundForEvent, type SoundPlayer } from '../sound';
import { gateStore, maybeReloadForSkew } from '../sw-register';
import { BidSheet } from '../components/BidSheet';
import { CallTrumpButton } from '../components/CallTrumpButton';
import { ConnectionOverlay } from '../components/ConnectionOverlay';
import { EmotePicker } from '../components/EmotePicker';
import { HandFan } from '../components/HandFan';
import { HandResult } from '../components/HandResult';
import { HandleChip } from '../components/HandleChip';
import { HistorySheet } from '../components/HistorySheet';
import { MatchEnd, SAVE_PROMPT_KEY } from '../components/MatchEnd';
import { SeatBadge } from '../components/SeatBadge';
import { StatusStrip } from '../components/StatusStrip';
import { Toasts } from '../components/Toasts';
import { TrickArea } from '../components/TrickArea';
import { TrumpBox } from '../components/TrumpBox';
import { TrumpPicker } from '../components/TrumpPicker';
import { TurnTimer } from '../components/TurnTimer';
import { WaitingPanel } from '../components/WaitingPanel';

export interface TableProps {
  code: string;
  api: Api;
  tokens: TokenProvider;
  createSocket(code: string): GameSocket;
  navigate(r: Route): void;
  now?: () => number;
  isOnline?: () => boolean;
  /** Injected in tests; defaults to the app-wide WebAudio player. */
  sound?: SoundPlayer;
}

function statusToConn(st: SocketStatus): 'connecting' | 'open' | 'reconnecting' | 'replaced' | 'closed' {
  if (st.kind === 'terminal') return st.reason === 'replaced' ? 'replaced' : 'closed';
  return st.kind;
}

export function Table(props: TableProps) {
  const { code, api, tokens, createSocket, navigate, now = Date.now } = props;
  const store = useMemo(() => createStore<TableUiState>(initialTableState), [code]);
  const sound = props.sound ?? defaultSoundPlayer();
  const [soundOn, setSoundOn] = useState(() => sound.enabled());
  const toggleSound = (): void => {
    sound.setEnabled(!sound.enabled());
    setSoundOn(sound.enabled());
  };
  const sockRef = useRef<GameSocket | null>(null);
  const [joinError, setJoinError] = useState<ApiErrorCode | null>(null);
  const [anonForPrompt, setAnonForPrompt] = useState<boolean | null>(null);
  const [saveDismissed, setSaveDismissed] = useState(() => localStorage.getItem(SAVE_PROMPT_KEY) !== null);

  // Invite/deep-link gate: a seat snapshots the handle at join (server
  // handleJoin) — so joining must wait for an explicit tap, giving the
  // player the see-and-edit-handle moment BEFORE they are seated.
  const [needsJoin, setNeedsJoin] = useState<boolean>(() => {
    const s = loadSession();
    return s === null || s.tableId !== code;
  });
  useEffect(() => {
    const s = loadSession();
    setNeedsJoin(s === null || s.tableId !== code);
  }, [code]);

  const dispatch = (input: TableInput): void => store.update((s) => reduceTable(s, input));

  useEffect(() => {
    if (needsJoin) return; // gated: no socket until seated (session present)
    const sock = createSocket(code);
    sockRef.current = sock;
    sock.onMessage = (msg, epoch) => {
      dispatch({ kind: 'msg', epoch, at: now(), msg });
      if (msg.type === 'events') {
        for (const e of msg.events) {
          const kind = soundForEvent(e);
          if (kind !== null) sound.play(kind); // ephemeral side-channel — reducer untouched
        }
      }
    };
    sock.onStatus = (st) => dispatch({ kind: 'conn', epoch: st.epoch, at: now(), status: statusToConn(st) });
    sock.connect();
    const fastReconnect = (): void => sockRef.current?.reconnectNow();
    window.addEventListener('online', fastReconnect);
    document.addEventListener('visibilitychange', fastReconnect);
    return () => {
      window.removeEventListener('online', fastReconnect);
      document.removeEventListener('visibilitychange', fastReconnect);
      sockRef.current?.close();
      sockRef.current = null;
    };
  }, [code, needsJoin]);

  const join = async (): Promise<void> => {
    setJoinError(null);
    const joined = await api.joinTable(code);
    if (!joined.ok) {
      setJoinError(joined.error);
      return;
    }
    saveSession({ tableId: joined.value.tableId, seat: joined.value.seat });
    setNeedsJoin(false); // effect above connects the socket
  };

  const state = useStore(store);
  const winner = state.view?.winner ?? null;

  // Publish this table's phase into the update gate; skew reloads share it.
  const phase = state.view?.phase ?? null;
  useEffect(() => {
    gateStore.set({ route: 'table', phase });
  }, [phase]);
  useEffect(() => {
    if (state.protocolSkew) maybeReloadForSkew(true, { route: 'table', phase });
  }, [state.protocolSkew, phase]);

  // "Save your stats?" gating: only the Supabase build (guest tokens have no
  // upgrade path), only anonymous users, only after a completed match, with a
  // persistent per-device dismiss.
  useEffect(() => {
    if (winner === null || !tokens.upgrade.available || anonForPrompt !== null || saveDismissed) return;
    void api.getMe().then((r) => setAnonForPrompt(r.ok ? r.value.isAnonymous : false));
  }, [winner]);

  // Same-seats successor announced: keep this seat (assignments are identical
  // by construction), persist the session, navigate. Fires on every connected
  // client — tapper and peers alike.
  const successor = state.rematchTableId;
  useEffect(() => {
    if (successor === null) return;
    const seat = store.get().view?.seat;
    if (seat === undefined) return;
    saveSession({ tableId: successor, seat });
    navigate({ name: 'table', code: successor });
  }, [successor]);

  const sendMove = (move: Move): void => {
    const s = store.get();
    if (s.pending !== null || s.conn !== 'open') return;
    if (sockRef.current?.send(clientMove(move))) dispatch({ kind: 'moveSent', move });
  };

  /** Fire-and-forget: no pending lock (an emote is not a move), but never
   *  send on a socket that is not open. Returns whether it went out so the
   *  picker only starts its cooldown on a real send. */
  const sendEmote = (kind: EmoteKind): boolean => {
    const s = store.get();
    if (s.conn !== 'open') return false;
    return sockRef.current?.send(clientEmote(kind)) ?? false;
  };

  /** Primary: same-seats rematch over the live socket (research §4.4). The
   *  server answers EVERY socket with { type: 'rematch', tableId }; the
   *  successor effect below navigates tapper and peers identically. */
  const sendRematch = (): void => {
    const s = store.get();
    if (s.conn !== 'open') return;
    sockRef.current?.send(clientRematch());
  };

  /** Explicit fallback ONLY — reached after the server latched
   *  rematchUnavailable (MatchEnd has already relabeled the button): the
   *  honest interim new-table flow, verbatim. */
  const rematchNewTable = async (): Promise<void> => {
    const s = store.get();
    const view = s.view;
    if (view === null) return;
    const fmt: Format = isFormat(view.target) ? view.target : 1; // target === format (createGame(format))
    const wasBotGame = (s.seats ?? []).every((x) => x.seat === view.seat || x.isBot || !x.occupied);
    clearSession();
    const created = await api.createTable(fmt);
    if (!created.ok) return;
    saveSession({ tableId: created.value.tableId, seat: created.value.seat });
    if (wasBotGame) await api.fillBots(created.value.tableId);
    navigate({ name: 'table', code: created.value.tableId });
  };

  const homeAfterMatch = (): void => {
    clearSession(); // the match is over — no stale rejoin banner
    navigate({ name: 'home' });
  };

  const dismissSave = (): void => {
    localStorage.setItem(SAVE_PROMPT_KEY, '1');
    setSaveDismissed(true);
  };

  if (needsJoin) {
    return (
      <main class="screen table-screen">
        <div class="join-gate" data-testid="join-gate">
          <h2>Join table {code}</h2>
          <HandleChip api={api} tokens={tokens} />
          <p class="muted">Your name is fixed for this table once you sit down.</p>
          <button class="btn primary big" data-testid="join-go" onClick={() => void join()}>
            Join game
          </button>
          <button class="btn ghost" onClick={() => navigate({ name: 'home' })}>
            Home
          </button>
          {joinError !== null && (
            <p class="error" role="alert">
              {apiErrorCopy(joinError)}
            </p>
          )}
        </div>
      </main>
    );
  }

  return (
    <TableView
      state={state}
      code={code}
      onMove={sendMove}
      onSendEmote={sendEmote}
      onEmoteDone={(id) => dispatch({ kind: 'emoteDone', id })}
      onFillBots={() => void props.api.fillBots(code)}
      onLeave={() => navigate({ name: 'home' })}
      onTakeOver={() => sockRef.current?.reconnectNow()}
      onCueDone={(id) => dispatch({ kind: 'cueDone', id })}
      onToastExpire={(id) => dispatch({ kind: 'toastExpired', id })}
      onRematch={() => {
        if (state.rematchUnavailable) void rematchNewTable();
        else sendRematch();
      }}
      rematchSameSeats={!state.rematchUnavailable}
      onHomeAfterMatch={homeAfterMatch}
      showSavePrompt={tokens.upgrade.available && anonForPrompt === true && !saveDismissed}
      onSaveStats={() => navigate({ name: 'profile' })}
      onDismissSave={dismissSave}
      isOnline={props.isOnline}
      now={props.now}
      soundOn={soundOn}
      onToggleSound={toggleSound}
    />
  );
}

export interface TableViewProps {
  state: TableUiState;
  code: string;
  onMove(move: Move): void;
  onSendEmote(kind: EmoteKind): boolean;
  onEmoteDone(id: number): void;
  onFillBots(): void;
  onLeave(): void;
  onTakeOver(): void;
  onCueDone(id: number): void;
  onToastExpire(id: number): void;
  onRematch(): void;
  rematchSameSeats: boolean;
  onHomeAfterMatch(): void;
  showSavePrompt: boolean;
  onSaveStats(): void;
  onDismissSave(): void;
  isOnline?: () => boolean;
  now?: () => number;
  soundOn: boolean;
  onToggleSound(): void;
}

export function TableView(props: TableViewProps) {
  const { state, code, onMove, onFillBots, onLeave, onTakeOver, onCueDone, onToastExpire } = props;
  const isOnline = props.isOnline ?? (() => navigator.onLine);
  const now = props.now ?? Date.now;
  const { view, seats } = state;
  const [historyOpen, setHistoryOpen] = useState(false);

  const overlay = (
    <ConnectionOverlay
      conn={state.conn}
      reconnectingSince={state.reconnectingSince}
      offline={!isOnline()}
      onTakeOver={onTakeOver}
      onLeave={onLeave}
      now={now}
    />
  );

  if (view === null) {
    return (
      <main class="screen table-screen">
        <WaitingPanel code={code} seats={seats} onFillBots={onFillBots} onLeave={onLeave} />
        {overlay}
      </main>
    );
  }

  const self = view.seat;
  const emoteFor = (seat: Seat) => {
    const cue = state.emotes.find((e) => e.seat === seat) ?? null; // newest-per-seat: at most one entry
    return cue === null ? null : { id: cue.id, kind: cue.kind };
  };
  const badge = (pos: TablePos) => {
    const seat = seatAt(self, pos);
    const info = seats?.find((s) => s.seat === seat) ?? null;
    if (info === null) return null;
    return (
      <SeatBadge
        info={info}
        cards={view.handCounts[seat]}
        isTurn={view.turn === seat && view.phase !== 'match_complete'}
        isSelf={seat === self}
        emote={emoteFor(seat)}
        onEmoteDone={props.onEmoteDone}
      />
    );
  };

  return (
    <main class="screen table-screen">
      <div class="table-top">{badge('top')}</div>
      <div class="table-mid">
        <div class="table-side">{badge('left')}</div>
        <TrickArea
          self={self}
          trick={view.trick}
          cues={state.cues}
          seats={seats}
          leader={view.phase === 'playing' ? view.trickLeader : null}
          onCueDone={onCueDone}
        />
        <div class="table-side">{badge('right')}</div>
      </div>
      <div class="table-info">
        <TrumpBox view={view} justRevealed={state.cues.some((c) => c.event.type === 'trump_revealed')} />
        <StatusStrip view={view} seats={seats} />
      </div>
      <div class="table-tools">
        <button class="tool-btn" data-testid="history-open" onClick={() => setHistoryOpen(true)}>
          History
        </button>
        <button
          class="tool-btn"
          data-testid="sound-toggle"
          aria-pressed={props.soundOn ? 'true' : 'false'}
          onClick={props.onToggleSound}
        >
          {props.soundOn ? 'Sound on' : 'Sound off'}
        </button>
      </div>
      {view.phase === 'bidding' && <BidSheet legal={state.legal} highBid={view.highBid} onMove={onMove} />}
      {view.phase === 'trump_selection' && <TrumpPicker legal={state.legal} onMove={onMove} />}
      {view.phase === 'playing' && <CallTrumpButton legal={state.legal} onMove={onMove} />}
      {view.mustPlayTrump && (
        <p class="hint" data-testid="must-play-trump">
          You called — you must play a trump card.
        </p>
      )}
      <TurnTimer anchor={state.turnAnchor} now={now} />
      <div class="table-bottom">
        {badge('bottom')}
        <HandFan
          hand={view.hand}
          legal={state.legal}
          pending={state.pending !== null}
          myTrumpCard={view.myTrumpCard}
          onPlay={(card) => onMove({ type: 'PLAY', seat: self, card })}
        />
        <EmotePicker onEmote={props.onSendEmote} />
      </div>
      <HistorySheet
        open={historyOpen}
        hands={state.history.hands}
        currentTricks={state.history.tricks}
        view={view}
        seats={seats}
        onClose={() => setHistoryOpen(false)}
      />
      <Toasts toasts={state.toasts} onExpire={onToastExpire} />
      {view.winner === null && (
        <HandResult
          cue={state.cues[0]?.event.type === 'hand_scored' ? state.cues[0]! : null}
          seats={seats}
          view={view}
          onDismiss={onCueDone}
        />
      )}
      {view.winner !== null && (
        <MatchEnd
          view={view}
          sameSeats={props.rematchSameSeats}
          showSavePrompt={props.showSavePrompt}
          onRematch={props.onRematch}
          onHome={props.onHomeAfterMatch}
          onSaveStats={props.onSaveStats}
          onDismissSave={props.onDismissSave}
        />
      )}
      {overlay}
    </main>
  );
}
