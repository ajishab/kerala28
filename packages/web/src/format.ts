export type Format = 1 | 3 | 6;

export const FORMATS: readonly { format: Format; label: string; blurb: string }[] = [
  { format: 1, label: 'Single hand', blurb: 'One hand, about 5 minutes' },
  { format: 3, label: 'Short match', blurb: 'First team to +3 game points' },
  { format: 6, label: 'Full match', blurb: 'First team to +6 game points' },
];

export function formatLabel(f: Format): string {
  const found = FORMATS.find((x) => x.format === f);
  return found ? found.label : `Format ${f}`;
}

export function isFormat(x: unknown): x is Format {
  return x === 1 || x === 3 || x === 6;
}

/** Engine/server rejection codes → human copy. Every code the engine can emit
 *  is mapped; unknown codes fall back to a generic line that still shows the
 *  code (future-proof against new engine rules). */
const ERROR_COPY: Record<string, string> = {
  bad_message: 'That did not reach the table — try again.',
  bad_phase: 'You cannot do that right now.',
  not_your_turn: 'Not your turn yet.',
  invalid_bid: 'That bid is not allowed.',
  opener_must_bid: 'As opener you must bid at least 14.',
  redeal_not_available: 'A redeal is not available now.',
  redeal_requires_zero_points: 'A redeal needs a hand with zero points.',
  card_not_in_hand: 'That card is not in your hand.',
  must_follow_suit: 'You must follow the led suit.',
  must_play_trump_after_call: 'You called trump — you must play a trump card.',
  bidder_cannot_lead_trump: 'As bidder you cannot lead trump while it is concealed.',
  trump_already_revealed: 'Trump is already revealed.',
  cannot_call_when_leading: 'You cannot call trump when leading a trick.',
  rate_limited: 'Slow down a moment and try again.',
  not_match_complete: 'The match is still going.',
  rematch_unavailable: 'A player left — same-seats rematch is not available.',
  rematch_failed: 'Could not set up the rematch — try again.',
};

export function errorCopy(code: string): string {
  return ERROR_COPY[code] ?? `Move rejected (${code}).`;
}
