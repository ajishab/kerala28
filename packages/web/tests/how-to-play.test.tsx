import { render, screen } from '@testing-library/preact';
import { act } from 'preact/test-utils';
import { describe, expect, it, vi } from 'vitest';
import { HowToPlay } from '../src/screens/HowToPlay';
import { TUTORIAL_STEPS } from '../src/tutorial';

const next = () => act(() => screen.getByTestId('tutorial-next').click());

/** Index of the first hands-on (table) step — the beginner intro steps now sit
 *  in front of it, so tests advance here rather than assuming step 0. */
const FIRST_TABLE = TUTORIAL_STEPS.findIndex((s) => s.kind === 'table');
const advanceToFirstTable = () => {
  for (let i = 0; i < FIRST_TABLE; i++) next();
};

describe('tutorial script shape', () => {
  it('opens with beginner intro steps, then covers the required beats, ending with the rank table', () => {
    // Intro steps (background + gentle grounding) come first…
    expect(TUTORIAL_STEPS[0]!.kind).toBe('intro');
    expect(FIRST_TABLE).toBeGreaterThan(0);
    // …then the hands-on walkthrough beats, in order.
    const titles = TUTORIAL_STEPS.map((s) => s.title.toLowerCase());
    expect(titles.some((t) => t.includes('bid'))).toBe(true);
    expect(titles.some((t) => t.includes('trump set'))).toBe(true);
    expect(titles.some((t) => t.includes('call trump'))).toBe(true);
    expect(titles.some((t) => t.includes('revealed'))).toBe(true);
    expect(TUTORIAL_STEPS[TUTORIAL_STEPS.length - 1]!.kind).toBe('ranks');
  });

  it('the first step introduces the game in plain language before any card is dealt', () => {
    const first = TUTORIAL_STEPS[0]!;
    expect(first.kind).toBe('intro');
    render(<HowToPlay navigate={vi.fn()} />);
    // No table UI yet — just prose background copy.
    expect(screen.queryByTestId('bid-sheet')).toBeNull();
    const intro = screen.getByTestId('tutorial-intro');
    expect(intro.textContent).toContain('Kerala');
    expect(intro.textContent).toContain('partner');
    // The "who plays" diagram grounds the 2-vs-2 partnership visually.
    expect(screen.getByTestId('intro-seating')).toBeTruthy();
  });

  it('an intro step explains why the deck is worth 28 points', () => {
    render(<HowToPlay navigate={vi.fn()} />);
    next(); // → "Why it is called 28"
    const intro = screen.getByTestId('tutorial-intro');
    expect(intro.textContent).toContain('28');
    expect(intro.textContent).toContain('32-card');
  });
});

describe('HowToPlay drives the REAL table components', () => {
  it('first table step: four dealt cards + the bid sheet (opener cannot pass)', () => {
    render(<HowToPlay navigate={vi.fn()} />);
    advanceToFirstTable(); // past the beginner intro steps
    expect(screen.getByTestId('bid-sheet')).toBeTruthy();
    expect(screen.getByTestId('bid-value').textContent).toBe('14'); // minimum opening bid
    expect(screen.queryByTestId('bid-pass')).toBeNull();
    const { hand } = extractStepView(FIRST_TABLE);
    expect(document.querySelectorAll('.hand-fan .card-face')).toHaveLength(hand);
  });

  it('trump-selection step shows the picker; after it, the concealed chip + face-down trump', () => {
    render(<HowToPlay navigate={vi.fn()} />);
    advanceToFirstTable(); // → four cards, then bid
    next(); // → trump selection
    expect(screen.getByTestId('trump-picker')).toBeTruthy();
    next(); // → trump set, 8 dealt
    expect(screen.getByTestId('trump-concealed')).toBeTruthy();
    expect(screen.getByTestId('my-trump')).toBeTruthy();
    expect(screen.queryByTestId('trump-revealed')).toBeNull(); // suit never leaks pre-reveal
  });

  it('the CALL TRUMP moment: the button exists exactly at that step', () => {
    render(<HowToPlay navigate={vi.fn()} />);
    expect(screen.queryByTestId('calltrump')).toBeNull(); // intro steps: no table at all
    advanceToFirstTable(); // → bidding
    next(); // → trump selection
    next(); // → trump set
    next(); // → trick step (playing, no CALL_TRUMP in legal)
    expect(screen.queryByTestId('calltrump')).toBeNull();
    next(); // → void-in-diamonds step
    expect(screen.getByTestId('calltrump')).toBeTruthy();
    next(); // → revealed
    expect(screen.getByTestId('trump-revealed').textContent).toBe('♠');
    expect(screen.getByTestId('must-play-trump')).toBeTruthy();
  });

  it('final step: rank order J,9,A,10,K,Q,8,7 with points totalling 28', () => {
    render(<HowToPlay navigate={vi.fn()} />);
    for (let i = 1; i < TUTORIAL_STEPS.length; i++) next();
    const table = screen.getByTestId('rank-table');
    const ranks = [...table.querySelectorAll('tbody tr')].slice(0, 8).map((tr) => tr.querySelector('td')!.textContent);
    expect(ranks).toEqual(['J', '9', 'A', '10', 'K', 'Q', '8', '7']);
    expect(table.textContent).toContain('28');
    expect(screen.getByText('Done')).toBeTruthy();
  });

  it('skippable at every step (spec §5); Back works', () => {
    const navigate = vi.fn();
    render(<HowToPlay navigate={navigate} />);
    next();
    expect(screen.getByTestId('tutorial-skip')).toBeTruthy();
    act(() => screen.getByText('Back').click());
    expect(screen.getByTestId('tutorial-progress').textContent).toBe(`1 / ${TUTORIAL_STEPS.length}`);
    act(() => screen.getByTestId('tutorial-skip').click());
    expect(navigate).toHaveBeenCalledWith({ name: 'home' });
  });
});

/** Test helper: hand size of the Nth table step's view. */
function extractStepView(i: number): { hand: number } {
  const step = TUTORIAL_STEPS[i]!;
  if (step.kind !== 'table' || (step.msg.type !== 'state' && step.msg.type !== 'events')) throw new Error('not a view step');
  return { hand: step.msg.view.hand.length };
}
