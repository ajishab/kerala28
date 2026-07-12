# Kerala28 Table-UX Polish Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the table *feel* right — readable trick pacing, a reviewable hand history, unmissable trump moments, optional dealing sounds, a see-and-fix-your-name moment before playing, an Add-to-Home-Screen affordance, and a cohesive kerala-identity visual upgrade — without touching a single line of game truth.

**Architecture:** The server snapshot stays the only game truth; every new surface is either presentation state derived beside it (held-trick buffer, history records, cue holds) or an ephemeral side-channel (sounds). Exactly two server exceptions are taken, both additive: a bot think-delay knob (`TableConfig.timings.botMs`) and a guest-handle rename endpoint that re-signs the same `playerId`. Requirement 7 (graphics) is encoded verbatim from the judged art direction (`.superpowers/ultra/plan6/visual-direction.md`, winner **kerala-identity** with premium/modern-glass grafts), not invented here.

**Tech Stack:** Preact + TypeScript + Vite (packages/web), Cloudflare Workers + Durable Objects (packages/server), vitest (jsdom / workers pool), Playwright e2e, WebAudio (no new dependencies).

## Global Constraints

- The server snapshot is the ONLY game truth; every `state`/`events` frame replaces `view`/`seats`/`legal` wholesale; events drive EPHEMERAL cues only. Held-trick buffer and history live BESIDE the snapshot, never instead of it, and never delay/block/mutate snapshot application.
- No client rules engine: winners, points, legality come only from server events/view (`trick_won` carries seat+points; `played` carries seat+card; `hand_scored` carries `HandResult`; `trump_revealed` carries card/by/auto). NEVER re-derive.
- Closed dependency set: NO new runtime dependencies. Sounds are WebAudio-synthesized in-repo; audio unlocks on first user gesture; toggle persisted under `k28.sound.v1`; install dismissal under `k28.install.v1`; both keys documented in `packages/web/README.md` invariants.
- Reconnect honesty: history is accumulated client-side from in-session events; after reload/resync the welcome snapshot carries no backlog — the history UI says so plainly ("since you joined").
- `packages/engine` is READ-ONLY. `packages/server` changes limited to the two permitted exceptions, each extending the existing test suites.
- All holds/banners are tap-to-skip; timings are named constants in ONE place (`TrickArea.tsx`), mirrored by CSS tokens (`--dur-cue` = `CUE_MS`, `--dur-sweep` = `SWEEP_MS`, `--dur-reveal` = `REVEAL_MS`).
- TrickArea cue logic (currently ZERO direct test coverage) must come under real tests: vitest fake timers; reducer-level laws preferred.
- Bot names are `BOT_NAMES = ['Pathrose', 'Thankachen', 'Kuriakose', 'Thankamma']` (commit f7263ae/8c34a80); fixtures already use `You/Thankachen/Kuriakose/Thankamma`.
- CSS discipline (from the direction): transform/opacity animation only; no `filter`/`backdrop-filter`; no animated `box-shadow`; no downloaded fonts/images (inline data-URI SVG only); no `prefers-color-scheme` split; z-ladder 15/18/20/25 kept, history sheet at 19; all `data-testid`s/roles/aria/DOM order untouched; `.ad-headroom` untouched.
- All tests green at root (`pnpm test`, `pnpm typecheck` or the repo equivalents below); e2e suite stays green vs staging; conventional commits, scope `web` (scope `server` for the two server tasks).

---

## Architecture — the game-feel design (read before any task)

### Trick pacing (requirement 1)

**Facts** (from `.superpowers/ultra/plan6/server-pacing.md` and `web-table-stack.md`):

- `runBots` in `packages/server/src/table-do.ts` is a tight loop — N consecutive bot moves broadcast N `events` frames back-to-back in the same DO invocation. The client receives one frame per move but with zero real time between them: the burst.
- Events arrive transactionally WITH the new snapshot. By the time a `trick_won` cue is enqueued, `view.trick` is already `[]` — the completed trick cannot be rendered from the snapshot at cue time, only reconstructed from the `played` cue narrative.
- `TrickArea` today holds every non-silent banner a flat `CUE_MS = 900` and fast-forwards `played` cues instantly; `HandResult` jumps the cue queue via `cues.find(...)`.

**Decision: bot think-delay (server) + held-trick buffer (client). Both, because each solves a half the other cannot:**

1. *Mid-trick visibility* — a client-only fix would need a full presentation-state pipeline shadowing `view.trick` (pace `played` cue renders and paint a reconstructed trick instead of the snapshot for seconds at a time), a standing snapshot-divergence risk. A server think-delay of `BOT_THINK_MS = 650` per bot move makes the frames themselves arrive human-paced, so the snapshot render IS the paced render — zero client complexity, zero divergence. Default is 0 at the DO (`handleInit`), 650 injected by the worker/matchmaker at `/init` — so the existing server test suite (which drives DOs directly and uses 150ms timing windows) does not slow down at all.
2. *Reading the finished trick* — no server delay can help here: the 4th `played` and `trick_won` are emitted by ONE `applyMove`, in one frame, which also clears `view.trick`. The reducer therefore accumulates the trick's plays from `played` events into a `lastTrick` record; while the head cue is that `trick_won`, TrickArea paints `lastTrick` INSTEAD of (the already-empty) `view.trick`, with a zari ring on the winner and the other three dimmed, held `TRICK_HOLD_MS = 1_800`, then swept toward the winner for `SWEEP_MS = 420`, then dismissed. Tap anywhere fast-forwards. The snapshot is applied instantly throughout — only what is *painted* differs.

**Timing constants (single home: `packages/web/src/components/TrickArea.tsx`):**

| Constant | Value | Moment | CSS mirror |
|---|---|---|---|
| `CUE_MS` | 900 | ordinary banner (bid/pass/redeal/trump_set/hand_started, auto reveal) | `--dur-cue` |
| `TRICK_HOLD_MS` | 1_800 | completed trick readable, winner ringed | (JS-held; ring is static) |
| `SWEEP_MS` | 420 | cards gathered toward the winner | `--dur-sweep` |
| `REVEAL_MS` | 1_400 | manual CALL_TRUMP lamp-flare banner | `--dur-reveal` |
| `BOT_THINK_MS` (server) | 650 | gap before each bot move in production | — |

**Deliberate resolution of the `HandResult` queue debt:** `HandResult` switches from scan (`cues.find`) to **in-order head-of-queue gating** (`cues[0]`) — otherwise the hand-result overlay would cover the final trick's hold the instant the burst arrives. Preceding cues auto-dismiss (≤ 2.2 s each), so the overlay appears within a few seconds — after the player has seen the last trick.

**e2e pacing impact:** a format-1 bot game adds ~30 bot moves x 650 ms ≈ +20 s server-side. `playToMatchEnd` budget is 150 s (was finishing in well under 60 s); `startBotGame`'s 30 s first-fan wait is unaffected (the deal broadcast is instant, before `runBots`). Client holds never block input: playable cards derive from `legal` in the snapshot, which is applied immediately. Comfortably green.

### Hand history (requirement 2)

Client-side only (default recommendation taken — no server changes; played cards are public, so nothing needs redaction and nothing is worth a server round-trip). The reducer accumulates, bounded:

```ts
interface TrickRecord { plays: { seat: Seat; card: CardId }[]; winner: Seat; points: number }
interface HandRecord  { result: HandResult; tricks: TrickRecord[] }   // HandResult: {hand,bidder,bid,points,made,delta,cot}
// TableUiState additions:
trickPlays: { seat: Seat; card: CardId }[];      // current trick in progress (from `played` events; reseeded from view.trick on 'state')
lastTrick: TrickRecord | null;                    // held-trick render buffer (also the newest history row)
history: { hands: HandRecord[]; tricks: TrickRecord[] };  // hands capped at MAX_HISTORY_HANDS = 12, drop-oldest
```

UI: a `History` pill in a new `.table-tools` row directly under the status strip opens a bottom sheet (`.history-sheet`, z-index 19), newest hand first: per hand `Hand N · bidder bid B → P pts · made/failed` + `doubled` badge on cot, delta right-aligned in tabular nums, and each trick as four mini card labels + `→ winner +points`. First line of the sheet: **"Showing play since you joined — earlier hands aren't available."** (reconnect honesty; a reload starts the record fresh).

### Trump moments (requirement 3)

- **CALL TRUMP**: already exists-in-DOM-iff-legal (`CallTrumpButton`, `.btn.accent`). No markup change; the styles task makes `.btn.accent` the loudest object on screen per the direction: brass gradient fill, letterpress caps, elevation, and the app's ONLY looping animation — a breathing lamp ring (`lamp-breathe`, opacity/transform-only pseudo-element) that exists only while the reveal decision exists.
- **Reveal moment**: `trump_revealed` carries `{ card, by, auto }`; `auto` is currently read nowhere. Manual reveals (`auto: false`) get the nilavilakku treatment: a `.trump-reveal` element centered in the trick area — actual card label (e.g. `J♦`) at 2.6 rem, "«name» calls trump", pre-painted radial lamp glow flaring via `lamp-flare` — held `REVEAL_MS = 1_400`, tap-to-skip. Auto reveals reuse the plain `.cue-banner` at `CUE_MS` (the ceremony belongs to the player who called it). Simultaneously the StatusStrip glyph does a one-shot `glyph-pop` (via a new `justRevealed` prop = "a trump_revealed cue is in flight") and keeps a permanent small lamp halo for the rest of the hand.

### Sounds (requirement 4)

`packages/web/src/sound.ts`: dependency-free WebAudio synthesis (oscillator + gain envelopes — deal riffle, card tap, trick sweep, trump sting, match-end arpeggio; quiet peaks ≤ 0.12). **Default OFF** — polite default: the owner asked for *optional* sounds, browser autoplay policy makes pre-gesture audio unreliable anyway, and a family player in a quiet room should opt in, not scramble to opt out. Persisted under `k28.sound.v1` (`'1'`/`'0'`). The AudioContext is created lazily on first `play()` while enabled and resumed by a one-time `pointerdown` listener (first user gesture unlocks). Toggle lives in the `.table-tools` row on the table (where the sounds happen). Event→sound mapping is a pure function (`soundForEvent`); the Table controller calls `sound.play(kind)` for each event in an `events` frame — an ephemeral side-channel that never touches the reducer. Tests assert dispatch calls on an injected fake player, never audio output.

### Identity moment (requirement 5)

- **Home**: a `HandleChip` glass pill directly under the header (visible without hunting, above Play now): "Playing as **Guest-XXXX** — change" → tap → inline input + Save. Shown only for anonymous identities (`api.getMe().isAnonymous`); named accounts are out of scope.
- **Invite link** (`#/t/CODE`): today `Table` auto-joins in a mount effect — the seat (and its frozen handle snapshot, `StoredSeat.handle` at `handleJoin()`) exists before any UI. A **join gate** is inserted: arriving at a table with no saved session renders "Join table CODE" + the same `HandleChip` + an explicit **Join game** button; `api.joinTable` fires only on tap. Rename happens strictly BEFORE the seat is taken — exactly the "before playing" ask. (One e2e spec deep-links: `reconnect.spec.ts` gets a one-line `join-go` click.)
- **Round-trip per auth path** (`tokens.rename(handle)`, new `TokenProvider` method):
  - *Supabase*: `auth.updateUser({ data: { handle } })` writes `user_metadata.handle` — the exact claim `packages/server/src/auth.ts` `verifySupabaseJwt` reads (`claims.user_metadata?.handle`, falling back to `Guest-` + first 4 hex of `sub`). But the server only sees it on a NEW access token, so `rename` then calls `auth.refreshSession()` to force the next connect's JWT to carry it.
  - *Guest*: the handle is baked into the signed dev token at mint — rename requires the additive server endpoint `POST /api/guest/rename` (second permitted server exception): verifies the existing dev token, validates the handle server-side, re-signs the SAME `playerId` (never a new identity), rate-limited `rename:${playerId}` 5/60s per the `act:`/`table:` bucket precedent. Client stores the fresh `{token, playerId, handle}` under `k28.guest.v1`.
