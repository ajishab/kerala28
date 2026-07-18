import { describe, expect, it } from 'vitest';
import { createRouter, parseHash, routeHash, type Route, type WindowLike } from '../src/router';

describe('parseHash', () => {
  it.each([
    ['', { name: 'home' }],
    ['#/', { name: 'home' }],
    ['#/t/KJ8M2P', { name: 'table', code: 'KJ8M2P' }],
    ['#/t/3f2a-uuid', { name: 'table', code: '3f2a-uuid' }],
    ['#/queue/3', { name: 'queue', format: 3 }],
    ['#/queue/6', { name: 'queue', format: 6 }],
    ['#/profile', { name: 'profile' }],
    ['#/signin', { name: 'signin' }],
    ['#/reset', { name: 'reset' }],
    ['#/how', { name: 'how' }],
    ['#/queue/9', { name: 'home' }],   // invalid format → home
    ['#/t/', { name: 'home' }],        // missing code → home
    ['#/junk/x', { name: 'home' }],
  ] as [string, Route][])('%s → %o', (hash, route) => {
    expect(parseHash(hash)).toEqual(route);
  });

  it('routeHash round-trips every route', () => {
    const routes: Route[] = [
      { name: 'home' },
      { name: 'table', code: 'AB12CD' },
      { name: 'queue', format: 3 },
      { name: 'queue', format: 6 },
      { name: 'profile' },
      { name: 'signin' },
      { name: 'reset' },
      { name: 'how' },
    ];
    for (const r of routes) expect(parseHash(routeHash(r))).toEqual(r);
  });
});

describe('createRouter', () => {
  function fakeWindow(hash = ''): WindowLike & { fire(): void } {
    let handler = (): void => undefined;
    return {
      location: { hash },
      addEventListener: (_t, fn) => {
        handler = fn;
      },
      fire() {
        handler();
      },
    };
  }

  it('starts from the current hash and follows hashchange', () => {
    const win = fakeWindow('#/profile');
    const { route } = createRouter(win);
    expect(route.get()).toEqual({ name: 'profile' });
    win.location.hash = '#/t/ABCDEF';
    win.fire();
    expect(route.get()).toEqual({ name: 'table', code: 'ABCDEF' });
  });

  it('navigate writes the hash and updates the store synchronously', () => {
    const win = fakeWindow('');
    const { route, navigate } = createRouter(win);
    navigate({ name: 'queue', format: 3 });
    expect(win.location.hash).toBe('#/queue/3');
    expect(route.get()).toEqual({ name: 'queue', format: 3 });
  });
});
