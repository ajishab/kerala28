# 28 — Product & UX Research

_Author: Product Design & UX lead. Status: v1 research + recommendations. Date: 2026-07-09._

Product vision: **"chess.com for 28"** — play the South Indian trick-taking game 28 online against a real
community, with ratings, profiles, matchmaking, and learning content. This document covers (1) rules and
variants and the rule decisions the product must make explicit, (2) what makes chess.com's community loop work
and what transfers to a 4-player partnership card game, (3) an MVP-first phasing, (4) key mobile-first UX flows,
and (5) open product questions for the owner.

---

## 1. The game: rules, variants, and required product decisions

### 1.1 Core 28 (the default game)

- **Players:** 4, in 2 fixed partnerships; partners sit opposite. Play and bidding are **counter-clockwise**.
- **Deck:** 32 cards — a standard pack with 2s–6s removed. 8 cards per suit.
- **Rank (high→low):** **J, 9, A, 10, K, Q, 8, 7.** (Note the unusual order: J and 9 outrank A and 10.)
- **Card points (28 total):** Jack = 3, Nine = 2, Ace = 1, Ten = 1; K/Q/8/7 = 0.
- **Deal:** Each player gets 4 cards first. Bidding happens on those 4. Then 4 more are dealt (8 each).
- **Bidding:** Player to dealer's right speaks first, minimum bid **14**, max **28**. Each subsequent bid must be
  higher or a pass; auction ends after three consecutive passes. Highest bidder's team commits to capturing at
  least the bid value in card points.
- **Concealed trump ("turup"):** The winning bidder chooses a trump suit and sets **one card of that suit face
  down** on the table without revealing which suit. The trump suit is secret until "called."
- **Two phases of play:**
  - **Phase 1 (trump concealed):** Normal trick-taking, follow suit if able, highest card of the led suit wins.
    The face-down trump card has no power yet.
  - **Calling trump:** A player who cannot follow the led suit may **demand the trump be exposed** before
    playing. The face-down card flips, its suit becomes the known trump, the card returns to the bidder's hand,
    and from here trumps beat non-trumps.
  - **Phase 2 (trump exposed):** Standard trump play — highest trump wins, else highest of led suit.
- **Scoring (game points), tiered by bid:**
  - Bid ≤ 19: **+1** if contract made, **−2** if failed.
  - Bid 20–24: **+2 / −3.**
  - Bid ≥ 25: **+3 / −4.**
- **Common add-ons (must be explicitly toggled):**
  - **Thani / "alone":** Bidder declares they will win **every trick** solo. Roughly **+4 / −5** (varies by group).
  - **Cot / "kot" (whitewash):** Winning all 8 tricks **doubles** the game points. Losers may concede to avoid it.
  - **Redeal:** First bidder holding zero point-cards in their 4 may demand a redeal.

### 1.2 The 29 variant

- Same structure as 28 but a **3-point "pair"** convention raises the total; **bidding starts at 17**. Popular as
  a distinct game in its own right (often the North Indian / broader-India version). Different rank/scoring nuances.

### 1.3 40 variant

- **6 players.** Adds the four **3s** to the deck; a 3 carries **3 points like a Jack**, and when both a 3 and a
  Jack of equal value are in play the **first played wins**. Minimum call **20**.

### 1.4 56 variant ("Ambathiyaaru")

- **Double deck**, usually **6 players** (4- and 8-player forms exist). ~48–64 cards depending on player count.
- Point values same per card (J3/9-2/A1/10-1) but **doubled totals → 56 points**.
- Bidding range **~28–56**; **no-trump bids** exist; scoring paid in "tables" tiered like 28 but bigger.
- Because it's a double deck, **duplicate cards** occur — the standard tiebreak is **first-played-wins**.

### 1.5 Rule decisions the product MUST make explicit

These are the points where friend-groups genuinely disagree, so the product has to pick defaults and/or expose
a room-settings toggle. This list is the single most useful output of this section for engineering:

| # | Decision | Options seen in the wild | Recommended v1 default |
|---|----------|--------------------------|------------------------|
| 1 | Which game | 28 / 29 / 40 / 56 | **28 only** |
| 2 | Last trick point | counted (bid to 28) vs not | Not counted; **28 total** |
| 3 | Min opening bid | 14 (28) vs 16 vs 17 (29) | **14** |
| 4 | Max bid / "double" | 28 cap; some allow beyond via thani | **28 cap**, thani separate |
| 5 | Post-deal raise | allow bidder to raise to 24 after seeing 8 | **Off in v1** (simpler) |
| 6 | Thani / alone | on/off, and its ± values | **Off in v1**, add v2 |
| 7 | Cot/kot doubling | on/off | **On** (it's core flavor) |
| 8 | Concealed-trump timing | can bidder lead trump before it's called? | Enforce standard: **no** |
| 9 | "Bid over passed partner ≥20" convention | on/off | **Off in v1** |
| 10 | Redeal on zero points | on/off | **On** |
| 11 | 6th/7th card exposure of trump | some let bidder self-reveal any time | **On demand only** |

The trump-concealment and "calling" mechanic is the game's signature and its **hardest engineering + UX
problem** — it requires hidden state on the server that even the bidder's own client must not leak, plus a clear
mobile affordance for "I can't follow — reveal the trump."

---

## 2. chess.com's community loop — what transfers, what doesn't

chess.com's retention engine is a set of interlocking loops. Assessed for a **4-player partnership** game:

| chess.com pillar | Why it works there | Transfers to 28? |
|------------------|--------------------|------------------|
| **Elo/Glicko rating** | 1v1 zero-sum → clean individual skill signal | **Partial.** 28 is 2v2 with a partner + heavy luck of the deal. Individual rating needs partnership-adjusted math (see below). |
| **Fast matchmaking** | 1 opponent, huge pool, instant pairing | **Harder.** Needs **4** compatible players at once. This is the core liquidity problem — solve it or the product feels dead. Bots are mandatory backfill. |
| **Profiles / stats / history** | Personal progress narrative | **Yes, fully.** Games played, win %, avg bid made, thani success, favorite trump, etc. |
| **Friends / challenges** | Play someone you know | **Strong fit.** 28 is intensely social/family-based (Kerala, Gulf diaspora). "Invite 3 friends to a table" is the natural viral loop. |
| **Clubs / teams** | Belonging, tournaments | **Yes, v2+.** Maps to family groups, offices, alumni, hometown clubs. |
| **Puzzles (tactics trainer)** | Solo, async, daily habit — the retention backbone | **Partial/novel.** No canonical "puzzle" exists for 28. Can invent **"bid or pass?"** and **"which card to play?"** single-decision puzzles. High-value differentiator but **unproven** — v2/v3. |
| **Daily streaks / puzzle rush** | Habit + dopamine | **Yes** (login streak, daily challenge) once there's solo content. |
| **Learn / lessons** | Onboards beginners | **Yes and necessary** — 28's rank order and concealed trump are non-obvious; a good interactive tutorial is table stakes. |
| **Spectating / broadcasts** | Watch top games | **Later.** Partnership tables are watchable but niche for v1. |

**Key structural differences the product must respect:**

1. **You cannot instantly pair 4 people** the way you pair 2. Liquidity is the #1 risk. Mitigation: strong bots
   from day one, so a solo player can always start a table immediately (3 bots), and any seat that empties or
   times out is filled by a bot rather than killing the game.
2. **Partnership dilutes individual skill signal.** A win depends on your partner and your cards. Rating must
   (a) use a rating system tolerant of team play and variance, and (b) be framed to users as "over many games."
   Randomized partners (matchmaking) rate individuals more fairly; fixed-friend partners are more fun but noisier
   for rating — consider **rating only random-partner "ranked" games**, leaving friend games unrated/casual.
3. **Luck of the deal is high.** Per-game outcomes are noisy; the product should emphasize **long-run stats and
   streaks** over single-game rating swings, or players will feel cheated by variance.

---

## 3. MVP feature set vs. later phases (ruthless YAGNI)

### v1 — "A game worth playing tonight" (prove the core loop)
- **28 base rules only.** One ruleset, sensible defaults from §1.5. Cot on, thani off.
- **Solid bots** (3 difficulty tiers is a v2 luxury — ship one competent bot). Fill any empty/AFK seat.
- **Play flows:** (a) **Quick play** = instant table vs 3 bots; (b) **Private table** = create a room, share a
  link/code, friends join, bots fill empty seats.
- **Mobile-first table UI** (the hard part — see §4.3), including the concealed-trump "call" affordance.
- **Guest play** with a nickname; optional lightweight account (to persist stats) — see open question Q2.
- **Basic profile:** games played, win %, last games list.
- **Interactive tutorial / rules reference** — non-negotiable given the unusual rank order.
- **PWA installability**, reconnect-on-drop (mobile networks flake; a partnership game that dies on one
  disconnect is unplayable). **Reconnect + bot-takeover is a v1 requirement, not a nicety.**

### v2 — "A community, not just a game"
- **Accounts + real matchmaking** with a rating system; ranked (random partner) vs casual (friends).
- **Friends, challenges, online presence.**
- **Thani, post-deal raise, and room-level rule toggles** from §1.5.
- **Richer stats** (avg bid, contract success rate, trump preferences), **daily login streak.**
- **Bot difficulty tiers.**
- **Emotes / quick-chat** (partnership games need table talk, but constrained to prevent abuse/collusion).

### v3 — "Depth & habit"
- **Clubs/groups** (family, office, hometown), **tournaments/ladders.**
- **Puzzles:** "bid or pass?" and "best card?" single-decision trainers + a daily puzzle & streak.
- **Learn track:** structured lessons on bidding, signaling, counting points.
- **Spectating**, replays/game review ("you should have called trump here").
- **29 / 56 variants** as separate game modes (only once 28 has retention).

**Explicitly NOT in v1:** ratings, real-money anything, clubs, puzzles, chat, variants, spectating,
cross-platform native apps. All are YAGNI until the 4-player core loop + liquidity is proven.

---

## 4. Key UX flows (mobile-first, text/wireframe level)

### 4.1 Onboarding
```
[ Splash: "28" logo ]  ->  "Play now" (no signup)  ->  optional 60-sec interactive tutorial
                          "How to play"                (deal 4 -> bid -> pick trump face down ->
                          "Sign in" (skippable)         play a trick -> "call trump" moment)
```
- First-run: drop the user into **Quick Play vs bots within 2 taps.** Signup is a soft prompt AFTER their first
  finished game ("Save your stats?"). Never gate the first game behind an account.

### 4.2 Finding a game (lobby / home)
```
+------------------------------------+
|  28            [profile] [streak]  |
|                                    |
|   [  ▶  QUICK PLAY  ]  (vs bots,   |
|                        instant)    |
|                                    |
|   [  + CREATE TABLE ]  share code  |
|   [  ↳  JOIN CODE   ]  ______      |
|                                    |
|   Friends online (v2)              |
|   Recent games ▸                   |
+------------------------------------+
```

### 4.3 In-game table (the hard mobile problem)

Constraint: 4 hands + current trick + bidding + trump state on a phone in portrait. Only **your** 8 cards are
face-up; opponents show **card backs + counts**. Seat "You" at the bottom, partner top, opponents left/right.

```
  Portrait phone
 +----------------------------+
 |  [P2 partner]  🂠🂠🂠🂠🂠🂠      |   opponents/partner = backs + count
 |                            |
 | [P1]                 [P3]  |   left / right opponents
 | 🂠🂠🂠🂠🂠🂠🂠     🂠🂠🂠🂠🂠🂠🂠 |
 |                            |
 |        ┌──────────┐        |
 |        │  TRICK   │        |   center: cards played this trick,
 |        │  [10♥]   │        |   positioned toward whoever played them
 |        │[J♥] [9♠] │        |
 |        └──────────┘        |
 |                            |
 |  Bid: 20 ♠(?)   You: 4 pts |   status strip: contract, trump state
 |                            |   (♠? = trump suit hidden even from bidder-side display for opp)
 |  YOUR HAND (fan, tappable) |
 |  [J♥][A♥][10♥][K♠][9♣]...  |   legal cards highlighted; illegal dimmed
 |                            |
 |     [ CALL TRUMP ]  (only  |   context button appears ONLY when you
 |      when you can't follow) |   can't follow the led suit
 +----------------------------+
```
Key interactions:
- **Bidding** is a bottom sheet: a number stepper (min→28) + **Pass**, with your 4 cards visible above it.
- **Choosing trump** (winning bidder): tap one of your 4 cards; it goes face-down; opponents see only "trump set."
- **Calling trump**: the **[CALL TRUMP]** button surfaces only in the exact moment it's legal (you're void in the
  led suit) — this teaches the mechanic by availability rather than a manual.