- **Validation** (invented here — none exists today beyond Profile's `maxLength={24}`): `HANDLE_RE = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,22}[A-Za-z0-9]$/` — 2–24 chars, alphanumeric ends, interior spaces/`-`/`_` allowed. Matches `guestHandle()` output (`Guest-ABCD`). Defined in `packages/server/src/auth.ts`, mirrored client-side in `HandleChip.tsx`.
- **Honesty**: a seat's handle is snapshotted at `handleJoin()` and never re-read (rematch copies the old `StoredSeat.handle`). UI copy everywhere: **"Saved — applies from the next table you join."** (matches the shipped Profile copy pattern). The gate additionally says "Your name is fixed for the table once you sit down."

### Install affordance (requirement 6)

`packages/web/src/install.ts` + `InstallButton` on Home. `beforeinstallprompt` is captured at module init (`initInstall()` from `main.tsx` — the event fires before components mount) into an `installStore` (`{kind:'hidden'|'native'|'ios'}` using the existing `createStore`). Chromium: quiet ghost pill "Install the app" (zari hairline, tray glyph data-URI — never accent-colored, chrome not game) calling `prompt()`. iOS Safari (UA/`maxTouchPoints` heuristic, no install API): "Add to Home Screen" toggles a one-paragraph instruction ("In Safari: tap the Share button, then 'Add to Home Screen'."). Hidden entirely when standalone (`display-mode: standalone` media query, `navigator.standalone`, `appinstalled` event). "Not now" persists `k28.install.v1` (mirrors the `k28.saveprompt.v1` dismiss-once pattern).

### Enhanced graphics (requirement 7)

Encoded 1:1 from `.superpowers/ultra/plan6/visual-direction.md` (winner **kerala-identity** + grafts): full retuned token sheet (backwater greens, kasavu cream, zari/brass golds, elevation scale, edge catchlights, focus ring, motion tokens), per-surface treatments (body gradients, trick-area kasavu hem, card faces with corner indices via `data-rank`/`data-suit`, kasavu-weave card back SVG, glass seat badges with `--ring-turn`, status-strip hem + trump halo, gold-scarcity buttons, sheet hems, history sheet, trump-reveal, home hierarchy), and ONE motion system: the direction's keyframes (`card-land`, `sweep`, `deal-in`, `reveal-in`, `lamp-flare`, `glyph-pop`, `cue-in`, `lamp-breathe`) are the same animations the pacing task drives — durations bound to the `TrickArea.tsx` constants. Deviation noted: the deal stagger uses `:nth-child` delays instead of a per-card inline `--i` (identical visuals, zero markup change, deterministic in jsdom). All later tasks' new UI (history sheet, reveal banner, handle chip, install button, join gate, tool pills) uses this language from the start.

### File structure (who owns what)

| File | Responsibility |
|---|---|
| `packages/web/src/styles.css` | the entire visual system (Task 1) |
| `packages/web/src/components/Card.tsx` | corner-index data attributes (Task 1) |
| `packages/server/src/table-do.ts` (+worker/matchmaker) | bot think-delay (Task 2) |
| `packages/web/src/tableStore.ts` | trick/history accumulation — reducer law L7 (Task 3) |
| `packages/web/src/components/HistorySheet.tsx` | history bottom sheet (Task 3) |
| `packages/web/src/components/TrickArea.tsx` | ALL pacing constants, hold/sweep/reveal rendering (Task 4) |
| `packages/web/src/components/StatusStrip.tsx` | `justRevealed` glyph pop (Task 4) |
| `packages/web/src/sound.ts` (+toggle in Table) | WebAudio synthesis + persistence (Task 5) |
| `packages/server/src/worker.ts` + `src/auth.ts` | guest rename endpoint + `HANDLE_RE` (Task 6) |
| `packages/web/src/auth.ts` | `TokenProvider.rename` both paths (Task 7) |
| `packages/web/src/components/HandleChip.tsx` | identity chip (Task 7) |
| `packages/web/src/screens/Table.tsx` | join gate, wiring for lastTrick/history/sounds (Tasks 3,4,5,7) |
| `packages/web/src/install.ts` + `components/InstallButton.tsx` | install affordance (Task 8) |

---

### Task 1: Kerala-identity visual system (styles.css rewrite + card corner indices)

**Files:**
- Modify: `packages/web/src/styles.css` (full rewrite, contents below)
- Modify: `packages/web/src/components/Card.tsx`
- Test: `packages/web/tests/card-visual.test.tsx` (new)

**Interfaces:**
- Consumes: existing class names/markup (unchanged), `rankOf`/`suitOf` from `@kerala28/engine`, `SUIT_GLYPH` from `src/cards.ts`.
- Produces: every CSS class later tasks use: `.table-tools`, `.tool-btn`, `.history-sheet`, `.history-head`, `.history-row(.made/.failed)`, `.history-row .delta(.pos/.neg)`, `.history-trick`, `.mini-card`, `.trick-winner`, `.trump-reveal`(+`.glyph`/`.caller`), `.trick-card.won/.spent`, `.trick-area[data-sweep=…]`, `.trump-glyph.just-revealed`, `.handle-chip`, `.handle-chip-name`, `.install-row`, `.install-btn`, `.join-gate`; motion tokens `--dur-cue/-sweep/-reveal` matching Task 4's constants. Card elements now carry `data-rank` and `data-suit` attributes.

- [ ] **Step 1: Write the failing test**

Create `packages/web/tests/card-visual.test.tsx`:

```tsx
import { render, screen } from '@testing-library/preact';
import { describe, expect, it } from 'vitest';
import { Card } from '../src/components/Card';

describe('card corner indices (kerala-identity)', () => {
  it('inert cards carry data-rank/data-suit without changing the visible label', () => {
    render(<Card card="10H" />);
    const el = screen.getByLabelText('10♥');
    expect(el.getAttribute('data-rank')).toBe('10');
    expect(el.getAttribute('data-suit')).toBe('♥');
    expect(el.textContent).toBe('10♥'); // getByText-style queries stay valid
  });

  it('interactive cards carry the same attributes', () => {
    render(<Card card="JS" onTap={() => undefined} />);
    const el = screen.getByLabelText('Play J♠');
    expect(el.tagName).toBe('BUTTON');
    expect(el.getAttribute('data-rank')).toBe('J');
    expect(el.getAttribute('data-suit')).toBe('♠');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm -F @kerala28/web test tests/card-visual.test.tsx`
Expected: FAIL — `data-rank` is `null` (attribute not rendered yet).

- [ ] **Step 3: Add the data attributes to Card.tsx**

Replace the full contents of `packages/web/src/components/Card.tsx`:

```tsx
import { rankOf, suitOf, type CardId } from '@kerala28/engine';
import { cardLabel, SUIT_COLOR, SUIT_GLYPH } from '../cards';

export interface CardProps {
  card: CardId;
  dimmed?: boolean;
  onTap?: () => void;
  /** Verb for the accessible name of the interactive form. Default 'Play'. */
  tapLabel?: string;
}

/** Interactive cards are <button>; inert cards are <span> — so tests (and
 *  assistive tech) can distinguish tappable from display-only. data-rank /
 *  data-suit feed the CSS corner indices (styles.css .card-face::before/after)
 *  — additive attributes only: no new child nodes, no text change. */
export function Card({ card, dimmed, onTap, tapLabel }: CardProps) {
  const cls = `card card-face ${SUIT_COLOR[suitOf(card)]}${dimmed ? ' dimmed' : ''}`;
  const rank = rankOf(card);
  const suit = SUIT_GLYPH[suitOf(card)];
  if (!onTap) {
    return (
      <span class={cls} data-rank={rank} data-suit={suit} aria-label={cardLabel(card)}>
        {cardLabel(card)}
      </span>
    );
  }
  return (
    <button
      class={cls}
      data-rank={rank}
      data-suit={suit}
      onClick={onTap}
      aria-label={`${tapLabel ?? 'Play'} ${cardLabel(card)}`}
    >
      {cardLabel(card)}
    </button>
  );
}

export function CardBack() {
  return <div class="card card-back" aria-hidden="true" />;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm -F @kerala28/web test tests/card-visual.test.tsx`
Expected: PASS.

- [ ] **Step 5: Rewrite styles.css to the merged direction**

Replace the full contents of `packages/web/src/styles.css`:

```css
/* ===== tokens — kerala-identity: backwater green, kasavu cream, zari gold =====
   Motion numbers mirror the JS constants in components/TrickArea.tsx:
   --dur-cue = CUE_MS (900), --dur-sweep = SWEEP_MS (420), --dur-reveal = REVEAL_MS (1400). */
:root {
  /* backwater greens */
  --felt: #0d4233;
  --felt-deep: #062a1f;
  --ink: #0d201a;
  /* kasavu cloth */
  --paper: #f6f1e3;
  --paper-dim: #cbc4ad;
  /* zari / brass golds */
  --accent: #d9a62e;
  --accent-ink: #33260a;
  --glow: #ffdf9e;
  --danger: #c0392b;
  --card-red: #a93226;        /* suit glyphs ON CREAM only (two-reds rule) */
  --card-red-lift: #ff8d7e;   /* suit glyphs ON DARK surfaces */
  --card-black: #17251f;
  /* kasavu identity */
  --kasavu: #c9a227;
  --kasavu-line: rgba(201, 162, 39, 0.55);
  --brass: #b3801f;
  --lamp: rgba(255, 214, 122, 0.28);
  --scrim: rgba(6, 42, 31, 0.93);
  --well: rgba(4, 26, 19, 0.55);
  /* radii */
  --radius-sm: 6px;
  --radius: 10px;
  --radius-lg: 16px;
  --radius-pill: 999px;
  /* elevation + edge light */
  --shadow: 0 2px 8px rgba(0, 0, 0, 0.35);
  --elev-1: 0 2px 8px rgba(0, 0, 0, 0.35);
  --elev-2: 0 6px 18px rgba(0, 0, 0, 0.45);
  --elev-3: 0 10px 32px rgba(0, 0, 0, 0.55);
  --edge-hi: inset 0 1px 0 rgba(255, 255, 255, 0.55);
  --edge-hi-soft: inset 0 1px 0 rgba(255, 255, 255, 0.1);
  --ring-turn: 0 0 0 2px var(--glow), 0 0 14px 2px var(--lamp);
  --ring-win: 0 0 0 2px var(--kasavu), 0 0 16px 4px var(--lamp);
  /* motion */
  --dur-tap: 120ms;
  --dur-move: 240ms;
  --dur-sweep: 420ms;
  --dur-cue: 900ms;
  --dur-reveal: 1400ms;
  --ease-out: cubic-bezier(0.22, 0.61, 0.36, 1);
  --ease-settle: cubic-bezier(0.34, 1.3, 0.64, 1);
  --ease-in: cubic-bezier(0.55, 0.06, 0.68, 0.19);
  /* focus */
  --focus-ring: 0 0 0 2px var(--felt-deep), 0 0 0 4px var(--glow);
}
* { box-sizing: border-box; }
html, body { margin: 0; height: 100%; }
body {
  background:
    radial-gradient(ellipse 120% 90% at 50% 28%, transparent 55%, rgba(0, 0, 0, 0.4) 100%),
    radial-gradient(120% 60% at 50% -10%, var(--lamp), transparent 60%),
    radial-gradient(circle at 50% 30%, var(--felt), var(--felt-deep));
  color: var(--paper);
  font-family: system-ui, -apple-system, 'Segoe UI', sans-serif;
  -webkit-tap-highlight-color: transparent;
}
#app { min-height: 100%; }
button { font: inherit; cursor: pointer; }
.btn:focus-visible, button.card:focus-visible, .emote-btn:focus-visible, .tool-btn:focus-visible,
input:focus-visible { outline: none; box-shadow: var(--focus-ring); }

/* ===== layout ===== */
.screen {
  max-width: 480px; margin: 0 auto; min-height: 100vh;
  padding: 12px 12px calc(16px + env(safe-area-inset-bottom));
  display: flex; flex-direction: column; gap: 12px;
}
.brand { font-size: 2rem; letter-spacing: 0.04em; margin: 0; color: var(--paper); font-weight: 800; }
.brand::after {
  content: ''; display: block; width: 2.2em; height: 3px; margin-top: 4px; border-radius: 2px;
  background: linear-gradient(90deg, var(--kasavu), var(--glow));
}
h1, h2 { margin: 0.2em 0; }
.error { color: #ffb4a8; margin: 4px 0; }
.muted { color: var(--paper-dim); }
.hint { color: var(--glow); font-size: 0.9rem; margin: 2px 0; }

/* ===== buttons — gold is zari: exactly two gold buttons, never fills everywhere ===== */
.btn {
  border: 1px solid rgba(246, 241, 227, 0.22); border-radius: var(--radius);
  background: rgba(246, 241, 227, 0.08); color: var(--paper);
  padding: 10px 16px; min-height: 44px;
  box-shadow: var(--edge-hi-soft);
  transition: transform var(--dur-tap) var(--ease-out);
}
.btn:not(:disabled):active { transform: translateY(1px); }
.btn:disabled { opacity: 0.45; cursor: default; }
.btn.primary { background: var(--accent); color: var(--accent-ink); border-color: var(--brass); font-weight: 700; }
.btn.primary:not(:disabled):active { background: var(--brass); }
.btn.danger { background: var(--danger); border-color: var(--danger); font-weight: 700; }
.btn.ghost { background: transparent; border-color: transparent; text-decoration: underline; box-shadow: none; }
.btn.big { font-size: 1.3rem; padding: 16px; }
/* CALL TRUMP — loudest object on screen; the app's ONLY looping animation */
.btn.accent {
  position: relative;
  background: linear-gradient(180deg, var(--glow), var(--accent));
  color: var(--accent-ink); border-color: var(--brass);
  font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.5), var(--elev-2), 0 0 0 2px rgba(255, 223, 158, 0.35);
}
.btn.accent::after {
  content: ''; position: absolute; inset: -6px; border-radius: inherit;
  border: 2px solid var(--glow); opacity: 0; pointer-events: none;
  animation: lamp-breathe 1.6s ease-in-out infinite;
}
@keyframes lamp-breathe {
  0%, 100% { opacity: 0; transform: scale(0.98); }
  50% { opacity: 0.7; transform: scale(1.02); }
}
.profile-chip {
  min-height: 44px; border-radius: var(--radius-pill); padding: 6px 14px;
  background: var(--well); border: 1px solid var(--kasavu-line); color: var(--paper);
}

/* ===== home ===== */
.home-header { display: flex; justify-content: space-between; align-items: center; }
.brand-logo { display: block; height: 48px; width: auto; } /* /logo.svg — the committed brand mark (public/logo.svg) */
.banner.rejoin {
  border: 1px solid var(--kasavu); border-radius: var(--radius); background: rgba(217, 166, 46, 0.15);
  color: var(--glow); padding: 12px; text-align: left; width: 100%;
}
.home-section { display: flex; flex-direction: column; gap: 8px; }
.join-code input {
  border-radius: var(--radius); border: 1px solid var(--kasavu-line); background: var(--well);
  box-shadow: var(--edge-hi-soft); color: var(--paper); padding: 10px;
  font-size: 1.2rem; letter-spacing: 0.3em; text-transform: uppercase; width: 100%;
}
.ad-headroom { min-height: 64px; margin-top: auto; }  /* reserved banner zone — no ads in v1 */
.handle-chip {
  display: flex; flex-wrap: wrap; align-items: center; gap: 8px;
  background: var(--well); border: 1px solid var(--kasavu-line);
  border-radius: var(--radius-pill); padding: 6px 14px; min-height: 44px;
}
.handle-chip-name { background: transparent; border: none; color: var(--paper); padding: 4px; }
.handle-chip input {
  border-radius: var(--radius); border: 1px solid var(--kasavu-line);
  background: rgba(4, 26, 19, 0.55); color: var(--paper); padding: 8px; max-width: 11rem;
}
.install-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.install-btn { background: transparent; border: 1px solid var(--kasavu-line); border-radius: var(--radius-pill); }
.install-btn::before {
  content: ''; display: inline-block; width: 14px; height: 14px; margin-right: 8px; vertical-align: -2px;
  background: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23f6f1e3' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M12 3v12'/%3E%3Cpath d='M7 10l5 5 5-5'/%3E%3Cpath d='M4 19h16'/%3E%3C/svg%3E") center / contain no-repeat;
}

/* ===== table screen ===== */
.table-screen { gap: 6px; }
.table-top, .table-bottom { display: flex; flex-direction: column; align-items: center; gap: 6px; }
.table-mid { display: grid; grid-template-columns: 72px 1fr 72px; align-items: center; flex: 1; min-height: 180px; }
.table-side { display: flex; justify-content: center; }

.seat-badge {
  display: flex; flex-direction: column; align-items: center; gap: 2px;
  padding: 6px 10px; border-radius: var(--radius);
  background: var(--well); border: 1px solid rgba(246, 241, 227, 0.12);
  box-shadow: var(--edge-hi-soft); font-size: 0.85rem;
  /* border-color only — the turn-glow box-shadow snaps instantly (the plan's
     no-animated-box-shadow discipline; shadow interpolation repaints the
     whole surface on low-end GPUs) */
  transition: border-color var(--dur-move) var(--ease-out);
}
.seat-badge.turn { border-color: var(--glow); box-shadow: var(--edge-hi-soft), var(--ring-turn); }
.seat-chip {
  background: rgba(246, 241, 227, 0.16); border-radius: var(--radius-pill); padding: 1px 8px;
  font-size: 0.68rem; text-transform: uppercase; letter-spacing: 0.08em;
}
.seat-count { color: var(--paper-dim); font-size: 0.75rem; font-variant-numeric: tabular-nums; }
.emote-slot { min-height: 1.3rem; font-size: 1.15rem; line-height: 1; }
/* dormant until a consumer sets the class (Deferred) */
.seat-badge.trump-caller .seat-name::after { content: ' ✦'; color: var(--kasavu); }

/* the kasavu table hem — hairline zari outside, cream thread inside */
.trick-area {
  position: relative; height: 100%; min-height: 170px;
  border-radius: var(--radius-lg);
  background: radial-gradient(80% 70% at 50% 45%, rgba(0, 0, 0, 0.28), rgba(0, 0, 0, 0.08));
  border: 1px solid var(--kasavu-line);
  box-shadow: inset 0 0 0 3px rgba(0, 0, 0, 0.15), inset 0 0 0 4px rgba(246, 241, 227, 0.14);
}
.trick-card { position: absolute; }
.trick-card.pos-bottom { bottom: 4px; left: 50%; transform: translateX(-50%); }
.trick-card.pos-top { top: 4px; left: 50%; transform: translateX(-50%); }
.trick-card.pos-left { left: 4px; top: 50%; transform: translateY(-50%); }
.trick-card.pos-right { right: 4px; top: 50%; transform: translateY(-50%); }

/* card play — lands from its seat's direction; animation lives on the INNER
   .card so keyframes never fight the .pos-* placement transform */
.trick-card .card { animation: card-land var(--dur-move) var(--ease-settle) both; }
.trick-card.pos-bottom .card { --in-x: 0; --in-y: 28px; }
.trick-card.pos-top .card { --in-x: 0; --in-y: -28px; }
.trick-card.pos-left .card { --in-x: -28px; --in-y: 0; }
.trick-card.pos-right .card { --in-x: 28px; --in-y: 0; }
@keyframes card-land {
  from { opacity: 0; transform: translate(var(--in-x), var(--in-y)) rotate(-3deg); }
  to { opacity: 1; transform: none; }
}

/* trick hold: zari ring on the winner (static shadow), the rest dim */
.trick-card.won .card { box-shadow: var(--edge-hi), var(--ring-win); z-index: 1; }
.trick-card.spent .card { opacity: 0.55; transition: opacity var(--dur-move) var(--ease-out); }

/* trick sweep — cards gathered toward the winner */
.trick-area[data-sweep] .trick-card .card { animation: sweep var(--dur-sweep) var(--ease-in) both; }
.trick-area[data-sweep='bottom'] .trick-card .card { --sw-x: 0; --sw-y: 90px; }
.trick-area[data-sweep='top'] .trick-card .card { --sw-x: 0; --sw-y: -90px; }
.trick-area[data-sweep='left'] .trick-card .card { --sw-x: -90px; --sw-y: 0; }
.trick-area[data-sweep='right'] .trick-card .card { --sw-x: 90px; --sw-y: 0; }
@keyframes sweep { to { opacity: 0; transform: translate(var(--sw-x), var(--sw-y)) scale(0.7); } }

.cue-banner {
  position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%);
  background: rgba(4, 26, 19, 0.88); border: 1px solid var(--kasavu-line);
  border-radius: var(--radius); padding: 6px 14px; white-space: nowrap;
  animation: cue-in var(--dur-tap) var(--ease-out) both;
}
/* composes with the centering transform above */
@keyframes cue-in { from { opacity: 0; transform: translate(-50%, -50%) scale(0.95); } }

/* trump reveal — the nilavilakku moment (manual CALL_TRUMP only; glow is a
   pre-painted radial gradient, animated on opacity/transform only) */
.trump-reveal {
  position: absolute; top: 50%; left: 50%; z-index: 2;
  transform: translate(-50%, -50%);
  display: flex; flex-direction: column; align-items: center; gap: 6px;
  padding: 14px 22px; border-radius: var(--radius-lg);
  background: rgba(4, 26, 19, 0.88);
  border: 1px solid var(--kasavu); box-shadow: var(--elev-2);
  animation: reveal-in var(--dur-move) var(--ease-settle) both;
}
.trump-reveal::before {
  content: ''; position: absolute; inset: -60px; z-index: -1; border-radius: 50%;
  background: radial-gradient(circle, var(--lamp), transparent 65%);
  animation: lamp-flare var(--dur-reveal) var(--ease-out) both;
}
.trump-reveal .glyph { font-size: 2.6rem; font-weight: 800; }
.trump-reveal .glyph.red { color: var(--card-red-lift); }  /* two-reds rule: dark substrate */
.trump-reveal .glyph.black { color: var(--paper); }
.trump-reveal .caller { color: var(--paper-dim); font-size: 0.85rem; }
@keyframes reveal-in {
  from { opacity: 0; transform: translate(-50%, -50%) scale(0.9); }
  to { opacity: 1; transform: translate(-50%, -50%) scale(1); }
}
@keyframes lamp-flare {
  0% { opacity: 0; transform: scale(0.6); }
  30% { opacity: 1; transform: scale(1); }
  100% { opacity: 0.35; transform: scale(1.05); }
}

.emote-picker { display: flex; gap: 8px; justify-content: center; padding: 2px 0; }
.emote-btn {
  min-width: 44px; min-height: 44px; font-size: 1.3rem;
  background: var(--well); border: 1px solid rgba(246, 241, 227, 0.2); border-radius: var(--radius);
}
.emote-btn:disabled { opacity: 0.4; cursor: default; }

/* status strip — a narrow beam of the table's hem; the accent's resting home */
.status-strip {
  display: flex; flex-wrap: wrap; gap: 4px 12px; justify-content: center;
  background: var(--well); border-top: 1px solid var(--kasavu-line);
  border-radius: var(--radius); padding: 6px 10px; font-size: 0.85rem;
  box-shadow: var(--edge-hi-soft);
}
.trump-chip {
  background: rgba(246, 241, 227, 0.16); border-radius: var(--radius-pill); padding: 0 10px;
  font-size: 0.68rem; text-transform: uppercase; letter-spacing: 0.08em;
}
.trump-glyph {
  font-size: 1.1rem; padding: 0 6px; border-radius: var(--radius-pill);
  background: rgba(255, 214, 122, 0.14);
  box-shadow: 0 0 8px 1px var(--lamp);
}
.trump-glyph.red { color: var(--card-red-lift); }  /* two-reds rule: dark substrate */
.trump-glyph.just-revealed { animation: glyph-pop var(--dur-move) var(--ease-settle) both; }
@keyframes glyph-pop { from { transform: scale(1.6); opacity: 0; } }
.turn-timer { text-align: center; font-variant-numeric: tabular-nums; color: var(--paper-dim); }
.turn-timer[data-low='1'] { color: var(--danger); font-weight: 700; }

.table-tools { display: flex; gap: 8px; justify-content: center; }
.tool-btn {
  background: var(--well); color: var(--paper-dim);
  border: 1px solid var(--kasavu-line); border-radius: var(--radius-pill);
  padding: 4px 12px; min-height: 32px;
  font-size: 0.68rem; text-transform: uppercase; letter-spacing: 0.08em;
}
.tool-btn[aria-pressed='true'] { color: var(--accent-ink); background: var(--glow); border-color: var(--brass); }

/* ===== cards — kasavu cream with top-edge catchlight ===== */
.card {
  display: inline-flex; align-items: center; justify-content: center;
  width: 52px; height: 74px; border-radius: var(--radius-sm);
  background: linear-gradient(170deg, #faf6ea, var(--paper) 55%, #efe8d4);
  border: 1px solid #c9c0a4;
  box-shadow: var(--edge-hi), var(--elev-1);
  font-weight: 700; font-size: 1rem;
  position: relative;
}
.card.red { color: var(--card-red); }
.card.black { color: var(--card-black); }
.card.dimmed { opacity: 0.35; }
/* corner indices from data-rank/data-suit — pseudo content, invisible to getByText */
.card-face::before, .card-face::after {
  content: attr(data-rank) '\a' attr(data-suit);
  white-space: pre; position: absolute; line-height: 1.05;
  font-size: 0.62rem; font-weight: 800; letter-spacing: -0.02em; text-align: center;
}
.card-face::before { top: 3px; left: 4px; }
.card-face::after { bottom: 3px; right: 4px; transform: rotate(180deg); }
/* the kasavu weave: cream cloth, double zari border, central thani diamond */
.card-back {
  background:
    url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 52 74'%3E%3Crect width='52' height='74' rx='6' fill='%23f2ecdc'/%3E%3Crect x='3' y='3' width='46' height='68' rx='4' fill='none' stroke='%23c9a227' stroke-width='2.5'/%3E%3Crect x='7.5' y='7.5' width='37' height='59' rx='2.5' fill='none' stroke='%23c9a227' stroke-width='0.8'/%3E%3Cg fill='%23c9a227'%3E%3Cpath d='M26 30l5.5 7-5.5 7-5.5-7z'/%3E%3Cpath d='M26 34.6l1.9 2.4-1.9 2.4-1.9-2.4z' fill='%23f2ecdc'/%3E%3Ccircle cx='26' cy='22' r='1.4'/%3E%3Ccircle cx='26' cy='52' r='1.4'/%3E%3Ccircle cx='16' cy='37' r='1.1'/%3E%3Ccircle cx='36' cy='37' r='1.1'/%3E%3C/g%3E%3C/svg%3E")
    center / 100% 100% no-repeat;
  border-color: #c9a227;
}
.hand-fan { display: flex; flex-wrap: nowrap; gap: 4px; overflow-x: auto; padding: 6px 2px; align-items: flex-end; }
.hand-fan[data-pending='1'] { opacity: 0.6; }
/* deal — staggered rise (nth-child stagger: identical visuals to the direction's
   per-card --i, zero markup change; a fan is at most 8 cards + trump slot) */
.hand-fan .card { animation: deal-in var(--dur-move) var(--ease-out) both; }
.hand-fan .card:nth-child(2) { animation-delay: 40ms; }
.hand-fan .card:nth-child(3) { animation-delay: 80ms; }
.hand-fan .card:nth-child(4) { animation-delay: 120ms; }
.hand-fan .card:nth-child(5) { animation-delay: 160ms; }
.hand-fan .card:nth-child(6) { animation-delay: 200ms; }
.hand-fan .card:nth-child(7) { animation-delay: 240ms; }
.hand-fan .card:nth-child(8) { animation-delay: 280ms; }
.hand-fan .card:nth-child(9) { animation-delay: 320ms; }
@keyframes deal-in { from { opacity: 0; transform: translateY(12px); } }
.hand-fan button.card { transition: transform var(--dur-tap) var(--ease-out); } /* lift animates via transform; its shadow snaps (no-animated-box-shadow discipline) */
.hand-fan button.card:not(:disabled):active {
  transform: translateY(-12px);
  box-shadow: var(--edge-hi), var(--elev-2);  /* lift = deeper shadow */
}
.my-trump { position: relative; }
.my-trump::after {
  content: 'trump'; position: absolute; bottom: -2px; left: 0; right: 0; text-align: center;
  font-size: 0.6rem; color: var(--glow); text-shadow: 0 1px 2px rgba(0, 0, 0, 0.6);
}

/* ===== sheets / pickers — the sheet's kasavu hem ===== */
.sheet {
  background: linear-gradient(180deg, rgba(10, 50, 38, 0.92), rgba(6, 32, 24, 0.92));
  border: 1px solid var(--kasavu-line);
  border-top: 3px solid var(--kasavu);
  border-radius: var(--radius-lg); box-shadow: var(--elev-3);
  padding: 12px; display: flex; flex-direction: column; gap: 10px;
}
.sheet-title { margin: 0; color: var(--paper-dim); }
.stepper { display: flex; align-items: center; gap: 10px; }
.stepper-value { font-size: 1.6rem; min-width: 2ch; text-align: center; font-variant-numeric: tabular-nums; }
.picker-cards { display: flex; gap: 6px; flex-wrap: wrap; }
.call-trump { display: flex; flex-direction: column; align-items: center; gap: 6px; }
.callout {
  background: var(--glow); color: var(--accent-ink); border-radius: var(--radius);
  padding: 8px 12px; font-size: 0.85rem; display: flex; gap: 8px; align-items: center;
}
.callout button { border: none; background: transparent; text-decoration: underline; }

/* ===== history sheet — z 19: above toasts (18), below .overlay (20) ===== */
.history-sheet {
  position: fixed; left: 0; right: 0; bottom: 0; z-index: 19;
  max-height: 70vh; overflow-y: auto;
  border-radius: var(--radius-lg) var(--radius-lg) 0 0;
  border-top: 3px solid var(--kasavu);
  background: rgba(6, 32, 24, 0.97); box-shadow: var(--elev-3);
  padding: 8px 16px calc(16px + env(safe-area-inset-bottom));
  transform: translateY(100%);
  transition: transform var(--dur-sweep) var(--ease-out);
}
.history-sheet[data-open='1'] { transform: translateY(0); }
.history-sheet::before {  /* drag handle */
  content: ''; display: block; width: 36px; height: 4px; margin: 4px auto 10px;
  border-radius: var(--radius-pill); background: rgba(246, 241, 227, 0.25);
}
.history-head { display: flex; justify-content: space-between; align-items: center; }
.history-row {
  display: flex; align-items: center; gap: 10px; padding: 8px 12px;
  border-bottom: 1px solid rgba(201, 162, 39, 0.18); font-variant-numeric: tabular-nums;
}
.history-row.made { border-left: 3px solid var(--kasavu); }    /* rule, not color-only */
.history-row.failed { border-left: 3px solid var(--danger); }
.history-row .delta { margin-left: auto; text-align: right; }
.history-row .delta.pos { color: var(--glow); }
.history-row .delta.neg { color: #ffb4a8; }
.history-trick { display: flex; align-items: center; gap: 8px; padding: 4px 12px 4px 24px; font-size: 0.85rem; }
.history-trick .mini-card { font-weight: 700; }
.history-trick .mini-card.red { color: var(--card-red-lift); }  /* two-reds rule: dark substrate */
.history-trick .mini-card.black { color: var(--paper); }
.history-trick .trick-winner { margin-left: auto; color: var(--paper-dim); font-variant-numeric: tabular-nums; }

/* ===== overlays / pills / toasts ===== */
.overlay {
  position: fixed; inset: 0; background: var(--scrim); z-index: 20;
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  gap: 12px; padding: 24px; text-align: center;
  animation: overlay-in var(--dur-tap) var(--ease-out) both;  /* full-screen surfaces never translate */
}
@keyframes overlay-in { from { opacity: 0; } }
.reconnect-pill, .update-pill {
  position: fixed; top: 10px; left: 50%; transform: translateX(-50%); z-index: 15;
  background: rgba(4, 26, 19, 0.9); border: 1px solid var(--accent); border-radius: var(--radius-pill);
  padding: 6px 16px; animation: pulse 1.2s infinite;
}
@keyframes pulse { 50% { opacity: 0.55; } }
.offline-banner {
  position: fixed; bottom: 0; left: 0; right: 0; z-index: 25;
  background: var(--danger); color: white; text-align: center; padding: 8px;
}
.toasts { position: fixed; bottom: 90px; left: 50%; transform: translateX(-50%); z-index: 18; display: flex; flex-direction: column; gap: 6px; }
.toast {
  background: rgba(4, 26, 19, 0.9); border: 1px solid rgba(246, 241, 227, 0.12);
  border-radius: var(--radius); padding: 8px 14px; white-space: nowrap;
}

/* ===== join gate / waiting / end / profile / tutorial ===== */
.join-gate { display: flex; flex-direction: column; gap: 12px; margin: auto 0; text-align: center; align-items: center; }
.waiting-panel { display: flex; flex-direction: column; align-items: center; gap: 12px; margin: auto 0; }
.table-code { font-size: 2.4rem; letter-spacing: 0.3em; font-weight: 800; color: var(--glow); margin: 0; }
.joined-list { list-style: none; padding: 0; margin: 0; text-align: center; }
.save-stats { border-top: 1px solid rgba(246, 241, 227, 0.25); padding-top: 12px; display: flex; flex-direction: column; gap: 8px; }
.records, .rank-table { border-collapse: collapse; width: 100%; }
.records td, .records th, .rank-table td, .rank-table th { border-bottom: 1px solid rgba(246, 241, 227, 0.15); padding: 6px 10px; text-align: left; }
.handle-edit, .upgrade { display: flex; flex-direction: column; gap: 6px; }
.handle-edit input, .upgrade input {
  border-radius: var(--radius); border: 1px solid var(--kasavu-line);
  background: var(--well); box-shadow: var(--edge-hi-soft); color: var(--paper); padding: 10px;
}
.how-header { display: flex; justify-content: space-between; align-items: center; }
.how-caption { color: var(--paper-dim); min-height: 3em; }
.how-nav { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-top: auto; }
.tutorial-stage { border: 1px dashed rgba(246, 241, 227, 0.2); border-radius: var(--radius); overflow: hidden; }
.tutorial-stage .screen { min-height: unset; }

/* ===== reduced motion — blanket kill; the reveal keeps a static glow ===== */
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    animation-duration: 1ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 1ms !important;
  }
  .trump-reveal::before { opacity: 0.35; }
}
```

- [ ] **Step 6: Run the whole web suite (regression gate)**

Run: `pnpm -F @kerala28/web test`
Expected: PASS — all existing tests green (CSS is invisible to jsdom queries; Card change is additive attributes only).

- [ ] **Step 7: Typecheck**

Run: `pnpm -F @kerala28/web exec tsc --noEmit` (or the repo's `pnpm typecheck` if defined at root)
Expected: clean.

- [ ] **Step 8: Commit**

```bash
git add packages/web/src/styles.css packages/web/src/components/Card.tsx packages/web/tests/card-visual.test.tsx
git commit -m "feat(web): kerala-identity visual system (tokens, card faces, motion)"
```

---

### Task 2: Server bot think-delay (`timings.botMs`)

**Files:**
- Modify: `packages/server/src/table-do.ts` (TableConfig, `runBots`, `handleInit`)
- Modify: `packages/server/src/worker.ts` (`/api/tables` init body)
- Modify: `packages/server/src/matchmaker-do.ts` (`tryMatch` init body)
- Test: `packages/server/tests/table-pacing.test.ts` (new)

**Interfaces:**
- Consumes: existing `TableConfig`, `runBots`, `handleInit` in `table-do.ts`; `stub.fetch('https://do/init', ...)` bodies in `worker.ts:112-114` and `matchmaker-do.ts` `tryMatch`.
- Produces: `TableConfig.timings.botMs: number` (DO default **0** so direct-DO tests keep instant bots); `export const BOT_THINK_MS = 650` from `table-do.ts` (imported by worker + matchmaker, forwarded to rematch successors automatically via the existing `timings: cfg.timings`). Turn-timeout auto-play stays instant (the human already waited 45 s); only the downstream `runBots` chain after it is paced. Turn-timeout semantics unchanged: bots never share the human clock (`armTurnTimer` clears the turn timer on bot seats).

- [ ] **Step 1: Write the failing test**

Create `packages/server/tests/table-pacing.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { env } from 'cloudflare:test';

function stubFor(name: string) {
  return env.GAME_TABLE.get(env.GAME_TABLE.idFromName(name));
}

// All-bot init: handleInit pre-seeds 4 bot seats and startGame() runs the whole
// format-1 match inside the awaited /init — so wall-clock elapsed measures
// runBots pacing exactly, with zero websockets or human turns involved.
const botPlayers = [
  { isBot: true, handle: 'Pathrose' },
  { isBot: true, handle: 'Thankachen' },
  { isBot: true, handle: 'Kuriakose' },
  { isBot: true, handle: 'Thankamma' },
];

async function timeAllBotMatch(tableId: string, timings?: object): Promise<number> {
  const stub = stubFor(tableId);
  const t0 = Date.now();
  const res = await stub.fetch('https://do/init', {
    method: 'POST',
    body: JSON.stringify({ tableId, format: 1, rated: false, players: botPlayers, ...(timings ? { timings } : {}) }),
  });
  expect(res.status).toBe(200);
  return Date.now() - t0;
}

describe('bot think-delay pacing (timings.botMs)', () => {
  it('omitted botMs defaults to 0 — an all-bot match completes near-instantly (test suites stay fast)', async () => {
    expect(await timeAllBotMatch('pace-default')).toBeLessThan(3_000);
  });

  it('botMs spaces every bot move: a format-1 hand is >= 37 moves (4 bids/passes + trump set + 32 plays)', async () => {
    const instant = await timeAllBotMatch('pace-base');
    const paced = await timeAllBotMatch('pace-50', { turnMs: 45_000, reconnectMs: 60_000, botMs: 50 });
    // 37 moves x 50ms = 1850ms of pure think-delay (redeals only add moves);
    // comparing against an instant baseline makes this immune to environment overhead.
    expect(paced - instant).toBeGreaterThanOrEqual(1_500);
  }, 30_000);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm -F @kerala28/server test tests/table-pacing.test.ts`
Expected: first case PASSES (bots are already instant), second case FAILS — elapsed is a few ms, `expected >= 1500`.

- [ ] **Step 3: Implement botMs in table-do.ts**

In `packages/server/src/table-do.ts`, change `TableConfig`:

```ts
export interface TableConfig {
  tableId: string;
  format: 1 | 3 | 6;
  rated: boolean;
  timings: { turnMs: number; reconnectMs: number; botMs: number };
  gameId?: string;
}
```

Below `DEFAULT_RECONNECT_MS`, add:

```ts
/** Production bot think-delay per bot move. The DO default for timings.botMs
 *  is 0 (instant — every direct-DO test keeps its tight timing windows); the
 *  worker and matchmaker inject this value at /init, and rematch successors
 *  inherit it via `timings: cfg.timings` in createSuccessor. */
export const BOT_THINK_MS = 650;
```

In `handleInit`, extend the body type's timings line to
`timings?: { turnMs?: unknown; reconnectMs?: unknown; botMs?: unknown };`
and the config assembly to:

```ts
      timings: {
        turnMs: typeof body.timings?.turnMs === 'number' ? body.timings.turnMs : DEFAULT_TURN_MS,
        reconnectMs: typeof body.timings?.reconnectMs === 'number' ? body.timings.reconnectMs : DEFAULT_RECONNECT_MS,
        botMs: typeof body.timings?.botMs === 'number' ? body.timings.botMs : 0,
      },
```

Replace `runBots` (add a re-entrancy latch: with an await inside the loop, a
reconnect/fill-bots arriving mid-sleep could start a second interleaved loop —
harmless for correctness since seat/legal/move are recomputed after the sleep
and the engine validates, but it would double the pace):

```ts
  /** True while a runBots loop is awaiting its think-delay — prevents a second
   *  interleaved loop (each would be legal, but pacing would double up). */
  private botsRunning = false;

  /** Let bot-driven seats move until it's a human's turn or the match ends.
   *  timings.botMs > 0 inserts a think-delay BEFORE each bot move so clients
   *  receive one human-paced `events` frame per move instead of a burst.
   *  Legacy configs persisted before botMs existed rehydrate without it → 0. */
  private async runBots(): Promise<void> {
    if (this.botsRunning) return;
    this.botsRunning = true;
    try {
      let guard = 0;
      const botMs = this.config?.timings.botMs ?? 0;
      while (this.state && this.state.winner === null && this.isBotSeat(this.state.turn)) {
        if (++guard > 10_000) throw new Error('runBots guard exceeded');
        if (botMs > 0) await new Promise((r) => setTimeout(r, botMs));
        const seat = this.state.turn;
        const legal = legalMoves(this.state, seat);
        const move = chooseBotMove(viewFor(this.state, seat), legal);
        const error = await this.applyAndBroadcast(move);
        if (error) throw new Error(`bot produced illegal move: ${error}`);
      }
    } finally {
      this.botsRunning = false;
    }
  }
```

(The `alarm()` turn-timeout inline auto-play at table-do.ts:322-327 is deliberately NOT delayed.)

- [ ] **Step 4: Inject BOT_THINK_MS at the worker and matchmaker**

`packages/server/src/worker.ts` — add `BOT_THINK_MS` to the existing `./table-do` import line:

```ts
export { GameTable } from './table-do';
export { Matchmaker } from './matchmaker-do';
import { BOT_THINK_MS } from './table-do';
```

and in the `POST /api/tables` handler change the init body. The worker defaults to `BOT_THINK_MS` but honors a validated caller-supplied override — bot pacing is cosmetic and server-authoritative either way, and the real-worker integration test (`tests/integration.test.ts` "private table lifecycle", which drives `SELF.fetch('/api/tables')` and would otherwise absorb ~12 s of pure think-delay) needs `botMs: 0` through the real route:

```ts
          // Bot pacing: default to the production think-delay, but honor a
          // sane explicit override (0..2000 ms). Cosmetic only — bot moves are
          // server-authoritative regardless — and the real-route integration
          // tests rely on botMs: 0 to stay fast.
          const requestedBotMs = (body as { timings?: { botMs?: unknown } }).timings?.botMs;
          const botMs =
            typeof requestedBotMs === 'number' && Number.isInteger(requestedBotMs) && requestedBotMs >= 0 && requestedBotMs <= 2000
              ? requestedBotMs
              : BOT_THINK_MS;
          const created = await stub.fetch('https://do/init', {
            method: 'POST',
            body: JSON.stringify({ tableId: code, format, rated: false, timings: { botMs } }),
          });
```

`packages/server/src/matchmaker-do.ts` — add the import `import { BOT_THINK_MS } from './table-do';` and in `tryMatch` change the init body:

```ts
      const res = await stub.fetch('https://do/init', {
        method: 'POST',
        body: JSON.stringify({ tableId, format, rated: true, players: ordered, timings: { botMs: BOT_THINK_MS } }),
      });
```

(Ranked tables are 4 humans — botMs only matters there after a reconnect-window bot takeover, which should be paced too.)

- [ ] **Step 5: Run the new test, then the whole server suite**

Run: `pnpm -F @kerala28/server test tests/table-pacing.test.ts`
Expected: PASS (both cases).

Also update `packages/server/tests/integration.test.ts`: the "private table lifecycle" test drives the REAL worker route (`SELF.fetch('/api/tables', ...)`), so it must opt out of the production think-delay — change its create body to `JSON.stringify({ format: 1, timings: { botMs: 0 } })`. Every other existing test inits DOs directly (default 0) and is unaffected.

Run: `pnpm -F @kerala28/server test`
Expected: PASS at the usual speed — direct-DO tests default to 0, and the real-route integration test now passes `botMs: 0` explicitly. If `matchmaker.test.ts` asserts an exact `/init` body, update its expectation to include `timings: { botMs: 650 }`.

- [ ] **Step 6: Commit**

```bash
git add packages/server/src/table-do.ts packages/server/src/worker.ts packages/server/src/matchmaker-do.ts packages/server/tests/table-pacing.test.ts packages/server/tests/integration.test.ts
git commit -m "feat(server): bot think-delay (timings.botMs) so bot moves land human-paced"
```

**e2e pacing impact (stated per constraint):** format-1 bot game ≈ 30 bot moves x 650 ms ≈ +20 s; `playToMatchEnd` deadline is 150 s and the game previously finished in well under 60 s — comfortably green. `startBotGame`'s 30 s hand-fan wait is unaffected (deal broadcast precedes `runBots`). `reconnect.spec.ts`'s 360 s budget dwarfs the delta. No spec asserts inter-event timing.

---

### Task 3: Trick/hand history — reducer records (law L7) + HistorySheet

**Files:**
- Modify: `packages/web/src/tableStore.ts`
- Create: `packages/web/src/components/HistorySheet.tsx`
- Modify: `packages/web/src/screens/Table.tsx` (TableView: `.table-tools` row + sheet mount)
- Test: `packages/web/tests/trick-history.test.ts` (new, reducer laws)
- Test: `packages/web/tests/history-sheet.test.tsx` (new, component)

**Interfaces:**
- Consumes: `GameEvent` variants `played` `{seat,card}`, `trick_won` `{seat,points}`, `hand_scored` `{result: HandResult}` (all public); `HandResult` = `{hand,bidder,bid,points,made,delta,cot}` from `@kerala28/engine`; existing reducer laws L1–L6.
- Produces (used by Task 4 and the sheet):
  - `export interface TrickRecord { plays: { seat: Seat; card: CardId }[]; winner: Seat; points: number }`
  - `export interface HandRecord { result: HandResult; tricks: TrickRecord[] }`
  - `export const MAX_HISTORY_HANDS = 12`
  - `TableUiState` gains `trickPlays: { seat: Seat; card: CardId }[]`, `lastTrick: TrickRecord | null`, `history: { hands: HandRecord[]; tricks: TrickRecord[] }`
  - `HistorySheet(props: { open: boolean; hands: HandRecord[]; currentTricks: TrickRecord[]; view: SeatView; seats: SeatInfo[] | null; onClose(): void })`
  - testids: `history-open`, `history-sheet`, `history-close`, `history-hand-<n>`, `history-current`

- [ ] **Step 1: Write the failing reducer tests**

Create `packages/web/tests/trick-history.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import type { GameEvent, HandResult } from '@kerala28/engine';
import { initialTableState, MAX_HISTORY_HANDS, reduceTable, type TableUiState } from '../src/tableStore';
import { eventsMsg, playingView, stateMsg } from './fixtures/server-msgs';

/** L7: trick/hand history is DERIVED presentation state accumulated from
 *  public events beside the snapshot — it never delays, blocks, or mutates
 *  snapshot application (view/seats/legal still replace wholesale). */

const boot = (): TableUiState => {
  const opened = reduceTable(initialTableState, { kind: 'conn', epoch: 1, at: 0, status: 'open' });
  return reduceTable(opened, { kind: 'msg', epoch: 1, at: 0, msg: stateMsg(playingView()) });
};

const play = (seat: 0 | 1 | 2 | 3, card: string): GameEvent => ({ type: 'played', seat, card }) as GameEvent;
const won = (seat: 0 | 1 | 2 | 3, points: number): GameEvent => ({ type: 'trick_won', seat, points });
const scored = (over: Partial<HandResult> = {}): GameEvent => ({
  type: 'hand_scored',
  result: { hand: 1, bidder: 0, bid: 16, points: 19, made: true, delta: 1, cot: false, ...over },
});
const frame = (s: TableUiState, events: GameEvent[]): TableUiState =>
  reduceTable(s, { kind: 'msg', epoch: 1, at: 1, msg: eventsMsg(events, playingView()) });

describe('L7 — trick record accumulation', () => {
  it('played events accumulate; trick_won snapshots them into lastTrick + history.tricks and resets', () => {
    let s = boot();
    s = frame(s, [play(0, 'JH'), play(1, '9H')]);
    expect(s.trickPlays).toEqual([{ seat: 0, card: 'JH' }, { seat: 1, card: '9H' }]);
    s = frame(s, [play(2, 'AH'), play(3, '7H'), won(0, 6)]); // bot burst: 4th card + trick_won in ONE frame
    expect(s.lastTrick).toEqual({
      plays: [{ seat: 0, card: 'JH' }, { seat: 1, card: '9H' }, { seat: 2, card: 'AH' }, { seat: 3, card: '7H' }],
      winner: 0,
      points: 6,
    });
    expect(s.history.tricks).toHaveLength(1);
    expect(s.trickPlays).toEqual([]);
  });

  it('hand_scored folds the hand tricks into history.hands with the HandResult, capped drop-oldest', () => {
    let s = boot();
    s = frame(s, [play(0, 'JH'), play(1, '9H'), play(2, 'AH'), play(3, '7H'), won(0, 6)]);
    s = frame(s, [scored()]);
    expect(s.history.hands).toHaveLength(1);
    expect(s.history.hands[0]!.result.bid).toBe(16);
    expect(s.history.hands[0]!.tricks).toHaveLength(1);
    expect(s.history.tricks).toEqual([]); // reset for the next hand
    for (let h = 2; h <= MAX_HISTORY_HANDS + 3; h++) s = frame(s, [scored({ hand: h })]);
    expect(s.history.hands).toHaveLength(MAX_HISTORY_HANDS); // bounded
    expect(s.history.hands[0]!.result.hand).toBe(4); // oldest dropped
  });

  it('a state resync reseeds trickPlays from view.trick and preserves the in-session history', () => {
    let s = boot();
    s = frame(s, [play(0, 'JH'), play(1, '9H'), play(2, 'AH'), play(3, '7H'), won(2, 5)]);
    const midTrick = playingView({ trick: [{ seat: 3, card: 'KD', afterReveal: false }] });
    const resynced = reduceTable(s, { kind: 'msg', epoch: 1, at: 9, msg: stateMsg(midTrick) });
    expect(resynced.trickPlays).toEqual([{ seat: 3, card: 'KD' }]); // public info from the snapshot
    expect(resynced.history).toBe(s.history); // untouched — "since you joined" honesty
    expect(resynced.lastTrick).toBe(s.lastTrick);
  });

  it('history accumulation never interferes with wholesale snapshot replacement (L2)', () => {
    const s = boot();
    const view = playingView({ handNumber: 2 });
    const next = reduceTable(s, { kind: 'msg', epoch: 1, at: 1, msg: eventsMsg([play(1, 'QC')], view) });
    expect(next.view).toBe(view); // exact object — replaced wholesale, not merged
    expect(next.trickPlays).toEqual([{ seat: 1, card: 'QC' }]);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `pnpm -F @kerala28/web test tests/trick-history.test.ts`
Expected: FAIL — `MAX_HISTORY_HANDS` has no export / `trickPlays` undefined.

- [ ] **Step 3: Implement the reducer additions in tableStore.ts**

In `packages/web/src/tableStore.ts`:

1. Extend the engine import:
```ts
import type { CardId, GameEvent, HandResult, Move, Seat, SeatView } from '@kerala28/engine';
```

2. Below `MAX_EMOTES`, add:
```ts
/** History bound: last N completed hands (a format-6 match is ~11 hands typical). */
export const MAX_HISTORY_HANDS = 12;

/** One completed trick, reconstructed from public `played` events — the
 *  snapshot has already moved past the trick by the time trick_won arrives. */
export interface TrickRecord {
  plays: { seat: Seat; card: CardId }[];
  winner: Seat;
  points: number;
}

export interface HandRecord {
  result: HandResult;
  tricks: TrickRecord[];
}
```

3. Add to `TableUiState` (after `emotes`):
```ts
  /** L7 derived presentation state — accumulated BESIDE the snapshot, never
   *  instead of it. trickPlays: the trick in progress; lastTrick: the
   *  held-trick render buffer TrickArea paints during the trick_won hold;
   *  history: the in-session record the HistorySheet shows ("since you
   *  joined" — a reload starts it fresh; the welcome snapshot has no backlog). */
  trickPlays: { seat: Seat; card: CardId }[];
  lastTrick: TrickRecord | null;
  history: { hands: HandRecord[]; tricks: TrickRecord[] };
```

4. Add to `initialTableState`:
```ts
  trickPlays: [],
  lastTrick: null,
  history: { hands: [], tricks: [] },
```

5. In `applyMsg`, `case 'state':` add one line to the returned object (public
   info only — `view.trick` is the server's own mid-trick record):
```ts
        trickPlays: msg.view.trick.map((p) => ({ seat: p.seat, card: p.card })),
```

6. In `applyMsg`, `case 'events':` insert the fold between the `cues` line and the `return`:
```ts
      // L7: derived history — never touches view/seats/legal (still replaced
      // wholesale below). Processed in event order so a bot-burst frame
      // carrying [played, trick_won, hand_scored] lands correctly.
      let trickPlays = s.trickPlays;
      let lastTrick = s.lastTrick;
      let history = s.history;
      for (const e of msg.events) {
        if (e.type === 'played') {
          trickPlays = [...trickPlays, { seat: e.seat, card: e.card }];
        } else if (e.type === 'trick_won') {
          lastTrick = { plays: trickPlays, winner: e.seat, points: e.points };
          history = { ...history, tricks: [...history.tricks, lastTrick] };
          trickPlays = [];
        } else if (e.type === 'hand_scored') {
          history = {
            hands: [...history.hands, { result: e.result, tricks: history.tricks }].slice(-MAX_HISTORY_HANDS),
            tricks: [],
          };
          trickPlays = [];
        }
      }
```
and add `trickPlays, lastTrick, history,` to the returned object of that case.

- [ ] **Step 4: Run reducer tests to verify pass**

Run: `pnpm -F @kerala28/web test tests/trick-history.test.ts tests/tableStore.test.ts`
Expected: PASS (existing L1–L6 laws untouched).

- [ ] **Step 5: Write the failing HistorySheet component test**

Create `packages/web/tests/history-sheet.test.tsx`:

```tsx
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
```

- [ ] **Step 6: Run to verify failure**

Run: `pnpm -F @kerala28/web test tests/history-sheet.test.tsx`
Expected: FAIL — module `../src/components/HistorySheet` not found.

- [ ] **Step 7: Implement HistorySheet.tsx**

Create `packages/web/src/components/HistorySheet.tsx`:

```tsx
import { suitOf, type Seat, type SeatView } from '@kerala28/engine';
import { cardLabel, SUIT_COLOR } from '../cards';
import type { SeatInfo } from '../protocol';
import type { HandRecord, TrickRecord } from '../tableStore';

export interface HistorySheetProps {
  open: boolean;
  /** Completed hands, oldest→newest (reducer order); rendered newest-first. */
  hands: HandRecord[];
  /** Completed tricks of the hand in progress. */
  currentTricks: TrickRecord[];
  view: SeatView;
  seats: SeatInfo[] | null;
  onClose(): void;
}

/** Bottom sheet (z 19 — above toasts, below overlays). Pure render of the
 *  reducer's L7 history: who put down what, who won, how many points, and
 *  per-hand bid/made/delta — all server-said, never re-derived. In-session
 *  only, so the honesty line says exactly that. */
export function HistorySheet({ open, hands, currentTricks, view, seats, onClose }: HistorySheetProps) {
  if (!open) return null;
  const nameOf = (s: Seat): string =>
    s === view.seat ? 'You' : (seats?.find((x) => x.seat === s)?.handle ?? `Seat ${s}`);
  const trickRow = (t: TrickRecord, i: number) => (
    <div class="history-trick" key={i}>
      {t.plays.map((p) => (
        <span key={`${p.seat}-${p.card}`} class={`mini-card ${SUIT_COLOR[suitOf(p.card)]}`} title={nameOf(p.seat)}>
          {cardLabel(p.card)}
        </span>
      ))}
      <span class="trick-winner">
        → {nameOf(t.winner)} +{t.points}
      </span>
    </div>
  );
  return (
    <div class="history-sheet" data-open="1" data-testid="history-sheet" role="dialog" aria-label="Hand history">
      <div class="history-head">
        <h2>Hand history</h2>
        <button class="btn ghost" data-testid="history-close" onClick={onClose}>
          Close
        </button>
      </div>
      <p class="muted">Showing play since you joined — earlier hands aren't available.</p>
      {hands.length === 0 && currentTricks.length === 0 && <p class="muted">No completed tricks yet.</p>}
      {currentTricks.length > 0 && (
        <section data-testid="history-current">
          <div class="history-row">
            <span>This hand — tricks so far</span>
          </div>
          {currentTricks.map(trickRow)}
        </section>
      )}
      {[...hands].reverse().map((h) => {
        const r = h.result;
        const signed = `${r.delta >= 0 ? '+' : ''}${r.delta}`;
        return (
          <section key={r.hand}>
            <div class={`history-row ${r.made ? 'made' : 'failed'}`} data-testid={`history-hand-${r.hand}`}>
              <span>
                Hand {r.hand} · {nameOf(r.bidder)} bid {r.bid} → {r.points} pts · {r.made ? 'made' : 'failed'}
              </span>
              {r.cot && !r.made && <span class="seat-chip">doubled</span>}
              <span class={`delta ${r.delta >= 0 ? 'pos' : 'neg'}`}>{signed}</span>
            </div>
            {h.tricks.map(trickRow)}
          </section>
        );
      })}
    </div>
  );
}
```

- [ ] **Step 8: Wire the entry point into TableView**

In `packages/web/src/screens/Table.tsx`:

1. Add the import:
```ts
import { HistorySheet } from '../components/HistorySheet';
```

2. In `TableView`, right after the `const { view, seats } = state;` line, add:
```ts
  const [historyOpen, setHistoryOpen] = useState(false);
```
(`useState` is already imported at the top of the file.)

NOTE: preact hooks must not sit behind the early `if (view === null)` return —
place the `useState` BEFORE that guard (i.e. directly after the destructure at
the top of `TableView`, which is above the `view === null` return).

3. Directly below the `<StatusStrip …/>` line, add:
```tsx
      <div class="table-tools">
        <button class="tool-btn" data-testid="history-open" onClick={() => setHistoryOpen(true)}>
          History
        </button>
      </div>
```

4. Directly above the `<Toasts …/>` line, add:
```tsx
      <HistorySheet
        open={historyOpen}
        hands={state.history.hands}
        currentTricks={state.history.tricks}
        view={view}
        seats={seats}
        onClose={() => setHistoryOpen(false)}
      />
```

- [ ] **Step 9: Run to verify pass + full suite**

Run: `pnpm -F @kerala28/web test tests/history-sheet.test.tsx`
Expected: PASS.
Run: `pnpm -F @kerala28/web test`
Expected: PASS (state additions are additive; `initialTableState` covers old fixtures).

- [ ] **Step 10: Commit**

```bash
git add packages/web/src/tableStore.ts packages/web/src/components/HistorySheet.tsx packages/web/src/screens/Table.tsx packages/web/tests/trick-history.test.ts packages/web/tests/history-sheet.test.tsx
git commit -m "feat(web): per-trick/per-hand history record (law L7) and history sheet"
```

---

### Task 4: Trick-hold pacing, per-event cue durations, and the trump-reveal moment

**Files:**
- Modify: `packages/web/src/components/TrickArea.tsx` (full rewrite below)
- Modify: `packages/web/src/components/StatusStrip.tsx` (`justRevealed` prop)
- Modify: `packages/web/src/screens/Table.tsx` (TableView wiring + HandResult in-order gate)
- Test: `packages/web/tests/trick-pacing.test.tsx` (new — brings the cue lane under fake-timer tests, closing the standing coverage debt)

**Interfaces:**
- Consumes: `TrickRecord` + `TableUiState.lastTrick` from Task 3; `Cue` from `tableStore`; `posFor` from `src/seats.ts`; `cardLabel`/`SUIT_COLOR`/`SUIT_GLYPH` from `src/cards.ts`; CSS classes `.won`/`.spent`/`[data-sweep]`/`.trump-reveal`/`.just-revealed` from Task 1.
- Produces: `export const CUE_MS = 900`, `TRICK_HOLD_MS = 1_800`, `SWEEP_MS = 420`, `REVEAL_MS = 1_400`; `export function cueHoldMs(e: GameEvent): number`; `TrickAreaProps` gains `lastTrick: TrickRecord | null`; `StatusStripProps` gains `justRevealed?: boolean`; testid `trump-reveal`.
- Deliberate decision recorded: `HandResult` switches from queue-scan to **in-order head gating** (`cues[0]`) so the final trick's hold is never covered by the overlay.

- [ ] **Step 1: Write the failing pacing tests**

Create `packages/web/tests/trick-pacing.test.tsx`:

```tsx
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
    act(() => vi.advanceTimersByTime(CUE_MS + 10));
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
    act(() => vi.advanceTimersByTime(TRICK_HOLD_MS - 10));
    expect(container.querySelector('.trick-area')?.getAttribute('data-sweep')).toBeNull();
    expect(onCueDone).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(20));
    expect(container.querySelector('.trick-area')?.getAttribute('data-sweep')).toBe('top');
    act(() => vi.advanceTimersByTime(SWEEP_MS));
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
    act(() => vi.advanceTimersByTime(CUE_MS + 10));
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
    act(() => vi.advanceTimersByTime(REVEAL_MS - 10));
    expect(onCueDone).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(20));
    expect(onCueDone).toHaveBeenCalledWith(4);
  });

  it('auto reveal uses the plain banner at CUE_MS — no lamp flare', () => {
    vi.useFakeTimers();
    const { onCueDone } = mount([{ id: 5, event: { type: 'trump_revealed', card: 'JD', by: 1, auto: true } }]);
    expect(screen.queryByTestId('trump-reveal')).toBeNull();
    expect(screen.getByRole('status').textContent).toContain('calls trump');
    act(() => vi.advanceTimersByTime(CUE_MS + 10));
    expect(onCueDone).toHaveBeenCalledWith(5);
  });
});

