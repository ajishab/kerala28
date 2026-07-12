import { describe, expect, it } from 'vitest';
import { canApplyUpdate, classifyRequest, type UpdateGateState } from '../src/sw-pure';

const ORIGIN = 'https://kerala28.example';

describe('classifyRequest truth table', () => {
  it.each([
    ['cross-origin', 'https://elsewhere.example/x.js', 'network'],
    ['supabase auth', 'https://ltpsgndxoyqoojrrqmer.supabase.co/auth/v1/token', 'network'],
    ['api route', `${ORIGIN}/api/tables/ABC234/join`, 'network'],
    ['api guest', `${ORIGIN}/api/guest`, 'network'],
    ['the worker itself', `${ORIGIN}/sw.js`, 'network'],
    ['hashed asset', `${ORIGIN}/assets/index-Ab12Cd34.js`, 'asset'],
    ['hashed css', `${ORIGIN}/assets/index-Ef56Gh78.css`, 'asset'],
    ['navigation root', `${ORIGIN}/`, 'shell'],
    ['index.html', `${ORIGIN}/index.html`, 'shell'],
    ['manifest', `${ORIGIN}/manifest.webmanifest`, 'shell'],
    ['icons', `${ORIGIN}/icons/icon.svg`, 'shell'],
    ['unparseable', 'not a url', 'network'],
  ] as const)('%s → %s', (_name, url, expected) => {
    expect(classifyRequest(url, ORIGIN)).toBe(expected);
  });
});

describe('canApplyUpdate truth table — updates only between games', () => {
  const cases: [UpdateGateState, boolean][] = [
    [{ route: 'home', phase: null }, true],
    [{ route: 'how', phase: null }, true],
    [{ route: 'profile', phase: null }, true],
    [{ route: 'queue', phase: null }, false],            // never lose a queue slot to an update
    [{ route: 'table', phase: null }, true],             // pre-game waiting panel
    [{ route: 'table', phase: 'bidding' }, false],       // NEVER mid-hand
    [{ route: 'table', phase: 'trump_selection' }, false],
    [{ route: 'table', phase: 'playing' }, false],
    [{ route: 'table', phase: 'match_complete' }, true], // game boundary
  ];
  it.each(cases)('%o → %s', (state, expected) => {
    expect(canApplyUpdate(state)).toBe(expected);
  });
});
