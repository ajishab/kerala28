import type { Move, SeatView } from '@kerala28/engine';
import type { SeatInfo, ServerMsg } from './protocol';

/** Canned single-hand walkthrough (G1), replayed through the REAL reducer and
 *  Table components by screens/HowToPlay.tsx. Fully offline. Seat 0 = the
 *  learner. One consistent story:
 *    initial 4: J♥ 9♥ A♠ 7♣ → bid 16 → A♠ set face-down as trump →
 *    dealt 10♥ 8♥ 8♣ Q♣ → lead J♥ and win the trick →
 *    later, void in ♦ when K♦ is led → CALL TRUMP → A♠ flips, returns to
 *    hand, must play trump → rank/point table. */

const SEATS: SeatInfo[] = [
  { seat: 0, handle: 'You', occupied: true, connected: true, isBot: false, botControlled: false },
  { seat: 1, handle: 'Thankachen', occupied: true, connected: true, isBot: true, botControlled: false },
  { seat: 2, handle: 'Kuriakose', occupied: true, connected: true, isBot: true, botControlled: false },
  { seat: 3, handle: 'Thankamma', occupied: true, connected: true, isBot: true, botControlled: false },
];

function view(over: Partial<SeatView>): SeatView {
  return {
    seat: 0,
    phase: 'bidding',
    turn: 0,
    dealer: 3,
    handNumber: 1,
    target: 1,
    scores: [0, 0],
    hand: ['JH', '9H', 'AS', '7C'],
    handCounts: [4, 4, 4, 4],
    highBid: null,
    trumpSet: false,
    trumpRevealed: false,
    trumpSuit: null,
    myTrumpCard: null,
    mustPlayTrump: false,
    trickLeader: 0,
    trick: [],
    trickCounts: [0, 0],
    capturedPoints: [0, 0],
    lastHandResult: null,
    winner: null,
    ...over,
  };
}

const state = (v: SeatView, legal: Move[]): ServerMsg => ({ type: 'state', v: 1, view: v, seats: SEATS, legal });

const OPENING_BIDS: Move[] = Array.from({ length: 15 }, (_, i) => ({ type: 'BID', seat: 0, value: 14 + i }) as const);

const plays = (cards: readonly SeatView['hand'][number][]): Move[] =>
  cards.map((card) => ({ type: 'PLAY', seat: 0, card }));

export type TutorialStep =
  | { kind: 'table'; title: string; caption: string; msg: ServerMsg }
  | { kind: 'ranks'; title: string; caption: string };

export const TUTORIAL_STEPS: readonly TutorialStep[] = [
  {
    kind: 'table',
    title: 'Four cards, then bid',
    caption:
      'Everyone gets 4 cards first. Bid how many of the 28 card points your team will capture — 14 minimum. You open this auction, so you must bid.',
    msg: state(view({}), OPENING_BIDS),
  },
  {
    kind: 'table',
    title: 'You hold the contract',
    caption:
      'You bid 16 and the rest passed. As high bidder you now hide one card face-down — its suit becomes the secret trump.',
    msg: state(view({ phase: 'trump_selection', highBid: { seat: 0, value: 16 } }), [
      { type: 'SET_TRUMP', seat: 0, card: 'JH' },
      { type: 'SET_TRUMP', seat: 0, card: '9H' },
      { type: 'SET_TRUMP', seat: 0, card: 'AS' },
      { type: 'SET_TRUMP', seat: 0, card: '7C' },
    ]),
  },
  {
    kind: 'table',
    title: 'Trump set — four more cards each',
    caption:
      'Your A♠ waits face-down beside your hand; nobody else knows the suit. Everyone gets 4 more cards and play begins. Only your own cards are ever face-up.',
    msg: state(
      view({
        phase: 'playing',
        highBid: { seat: 0, value: 16 },
        trumpSet: true,
        myTrumpCard: 'AS',
        hand: ['JH', '9H', '10H', '8H', '7C', '8C', 'QC'],
        handCounts: [7, 8, 8, 8],
      }),
      plays(['JH', '9H', '10H', '8H', '7C', '8C', 'QC']),
    ),
  },
  {
    kind: 'table',
    title: 'Jack beats everything',
    caption:
      'You led J♥ and took the trick — ranks run J, 9, A, 10, K, Q, 8, 7. The jack is worth 3 points to your team.',
    msg: {
      type: 'events',
      v: 1,
      events: [
        { type: 'played', seat: 3, card: 'QH' },
        { type: 'trick_won', seat: 0, points: 3 },
      ],
      view: view({
        phase: 'playing',
        highBid: { seat: 0, value: 16 },
        trumpSet: true,
        myTrumpCard: 'AS',
        hand: ['9H', '10H', '8H', '7C', '8C', 'QC'],
        handCounts: [6, 7, 7, 7],
        trickCounts: [1, 0],
        capturedPoints: [3, 0],
      }),
      seats: SEATS,
      legal: plays(['9H', '10H', '8H', '7C', '8C', 'QC']),
    },
  },
  {
    kind: 'table',
    title: "Can't follow? CALL TRUMP appears",
    caption:
      "Later, Thankachen leads K♦ and you have no diamonds. Only now does the CALL TRUMP button exist — revealing the hidden card is how trump enters the game. (You may also just discard.)",
    msg: state(
      view({
        phase: 'playing',
        highBid: { seat: 0, value: 16 },
        trumpSet: true,
        myTrumpCard: 'AS',
        hand: ['9H', '10H', '7C', '8C', 'QC'],
        handCounts: [5, 4, 4, 4],
        trickLeader: 1,
        trick: [
          { seat: 1, card: 'KD', afterReveal: false },
          { seat: 2, card: '8D', afterReveal: false },
          { seat: 3, card: 'QD', afterReveal: false },
        ],
        trickCounts: [1, 2],
        capturedPoints: [3, 6],
      }),
      [{ type: 'CALL_TRUMP', seat: 0 }, ...plays(['9H', '10H', '7C', '8C', 'QC'])],
    ),
  },
  {
    kind: 'table',
    title: 'Trump revealed',
    caption:
      'A♠ flips — spades are trump for the whole table, and the ace returns to your hand. Because you called, you must play a trump now if you hold one.',
    msg: {
      type: 'events',
      v: 1,
      events: [{ type: 'trump_revealed', card: 'AS', by: 0, auto: false }],
      view: view({
        phase: 'playing',
        highBid: { seat: 0, value: 16 },
        trumpSet: true,
        trumpRevealed: true,
        trumpSuit: 'S',
        myTrumpCard: null,
        mustPlayTrump: true,
        hand: ['9H', '10H', '7C', '8C', 'QC', 'AS'],
        handCounts: [6, 4, 4, 4],
        trickLeader: 1,
        trick: [
          { seat: 1, card: 'KD', afterReveal: false },
          { seat: 2, card: '8D', afterReveal: false },
          { seat: 3, card: 'QD', afterReveal: false },
        ],
        trickCounts: [1, 2],
        capturedPoints: [3, 6],
      }),
      seats: SEATS,
      legal: [{ type: 'PLAY', seat: 0, card: 'AS' }],
    },
  },
  {
    kind: 'ranks',
    title: 'The strange rank order',
    caption:
      'Every suit ranks J, 9, A, 10, K, Q, 8, 7 — high to low. Points: J=3, 9=2, A=1, 10=1, others 0. The deck totals 28 points, which names the game.',
  },
];