- **Legal-move enforcement**: illegal cards dimmed; tap-to-play with a confirm only for irreversible calls.
- **Turn clarity**: glow/pulse on the active seat; a per-turn timer that, on timeout, auto-plays/bot-takes-over.

### 4.4 Post-game
```
+------------------------------------+
|   Your team WON  +2                |
|   Contract: 20 ♠  — made 22 pts    |
|   [ Rematch ]   [ New table ]      |
|   Round scores, trick recap ▸      |
|   (v1) "Save your stats?" -> signup|
|   (v3) "Review this game" replay   |
+------------------------------------+
```
- **Rematch in one tap** keeps the same 4 seats — critical for the social loop.

---

## 5. Open product questions (owner / Ajish to decide)

1. **Rule variant default & scope.** Confirm **28-only for v1** (recommended). Is 29 or 56 a must-have for your
   target audience, or acceptable to defer to v3? Which region's exact 28 scoring do *you* play (thani/cot values)?
2. **Guest vs account-required.** Recommend **guest-first, account-optional** (save stats after first game). Any
   reason (moderation, abuse, ranked integrity) to require accounts sooner?
3. **Ranked rating model.** Do we rate **individuals across random-partner games only**, leaving friend tables
   casual/unrated? This is the cleanest for skill signal but means your friend games don't move your rating —
   acceptable?
