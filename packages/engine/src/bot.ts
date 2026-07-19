import { cardPoints, handPoints, rankIndex, suitOf } from './cards';
import { nextFloat } from './rng';
import { partnerOf } from './types';
import type { CardId, Suit } from './types';
import type { Move } from './state';
import type { SeatView } from './redact';

// ---- Personality profiles --------------------------------------------------

/** A tuning profile over the shared heuristic. Every field nudges ordering /
 *  thresholds ONLY — it can never make the bot choose an illegal move: the final
 *  pick is always a member of `legal` (see chooseBotMove). */
export interface BotPersonality {
  /** Additive nudge to the bid ceiling; also relaxes the non-opener pass margin. */
  bidAppetite: number;
  /** 0..1 — propensity to reveal trump (CALL_TRUMP) on thin justification. */
  trumpCallEagerness: number;
  /** 0..1 — how boldly it leads (high: lead honours/points; low: lead safe/cheap). */
  leadRisk: number;
  /** 0..1 — per-decision chance of a seeded deviation to the 2nd-ranked legal move. */
  variance: number;
}

export const PERSONALITIES = {
  Sharp: { bidAppetite: 0.0, trumpCallEagerness: 0.4, leadRisk: 0.3, variance: 0.0 },
  Bold: { bidAppetite: 3.0, trumpCallEagerness: 0.8, leadRisk: 0.7, variance: 0.1 },
  Wildcard: { bidAppetite: 1.0, trumpCallEagerness: 0.5, leadRisk: 0.5, variance: 0.35 },
} as const satisfies Record<string, BotPersonality>;

export type PersonalityName = keyof typeof PERSONALITIES; // 'Sharp' | 'Bold' | 'Wildcard'

// ---- shared helpers (view-only, fair) --------------------------------------

function longestSuitLength(hand: CardId[]): number {
  const bySuit = new Map<Suit, number>();
  for (const c of hand) bySuit.set(suitOf(c), (bySuit.get(suitOf(c)) ?? 0) + 1);
  return Math.max(0, ...bySuit.values());
}

function strongestSuit(hand: CardId[]): Suit {
  const suits = [...new Set(hand.map(suitOf))];
  return suits.sort((a, b) => {
    const cardsA = hand.filter((c) => suitOf(c) === a);
    const cardsB = hand.filter((c) => suitOf(c) === b);
    return cardsB.length - cardsA.length || handPoints(cardsB) - handPoints(cardsA);
  })[0]!;
}

/** Which play is currently winning the trick, mirroring resolveTrick semantics. */
function provisionalWinner(view: SeatView): { seat: number; card: CardId } | null {
  if (view.trick.length === 0) return null;
  const led = suitOf(view.trick[0]!.card);
  const trumps =
    view.trumpSuit && view.trumpSuit !== led
      ? view.trick.filter((p) => p.afterReveal && suitOf(p.card) === view.trumpSuit)
      : [];
  const pool = trumps.length > 0 ? trumps : view.trick.filter((p) => suitOf(p.card) === led);
  return pool.reduce((a, b) => (rankIndex(b.card) < rankIndex(a.card) ? b : a));
}

function wouldWin(view: SeatView, card: CardId): boolean {
  const cur = provisionalWinner(view);
  if (!cur) return true; // leading
  const led = suitOf(view.trick[0]!.card);
  // When the led suit IS the trump suit, resolution is purely by led suit —
  // mirrors resolveTrick's `trumpSuit === led ? [] : ...` guard.
  const trumpIsLed = view.trumpSuit !== null && view.trumpSuit === led;
  const isTrump = !trumpIsLed && view.trumpRevealed && view.trumpSuit !== null && suitOf(card) === view.trumpSuit;
  const curIsTrump =
    !trumpIsLed &&
    view.trumpSuit !== null &&
    suitOf(cur.card) === view.trumpSuit &&
    view.trick.find((p) => p.card === cur.card)!.afterReveal;
  if (isTrump && !curIsTrump) return true;
  if (!isTrump && curIsTrump) return false;
  if (suitOf(card) !== (curIsTrump ? view.trumpSuit! : led)) return false;
  return rankIndex(card) < rankIndex(cur.card);
}

/** Lower = weaker/cheaper to shed (low points, low rank). Ascending sort sheds first,
 *  conserving high-point and high-rank cards. */
const cheapness = (c: CardId): number => cardPoints(c) * 10 + (7 - rankIndex(c));

const isBid = (m: Move): m is Extract<Move, { type: 'BID' }> => m.type === 'BID';
const isSetTrump = (m: Move): m is Extract<Move, { type: 'SET_TRUMP' }> => m.type === 'SET_TRUMP';
const isPlay = (m: Move): m is Extract<Move, { type: 'PLAY' }> => m.type === 'PLAY';
const cardOf = (m: Move): CardId => (m as Extract<Move, { type: 'PLAY' | 'SET_TRUMP' }>).card;

/** Honour/length-weighted bid ceiling. Sharp uses the base; bidAppetite lifts it. */
function bidCeiling(hand: CardId[], p: BotPersonality): number {
  const honours = hand.filter((c) => rankIndex(c) <= 1).length; // J or 9 — trick power + points
  const len = longestSuitLength(hand);
  const lengthPremium = len + (len >= 3 ? len - 2 : 0); // reward a 3+ suit you can name trump
  return 13 + handPoints(hand) + honours + lengthPremium + Math.round(p.bidAppetite);
}

