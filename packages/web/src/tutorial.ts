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
    passed: [false, false, false, false],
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

/** A block inside a prose `intro` step. Kept to a tiny, typed vocabulary so the
 *  intro stays skimmable and renders without any bespoke HTML strings. */
export type IntroBlock =
  | { block: 'p'; text: string }
  | { block: 'seating' }
  | { block: 'glossary'; items: readonly { term: string; def: string }[] }
  | { block: 'flow'; steps: readonly string[] };

export type TutorialStep =
  | { kind: 'intro'; title: string; blocks: readonly IntroBlock[] }
  | { kind: 'table'; title: string; caption: string; msg: ServerMsg }
  | { kind: 'ranks'; title: string; caption: string };

export const TUTORIAL_STEPS: readonly TutorialStep[] = [
  {
    kind: 'intro',
    title: 'A card game from Kerala',
    blocks: [
      {
        block: 'p',
        text: 'Kerala 28 is a partnership card game from Kerala, in South India — the kind of game families gather around one table to play. If you have never played a card game like this, you are exactly who this guide is for.',
      },
      {
        block: 'p',
        text: 'Four players sit as two teams of two. You and your partner sit across from each other; the other two players are the opposing team. Tonight your table is you and three regulars: Thankachen, Kuriakose, and Thankamma.',
      },
      { block: 'seating' },
      {
        block: 'p',
        text: 'You and your partner share everything you win — you succeed or fall short together, as one team.',
      },
    ],
  },
  {
    kind: 'intro',
    title: 'Why it is called 28',
    blocks: [
      {
        block: 'p',
        text: 'The game uses a short 32-card deck: just the A, K, Q, J, 10, 9, 8 and 7 in each of the four suits. The low cards (2 through 6) are set aside.',
      },
      {
        block: 'p',
        text: 'Only a few cards are worth points. Count them up across all four suits and the whole deck is worth exactly 28 points — which is how the game got its name. The rest of the cards are worth zero, but you still play them.',
      },
      {
        block: 'glossary',
        items: [
          { term: 'Jack = 3 points', def: 'The most valuable card in every suit.' },
          { term: '9 = 2 points', def: 'The second most valuable.' },
          { term: 'Ace = 1 point', def: 'Worth a single point.' },
          { term: '10 = 1 point', def: 'Also worth a single point.' },
        ],
      },
      {
        block: 'p',
        text: 'Four suits, each holding 3 + 2 + 1 + 1 = 7 points, makes 28 in all. Keep an eye on where the Jacks and 9s go — that is where the points live.',
      },
    ],
  },
  {
    kind: 'intro',
    title: 'A few words to know',
    blocks: [
      {
        block: 'p',
        text: 'A hand of Kerala 28 is played in small rounds. Here are the words the rest of this guide will use — nothing else assumed.',
      },
      {
        block: 'glossary',
        items: [
          {
            term: 'Trick',
            def: 'One mini-round: each of the four players lays down a single card, and the strongest card wins all four. Eight tricks make a full hand.',
          },
          {
            term: 'Following suit',
            def: 'You must play the same suit that was led if you have one. Only when you are out of that suit may you play something else.',
          },
          {
            term: 'Trump',
            def: 'One suit is secretly chosen as trump. Any trump card beats every card of the other three suits, however high.',
          },
          {
            term: 'Bid / contract',
            def: 'Before play, you bet how many of the 28 points your team will capture. The highest bet becomes the contract you must live up to.',
          },
        ],
      },
      {
        block: 'p',
        text: 'One surprise: strength follows the points. Because the Jack and 9 are worth the most, they are also the strongest cards. Every suit ranks J, 9, A, 10, then K, Q, 8, 7 — high to low.',
      },
    ],
  },
  {
    kind: 'intro',
    title: 'How one hand flows',
    blocks: [
      { block: 'flow', steps: ['Bid for the contract', 'Choose a secret trump', 'Play eight tricks', 'Score the hand'] },
      {
        block: 'p',
        text: 'The highest bidder wins the contract, picks the trump suit in secret, and then all eight tricks are played out. At the end you count the points your team captured to see if the contract was met. Bids run from 14 up to 28; a bid of 20 to 24 is called an honours bid — a bigger bet, worth more when you make it.',
      },
      {
        block: 'p',
        text: 'That is the whole shape of it. Now watch one hand unfold, one moment at a time. You will sit in the seat marked “You” — tap Next to be dealt in.',
      },
    ],
  },
  {
    kind: 'table',
    title: 'Four cards, then bid',
    caption:
      'A hand opens with just 4 cards each — you’ll get 8 in all, dealt in two rounds. Your bid is a bet: how many of the deck’s 28 points your team will capture. The opener can’t pass, and bets start at 14 — but with a Jack and a 9 already in hand (the two richest cards), you like your chances, so you bet 16.',
    msg: state(view({}), OPENING_BIDS),
  },
  {
    kind: 'table',
    title: 'You win the bid — now choose trump',
    caption:
      'One by one, Thankachen, Kuriakose and Thankamma all pass — none will bet past your 16 — so 16 becomes your contract: your team must capture at least 16 points this hand. Winning the bet also earns you the right to choose trump. You hide one card face-down, and its suit becomes the secret trump — known only to you.',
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
      'Your A♠ waits face-down beside your hand — its suit, spades, is now trump and can beat any other suit, but nobody else knows that yet. Everyone is dealt 4 more cards and play begins. Only your own cards are ever face-up to you.',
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
      'The player who wins a trick leads the next one. You led the J♥, everyone had to follow with a heart, and your Jack — the highest card in the suit — won all four. Ranks run J, 9, A, 10, K, Q, 8, 7, so the Jack is worth 3 points to your team.',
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
      "Later, Thankachen leads the K♦ and you have no diamonds left to follow with. This is the moment trump matters: since you can't follow suit, the CALL TRUMP button appears. Calling it reveals your hidden card and turns its suit into everyone's trump. (You could also just throw a card away instead.)",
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
      'The order looks odd at first, but it follows the points: the cards worth the most are also the strongest. Every suit ranks J, 9, A, 10, K, Q, 8, 7 — high to low. Add the points across all four suits and the deck totals 28, which names the game.',
  },
];