4. **Monetization stance.** chess.com is freemium (free play, paid analysis/lessons/no-ads). What's the intent —
   free/community, ads, cosmetic, or premium learning? This shapes v2/v3 heavily and affects whether real-money
   gameplay (a legal/regulatory minefield in India) is ever on the table. **Recommend: no real-money gambling.**
5. **Target audience & platform.** Primarily Kerala + Gulf/US diaspora on **mobile web**? Confirms mobile-first
   PWA over native, and informs localization (Malayalam UI? card-term glossary?).
6. **Liquidity strategy.** Are we comfortable that **bots carry v1** (every solo player instantly gets a table),
   with human matchmaking gated to v2 once there's a user base? This is the make-or-break call for a 4-player game.
7. **Chat/social risk.** Partnership games invite table talk but also **collusion/abuse**. Constrained quick-chat
   (v2) vs free text (risky) vs none (v1)? Recommend quick-chat only.

---

_Sources: [Pagat — Twenty-Eight](https://www.pagat.com/jass/28.html), [Pagat — Fifty-Six](https://www.pagat.com/jass/56.html),
[Wikipedia — Twenty-eight](https://en.wikipedia.org/wiki/Twenty-eight_(card_game)), [Pagat — Twenty-Nine](https://www.pagat.com/jass/29.html)._
