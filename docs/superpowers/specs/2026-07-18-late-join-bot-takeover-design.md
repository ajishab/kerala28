# Late-join: take over a bot seat (round 12 spec)

**Date:** 2026-07-18 · **Owner feedback round 12** · server + client (rules engine untouched).

## Why
Today a friends table, once "Fill with bots & start" is tapped, is closed: a friend who opens the invite link after the start gets `table_full`. The owner wants latecomers to be able to **take over a bot's seat**, gated by a creator opt-in, with everyone notified.

## Decisions (settled with the owner)
- **Takeable seats:** ANY bot-played seat — both the fill-in bots (`isBot`) and seats a human left mid-game (`botControlled`).
- **Access:** OPEN — once the creator opts in, anyone with the invite link can take a seat (the link is the gate; no per-join approval).
- **Notification:** on a takeover, ALL players at the table get a transient banner (e.g. "Ajish took over Pathrose's seat") — same spirit as the Honours-raise notice.

## What (requirements)

### R1 — Creator opt-in at fill-bots (client + server)
- The pre-game panel (`WaitingPanel`, shown to the table creator) gains a checkbox: **"Let friends join late & take a bot seat"** beside "Fill with bots & start".
- When checked, `fill-bots` carries `allowLateJoin = true`; the GameTable DO stores it (a persisted flag, default `false`).
- Unchecked (default) → today's behavior exactly (a started table is closed).

### R2 — The latecomer's gate (server join path + client)
- When a player **without a seat** joins a **started** table:
  - If `allowLateJoin` is on, the match is live (`state` exists, `winner === null`), and at least one seat is bot-played → the join responds with a **"takeover available"** payload listing the takeable seats (seat index + the current bot handle), instead of `table_full`.
  - Otherwise → today's behavior (`table_full` / the honest "already started" gate).
- Client join gate: on a takeover-available response, show **"This game's already started — pick a seat to take over"** with one button per takeable seat labelled with the bot's current name (e.g. "Take Pathrose's seat"). Off / no takeable seats → the existing "already started" copy.

### R3 — Takeover (server handler + client)
- New DO handler: a player claims a specific bot-played seat. Guards (all must hold, else a typed error the client surfaces):
  - `allowLateJoin` is on;
  - the match is live (`state` exists, `winner === null`);
  - the target seat is bot-played (`isBot || botControlled`);
  - the requester isn't already seated at this table.
- On success: flip the seat to the human — `playerId`, `handle` (their current handle), `isBot: false`, `botControlled: false`, `resigned: false`, `connected: false`, `everConnected: false` — then **persist + broadcast the new seats** and **broadcast a takeover notice to all** (R-notify). Re-arm the turn timer so, if it's now that seat's turn, the normal turn-deadline / bot-fallback machinery covers the gap until the latecomer connects.
- Two friends racing for the same seat resolve **first-come** (the DO is single-threaded); the loser gets the typed error and re-picks from a refreshed list.
- Client: after a successful takeover, save the session and connect via WebSocket to that seat (the seat's hand is already dealt — the latecomer drops straight into play).

### R-notify — All players notified
- The takeover broadcasts a notice to every connected socket that the client renders as a **transient banner/toast** to all four seats: e.g. *"Ajish took over Pathrose's seat."* The exact transport (a new lightweight `ServerMsg` notice vs. an addition to the seats broadcast) is the plan's call; it must reach every connected player, not just the taker.

### Worker + protocol
- Add `takeover` to the table-route matcher (`/api/tables/:code/takeover`), carrying the target seat (query param or body); rate-limit under the existing `act:` bucket.
- `fill-bots` carries `allowLateJoin` (query param).
- Client `Api`: `fillBots(code, allowLateJoin)`, `joinTable` returns a takeover-available variant listing takeable seats, and a new `takeover(code, seat)`.

## Constraints (standing laws)
- **`packages/engine` is READ-ONLY** — this is seat/DO/transport state, not game rules. The rules engine, redaction, and scoring are untouched.
- Snapshot stays the sole truth; server-authoritative. The seat broadcast (`publicSeats`) never leaks `playerId`.
- Friends tables are **unrated** — no ratings impact; the seat's match result counts for whoever holds it at match end (the latecomer). Records context unchanged (private/casual).
- No new dependencies; tap targets ≥44px; changed/added testids update every consumer incl. e2e.
- Rematch successor **resets** `allowLateJoin` to `false` (the creator re-opts-in per match).

## Out of scope
- Per-join creator approval (open-to-link chosen). Ranked/queue tables (matchmaker fills all seats with humans — no bots to take). Changing the resign/abandonment scoring. Spectating.

## Success criteria
1. Creator can tick "Let friends join late" at fill-bots; off by default and today's behavior is unchanged when off.
2. A latecomer opening the invite link to an eligible started game sees a seat picker and can take a bot seat and play out the match.
3. All players get a "took over" banner on a takeover.
4. A taken-over game never wedges (bots/timers cover a not-yet-connected seat); seat races resolve cleanly.
5. Server + client unit tests + a full e2e late-join flow (create → fill-bots with late-join → second context takes a bot seat → plays) green vs staging; live verification on kerala28.com; engine zero-diff.
