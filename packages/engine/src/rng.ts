/** FNV-1a 32-bit hash of a seed string. */
export function seedFrom(seed: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** One mulberry32 step. Pure: returns [value in [0,1), next state]. */
export function nextFloat(state: number): [number, number] {
  const next = (state + 0x6d2b79f5) >>> 0;
  let t = next;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return [((t ^ (t >>> 14)) >>> 0) / 4294967296, next];
}

/** Pure Fisher–Yates. */
export function shuffle<T>(items: readonly T[], state: number): [T[], number] {
  const a = [...items];
  let s = state;
  for (let i = a.length - 1; i > 0; i--) {
    let v: number;
    [v, s] = nextFloat(s);
    const j = Math.floor(v * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return [a, s];
}
