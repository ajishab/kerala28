# V1 Completion: Emotes, Playwright E2E + Same-Seats Rematch Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

> **STATUS: SCOPING PLAN — binding ownership, pre-execution elaboration required.** This plan exists so three v1 requirements — two spec-mandated (emotes, Playwright E2E) and one product-research-mandated (same-seats rematch) — have a named owner instead of being silently deferred by `2026-07-11-pwa-frontend.md` (which is `packages/server`-read-only and has a closed dependency set that excludes `@playwright/test`). The task boundaries, protocol shapes, and acceptance criteria below are **binding**; before executing, expand each task to the house complete-code standard (verbatim file contents, failing-tests-first steps) via superpowers:writing-plans, reading the then-current `packages/server` and `packages/web` sources. **v1 is not complete until this plan lands.**

**Goal:** Close the three remaining v1 gaps: (1) emote reactions — spec §1.6 makes emotes the *sole* in-game communication channel in v1 and spec §4's anti-collusion posture is "emotes-only communication"; today `ClientMsg`/`ServerMsg` carry no emote variant and the PWA's SeatBadge only reserves an empty bubble slot; (2) the Playwright E2E tier — spec §6 requires "E2E: Playwright, two browser contexts through a bot game on preview deploys", which `2026-07-11-pwa-frontend.md` could not own (closed dep set), plus the deferred real-network matrix that unit tests cannot cover; (3) same-seats rematch — `docs/agents/product-ux-research.md` §4.4 makes it core-loop-critical ("Rematch in one tap keeps the same 4 seats — critical for the social loop"), but no server rematch primitive exists, so the PWA ships an honestly-labeled interim "Rematch (new table, same format)" that reshuffles seats.

**Architecture:** The emote is a fixed-enum, additive protocol extension: `ClientMsg` gains `{ type: 'emote'; kind: EmoteKind }`, `ServerMsg` gains `{ type: 'emote'; v: 1; seat: Seat; kind: EmoteKind }`. It is **not** a game `Move` — it never touches the engine, `applyAndBroadcast`, the event log, or game state; the GameTable DO validates the sender's seat, applies a per-seat rate limit, and broadcasts. `PROTOCOL_VERSION` stays `1` (purely additive; old clients ignore unknown server message types by design of the web reducer's parse guard — verify this before landing, else bump and ride the skew gate). On the web side, emotes are ephemeral cues (the same bounded cue lane as animations — never part of snapshot state), rendered in SeatBadge's already-reserved `.emote-slot`. The Playwright tier lives in `packages/web/e2e/` with its own config, running against `vite preview` locally and the Pages preview URL in CI. Same-seats rematch follows the same additive-protocol discipline as emotes: a GameTable-DO primitive valid only at `phase === 'match_complete'` that creates a successor table with identical seat assignments and announces it to every connected socket; the web side swaps MatchEnd's interim new-table rematch for the same-seats one.

