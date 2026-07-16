import { cardPoints, handPoints, rankIndex, suitOf } from './cards';
import type { CardId, Suit } from './types';
import type { Move } from './state';
import type { SeatView } from './redact';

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
  const trumps = view.trumpSuit && view.trumpSuit !== led
    ? view.trick.filter((p) => p.afterReveal && suitOf(p.card) === view.trumpSuit)
    : [];
  const pool = trumps.length > 0 ? trumps : view.trick.filter((p) => suitOf(p.card) === led);
  return pool.reduce((a, b) => (rankIndex(b.card) < rankIndex(a.card) ? b : a));
}

function wouldWin(view: SeatView, card: CardId): boolean {
  const cur = provisionalWinner(view);
  if (!cur) return true; // leading
  const led = suitOf(view.trick[0]!.card);
  // When the led suit is itself the trump suit, resolution is purely by led
  // suit — mirrors resolveTrick's `trumpSuit === led ? [] : ...` guard.
  const trumpIsLed = view.trumpSuit !== null && view.trumpSuit === led;
  const isTrump = !trumpIsLed && view.trumpRevealed && view.trumpSuit !== null && suitOf(card) === view.trumpSuit;
  const curIsTrump = !trumpIsLed && view.trumpSuit !== null && suitOf(cur.card) === view.trumpSuit &&
    view.trick.find((p) => p.card === cur.card)!.afterReveal;
  if (isTrump && !curIsTrump) return true;
  if (!isTrump && curIsTrump) return false;
  if (suitOf(card) !== (curIsTrump ? view.trumpSuit! : led)) return false;
  return rankIndex(card) < rankIndex(cur.card);
}

const cheapness = (c: CardId): number => cardPoints(c) * 10 + (7 - rankIndex(c));

export function chooseBotMove(view: SeatView, legal: Move[]): Move {
  if (legal.length === 0) throw new Error('no legal moves');
  if (legal.length === 1) return legal[0]!;

  const decline = legal.find((m) => m.type === 'DECLINE');
  if (decline) return decline; // second_bid: bots never raise (spec R3, out of scope)

  const redeal = legal.find((m) => m.type === 'REDEAL');
  if (redeal) return redeal;

  const bids = legal.filter((m): m is Extract<Move, { type: 'BID' }> => m.type === 'BID');
  if (bids.length > 0) {
    const ceiling = 13 + handPoints(view.hand) + longestSuitLength(view.hand);
    const affordable = bids.filter((b) => b.value <= ceiling).sort((a, b) => a.value - b.value);
    if (affordable.length > 0 && affordable[0]!.value <= ceiling) {
      const pass = legal.find((m) => m.type === 'PASS');
      // only actually bid if we'd open, or the current price is within ceiling
      if (!pass) return affordable[0]!;
      return affordable[0]!.value <= ceiling - 2 ? affordable[0]! : pass;
    }
    const pass = legal.find((m) => m.type === 'PASS');
    if (pass) return pass;
    return bids.sort((a, b) => a.value - b.value)[0]!; // forced opener
  }

  const trumpSets = legal.filter((m): m is Extract<Move, { type: 'SET_TRUMP' }> => m.type === 'SET_TRUMP');
  if (trumpSets.length > 0) {
    const suit = strongestSuit(view.hand);
    const inSuit = trumpSets.filter((m) => suitOf(m.card) === suit);
    const pool = inSuit.length > 0 ? inSuit : trumpSets;
    return pool.sort((a, b) => rankIndex(b.card) - rankIndex(a.card))[0]!; // weakest of the suit
  }

  const call = legal.find((m) => m.type === 'CALL_TRUMP');
  const partner = ((view.seat + 2) % 4) as SeatView['seat'];
  if (call) {
    const winner = provisionalWinner(view);
    if (!winner || winner.seat !== partner) return call;
  }

  const plays = legal.filter((m): m is Extract<Move, { type: 'PLAY' }> => m.type === 'PLAY');
  const winners = plays.filter((m) => wouldWin(view, m.card));
  const pool = winners.length > 0 ? winners : plays;
  return pool.sort((a, b) => cheapness(a.card) - cheapness(b.card))[0]!;
}
