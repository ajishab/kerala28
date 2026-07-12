/** Module service worker, built as a second Vite entry and registered with
 *  { type: 'module' }.
 *
 *  SELF-CONTAINED — ZERO IMPORTS, ON PURPOSE. With multiple rollup inputs,
 *  Vite/Rollup hoists any module shared between the `main` and `sw` entry
 *  graphs into a separate chunk, which would leave dist/sw.js carrying a
 *  static `import` to `assets/sw-pure-<hash>.js` instead of being one file.
 *  So this file inlines its own copy of classifyRequest rather than importing
 *  it from ./sw-pure. The routing CONTRACT stays unit-tested via the identical
 *  classifyRequest in src/sw-pure.ts (which the page-side code imports); keep
 *  the two bodies in sync — scripts/build-sw.mjs hard-fails the build if any
 *  static import ever appears in the built dist/sw.js.
 *
 *  scripts/build-sw.mjs stamps the two __K28_*__ tokens after `vite build` —
 *  this file must never run unstamped (dev never registers it). */

/** Inlined copy of sw-pure.ts's classifyRequest — see the header comment.
 *  shell   → network-first with cache fallback (the app boots offline)
 *  asset   → cache-first (content-hashed /assets/* are immutable)
 *  network → never intercept: /api/*, /sw.js, cross-origin, unparseable. */
function classifyRequest(url: string, origin: string): 'shell' | 'asset' | 'network' {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return 'network';
  }
  if (u.origin !== origin) return 'network';
  if (u.pathname.startsWith('/api/')) return 'network';
  if (u.pathname === '/sw.js') return 'network';
  if (u.pathname.startsWith('/assets/')) return 'asset';
  return 'shell';
}

interface ExtendableEventLike {
  waitUntil(p: Promise<unknown>): void;
}
interface FetchEventLike extends ExtendableEventLike {
  request: Request;
  respondWith(r: Promise<Response> | Response): void;
}
interface MessageEventLike {
  data: unknown;
}
interface SwScope {
  location: { origin: string };
  caches: CacheStorage;
  clients: { claim(): Promise<void> };
  skipWaiting(): Promise<void>;
  addEventListener(type: 'install', fn: (e: ExtendableEventLike) => void): void;
  addEventListener(type: 'activate', fn: (e: ExtendableEventLike) => void): void;
  addEventListener(type: 'fetch', fn: (e: FetchEventLike) => void): void;
  addEventListener(type: 'message', fn: (e: MessageEventLike) => void): void;
}

const sw = self as unknown as SwScope;

const ASSETS: string[] = ['__K28_ASSETS__'];
const BUILD_ID = '__K28_BUILD__';
const CACHE = `k28-${BUILD_ID}`;

// NOTE (deviation from the plan's verbatim text): the plan's PRECACHE line
// read `ASSETS.filter((a) => a !== '__K28_ASSETS__')` as a defensive filter
// against the unstamped placeholder. That's dead code — stampSw replaces the
// whole ASSETS array literal, so a stamped ASSETS never contains that string
// as an element — and the literal survives minification into dist/sw.js,
// which fails this task's own required check (`grep -c __K28_ dist/sw.js`
// must print 0). Dropped the filter; PRECACHE is just the stamped list.
const PRECACHE = ['/'].concat(ASSETS);

sw.addEventListener('install', (e) => {
  // NO skipWaiting(): the page posts K28_SKIP_WAITING only when
  // canApplyUpdate says we're at a game boundary (Global Constraint).
  e.waitUntil(sw.caches.open(CACHE).then((c) => c.addAll(PRECACHE)));
});

sw.addEventListener('activate', (e) => {
  e.waitUntil(
    sw.caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => sw.caches.delete(k))))
      .then(() => sw.clients.claim()),
  );
});

sw.addEventListener('message', (e) => {
  const data = e.data as { type?: unknown } | null;
  if (data !== null && typeof data === 'object' && data.type === 'K28_SKIP_WAITING') void sw.skipWaiting();
});

sw.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const cls = classifyRequest(req.url, sw.location.origin);
  if (cls === 'network') return; // /api/* and cross-origin pass straight through (WS never hits fetch)
  if (cls === 'asset') {
    e.respondWith(
      sw.caches.match(req).then(
        (hit) =>
          hit ??
          fetch(req).then((res) => {
            const copy = res.clone();
            void sw.caches.open(CACHE).then((c) => c.put(req, copy));
            return res;
          }),
      ),
    );
    return;
  }
  // shell: network-first, cache fallback for offline boot
  e.respondWith(
    fetch(req)
      .then((res) => {
        const copy = res.clone();
        void sw.caches.open(CACHE).then((c) => c.put(req, copy));
        return res;
      })
      .catch(async () => (await sw.caches.match(req)) ?? (await sw.caches.match('/')) ?? Response.error()),
  );
});