describe('hand_scored stays overlay-owned', () => {
  it('TrickArea neither times out nor click-dismisses a hand_scored cue', () => {
    vi.useFakeTimers();
    const result = { hand: 1, bidder: 0 as const, bid: 16, points: 19, made: true, delta: 1, cot: false };
    const { container, onCueDone } = mount([{ id: 6, event: { type: 'hand_scored', result } }]);
    act(() => vi.advanceTimersByTime(10_000));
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
```

- [ ] **Step 2: Run to verify failure**

Run: `pnpm -F @kerala28/web test tests/trick-pacing.test.tsx`
Expected: FAIL — `TRICK_HOLD_MS` not exported; `lastTrick` prop unknown; `justRevealed` prop unknown.

- [ ] **Step 3: Rewrite TrickArea.tsx**

Replace the full contents of `packages/web/src/components/TrickArea.tsx`:

```tsx
import { suitOf, type GameEvent, type Seat, type SeatView } from '@kerala28/engine';
import { useEffect, useState } from 'preact/hooks';
import { cardLabel, SUIT_COLOR, SUIT_GLYPH } from '../cards';
import type { SeatInfo } from '../protocol';
import { posFor } from '../seats';
import type { Cue, TrickRecord } from '../tableStore';
import { Card } from './Card';

/** Table-moment pacing constants — the single home for these numbers.
 *  CSS mirrors (styles.css tokens): --dur-cue = CUE_MS, --dur-sweep = SWEEP_MS,
 *  --dur-reveal = REVEAL_MS. Server-side, timings.botMs (BOT_THINK_MS = 650)
 *  paces frame ARRIVAL; these constants pace what stays on screen. */
export const CUE_MS = 900;
/** Completed trick stays readable: all four cards + winner ring. */
export const TRICK_HOLD_MS = 1_800;
/** Sweep-to-winner exit after the hold. */
export const SWEEP_MS = 420;
/** Manual CALL_TRUMP reveal (auto reveals get the plain CUE_MS banner). */
export const REVEAL_MS = 1_400;

/** Human copy for a cue banner; null = no banner (silent fast-forward, or an
 *  overlay owns it). */
export function cueText(e: GameEvent, seats: SeatInfo[] | null): string | null {
  const name = (s: Seat): string => seats?.find((x) => x.seat === s)?.handle ?? `Seat ${s}`;
  switch (e.type) {
    case 'hand_started':
      return `Hand ${e.hand} — ${name(e.dealer)} deals`;
    case 'bid':
      return `${name(e.seat)} bids ${e.value}`;
    case 'passed':
      return `${name(e.seat)} passes`;
    case 'redealt':
      return `${name(e.seat)} redeals`;
    case 'trump_set':
      return `${name(e.seat)} sets the trump face-down`;
    case 'trump_revealed':
      return `${name(e.by)} calls trump — ${SUIT_GLYPH[suitOf(e.card)]}`;
    case 'trick_won':
      return `${name(e.seat)} takes the trick (+${e.points})`;
    case 'played':
      return null; // the card appearing in the trick IS the cue
    case 'dealt':
      return null; // the fan re-render IS the cue
    case 'hand_scored':
      return null; // HandResult overlay owns this cue
    case 'match_won':
      return null; // MatchEnd overlay renders from view.winner
  }
}

/** Per-event hold duration — exported so tests pin the pacing contract. */
export function cueHoldMs(e: GameEvent): number {
  if (e.type === 'trick_won') return TRICK_HOLD_MS + SWEEP_MS;
  if (e.type === 'trump_revealed' && !e.auto) return REVEAL_MS;
  return CUE_MS;
}

export interface TrickAreaProps {
  self: Seat;
  trick: SeatView['trick'];
  /** Held-trick render buffer (reducer L7): painted INSTEAD of `trick` while
   *  the head cue is that trick's trick_won — the snapshot has already moved
   *  past this moment (view.trick is []). Presentation only; the snapshot is
   *  applied instantly regardless. */
  lastTrick: TrickRecord | null;
  cues: Cue[];
  seats: SeatInfo[] | null;
  onCueDone(id: number): void;
}

/** State is already final (snapshot); cues only drive transient presentation.
 *  One cue at a time, in order, auto-dismissed after cueHoldMs; tapping
 *  fast-forwards. hand_scored cues are left alone — HandResult dismisses them.
 *  trick_won: hold the completed trick (winner ringed, rest dimmed), then
 *  sweep toward the winner. trump_revealed manual: the lamp-flare banner. */
export function TrickArea({ self, trick, lastTrick, cues, seats, onCueDone }: TrickAreaProps) {
  const current = cues[0] ?? null;
  const [sweeping, setSweeping] = useState(false);

  useEffect(() => {
    setSweeping(false);
    if (current === null) return;
    const e = current.event;
    if (e.type === 'hand_scored') return; // overlay-owned
    if (e.type === 'trick_won' && lastTrick !== null) {
      const sweepT = setTimeout(() => setSweeping(true), TRICK_HOLD_MS);
      const doneT = setTimeout(() => onCueDone(current.id), TRICK_HOLD_MS + SWEEP_MS);
      return () => {
        clearTimeout(sweepT);
        clearTimeout(doneT);
      };
    }
    const text = cueText(e, seats);
    if (text === null) {
      onCueDone(current.id); // silent cue — fast-forward immediately
      return;
    }
    // Degraded trick_won (no lastTrick after a mid-burst reload): there are no
    // held cards to read, so the banner gets only the ordinary CUE_MS.
    const holdMs = e.type === 'trick_won' ? CUE_MS : cueHoldMs(e);
    const t = setTimeout(() => onCueDone(current.id), holdMs);
    return () => clearTimeout(t);
  }, [current?.id]); // invariant: lastTrick is set by the SAME reducer fold that enqueues its trick_won cue and cannot change identity while that cue is current — so re-arming only on cue id is sound (see tableStore law L7 tests)

  const nameOf = (s: Seat): string =>
    s === self ? 'You' : (seats?.find((x) => x.seat === s)?.handle ?? `Seat ${s}`);
  const held = current !== null && current.event.type === 'trick_won' && lastTrick !== null ? lastTrick : null;
  const reveal =
    current !== null && current.event.type === 'trump_revealed' && !current.event.auto ? current.event : null;
  const shown = held !== null ? held.plays : trick;
  const banner =
    current !== null && current.event.type !== 'hand_scored' && reveal === null
      ? cueText(current.event, seats)
      : null;
  return (
    <div
      class="trick-area"
      data-sweep={held !== null && sweeping ? posFor(self, held.winner) : undefined}
      onClick={() => {
        if (current !== null && current.event.type !== 'hand_scored') onCueDone(current.id);
      }}
    >
      {shown.map((p) => (
        <div
          key={`${p.seat}-${p.card}`}
          class={`trick-card pos-${posFor(self, p.seat)}${
            held === null ? '' : p.seat === held.winner ? ' won' : ' spent'
          }`}
        >
          <Card card={p.card} />
        </div>
      ))}
      {reveal !== null && (
        <div class="trump-reveal" role="status" data-testid="trump-reveal">
          <span class={`glyph ${SUIT_COLOR[suitOf(reveal.card)]}`}>{cardLabel(reveal.card)}</span>
          <span class="caller">{nameOf(reveal.by)} calls trump</span>
        </div>
      )}
      {banner !== null && (
        <div class="cue-banner" role="status">
          {banner}
        </div>
      )}
    </div>
  );
}
```

- [ ] **Step 4: Add `justRevealed` to StatusStrip.tsx**

In `packages/web/src/components/StatusStrip.tsx`, change the props interface to:

```ts
export interface StatusStripProps {
  view: SeatView;
  seats: SeatInfo[] | null;
  /** True while a trump_revealed cue is in flight — one-shot glyph pop. */
  justRevealed?: boolean;
}
```

change the function signature to
`export function StatusStrip({ view, seats, justRevealed }: StatusStripProps) {`
and the revealed-glyph span to:

```tsx
        <span
          class={`trump-glyph ${SUIT_COLOR[view.trumpSuit]}${justRevealed ? ' just-revealed' : ''}`}
          data-testid="trump-revealed"
        >
          {SUIT_GLYPH[view.trumpSuit]}
        </span>
```

- [ ] **Step 5: Wire TableView (lastTrick, justRevealed, HandResult in-order gate)**

In `packages/web/src/screens/Table.tsx` (`TableView`):

1. TrickArea line becomes:
```tsx
        <TrickArea
          self={self}
          trick={view.trick}
          lastTrick={state.lastTrick}
          cues={state.cues}
          seats={seats}
          onCueDone={onCueDone}
        />
```

2. StatusStrip line becomes:
```tsx
      <StatusStrip
        view={view}
        seats={seats}
        justRevealed={state.cues.some((c) => c.event.type === 'trump_revealed')}
      />
```

3. HandResult mount becomes in-order (deliberate resolution of the review debt
   — the overlay must not jump the queue over the final trick's hold):
```tsx
      {view.winner === null && (
        <HandResult
          cue={state.cues[0]?.event.type === 'hand_scored' ? state.cues[0]! : null}
          seats={seats}
          view={view}
          onDismiss={onCueDone}
        />
      )}
```

- [ ] **Step 6: Run the new tests, then the full suite**

Run: `pnpm -F @kerala28/web test tests/trick-pacing.test.tsx`
Expected: PASS.
Run: `pnpm -F @kerala28/web test`
Expected: PASS. (`table-render.test.tsx` renders TableView, which now feeds the new props itself; `endgame.test.tsx` renders `HandResult` directly — unaffected.)

- [ ] **Step 7: Typecheck and commit**

Run: `pnpm -F @kerala28/web exec tsc --noEmit`
Expected: clean.

```bash
git add packages/web/src/components/TrickArea.tsx packages/web/src/components/StatusStrip.tsx packages/web/src/screens/Table.tsx packages/web/tests/trick-pacing.test.tsx
git commit -m "feat(web): trick-hold pacing and nilavilakku trump-reveal moment"
```

---

### Task 5: Optional table sounds — WebAudio synthesis, `k28.sound.v1`

**Files:**
- Create: `packages/web/src/sound.ts`
- Modify: `packages/web/src/screens/Table.tsx` (play on events; toggle in `.table-tools`)
- Modify: `packages/web/README.md` (invariants: new key)
- Modify: `packages/web/tests/table-render.test.tsx` + `packages/web/tests/history-sheet.test.tsx` (helpers gain the two new TableView props)
- Test: `packages/web/tests/sound.test.tsx` (new)

**Interfaces:**
- Consumes: `GameEvent` from `@kerala28/engine`; `StorageLike` from `src/auth.ts`; `ServerMsg` `'events'` frames in `Table`'s `sock.onMessage`.
- Produces:
  - `export const SOUND_KEY = 'k28.sound.v1'`
  - `export type SoundKind = 'deal' | 'play' | 'trick' | 'reveal' | 'end'`
  - `export function soundForEvent(e: GameEvent): SoundKind | null`
  - `export interface SoundPlayer { enabled(): boolean; setEnabled(on: boolean): void; play(kind: SoundKind): void }`
  - `export function createSoundPlayer(deps?: SoundDeps): SoundPlayer` and `export function defaultSoundPlayer(): SoundPlayer` (module singleton)
  - `TableProps` gains `sound?: SoundPlayer`; `TableViewProps` gains `soundOn: boolean; onToggleSound(): void`; testid `sound-toggle` (aria-pressed).
- Decision: **default OFF** (owner asked for optional; autoplay policy makes pre-gesture audio unreliable; opt-in is the polite family default). Audio failures must never break the game — `play()` is fully try/catch-wrapped.

- [ ] **Step 1: Write the failing tests**

Create `packages/web/tests/sound.test.tsx`:

```tsx
import { render, screen, waitFor } from '@testing-library/preact';
import { act } from 'preact/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Api } from '../src/api';
import type { StorageLike, TokenProvider } from '../src/auth';
import { SESSION_KEY } from '../src/session';
import type { GameSocket } from '../src/socket';
import { Table } from '../src/screens/Table';
import { createSoundPlayer, soundForEvent, SOUND_KEY, type AudioContextLike, type SoundPlayer } from '../src/sound';
import { eventsMsg, playingLegal, playingView, stateMsg } from './fixtures/server-msgs';

beforeEach(() => localStorage.clear());

function memStorage(): StorageLike {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
  };
}

function fakeCtx() {
  const oscs: number[] = [];
  const ctx: AudioContextLike = {
    currentTime: 0,
    state: 'running',
    destination: {},
    resume: async () => undefined,
    createOscillator: () => {
      oscs.push(1);
      return {
        type: 'sine',
        frequency: { value: 0 },
        connect: () => undefined,
        start: () => undefined,
        stop: () => undefined,
      };
    },
    createGain: () => ({
      gain: {
        setValueAtTime: () => undefined,
        linearRampToValueAtTime: () => undefined,
        exponentialRampToValueAtTime: () => undefined,
      },
      connect: () => undefined,
    }),
  };
  return { ctx, oscs };
}

describe('soundForEvent — pure event→sound map (never re-derives game facts)', () => {
  it('maps the five moments and nothing else', () => {
    expect(soundForEvent({ type: 'dealt', seat: 0, cards: ['JH'], visibleTo: 0 })).toBe('deal');
    expect(soundForEvent({ type: 'played', seat: 1, card: '9H' })).toBe('play');
    expect(soundForEvent({ type: 'trick_won', seat: 2, points: 5 })).toBe('trick');
    expect(soundForEvent({ type: 'trump_revealed', card: 'JD', by: 1, auto: false })).toBe('reveal');
    expect(soundForEvent({ type: 'match_won', team: 0 })).toBe('end');
    expect(soundForEvent({ type: 'bid', seat: 1, value: 16 })).toBeNull();
    expect(soundForEvent({ type: 'passed', seat: 1 })).toBeNull();
  });
});

describe('createSoundPlayer', () => {
  it('defaults OFF, persists the toggle under k28.sound.v1, creates no context while disabled', () => {
    const storage = memStorage();
    const { ctx, oscs } = fakeCtx();
    let created = 0;
    const player = createSoundPlayer({ storage, createContext: () => (created++, ctx), win: window });
    expect(player.enabled()).toBe(false);
    player.play('play');
    expect(created).toBe(0);
    player.setEnabled(true);
    expect(storage.getItem(SOUND_KEY)).toBe('1');
    player.play('play');
    expect(created).toBe(1);
    expect(oscs.length).toBeGreaterThan(0);
    player.setEnabled(false);
    expect(storage.getItem(SOUND_KEY)).toBe('0');
  });

  it('re-reads a persisted ON at construction', () => {
    const storage = memStorage();
    storage.setItem(SOUND_KEY, '1');
    const { ctx } = fakeCtx();
    const player = createSoundPlayer({ storage, createContext: () => ctx, win: window });
    expect(player.enabled()).toBe(true);
  });
});

// ---- through the Table controller: events frames dispatch plays ----

function fakeSock(): GameSocket & { sent: string[] } {
  return {
    sent: [],
    onMessage: null,
    onStatus: null,
    epoch: 1,
    connect: vi.fn(),
    send(raw: string) {
      this.sent.push(raw);
      return true;
    },
    close: vi.fn(),
    reconnectNow: vi.fn(),
  };
}

const stubTokens: TokenProvider = {
  kind: 'guest',
  getToken: async () => 'tok',
  onUnauthorized: async () => undefined,
  getHandle: async () => 'You',
  upgrade: { available: false, withEmail: async () => ({ ok: false }), setHandle: async () => ({ ok: false }) },
};

function stubApi(): Api {
  return {
    createTable: vi.fn(async () => ({ ok: true as const, value: { tableId: 'ABC234', seat: 0 as const } })),
    joinTable: vi.fn(async () => ({ ok: true as const, value: { tableId: 'ABC234', seat: 0 as const } })),
    fillBots: vi.fn(async () => ({ ok: true as const, value: { filled: 3 } })),
    getMe: vi.fn(async () => ({ ok: false as const, error: 'network' as const })),
  };
}

function spyPlayer(): SoundPlayer & { plays: string[]; on: boolean } {
  const p = {
    plays: [] as string[],
    on: false,
    enabled: () => p.on,
    setEnabled: (v: boolean) => {
      p.on = v;
    },
    play: (k: string) => void p.plays.push(k),
  };
  return p as SoundPlayer & { plays: string[]; on: boolean };
}

async function mountTable(sound: SoundPlayer, sock = fakeSock()) {
  localStorage.setItem(SESSION_KEY, JSON.stringify({ tableId: 'ABC234', seat: 0 }));
  render(
    <Table
      code="ABC234"
      api={stubApi()}
      tokens={stubTokens}
      createSocket={() => sock}
      navigate={vi.fn()}
      isOnline={() => true}
      sound={sound}
    />,
  );
  await waitFor(() => expect(sock.connect).toHaveBeenCalled());
  return sock;
}

describe('sounds through the Table controller (ephemeral side-channel)', () => {
  it('an events frame dispatches one play per sounding event', async () => {
    const player = spyPlayer();
    const sock = await mountTable(player);
    act(() => {
      sock.onStatus!({ kind: 'open', epoch: 1 });
      sock.onMessage!(stateMsg(playingView(), playingLegal), 1);
    });
    act(() => {
      sock.onMessage!(
        eventsMsg(
          [
            { type: 'played', seat: 1, card: 'KD' },
            { type: 'trick_won', seat: 1, points: 2 },
          ],
          playingView(),
        ),
        1,
      );
    });
    expect(player.plays).toEqual(['play', 'trick']);
  });

  it('the table toggle flips aria-pressed and the player', async () => {
    const player = spyPlayer();
    const sock = await mountTable(player);
    act(() => {
      sock.onStatus!({ kind: 'open', epoch: 1 });
      sock.onMessage!(stateMsg(playingView(), playingLegal), 1);
    });
    const btn = screen.getByTestId('sound-toggle');
    expect(btn.getAttribute('aria-pressed')).toBe('false');
    act(() => btn.click());
    expect(player.on).toBe(true);
    expect(screen.getByTestId('sound-toggle').getAttribute('aria-pressed')).toBe('true');
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `pnpm -F @kerala28/web test tests/sound.test.tsx`
Expected: FAIL — module `../src/sound` not found.

- [ ] **Step 3: Implement sound.ts**

Create `packages/web/src/sound.ts`:

```ts
import type { GameEvent } from '@kerala28/engine';
import type { StorageLike } from './auth';

/** Dependency-free WebAudio table sounds. Default OFF; toggle persisted under
 *  k28.sound.v1 ('1'/'0'). The AudioContext is created lazily on the first
 *  play() while enabled and resumed on the first user gesture (autoplay
 *  policy). Synthesis only — no assets, no network. Audio must never break
 *  the game: play() swallows every failure. */

export const SOUND_KEY = 'k28.sound.v1';

export type SoundKind = 'deal' | 'play' | 'trick' | 'reveal' | 'end';

/** Pure event→sound map. Reads event tags only — never re-derives game facts. */
export function soundForEvent(e: GameEvent): SoundKind | null {
  switch (e.type) {
    case 'dealt':
      return 'deal';
    case 'played':
      return 'play';
    case 'trick_won':
      return 'trick';
    case 'trump_revealed':
      return 'reveal';
    case 'match_won':
      return 'end';
    default:
      return null;
  }
}

interface OscLike {
  type: string;
  frequency: { value: number };
  connect(node: unknown): void;
  start(at: number): void;
  stop(at: number): void;
}
interface GainLike {
  gain: {
    setValueAtTime(v: number, at: number): void;
    linearRampToValueAtTime(v: number, at: number): void;
    exponentialRampToValueAtTime(v: number, at: number): void;
  };
  connect(node: unknown): void;
}
export interface AudioContextLike {
  currentTime: number;
  state: string;
  destination: unknown;
  resume(): Promise<void>;
  createOscillator(): OscLike;
  createGain(): GainLike;
}

export interface SoundPlayer {
  enabled(): boolean;
  setEnabled(on: boolean): void;
  play(kind: SoundKind): void;
}

export interface SoundDeps {
  storage?: StorageLike;
  createContext?: () => AudioContextLike;
  win?: Pick<Window, 'addEventListener'>;
}

interface Note {
  at: number; // seconds after now
  freq: number;
  dur: number; // seconds
  peak: number; // gain peak (keep tasteful/quiet)
  type: string;
}

/** Tasteful, quiet synth sketches: riffle, tap, two-note take, brass sting,
 *  end arpeggio. All triangle/square envelopes, peaks <= 0.12. */
const SCHEDULES: Record<SoundKind, Note[]> = {
  deal: [
    { at: 0, freq: 1800, dur: 0.05, peak: 0.06, type: 'square' },
    { at: 0.07, freq: 2100, dur: 0.05, peak: 0.06, type: 'square' },
    { at: 0.14, freq: 1900, dur: 0.05, peak: 0.06, type: 'square' },
    { at: 0.21, freq: 2200, dur: 0.05, peak: 0.06, type: 'square' },
  ],
  play: [{ at: 0, freq: 320, dur: 0.08, peak: 0.12, type: 'triangle' }],
  trick: [
    { at: 0, freq: 392, dur: 0.12, peak: 0.1, type: 'triangle' },
    { at: 0.1, freq: 523, dur: 0.18, peak: 0.1, type: 'triangle' },
  ],
  reveal: [
    { at: 0, freq: 523, dur: 0.45, peak: 0.09, type: 'triangle' },
    { at: 0, freq: 659, dur: 0.45, peak: 0.07, type: 'triangle' },
    { at: 0.1, freq: 784, dur: 0.4, peak: 0.07, type: 'triangle' },
  ],
  end: [
    { at: 0, freq: 523, dur: 0.15, peak: 0.1, type: 'triangle' },
    { at: 0.14, freq: 659, dur: 0.15, peak: 0.1, type: 'triangle' },
    { at: 0.28, freq: 784, dur: 0.15, peak: 0.1, type: 'triangle' },
    { at: 0.42, freq: 1046, dur: 0.3, peak: 0.1, type: 'triangle' },
  ],
};

export function createSoundPlayer(deps: SoundDeps = {}): SoundPlayer {
  const storage = deps.storage ?? localStorage;
  const win = deps.win ?? window;
  let ctx: AudioContextLike | null = null;
  let on = storage.getItem(SOUND_KEY) === '1';

  const ensureCtx = (): AudioContextLike =>
    (ctx ??= (deps.createContext ?? (() => new AudioContext() as unknown as AudioContextLike))());

  // Autoplay policy: a context created outside a gesture starts 'suspended';
  // the first pointer anywhere (including the toggle itself) unlocks it.
  win.addEventListener('pointerdown', () => {
    if (ctx !== null && ctx.state === 'suspended') void ctx.resume();
  });

  return {
    enabled: () => on,
    setEnabled(v: boolean) {
      on = v;
      storage.setItem(SOUND_KEY, v ? '1' : '0');
    },
    play(kind: SoundKind) {
      if (!on) return;
      try {
        const c = ensureCtx();
        if (c.state === 'suspended') void c.resume();
        const now = c.currentTime;
        for (const n of SCHEDULES[kind]) {
          const osc = c.createOscillator();
          const gain = c.createGain();
          osc.type = n.type;
          osc.frequency.value = n.freq;
          gain.gain.setValueAtTime(0, now + n.at);
          gain.gain.linearRampToValueAtTime(n.peak, now + n.at + 0.01);
          gain.gain.exponentialRampToValueAtTime(0.0001, now + n.at + n.dur);
          osc.connect(gain);
          gain.connect(c.destination);
          osc.start(now + n.at);
          osc.stop(now + n.at + n.dur + 0.02);
        }
      } catch {
        // audio must never break the game
      }
    },
  };
}

let singleton: SoundPlayer | null = null;
/** App-wide player (Table's default when no test player is injected). */
export function defaultSoundPlayer(): SoundPlayer {
  return (singleton ??= createSoundPlayer());
}
```

- [ ] **Step 4: Wire the Table controller and toggle**

In `packages/web/src/screens/Table.tsx`:

1. Add the import:
```ts
import { defaultSoundPlayer, soundForEvent, type SoundPlayer } from '../sound';
```

2. Add to `TableProps`:
```ts
  /** Injected in tests; defaults to the app-wide WebAudio player. */
  sound?: SoundPlayer;
```

3. In `Table`, after the `const store = useMemo(...)` line:
```ts
  const sound = props.sound ?? defaultSoundPlayer();
  const [soundOn, setSoundOn] = useState(() => sound.enabled());
  const toggleSound = (): void => {
    sound.setEnabled(!sound.enabled());
    setSoundOn(sound.enabled());
  };
```

4. Change the `sock.onMessage` line inside the mount effect to:
```ts
      sock.onMessage = (msg, epoch) => {
        dispatch({ kind: 'msg', epoch, at: now(), msg });
        if (msg.type === 'events') {
          for (const e of msg.events) {
            const kind = soundForEvent(e);
            if (kind !== null) sound.play(kind); // ephemeral side-channel — reducer untouched
          }
        }
      };
```

5. Pass through to the view (add to the `<TableView ...>` props):
```tsx
      soundOn={soundOn}
      onToggleSound={toggleSound}
```

6. Add to `TableViewProps`:
```ts
  soundOn: boolean;
  onToggleSound(): void;
```

7. In `TableView`'s `.table-tools` row (from Task 3), add the toggle after the History button:
```tsx
        <button
          class="tool-btn"
          data-testid="sound-toggle"
          aria-pressed={props.soundOn ? 'true' : 'false'}
          onClick={props.onToggleSound}
        >
          {props.soundOn ? 'Sound on' : 'Sound off'}
        </button>
```

- [ ] **Step 5: Update the TableView test helpers for the two new required props**

In `packages/web/tests/table-render.test.tsx`, inside the `renderTable` helper's `<TableView ...>`, add:
```tsx
      soundOn={false}
      onToggleSound={noop}
```
In `packages/web/tests/history-sheet.test.tsx`, add the same two props to its `<TableView ...>` render.

- [ ] **Step 6: Document the key**

In `packages/web/README.md`, extend the invariants line:

```
- localStorage keys owned by this package: `k28.guest.v1`, `k28.session.v1`,
  `k28.calltrump.v1`, `k28.saveprompt.v1`, `k28.sound.v1` (sound toggle,
  default off).
```

- [ ] **Step 7: Run to verify pass + full suite**

Run: `pnpm -F @kerala28/web test tests/sound.test.tsx`
Expected: PASS.
Run: `pnpm -F @kerala28/web test`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add packages/web/src/sound.ts packages/web/src/screens/Table.tsx packages/web/README.md packages/web/tests/sound.test.tsx packages/web/tests/table-render.test.tsx packages/web/tests/history-sheet.test.tsx
git commit -m "feat(web): optional WebAudio table sounds (k28.sound.v1, default off)"
```

---

### Task 6: Guest-handle rename endpoint (server exception b)

**Files:**
- Modify: `packages/server/src/auth.ts` (`HANDLE_RE`)
- Modify: `packages/server/src/worker.ts` (`POST /api/guest/rename`)
- Test: `packages/server/tests/guest-rename.test.ts` (new)

**Interfaces:**
- Consumes: `verifyToken`/`mintToken`/`Identity` from `server/src/auth.ts`; `rateLimit` from `server/src/ratelimit.ts`; `env.DEV_AUTH_SECRET`.
- Produces: `POST /api/guest/rename` — bearer dev-token auth, body `{ handle: string }`, response `{ token, playerId, handle }` (mirrors `/api/guest`'s shape; SAME `playerId`, fresh `iat`, `isAnonymous` preserved); errors `401 unauthenticated` (missing/invalid/JWT-shaped token — Supabase builds rename client-side and must not receive dev tokens), `400 bad_body`/`bad_handle`, `429 rate_limited` (`rename:${playerId}`, 5/60s per the `act:`/`table:` playerId-bucket precedent). `export const HANDLE_RE` from `server/src/auth.ts` — the single server-side handle rule, mirrored by web's `HandleChip`.

- [ ] **Step 1: Write the failing test**

Create `packages/server/tests/guest-rename.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { SELF } from 'cloudflare:test';

async function mintGuest(): Promise<{ token: string; playerId: string; handle: string }> {
  const res = await SELF.fetch('https://example.com/api/guest', { method: 'POST' });
  expect(res.status).toBe(200);
  return res.json();
}

const rename = (token: string, body: unknown) =>
  SELF.fetch('https://example.com/api/guest/rename', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });

describe('POST /api/guest/rename', () => {
  it('re-signs the SAME playerId with the new handle; /api/me sees it on the fresh token', async () => {
    const g = await mintGuest();
    const res = await rename(g.token, { handle: 'Ajish' });
    expect(res.status).toBe(200);
    const body = await res.json<{ token: string; playerId: string; handle: string }>();
    expect(body.playerId).toBe(g.playerId); // never a new identity
    expect(body.handle).toBe('Ajish');
    expect(body.token).not.toBe(g.token);
    const me = await SELF.fetch('https://example.com/api/me', {
      headers: { authorization: `Bearer ${body.token}` },
    });
    expect(me.status).toBe(200);
    const meBody = await me.json<{ playerId: string; handle: string; isAnonymous: boolean }>();
    expect(meBody.playerId).toBe(g.playerId);
    expect(meBody.handle).toBe('Ajish');
    expect(meBody.isAnonymous).toBe(true); // preserved — rename is not an upgrade
  });

  it('rejects invalid handles: length/charset/edges (mirror of HANDLE_RE)', async () => {
    // Fresh guest per call: the endpoint charges the rename:${playerId} bucket
    // (5/60s) BEFORE parsing/validating the body — the worker's convention for
    // every rate-limited route (see POST /api/tables) — so 7 calls against one
    // player would hit 429 instead of exercising bad_handle. Total /api/guest
    // mints in this file stay well under its guest:${ip} 20/60s bucket.
    for (const bad of ['x', 'a'.repeat(25), ' lead', 'trail ', 'no<angle>', '']) {
      const g = await mintGuest();
      const res = await rename(g.token, { handle: bad });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: 'bad_handle' });
    }
    const g = await mintGuest();
    expect((await rename(g.token, { handle: 'Guest-AB12' })).status).toBe(200); // guestHandle() shape passes
  });

  it('rejects missing tokens and JWT-shaped tokens (Supabase renames client-side)', async () => {
    const noAuth = await SELF.fetch('https://example.com/api/guest/rename', {
      method: 'POST',
      body: '{"handle":"Hi"}',
    });
    expect(noAuth.status).toBe(401);
    expect((await rename('aaa.bbb.ccc', { handle: 'Hi' })).status).toBe(401);
  });

  it('is rate-limited per player (5/60s)', async () => {
    const g = await mintGuest();
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) statuses.push((await rename(g.token, { handle: `Name${i}` })).status);
    expect(statuses.slice(0, 5)).toEqual([200, 200, 200, 200, 200]);
    expect(statuses[5]).toBe(429);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `pnpm -F @kerala28/server test tests/guest-rename.test.ts`
Expected: FAIL — `/api/guest/rename` returns 404 `not_found`.

- [ ] **Step 3: Add HANDLE_RE to server auth.ts**

In `packages/server/src/auth.ts`, directly below `guestHandle()`:

```ts
/** Display-handle rule for the rename endpoint (mirrored client-side in
 *  packages/web/src/components/HandleChip.tsx — keep in sync): 2-24 chars,
 *  alphanumeric ends, interior may add spaces/hyphens/underscores. Matches
 *  guestHandle() output ("Guest-XXXX") and the Profile input's maxLength=24. */
export const HANDLE_RE = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,22}[A-Za-z0-9]$/;
```

- [ ] **Step 4: Add the endpoint to worker.ts**

In `packages/server/src/worker.ts`:

1. Extend the auth import:
```ts
import { getJwks, guestHandle, HANDLE_RE, mintToken, verifySupabaseJwt, verifyToken, type Identity } from './auth';
```

2. Directly after the existing `POST /api/guest` block, add:

```ts
    // Second permitted server exception (table-ux-polish plan): the dev-token
    // handle is baked into the signed payload at mint, so a guest rename must
    // re-sign. SAME playerId always; handle validated server-side; dev tokens
    // only (Supabase users rename via auth.updateUser client-side).
    if (req.method === 'POST' && url.pathname === '/api/guest/rename') {
      const bearer = req.headers.get('authorization');
      const token = bearer?.startsWith('Bearer ') ? bearer.slice(7) : null;
      if (!token || token.split('.').length - 1 !== 1) {
        return Response.json({ error: 'unauthenticated' }, { status: 401 });
      }
      const id = await verifyToken(token, env.DEV_AUTH_SECRET);
      if (!id) return Response.json({ error: 'unauthenticated' }, { status: 401 });
      if (!rateLimit(`rename:${id.playerId}`, 5, 60_000)) {
        return Response.json({ error: 'rate_limited' }, { status: 429 });
      }
      let handle: unknown;
      try {
        handle = (await req.json<{ handle?: unknown }>()).handle;
      } catch {
        return Response.json({ error: 'bad_body' }, { status: 400 });
      }
      if (typeof handle !== 'string' || !HANDLE_RE.test(handle)) {
        return Response.json({ error: 'bad_handle' }, { status: 400 });
      }
      const identity: Identity = {
        playerId: id.playerId, // never changes
        handle,
        iat: Date.now(),
        isAnonymous: id.isAnonymous !== false,
      };
      const fresh = await mintToken(identity, env.DEV_AUTH_SECRET);
      return Response.json({ token: fresh, playerId: identity.playerId, handle });
    }
```

- [ ] **Step 5: Run to verify pass + full server suite**

Run: `pnpm -F @kerala28/server test tests/guest-rename.test.ts`
Expected: PASS.
Run: `pnpm -F @kerala28/server test`
Expected: PASS (additive route; no existing route shapes touched).

- [ ] **Step 6: Commit**

```bash
git add packages/server/src/auth.ts packages/server/src/worker.ts packages/server/tests/guest-rename.test.ts
git commit -m "feat(server): guest-handle rename endpoint (same playerId, re-signed token)"
```

---

### Task 7: Identity moment — TokenProvider.rename, HandleChip on Home, invite join gate

**Files:**
- Modify: `packages/web/src/auth.ts` (`TokenProvider.rename`, both providers)
- Create: `packages/web/src/components/HandleChip.tsx`
- Modify: `packages/web/src/screens/Home.tsx` (`tokens` prop + chip)
- Modify: `packages/web/src/app.tsx` (pass `tokens` to Home)
- Modify: `packages/web/src/screens/Table.tsx` (join gate)
- Modify: `packages/web/e2e/reconnect.spec.ts` (one-line join-gate click)
- Modify (TokenProvider stubs gain `rename`): `packages/web/tests/emotes.test.tsx:118`, `tests/endgame.test.tsx:136+142`, `tests/interactions.test.tsx:144`, `tests/update-gate.test.tsx:33`, `tests/profile.test.tsx:14`, `tests/api.test.ts:14`, `tests/sound.test.tsx` (stub added in Task 5)
- Modify: `packages/web/tests/home.test.tsx` (Home renders gain `tokens`)
- Test: `packages/web/tests/handle-chip.test.tsx` (new)

**Interfaces:**
- Consumes: Task 6's `POST /api/guest/rename` (`{token,playerId,handle}` response, `HANDLE_RE` rule); `SupabaseLike.auth.updateUser`/`refreshSession`; `api.getMe()` (`MeProfile.isAnonymous`); `loadSession`/`saveSession`.
- Produces:
  - `TokenProvider` gains `rename(handle: string): Promise<{ ok: boolean; message?: string }>` — Supabase: `updateUser({data:{handle}})` then forced `refreshSession()` (so the NEXT connect's JWT carries the claim the server reads); Guest: rename endpoint + `k28.guest.v1` rewrite (same playerId). Reconciliation note: the pre-existing `upgrade.setHandle` (Profile, named accounts) calls `updateUser` WITHOUT a forced refresh — the implementer must route it through the same refresh-after-update helper as `rename` so both handle paths propagate claims identically (one behavior, two entry points).
  - `HandleChip({ api, tokens }: { api: Api; tokens: TokenProvider })` — renders only for anonymous identities; testids `handle-chip`, `handle-edit`, `handle-save`; client mirror `export const HANDLE_RE`.
  - `HomeProps` gains `tokens: TokenProvider`.
  - Table join gate: testids `join-gate`, `join-go`; `api.joinTable` fires ONLY on tap when no saved session matches the code.
  - Honesty copy everywhere: "Saved — applies from the next table you join."

- [ ] **Step 1: Write the failing tests**

Create `packages/web/tests/handle-chip.test.tsx`:

```tsx
import { render, screen, waitFor } from '@testing-library/preact';
import { act } from 'preact/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Api } from '../src/api';
import { createTokenProvider, GUEST_KEY, type StorageLike, type SupabaseLike, type TokenProvider } from '../src/auth';
import { HandleChip } from '../src/components/HandleChip';
import { SESSION_KEY } from '../src/session';
import type { GameSocket } from '../src/socket';
import { Table } from '../src/screens/Table';

beforeEach(() => localStorage.clear());

function memStorage(): StorageLike {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
  };
}

const guestCfg = { apiBase: 'https://api.test', supabaseUrl: null, supabaseKey: null };

describe('TokenProvider.rename — guest path (dev token re-signed by the server)', () => {
  it('POSTs the bearer token + handle, stores the fresh record, keeps playerId', async () => {
    const storage = memStorage();
    storage.setItem(GUEST_KEY, JSON.stringify({ token: 'old.tok', playerId: 'p1', handle: 'Guest-AB12' }));
    const fetchFn = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      expect(String(url)).toBe('https://api.test/api/guest/rename');
      expect((init!.headers as Record<string, string>).authorization).toBe('Bearer old.tok');
      expect(JSON.parse(init!.body as string)).toEqual({ handle: 'Ajish' });
      return new Response(JSON.stringify({ token: 'new.tok', playerId: 'p1', handle: 'Ajish' }));
    }) as unknown as typeof fetch;
    const tokens = createTokenProvider(guestCfg, { fetchFn, storage });
    const r = await tokens.rename('Ajish');
    expect(r.ok).toBe(true);
    expect(JSON.parse(storage.getItem(GUEST_KEY)!)).toEqual({ token: 'new.tok', playerId: 'p1', handle: 'Ajish' });
  });

  it('surfaces server rejection without touching the stored record', async () => {
    const storage = memStorage();
    storage.setItem(GUEST_KEY, JSON.stringify({ token: 'old.tok', playerId: 'p1', handle: 'Guest-AB12' }));
    const fetchFn = vi.fn(async () =>
      new Response(JSON.stringify({ error: 'bad_handle' }), { status: 400 }),
    ) as unknown as typeof fetch;
    const tokens = createTokenProvider(guestCfg, { fetchFn, storage });
    const r = await tokens.rename('bad<handle>');
    expect(r.ok).toBe(false);
    expect(JSON.parse(storage.getItem(GUEST_KEY)!).handle).toBe('Guest-AB12');
  });
});

describe('TokenProvider.rename — supabase path (claim write + forced refresh)', () => {
  it('updateUser writes user_metadata.handle THEN refreshSession forces a fresh JWT', async () => {
    const calls: string[] = [];
    const supa: SupabaseLike = {
      auth: {
        getSession: async () => ({
          data: { session: { access_token: 't', user: { user_metadata: { handle: 'Old' } } } },
        }),
        signInAnonymously: async () => ({ data: { session: { access_token: 't' } }, error: null }),
        refreshSession: async () => {
          calls.push('refresh');
          return { data: { session: { access_token: 't2' } }, error: null };
        },
        updateUser: async (attrs) => {
          calls.push(`update:${JSON.stringify(attrs.data)}`);
          return { error: null };
        },
      },
    };
    const tokens = createTokenProvider(
      { apiBase: '', supabaseUrl: 'https://s.test', supabaseKey: 'k' },
      { loadSupabase: async () => supa },
    );
    const r = await tokens.rename('Ajish');
    expect(r.ok).toBe(true);
    expect(calls).toEqual(['update:{"handle":"Ajish"}', 'refresh']); // order matters
  });
});

// ---- HandleChip component ----

function stubApi(over: Partial<Api> = {}): Api {
  return {
    createTable: vi.fn(async () => ({ ok: true as const, value: { tableId: 'ZZTOP1', seat: 0 as const } })),
    joinTable: vi.fn(async () => ({ ok: true as const, value: { tableId: 'ZZTOP1', seat: 0 as const } })),
    fillBots: vi.fn(async () => ({ ok: true as const, value: { filled: 3 } })),
    getMe: vi.fn(async () => ({
      ok: true as const,
      value: { playerId: 'p1', handle: 'Guest-AB12', isAnonymous: true, records: [], ratings: [] },
    })),
    ...over,
  };
}

function stubTokens(rename = vi.fn(async () => ({ ok: true as const }))): TokenProvider & { rename: typeof rename } {
  return {
    kind: 'guest',
    getToken: async () => 'tok',
    onUnauthorized: async () => undefined,
    getHandle: async () => 'Guest-AB12',
    rename,
    upgrade: { available: false, withEmail: async () => ({ ok: false }), setHandle: async () => ({ ok: false }) },
  };
}

describe('HandleChip', () => {
  it('shows the anonymous handle, renames via tokens.rename, states the next-table honesty', async () => {
    const rename = vi.fn(async () => ({ ok: true as const }));
    render(<HandleChip api={stubApi()} tokens={stubTokens(rename)} />);
    const edit = await screen.findByTestId('handle-edit');
    expect(edit.textContent).toContain('Guest-AB12');
    act(() => edit.click());
    const input = screen.getByLabelText('Your name') as HTMLInputElement;
    act(() => {
      input.value = 'Ajish';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => screen.getByTestId('handle-save').click());
    await waitFor(() => expect(rename).toHaveBeenCalledWith('Ajish'));
    expect((await screen.findByRole('status')).textContent).toContain('applies from the next table you join');
    expect(screen.getByTestId('handle-edit').textContent).toContain('Ajish');
  });

  it('rejects locally-invalid handles before calling the server (HANDLE_RE mirror)', async () => {
    const rename = vi.fn(async () => ({ ok: true as const }));
    render(<HandleChip api={stubApi()} tokens={stubTokens(rename)} />);
    const edit = await screen.findByTestId('handle-edit');
    act(() => edit.click());
    const input = screen.getByLabelText('Your name') as HTMLInputElement;
    act(() => {
      input.value = 'x';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => screen.getByTestId('handle-save').click());
    expect(rename).not.toHaveBeenCalled();
    expect(screen.getByRole('status').textContent).toContain('2');
  });

  it('renders nothing for named (non-anonymous) accounts', async () => {
    const api = stubApi({
      getMe: vi.fn(async () => ({
        ok: true as const,
        value: { playerId: 'p1', handle: 'Ajish', isAnonymous: false, records: [], ratings: [] },
      })),
    });
    const { container } = render(<HandleChip api={api} tokens={stubTokens()} />);
    await waitFor(() => expect(api.getMe).toHaveBeenCalled());
    expect(container.querySelector('.handle-chip')).toBeNull();
  });
});

// ---- Table join gate (invite links: rename BEFORE the seat snapshot) ----

function fakeSock(): GameSocket & { sent: string[] } {
  return {
    sent: [],
    onMessage: null,
    onStatus: null,
    epoch: 1,
    connect: vi.fn(),
    send(raw: string) {
      this.sent.push(raw);
      return true;
    },
    close: vi.fn(),
    reconnectNow: vi.fn(),
  };
}

describe('Table join gate', () => {
  it('deep-link arrival: no join, no socket, until the explicit Join tap', async () => {
    const api = stubApi();
    const sock = fakeSock();
    render(
      <Table
        code="ZZTOP1"
        api={api}
        tokens={stubTokens()}
        createSocket={() => sock}
        navigate={vi.fn()}
        isOnline={() => true}
      />,
    );
    expect(await screen.findByTestId('join-gate')).toBeTruthy();
    expect(api.joinTable).not.toHaveBeenCalled();
    expect(sock.connect).not.toHaveBeenCalled();
    act(() => screen.getByTestId('join-go').click());
    await waitFor(() => expect(api.joinTable).toHaveBeenCalledWith('ZZTOP1'));
    await waitFor(() => expect(sock.connect).toHaveBeenCalled());
    expect(JSON.parse(localStorage.getItem(SESSION_KEY)!)).toEqual({ tableId: 'ZZTOP1', seat: 0 });
  });

  it('a resumed session skips the gate entirely', async () => {
    const api = stubApi();
    const sock = fakeSock();
    localStorage.setItem(SESSION_KEY, JSON.stringify({ tableId: 'ZZTOP1', seat: 0 }));
    render(
      <Table
        code="ZZTOP1"
        api={api}
        tokens={stubTokens()}
        createSocket={() => sock}
        navigate={vi.fn()}
        isOnline={() => true}
      />,
    );
    await waitFor(() => expect(sock.connect).toHaveBeenCalled());
    expect(screen.queryByTestId('join-gate')).toBeNull();
    expect(api.joinTable).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `pnpm -F @kerala28/web test tests/handle-chip.test.tsx`
Expected: FAIL — `tokens.rename` not a function / `HandleChip` module not found.

- [ ] **Step 3: Add rename to TokenProvider (auth.ts)**

In `packages/web/src/auth.ts`:

1. Add to the `TokenProvider` interface (after `getHandle`):
```ts
  /** Round-trip the display handle to the identity the SERVER reads, so
   *  tablemates see it at the NEXT table joined (a seat's handle is
   *  snapshotted at join and never re-read — honesty copy lives in the UI).
   *  Supabase: updateUser writes user_metadata.handle, then refreshSession
   *  forces the next access token to carry the claim. Guest: the dev token is
   *  immutable, so POST /api/guest/rename re-signs the SAME playerId. */
  rename(handle: string): Promise<{ ok: boolean; message?: string }>;
```

2. In `guestProvider`'s returned object, after `getHandle`:
```ts
    async rename(handle) {
      const rec = read() ?? (await mint());
      let res: Response;
      try {
        res = await fetchFn(httpUrl(cfg, '/api/guest/rename'), {
          method: 'POST',
          headers: { authorization: `Bearer ${rec.token}`, 'content-type': 'application/json' },
          body: JSON.stringify({ handle }),
        });
      } catch {
        return { ok: false, message: 'Network problem — try again.' };
      }
      if (!res.ok) {
        return {
          ok: false,
          message: res.status === 429 ? 'Slow down a moment and try again.' : 'Could not save the name.',
        };
      }
      const body = (await res.json()) as GuestRecord;
      storage.setItem(
        GUEST_KEY,
        JSON.stringify({ token: body.token, playerId: body.playerId, handle: body.handle }),
      );
      return { ok: true };
    },
```

3. In `supabaseProvider`'s returned object, after `getHandle`:
```ts
    async rename(handle) {
      const c = await client();
      const { error } = await c.auth.updateUser({ data: { handle } });
      if (error !== null) return { ok: false, message: error.message };
      // The server reads user_metadata.handle off the JWT — which only changes
      // on a fresh access token. Force it now so the next connect carries it.
      await c.auth.refreshSession();
      return { ok: true };
    },
```

- [ ] **Step 4: Implement HandleChip.tsx**

Create `packages/web/src/components/HandleChip.tsx`:

```tsx
import { useEffect, useState } from 'preact/hooks';
import type { Api } from '../api';
import type { TokenProvider } from '../auth';

/** Client mirror of the server handle rule — keep in sync with
 *  packages/server/src/auth.ts HANDLE_RE. */
export const HANDLE_RE = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,22}[A-Za-z0-9]$/;

export interface HandleChipProps {
  api: Api;
  tokens: TokenProvider;
}

/** "Playing as Guest-XXXX — change": the see-and-fix-your-name moment on Home
 *  and on the invite join gate, BEFORE a seat snapshots the handle. Anonymous
 *  identities only (owner: "if the user is not logged in"). Honesty: renames
 *  apply from the next table joined — the copy says so, never pretends live. */
export function HandleChip({ api, tokens }: HandleChipProps) {
  const [handle, setHandle] = useState<string | null>(null);
  const [anonymous, setAnonymous] = useState(false);
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    void api.getMe().then((r) => {
      if (r.ok) {
        setHandle(r.value.handle);
        setAnonymous(r.value.isAnonymous);
      }
    });
  }, []);

  if (handle === null || !anonymous) return null;

  const save = async (): Promise<void> => {
    const next = value.trim();
    if (!HANDLE_RE.test(next)) {
      setNotice('2-24 letters, numbers, spaces, - or _ (must start and end with a letter or number).');
      return;
    }
    const r = await tokens.rename(next);
    if (r.ok) {
      setHandle(next);
      setEditing(false);
      setNotice('Saved — applies from the next table you join.');
    } else {
      setNotice(r.message ?? 'Could not save the name.');
    }
  };

  return (
    <div class="handle-chip" data-testid="handle-chip">
      {editing ? (
        <>
          <label for="handle-chip-input" class="muted">
            Your name
          </label>
          <input
            id="handle-chip-input"
            maxLength={24}
            value={value}
            onInput={(e) => setValue((e.target as HTMLInputElement).value)}
          />
          <button class="btn" data-testid="handle-save" onClick={() => void save()}>
            Save
          </button>
          <button class="btn ghost" onClick={() => setEditing(false)}>
            Cancel
          </button>
        </>
      ) : (
        <button
          class="handle-chip-name"
          data-testid="handle-edit"
          onClick={() => {
            setValue(handle);
            setEditing(true);
            setNotice(null);
          }}
        >
          Playing as <strong>{handle}</strong> — change
        </button>
      )}
      {notice !== null && (
        <p class="muted" role="status">
          {notice}
        </p>
      )}
    </div>
  );
}
```

- [ ] **Step 5: Home + app.tsx wiring**

In `packages/web/src/screens/Home.tsx`:

1. Add imports:
```ts
import type { TokenProvider } from '../auth';
import { HandleChip } from '../components/HandleChip';
```

2. `HomeProps` gains `tokens: TokenProvider;` and the destructure becomes
   `export function Home({ api, tokens, navigate, session, saveSession }: HomeProps) {`.

3. Directly after the `</header>` closing tag, add:
```tsx
      <HandleChip api={api} tokens={tokens} />
```

4. Brand mark: inside the header, replace the `<h1>Kerala28</h1>` heading with the committed logo (public/logo.svg, already in main at d621b51):
```tsx
        <img src="/logo.svg" alt="Kerala28" class="brand-logo" />
```
If `tests/home.test.tsx` (or any other test) asserts the heading text `Kerala28`, switch that assertion to `getByAltText('Kerala28')` — the accessible name is preserved by the alt text.

In `packages/web/src/app.tsx`, the `home` route case becomes:
```tsx
      case 'home':
        return (
          <Home api={api} tokens={tokens} navigate={router.navigate} session={loadSession()} saveSession={saveSession} />
        );
```

- [ ] **Step 6: Table join gate**

In `packages/web/src/screens/Table.tsx`:

1. Add the import:
```ts
import { HandleChip } from '../components/HandleChip';
```

2. In `Table`, after the `saveDismissed` useState, add:
```ts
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
```

3. Replace the whole socket mount effect (the `useEffect` keyed `[code]` that
   currently joins-then-connects) with a synchronous connect effect — joining
   moved to the explicit `join()`:
```ts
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
```

4. Replace the existing `if (joinError !== null) { ... }` early return with the gate:
```tsx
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
```

- [ ] **Step 7: Update TokenProvider stubs and Home renders in existing tests**

Add `rename: async () => ({ ok: false }),` to every hand-built `TokenProvider` object (place it after `getHandle`):
- `packages/web/tests/emotes.test.tsx` (`stubTokens`, ~line 118)
- `packages/web/tests/endgame.test.tsx` (`guestTokens` ~line 136; `supabaseAnonTokens` inherits via spread)
- `packages/web/tests/interactions.test.tsx` (~line 144)
- `packages/web/tests/update-gate.test.tsx` (~line 33)
- `packages/web/tests/profile.test.tsx` (~line 14)
- `packages/web/tests/api.test.ts` (~line 14)
- `packages/web/tests/sound.test.tsx` (`stubTokens` from Task 5)

In `packages/web/tests/home.test.tsx`, add at the top:
```ts
import type { TokenProvider } from '../src/auth';

const stubTokens: TokenProvider = {
  kind: 'guest',
  getToken: async () => 'tok',
  onUnauthorized: async () => undefined,
  getHandle: async () => null,
  rename: async () => ({ ok: false }),
  upgrade: { available: false, withEmail: async () => ({ ok: false }), setHandle: async () => ({ ok: false }) },
};
```
and add `tokens={stubTokens}` to every `<Home ...>` render in the file (8 occurrences). The default `stubApi().getMe` returns an error there, so the chip stays hidden and every existing assertion is unchanged.

- [ ] **Step 8: e2e — the one deep-linking spec taps the gate**

In `packages/web/e2e/reconnect.spec.ts`, directly after the line
`await b.goto(\`/#/t/${code}\`);` add:

```ts
    await b.getByTestId('join-go').click(); // invite gate: explicit join (rename-before-seat moment)
```

Also update the now-stale comment a few lines below (above the `table-code` wait): it says B's table-code "renders optimistically before its joinTable() HTTP call resolves server-side" — after this gate, table-code renders only once join() has resolved. Replace that comment with: `// after the join gate, table-code renders only once join() resolved; the joined-list count below still guards A's server-confirmed view`.

- [ ] **Step 9: Run to verify pass + full suite + typecheck**

Run: `pnpm -F @kerala28/web test tests/handle-chip.test.tsx`
Expected: PASS.
Run: `pnpm -F @kerala28/web test && pnpm -F @kerala28/web exec tsc --noEmit`
Expected: PASS/clean (the `rename` interface addition is the compile gate the stub updates satisfy).

- [ ] **Step 10: Commit**

```bash
git add packages/web/src/auth.ts packages/web/src/components/HandleChip.tsx packages/web/src/screens/Home.tsx packages/web/src/app.tsx packages/web/src/screens/Table.tsx packages/web/e2e/reconnect.spec.ts packages/web/tests/handle-chip.test.tsx packages/web/tests/home.test.tsx packages/web/tests/emotes.test.tsx packages/web/tests/endgame.test.tsx packages/web/tests/interactions.test.tsx packages/web/tests/update-gate.test.tsx packages/web/tests/profile.test.tsx packages/web/tests/api.test.ts packages/web/tests/sound.test.tsx
git commit -m "feat(web): handle chip on Home and invite join gate with rename round-trip"
```

---

### Task 8: Add-to-Home-Screen install affordance (`k28.install.v1`)

**Files:**
- Create: `packages/web/src/install.ts`
- Create: `packages/web/src/components/InstallButton.tsx`
- Modify: `packages/web/src/main.tsx` (`initInstall()`)
- Modify: `packages/web/src/screens/Home.tsx` (render InstallButton)
- Modify: `packages/web/README.md` (invariants: new key)
- Test: `packages/web/tests/install.test.tsx` (new)

**Interfaces:**
- Consumes: `createStore`/`useStore` from `src/store.ts`; `StorageLike` from `src/auth.ts`; the `k28.saveprompt.v1` dismiss-once pattern.
- Produces:
  - `export const INSTALL_KEY = 'k28.install.v1'`
  - `export type InstallAffordance = { kind: 'hidden' } | { kind: 'native'; prompt: BeforeInstallPromptEvent } | { kind: 'ios' }`
  - `export const installStore: Store<InstallAffordance>`; `export function initInstall(env?: InstallEnv, storage?: StorageLike): void`; `export function dismissInstall(storage?: StorageLike): void`
  - `InstallButton()` on Home; testids `install-row`, `install-btn`, `install-ios`, `install-ios-help`, `install-dismiss`.
- Behavior: hidden when standalone (`display-mode: standalone` / `navigator.standalone` / `appinstalled`) or dismissed; Chromium captures `beforeinstallprompt` (`preventDefault` + stash) and `install-btn` calls `prompt()`; iOS shows the Share → Add to Home Screen instruction sheet. No new dependencies.

- [ ] **Step 1: Write the failing tests**

Create `packages/web/tests/install.test.tsx`:

```tsx
import { render, screen } from '@testing-library/preact';
import { act } from 'preact/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StorageLike } from '../src/auth';
import {
  dismissInstall,
  initInstall,
  installStore,
  INSTALL_KEY,
  type BeforeInstallPromptEvent,
  type InstallEnv,
} from '../src/install';
import { InstallButton } from '../src/components/InstallButton';

function memStorage(): StorageLike {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
  };
}

function fakeEnv(over: Partial<{ ua: string; standalone: boolean; touch: number; platform: string }> = {}) {
  const listeners = new Map<string, (e: Event) => void>();
  const env: InstallEnv = {
    addEventListener: (type, fn) => void listeners.set(type, fn),
    matchMedia: () => ({ matches: over.standalone ?? false }),
    navigator: {
      userAgent: over.ua ?? 'Mozilla/5.0 (Linux; Android 14) Chrome/125',
      platform: over.platform ?? 'Linux armv8l',
      maxTouchPoints: over.touch ?? 1,
    },
  };
  return { env, listeners };
}

beforeEach(() => installStore.set({ kind: 'hidden' }));

describe('initInstall — affordance detection', () => {
  it('captures beforeinstallprompt (preventDefault + stash) on Chromium', () => {
    const { env, listeners } = fakeEnv();
    initInstall(env, memStorage());
    expect(installStore.get().kind).toBe('hidden'); // nothing until the event
    const e = new Event('beforeinstallprompt') as BeforeInstallPromptEvent;
    e.prompt = vi.fn(async () => undefined);
    const prevent = vi.spyOn(e, 'preventDefault');
    listeners.get('beforeinstallprompt')!(e);
    expect(prevent).toHaveBeenCalled();
    expect(installStore.get()).toEqual({ kind: 'native', prompt: e });
  });

  it('detects iOS Safari (no install API) via platform heuristics', () => {
    const { env } = fakeEnv({ ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604.1' });
    initInstall(env, memStorage());
    expect(installStore.get().kind).toBe('ios');
  });

  it('iPadOS masquerading as Mac still counts as iOS (MacIntel + touch)', () => {
    const { env } = fakeEnv({ ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X) Safari/605', platform: 'MacIntel', touch: 5 });
    initInstall(env, memStorage());
    expect(installStore.get().kind).toBe('ios');
  });

  it('hidden when already standalone, and goes hidden on appinstalled', () => {
    const { env } = fakeEnv({ standalone: true });
    initInstall(env, memStorage());
    expect(installStore.get().kind).toBe('hidden');

    const { env: env2, listeners } = fakeEnv();
    initInstall(env2, memStorage());
    const e = new Event('beforeinstallprompt') as BeforeInstallPromptEvent;
    e.prompt = vi.fn(async () => undefined);
    listeners.get('beforeinstallprompt')!(e);
    expect(installStore.get().kind).toBe('native');
    listeners.get('appinstalled')!(new Event('appinstalled'));
    expect(installStore.get().kind).toBe('hidden');
  });

  it('a persisted dismissal keeps it hidden (k28.install.v1)', () => {
    const storage = memStorage();
    storage.setItem(INSTALL_KEY, '1');
    const { env } = fakeEnv({ ua: 'Mozilla/5.0 (iPhone) Safari/604.1' });
    initInstall(env, storage);
    expect(installStore.get().kind).toBe('hidden');
  });
});

describe('InstallButton', () => {
  it('native: Install calls the stashed prompt(); Not now persists the dismissal', () => {
    const storage = memStorage();
    const e = new Event('beforeinstallprompt') as BeforeInstallPromptEvent;
    e.prompt = vi.fn(async () => undefined);
    installStore.set({ kind: 'native', prompt: e });
    render(<InstallButton storage={storage} />);
    act(() => screen.getByTestId('install-btn').click());
    expect(e.prompt).toHaveBeenCalled();
    act(() => screen.getByTestId('install-dismiss').click());
    expect(storage.getItem(INSTALL_KEY)).toBe('1');
    expect(screen.queryByTestId('install-row')).toBeNull();
  });

  it('ios: toggles the Share -> Add to Home Screen instruction sheet', () => {
    installStore.set({ kind: 'ios' });
    render(<InstallButton storage={memStorage()} />);
    expect(screen.queryByTestId('install-ios-help')).toBeNull();
    act(() => screen.getByTestId('install-ios').click());
    expect(screen.getByTestId('install-ios-help').textContent).toContain('Add to Home Screen');
  });

  it('hidden: renders nothing', () => {
    installStore.set({ kind: 'hidden' });
    const { container } = render(<InstallButton storage={memStorage()} />);
    expect(container.firstChild).toBeNull();
  });
});

describe('dismissInstall', () => {
  it('persists and hides', () => {
    const storage = memStorage();
    installStore.set({ kind: 'ios' });
    dismissInstall(storage);
    expect(storage.getItem(INSTALL_KEY)).toBe('1');
    expect(installStore.get().kind).toBe('hidden');
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `pnpm -F @kerala28/web test tests/install.test.tsx`
Expected: FAIL — module `../src/install` not found.

- [ ] **Step 3: Implement install.ts**

Create `packages/web/src/install.ts`:

```ts
import type { StorageLike } from './auth';
import { createStore, type Store } from './store';

/** Add-to-Home-Screen affordance. beforeinstallprompt must be captured at app
 *  boot (it can fire before any component mounts) — main.tsx calls
 *  initInstall() once. Dismissal persists under k28.install.v1 (the
 *  k28.saveprompt.v1 dismiss-once pattern). Hidden entirely when the app
 *  already runs standalone. */

export const INSTALL_KEY = 'k28.install.v1';

export interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
}

export type InstallAffordance =
  | { kind: 'hidden' }
  | { kind: 'native'; prompt: BeforeInstallPromptEvent }
  | { kind: 'ios' };

export const installStore: Store<InstallAffordance> = createStore<InstallAffordance>({ kind: 'hidden' });

/** Structural slice of window so tests inject fakes. */
export interface InstallEnv {
  addEventListener(type: string, fn: (e: Event) => void): void;
  matchMedia(query: string): { matches: boolean };
  navigator: { userAgent: string; platform?: string; maxTouchPoints?: number; standalone?: boolean };
}

export function isStandalone(env: InstallEnv): boolean {
  return env.matchMedia('(display-mode: standalone)').matches || env.navigator.standalone === true;
}

/** iPhone/iPad/iPod UA, or iPadOS masquerading as MacIntel with touch. */
export function isIos(env: InstallEnv): boolean {
  const n = env.navigator;
  return /iphone|ipad|ipod/i.test(n.userAgent) || (n.platform === 'MacIntel' && (n.maxTouchPoints ?? 0) > 1);
}

export function initInstall(env: InstallEnv = window, storage: StorageLike = localStorage): void {
  if (storage.getItem(INSTALL_KEY) !== null || isStandalone(env)) {
    installStore.set({ kind: 'hidden' });
    return;
  }
  if (isIos(env)) installStore.set({ kind: 'ios' });
  env.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // we place the affordance; the browser bar does not
    installStore.set({ kind: 'native', prompt: e as BeforeInstallPromptEvent });
  });
  env.addEventListener('appinstalled', () => installStore.set({ kind: 'hidden' }));
}

export function dismissInstall(storage: StorageLike = localStorage): void {
  storage.setItem(INSTALL_KEY, '1');
  installStore.set({ kind: 'hidden' });
}
```

- [ ] **Step 4: Implement InstallButton.tsx**

Create `packages/web/src/components/InstallButton.tsx`:

```tsx
import { useState } from 'preact/hooks';
import type { StorageLike } from '../auth';
import { dismissInstall, installStore } from '../install';
import { useStore } from '../store';

export interface InstallButtonProps {
  storage?: StorageLike;
}

/** Quiet ghost pill on Home (chrome, not game — never accent-colored).
 *  Chromium: real install via the captured beforeinstallprompt. iOS Safari:
 *  the Share -> Add to Home Screen instruction sheet. Hidden when standalone,
 *  after appinstalled, or once dismissed. */
export function InstallButton({ storage }: InstallButtonProps = {}) {
  const aff = useStore(installStore);
  const [showIosHelp, setShowIosHelp] = useState(false);
  if (aff.kind === 'hidden') return null;
  return (
    <div class="install-row" data-testid="install-row">
      {aff.kind === 'native' ? (
        <button class="btn install-btn" data-testid="install-btn" onClick={() => void aff.prompt.prompt()}>
          Install the app
        </button>
      ) : (
        <button class="btn install-btn" data-testid="install-ios" onClick={() => setShowIosHelp((v) => !v)}>
          Add to Home Screen
        </button>
      )}
      {aff.kind === 'ios' && showIosHelp && (
        <p class="muted install-ios-help" data-testid="install-ios-help">
          In Safari: tap the Share button, then "Add to Home Screen".
        </p>
      )}
      <button class="btn ghost" data-testid="install-dismiss" onClick={() => dismissInstall(storage)}>
        Not now
      </button>
    </div>
  );
}
```

- [ ] **Step 5: Boot capture + Home placement + README**

`packages/web/src/main.tsx` becomes:

```tsx
import { render } from 'preact';
import { App } from './app';
import { initInstall } from './install';
import { registerSw } from './sw-register';
import './styles.css';

render(<App />, document.getElementById('app')!);
registerSw();
initInstall();
```

In `packages/web/src/screens/Home.tsx`: add the import
`import { InstallButton } from '../components/InstallButton';`
and render it directly above the `<div class="ad-headroom" ...>` line:

```tsx
      <InstallButton />
```

In `packages/web/README.md`, extend the invariants keys line once more:

```
- localStorage keys owned by this package: `k28.guest.v1`, `k28.session.v1`,
  `k28.calltrump.v1`, `k28.saveprompt.v1`, `k28.sound.v1` (sound toggle,
  default off), `k28.install.v1` (install-nudge dismissal).
```

- [ ] **Step 6: Run to verify pass + full suite**

Run: `pnpm -F @kerala28/web test tests/install.test.tsx`
Expected: PASS.
Run: `pnpm -F @kerala28/web test && pnpm -F @kerala28/web exec tsc --noEmit`
Expected: PASS/clean (`installStore` starts `hidden`, so existing Home tests render nothing new).

- [ ] **Step 7: Commit**

```bash
git add packages/web/src/install.ts packages/web/src/components/InstallButton.tsx packages/web/src/main.tsx packages/web/src/screens/Home.tsx packages/web/README.md packages/web/tests/install.test.tsx
git commit -m "feat(web): add-to-home-screen install affordance (k28.install.v1)"
```

---

## Verification (whole plan)

- [ ] **Root suites**: `pnpm test` and the repo typecheck (`pnpm -r exec tsc --noEmit` if no root script) — engine untouched, server green (pacing default 0 in direct-DO tests), web green.
- [ ] **e2e vs staging**: `pnpm run deploy:staging` then run the Playwright suite (`pnpm -F @kerala28/web exec playwright test`). Watch `bot-game.spec.ts` wall-clock (~+20 s from botMs=650, budget 150 s) and `reconnect.spec.ts` (B's new `join-go` tap).
- [ ] **Manual feel-check script (owner, on a phone)**:
  1. Home: your `Guest-XXXX` chip is visible under the header; tap "change", rename, see "applies from the next table you join". Install button present (Android Chrome) or Share-sheet instructions (iOS); "Not now" hides it permanently.
  2. Play now → watch the deal riffle in (staggered rise). Bots think ~0.65 s per move — every opponent card is visible landing from its seat's direction.
  3. Complete a trick: all four cards hold ~1.8 s, winner's card ringed in gold, others dimmed, then the cards sweep toward the winner. Tap mid-hold to skip — it must never resist you.
  4. Get void in the led suit: CALL TRUMP appears with the breathing gold ring — unmissable. Reveal it: the lamp-flare banner shows the actual card + "You call trump", the status-strip glyph pops and keeps its halo. Compare an auto reveal (final-card): quiet banner only.
  5. Open History from the strip: per-trick cards with winner and points, per-hand bid/made/delta rows, "since you joined" line. Reload mid-match: history restarts and says so.
  6. Toggle Sound on: dealing riffle, card taps, trick take, trump sting, end arpeggio — quiet and tasteful. Kill and relaunch: toggle remembered.
  7. Open an invite link in a second browser while signed out: the join gate shows your guest name with the same rename affordance BEFORE you take the seat; rename there, join, and confirm tablemates see the new name.
  8. Hand ends: the final trick finishes its hold BEFORE the hand-result overlay appears.
- [ ] **Deploy**: `pnpm run deploy` (root). Live spot-check on kerala28: one bot game end-to-end on a phone, confirm pacing/sounds/history/reveal, `#/t/CODE` gate, and install affordance; confirm no console errors and the SW update pill still gates between games.

## Deferred (explicitly not in this plan)

- **Trump-caller seat badge marker** (`.seat-badge.trump-caller` CSS ships dormant): needs a per-seat latch derived from the `trump_revealed` cue; small, but no requirement asks for it yet.
- **Server-side hand history** (welcome-snapshot backlog): client-side record + honesty line satisfies the ask; revisit only if players demand post-reload history.
- **Per-seat "thinking…" indicator** during the bot delay: the turn glow already moves seat-to-seat at botMs pace.
- **Named-account rename on Home**: owner scoped the chip to "not logged in"; Profile keeps the existing rename for everyone else.
- **PNG icon fallbacks for iOS A2HS** (SVG-only icons may rasterize inconsistently on iOS): asset work, tracked in the identity-home-install reader notes, unrelated to code paths here.
- **Emote/e2e/rematch v1-completion items**: owned by `docs/superpowers/plans/2026-07-11-v1-completion-emotes-e2e.md`.
