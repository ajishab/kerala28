/** Per-isolate sliding-window counter. Good enough for v1 free tier: state is
 *  per Worker isolate, so a determined attacker across many colos sees higher
 *  effective limits. Revisit with a Durable Object or KV if it ever matters. */
const buckets = new Map<string, { count: number; resetAt: number }>();

export function rateLimit(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (bucket.count >= limit) return false;
  bucket.count += 1;
  return true;
}