**Tech Stack:** existing `packages/server` toolchain (wrangler, vitest-pool-workers — zero new server deps); `packages/web` gains exactly one new devDependency: `@playwright/test` (this plan is the amendment that the pwa plan's closed-dependency-set constraint requires).

## Global Constraints

- **No free-form text, ever.** `EmoteKind` is a closed union of 6 kinds: `'clap' | 'laugh' | 'cry' | 'angry' | 'wow' | 'nice'`. `parseClientMsg` rejects unknown kinds. This preserves spec §4's anti-collusion property: emotes carry no information channel beyond the fixed set + timing (rate limiting bounds the timing channel).
- **Emotes never touch game truth.** Not a `Move`, not a `GameEvent`, never persisted, never in `SeatView`/snapshot state; web-side they are cues only (bounded queue, drop-oldest, auto-clear ~2.5 s).
- **Rate-limited at the DO:** max 1 emote per seat per 2 s, silently dropped when exceeded (no `error` frame — no free feedback channel).
- **Additive protocol only.** `PROTOCOL_VERSION` remains `1` if and only if the deployed web client provably ignores unknown `ServerMsg` types (assert on the pwa plan's `parseServerMsg`); otherwise bump to `2` and let the boundary-gated skew reload handle rollout.
- **Web type-parity stays enforced:** `packages/web/tests/type-parity.test.ts` must be extended in the same task that mirrors the emote variants — protocol drift must remain a compile-time failure.
- **Playwright is the only new dependency** (`@playwright/test`, devDependency of `@kerala28/web`). No other additions.
- E2E tests must run headless from `pnpm -F @kerala28/web e2e` with a `webServer` block (build + `vite preview`, dev proxy semantics preserved for `/api`), and accept a `K28_E2E_BASE_URL` override for preview-deploy runs in CI.
- Commit after every task. Stage specific files by name — never `git add -A`. Conventional commits (`feat(server): …`, `feat(web): …`, `test(web): …`).

## Requirement traceability

| Spec | Requirement | Owner here |
| --- | --- | --- |
| §1.6 | Emote reactions in v1 (sole communication channel; free-form chat is NOT v1) | Tasks 1–2 |
| §4 | Anti-collusion: emotes-only communication, no information-bearing channel | Task 1 (fixed enum + rate limit) |
| §6 | E2E: Playwright, two browser contexts through a bot game on preview deploys | Task 3 |
| — | Deferred-from-pwa-plan matrix: reconnect, dual-tab `4000 replaced` handoff, SW lifecycle, 4-context ranked-queue handoff, tap-target audit | Task 4 |
| research §4.4 | "Rematch in one tap keeps the same 4 seats — critical for the social loop" (the pwa plan ships an honestly-labeled interim new-table rematch) | Task 5 |

---
### Task 1: Server emote protocol (`packages/server`)

**Files:** modify `src/protocol.ts` (ClientMsg/ServerMsg emote variants, `EMOTE_KINDS`, `parseClientMsg` guard), `src/table-do.ts` (handle `emote`: seat lookup, 2 s/seat rate limit, broadcast), tests `tests/protocol.test.ts` + `tests/table-do.test.ts` (accept/reject kinds, rate-limit drop, broadcast reaches all sockets, never enters the event log or storage).

**Produces (binding shape):**

```ts
export const EMOTE_KINDS = ['clap', 'laugh', 'cry', 'angry', 'wow', 'nice'] as const;
export type EmoteKind = (typeof EMOTE_KINDS)[number];
// ClientMsg |= { type: 'emote'; kind: EmoteKind }
// ServerMsg |= { type: 'emote'; v: 1; seat: Seat; kind: EmoteKind }
```

- [ ] Failing tests first (parse accept/reject, rate limit, broadcast, no persistence), then implement, then `pnpm -F @kerala28/server test` green, commit.

### Task 2: Web emote UI (`packages/web`)

**Files:** modify `src/protocol.ts` (mirror both variants + `parseServerMsg` case), `tests/type-parity.test.ts` (extend — drift stays compile-time), `src/tableStore.ts` (emote → ephemeral cue lane, auto-clear ~2.5 s, bounded/drop-oldest), `src/components/SeatBadge.tsx` (render cue in the reserved `.emote-slot`), new `src/components/EmotePicker.tsx` (6 fixed buttons, disabled during local rate-limit window), `src/screens/Table.tsx` (mount picker, send `{ type: 'emote', kind }`), tests `tests/emotes.test.tsx`.

- [ ] Failing tests first (picker renders exactly the 6 kinds and nothing free-form; incoming emote shows in the correct *relative* seat's bubble and auto-clears; emote frames never mutate snapshot state), then implement, then `pnpm -F @kerala28/web test` + `typecheck` green, commit.

### Task 3: Playwright smoke — spec §6 minimum bar

**Files:** `packages/web/package.json` (add `@playwright/test` devDependency + `"e2e"` script), `packages/web/playwright.config.ts` (`webServer`: `pnpm build && pnpm preview`; `K28_E2E_BASE_URL` env override for preview deploys), `packages/web/e2e/bot-game.spec.ts`.

- [ ] The spec-mandated scenario, verbatim: **two browser contexts**; context A creates a friends table and starts vs bots (or both contexts quick-play their own bot games — pick whichever the then-current lobby flow makes deterministic); each plays via `legal`-driven affordances to the MatchEnd overlay. Assert: cards render only for self, CALL TRUMP appears only when offered, MatchEnd reached. Runs headless locally and against the Pages preview URL in CI. Commit.

### Task 4: Playwright matrix — deferred items from the pwa plan

- [ ] `e2e/reconnect.spec.ts` — offline/online toggle mid-hand: no flash < 1.5 s, pill after, silent resync, >60 s bot-takeover + reclaim.
- [ ] `e2e/replaced.spec.ts` — dual-tab same table: first tab gets `4000` "Playing elsewhere" overlay; "Take over here" swaps back.
- [ ] `e2e/sw-lifecycle.spec.ts` — real waiting worker → no mid-hand activation → boundary activation at `match_complete`.
- [ ] `e2e/queue-handoff.spec.ts` — 4 contexts through the ranked queue → same table.
- [ ] Mobile-viewport ergonomics/tap-target audit (375×667 project), CI wiring on preview deploys. Commit per spec file.

### Task 5: Same-seats rematch — server primitive (`packages/server`) + MatchEnd wiring swap (`packages/web`)

Closes the pwa plan's tracked rematch gap (`2026-07-11-pwa-frontend.md` Global Constraints + its README's "Tracked v1-completion dependencies"): research §4.4 requires one tap → a new match with the **same 4 seats/partnerships**; today MatchEnd's "Rematch (new table, same format)" honestly reshuffles.

**Binding boundaries:**

- **Server:** a rematch primitive on the GameTable DO, valid only at `phase === 'match_complete'` (rejected otherwise). One request — transport (a dedicated `ClientMsg` variant vs `POST /api/tables/:id/rematch`) is an elaboration decision — creates/designates the successor table with **identical seat assignments**: humans keep their exact seats, bot seats are re-filled, partnerships unchanged. Every connected socket learns the successor (binding shape: `ServerMsg |= { type: 'rematch'; v: 1; tableId: string }`) so all four clients navigate without re-joining or seat renegotiation. The additive-protocol Global Constraint above applies verbatim (`PROTOCOL_VERSION` stays `1` iff old clients provably ignore the unknown type; otherwise bump and ride the boundary-gated skew reload).
- **Web:** mirror the new variants in `src/protocol.ts` and extend `tests/type-parity.test.ts` in the same task (drift stays compile-time). MatchEnd's primary action becomes same-seats rematch — copy drops the "(new table, same format)" qualifier; `Table.tsx` sends the rematch request, persists the session `{tableId, seat}` from the server's successor message, and navigates. The pwa plan's create-new-table path survives only as an explicit, honestly-labeled fallback when the table can no longer same-seats-rematch (e.g. a human seat abandoned) — never silently.
- **Tests to update in the same task:** `packages/web/tests/endgame.test.tsx` (the two "INTERIM" rematch tests become same-seats assertions: same seat kept, session persisted, navigate to the successor) and server DO tests (rematch only at `match_complete`; exact seat preservation; bot refill; broadcast reaches all sockets; nothing persisted into the event log).

- [ ] Failing tests first (server + web as above), then implement, then root `pnpm test && pnpm typecheck` green, commit (`feat(server): …` then `feat(web): …`).

## Verification (whole plan)

1. `pnpm test && pnpm typecheck` (root) — engine + server + web green, type-parity proves the emote and rematch mirrors.
2. `pnpm -F @kerala28/web e2e` — smoke + matrix green headless.
3. Manual: two devices on one table — emote round-trips into the partner's SeatBadge bubble and disappears; spamming is dropped server-side; after MatchEnd, one tap of Rematch lands both devices in a fresh match with the same seats and partners.
4. Cross-plan consistency: `2026-07-11-pwa-frontend.md`'s "Tracked v1-completion dependencies" section points here (emotes → Tasks 1–2, E2E → Task 3, same-seats rematch → Task 5); once this plan lands, v1 has no unowned spec or core-loop research requirement.