// ---- ranking (each returns a best-first permutation of the relevant legal moves) ----

function rankBids(view: SeatView, legal: Move[], p: BotPersonality): Move[] {
  const bids = legal.filter(isBid).sort((a, b) => a.value - b.value);
  const pass = legal.find((m) => m.type === 'PASS');
  const ceiling = bidCeiling(view.hand, p);
  const affordable = bids.filter((b) => b.value <= ceiling);
  const margin = Math.max(0, 2 - Math.round(p.bidAppetite)); // Sharp 2 (cautious) → Bold 0 (presses)
  const rest = (chosen: Move): Move[] => bids.filter((b) => b !== chosen);
  if (!pass) {
    // forced opener: bid the cheapest affordable, else the minimum.
    const pick = affordable[0] ?? bids[0]!;
    return [pick, ...rest(pick)];
  }
  if (affordable.length > 0 && affordable[0]!.value <= ceiling - margin) {
    const pick = affordable[0]!;
    return [pick, pass, ...rest(pick)];
  }
  // decline to raise; the cheapest overbid stays as the variance alternative.
  return [pass, ...bids];
}

function rankTrump(view: SeatView, trumpSets: Move[]): Move[] {
  const suit = strongestSuit(view.hand);
  const inSuit = trumpSets.filter((m) => suitOf(cardOf(m)) === suit);
  const pool = inSuit.length > 0 ? inSuit : trumpSets;
  const others = trumpSets.filter((m) => !pool.includes(m));
  const weakestFirst = (a: Move, b: Move): number => rankIndex(cardOf(b)) - rankIndex(cardOf(a));
  return [...pool].sort(weakestFirst).concat([...others].sort(weakestFirst));
}

function rankPlays(view: SeatView, plays: Move[], p: BotPersonality, partnerWinning: boolean): Move[] {
  const cheapAsc = (a: Move, b: Move): number => cheapness(cardOf(a)) - cheapness(cardOf(b));
  if (view.trick.length === 0) {
    // leading: leadRisk high ⇒ lead honours/points to force; low ⇒ lead safe/cheap.
    return [...plays].sort((a, b) => {
      const ca = cardOf(a);
      const cb = cardOf(b);
      return p.leadRisk >= 0.5
        ? cardPoints(cb) - cardPoints(ca) || rankIndex(ca) - rankIndex(cb)
        : cheapness(ca) - cheapness(cb);
    });
  }
  if (partnerWinning) {
    // partner already holds the trick — don't overtake; shed the cheapest.
    return [...plays].sort(cheapAsc);
  }
  const winners = plays.filter((m) => wouldWin(view, cardOf(m)));
  const pool = winners.length > 0 ? winners : plays;
  const others = plays.filter((m) => !pool.includes(m));
  return [...pool].sort(cheapAsc).concat([...others].sort(cheapAsc));
}

function rankPlayPhase(view: SeatView, legal: Move[], p: BotPersonality): Move[] {
  const plays = legal.filter(isPlay);
  const partner = partnerOf(view.seat);
  const winner = provisionalWinner(view);
  const partnerWinning = winner !== null && winner.seat === partner;
  const ranked = rankPlays(view, plays, p, partnerWinning);
  const call = legal.find((m) => m.type === 'CALL_TRUMP');
  if (!call) return ranked;
  // Smarter CALL_TRUMP timing: reveal to grab a points trick, unless partner is
  // already winning it. trumpCallEagerness lets Bold reveal even on a 0-point
  // trick; Sharp waits for value.
  const trickPoints = view.trick.reduce((n, pl) => n + cardPoints(pl.card), 0);
  const callFirst = !partnerWinning && (trickPoints > 0 ? p.trumpCallEagerness >= 0.4 : p.trumpCallEagerness >= 0.7);
  return callFirst ? [call, ...ranked] : [...ranked, call];
}

function rankMoves(view: SeatView, legal: Move[], p: BotPersonality): Move[] {
  const bids = legal.filter(isBid);
  if (bids.length > 0) return rankBids(view, legal, p);
  const trumpSets = legal.filter(isSetTrump);
  if (trumpSets.length > 0) return rankTrump(view, trumpSets);
  return rankPlayPhase(view, legal, p);
}

// ---- entry point -----------------------------------------------------------

export function chooseBotMove(
  view: SeatView,
  legal: Move[],
  personality: BotPersonality = PERSONALITIES.Sharp,
  seedState = 0,
): Move {
  if (legal.length === 0) throw new Error('no legal moves');
  if (legal.length === 1) return legal[0]!;

  // Forced-sane shortcuts (never subject to variance): bots never raise, always redeal.
  const decline = legal.find((m) => m.type === 'DECLINE');
  if (decline) return decline; // second_bid: bots never raise (spec R3, out of scope)
  const redeal = legal.find((m) => m.type === 'REDEAL');
  if (redeal) return redeal;

  const ranked = rankMoves(view, legal, personality);
  // SAFETY (THE always-legal property): `ranked` is built ENTIRELY by filtering
  // and sorting `legal`, so every element — including the variance alternative —
  // is a member of `legal`. We never construct a Move.
  if (personality.variance > 0 && ranked.length > 1) {
    const [roll] = nextFloat(seedState);
    if (roll < personality.variance) return ranked[1]!;
  }
  return ranked[0]!;
}
