# @kerala28/engine

Pure-TypeScript rules engine for Standard Kerala 28. Zero runtime dependencies,
fully deterministic (seeded RNG in state), platform-free — designed to run
inside a Cloudflare Durable Object, a Node process, or a test harness unchanged.

## API

- `createGame(target: 1|3|6, seed: string)` → `{ state, events }`
- `applyMove(state, move)` → `{ ok: true, state, events } | { ok: false, error }`
- `legalMoves(state, seat)` → `Move[]`
- `viewFor(state, seat)` → `SeatView` — a seat's redacted snapshot of the game
- `eventVisibleTo(event, seat)` → `boolean` — transport rule for streaming
  events to a seat
- `chooseBotMove(view, legalMoves)` → `Move` — bot plays from the redacted view

## What a client may see

A client receives (a) its own `SeatView` via `viewFor(state, seat)` and (b)
the events from each `MoveResult`, filtered through `eventVisibleTo(event, seat)`
before being sent. The raw `MoveResult.events` array must NEVER be broadcast
as-is — `dealt` events carry full hands and are private to their recipient
(`event.visibleTo`). Move-rejection errors (`{ ok: false, error }`) are never
broadcast either; they go only to the seat whose move was rejected.

## Invariants

- Hidden state (other hands, the stock, the concealed trump) never appears in
  any `SeatView` — enforced by `tests/redact.test.ts`.
- All 32 cards are always played (concealed trump auto-reveals if unclaimed).
- `applyMove` never mutates its input.

## Canonical rule choices

See `docs/superpowers/specs/2026-07-09-28-pwa-design.md` §1.1 and the Global
Constraints section of the plan that built this package.
