const enc = new TextEncoder();

export interface Identity {
  playerId: string;
  handle: string;
  iat: number;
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
