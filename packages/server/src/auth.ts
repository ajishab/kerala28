const enc = new TextEncoder();

export interface Identity {
  playerId: string;
  handle: string;
  iat: number;
  isAnonymous?: boolean;
}

function b64url(bytes: ArrayBuffer | Uint8Array): string {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (const b of arr) s += String.fromCharCode(b);
  return btoa(s).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function b64urlDecode(s: string): Uint8Array | null {
  try {
    const padded = s.replaceAll('-', '+').replaceAll('_', '/').padEnd(Math.ceil(s.length / 4) * 4, '=');
    return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
    'verify',
  ]);
}

/** Dev-only identity token: base64url(JSON payload).base64url(HMAC-SHA256).
 *  Plan 3 replaces this with Supabase JWT verification; callers only see Identity. */
export async function mintToken(identity: Identity, secret: string): Promise<string> {
  const payload = b64url(enc.encode(JSON.stringify(identity)));
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(payload));
  return `${payload}.${b64url(sig)}`;
}

export async function verifyToken(token: string, secret: string): Promise<Identity | null> {
  const dot = token.lastIndexOf('.');
  if (dot < 1) return null;
  const payload = token.slice(0, dot);
  const sig = b64urlDecode(token.slice(dot + 1));
  if (!sig) return null;
  const ok = await crypto.subtle.verify('HMAC', await hmacKey(secret), sig, enc.encode(payload));
  if (!ok) return null;
  const raw = b64urlDecode(payload);
  if (!raw) return null;
  try {
    const id = JSON.parse(new TextDecoder().decode(raw)) as Identity;
    if (typeof id.playerId !== 'string' || typeof id.handle !== 'string' || typeof id.iat !== 'number') return null;
    return id;
  } catch {
    return null;
  }
}

const HANDLE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function guestHandle(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(4));
  let suffix = '';
  for (const b of bytes) suffix += HANDLE_CHARS[b % HANDLE_CHARS.length];
  return `Guest-${suffix}`;
}

export type Jwk = JsonWebKey & { kid?: string; alg?: string };

interface SupabaseClaims {
  sub?: unknown;
  exp?: unknown;
  iat?: unknown;
  is_anonymous?: unknown;
  user_metadata?: { handle?: unknown };
}

function importParams(alg: string): { imp: SubtleCryptoImportKeyAlgorithm; ver: SubtleCryptoSignAlgorithm } | null {
  if (alg === 'ES256') {
    return { imp: { name: 'ECDSA', namedCurve: 'P-256' }, ver: { name: 'ECDSA', hash: 'SHA-256' } };
  }
  if (alg === 'RS256') {
    return { imp: { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, ver: { name: 'RSASSA-PKCS1-v1_5' } };
  }
  return null;
}

/** Verify a Supabase-issued JWT (asymmetric keys: ES256 or RS256 only — HS256
 *  and none are rejected). Pure given the key set; getJwks() supplies it. */
export async function verifySupabaseJwt(token: string, keys: Jwk[]): Promise<Identity | null> {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [h = '', p = '', s = ''] = parts;
  const headerRaw = b64urlDecode(h);
  const sig = b64urlDecode(s);
  const payloadRaw = b64urlDecode(p);
  if (!headerRaw || !sig || !payloadRaw) return null;
  let header: { alg?: unknown; kid?: unknown };
  let claims: SupabaseClaims;
  try {
    header = JSON.parse(new TextDecoder().decode(headerRaw));
    claims = JSON.parse(new TextDecoder().decode(payloadRaw));
  } catch {
    return null;
  }
  if (typeof header.alg !== 'string') return null;
  const params = importParams(header.alg);
  if (!params) return null; // rejects none/HS256/everything unexpected
  const key = keys.find((k) => k.kid !== undefined && k.kid === header.kid) ?? (keys.length === 1 ? keys[0] : undefined);
  if (!key) return null;
  let cryptoKey: CryptoKey;
  try {
    cryptoKey = await crypto.subtle.importKey('jwk', key, params.imp, false, ['verify']);
  } catch {
    return null;
  }
  const ok = await crypto.subtle.verify(params.ver, cryptoKey, sig, enc.encode(`${h}.${p}`));
  if (!ok) return null;
  if (typeof claims.sub !== 'string' || claims.sub.length === 0) return null;
  if (typeof claims.exp !== 'number' || claims.exp * 1000 <= Date.now()) return null;
  const handleClaim = claims.user_metadata?.handle;
  const handle =
    typeof handleClaim === 'string' && handleClaim.length > 0
      ? handleClaim
      : `Guest-${claims.sub.replace(/-/g, '').slice(0, 4).toUpperCase()}`;
  return {
    playerId: claims.sub,
    handle,
    iat: typeof claims.iat === 'number' ? claims.iat * 1000 : 0,
    isAnonymous: claims.is_anonymous !== false,
  };
}

let jwksCache: { url: string; keys: Jwk[]; expires: number } | null = null;
const JWKS_TTL_MS = 10 * 60 * 1000;

/** Fetch (and cache per-isolate) the Supabase project's JWKS. Returns [] when
 *  Supabase is not configured or the endpoint is unreachable (verification
 *  will then fail closed with null). */
export async function getJwks(env: { SUPABASE_URL?: string }): Promise<Jwk[]> {
  if (!env.SUPABASE_URL) return [];
  const url = `${env.SUPABASE_URL}/auth/v1/.well-known/jwks.json`;
  if (jwksCache && jwksCache.url === url && jwksCache.expires > Date.now()) return jwksCache.keys;
  try {
    const res = await fetch(url);
    if (!res.ok) return jwksCache?.url === url ? jwksCache.keys : [];
    const body = await res.json<{ keys?: Jwk[] }>();
    const keys = Array.isArray(body.keys) ? body.keys : [];
    jwksCache = { url, keys, expires: Date.now() + JWKS_TTL_MS };
    return keys;
  } catch {
    return jwksCache?.url === url ? jwksCache.keys : [];
  }
}
