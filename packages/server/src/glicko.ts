/** Glicko-2 (Glickman 2022, http://www.glicko.net/glicko/glicko2.pdf), tau = 0.5.
 *  Pure math — no I/O, no Date. All ratings on the public 1500 scale. */

export interface Rating {
  rating: number;
  rd: number;
  vol: number;
}

export const DEFAULT_RATING: Rating = { rating: 1500, rd: 350, vol: 0.06 };

export interface OppResult {
  rating: number;
  rd: number;
  score: 0 | 0.5 | 1;
}

const TAU = 0.5;
const SCALE = 173.7178;
const EPS = 0.000001;
const MAX_RD = 350;

export function glicko2Update(p: Rating, results: OppResult[]): Rating {
  const mu = (p.rating - 1500) / SCALE;
  const phi = p.rd / SCALE;

  if (results.length === 0) {
    // Step 6 only: uncertainty grows with inactivity, capped at the default RD.
    const phiStar = Math.sqrt(phi * phi + p.vol * p.vol);
    return { rating: p.rating, rd: Math.min(phiStar * SCALE, MAX_RD), vol: p.vol };
  }

  const g: number[] = [];
  const e: number[] = [];
  for (const r of results) {
    const phiJ = r.rd / SCALE;
    const muJ = (r.rating - 1500) / SCALE;
    const gj = 1 / Math.sqrt(1 + (3 * phiJ * phiJ) / (Math.PI * Math.PI));
    g.push(gj);
    e.push(1 / (1 + Math.exp(-gj * (mu - muJ))));
  }

  let vInv = 0;
  for (let i = 0; i < results.length; i++) vInv += g[i]! * g[i]! * e[i]! * (1 - e[i]!);
  const v = 1 / vInv;

  let deltaSum = 0;
  for (let i = 0; i < results.length; i++) deltaSum += g[i]! * (results[i]!.score - e[i]!);
  const delta = v * deltaSum;

  // Step 5: new volatility via the Illinois variant of regula falsi.
  const a = Math.log(p.vol * p.vol);
  const f = (x: number): number =>
    (Math.exp(x) * (delta * delta - phi * phi - v - Math.exp(x))) /
      (2 * Math.pow(phi * phi + v + Math.exp(x), 2)) -
    (x - a) / (TAU * TAU);

  let A = a;
  let B: number;
  if (delta * delta > phi * phi + v) {
    B = Math.log(delta * delta - phi * phi - v);
  } else {
    let k = 1;
    while (f(a - k * TAU) < 0) k++;
    B = a - k * TAU;
  }
  let fA = f(A);
  let fB = f(B);
  while (Math.abs(B - A) > EPS) {
    const C = A + ((A - B) * fA) / (fB - fA);
    const fC = f(C);
    if (fC * fB <= 0) {
      A = B;
      fA = fB;
    } else {
      fA = fA / 2;
    }
    B = C;
    fB = fC;
  }
  const volPrime = Math.exp(A / 2);

  const phiStar = Math.sqrt(phi * phi + volPrime * volPrime);
  const phiPrime = 1 / Math.sqrt(1 / (phiStar * phiStar) + vInv);
  const muPrime = mu + phiPrime * phiPrime * deltaSum;

  return { rating: 1500 + SCALE * muPrime, rd: phiPrime * SCALE, vol: volPrime };
}

export interface RatedPlayer {
  userId: string;
  rating: Rating;
  abandoned: boolean;
}

/** Team adaptation per spec §2.3: each player plays ONE Glicko-2 game against a
 *  virtual opponent pooling the opposing pair (mean rating, RMS rd). Each player's
 *  own RD naturally weights how far their rating moves.
 *  Abandonment per spec §5: an abandoner is scored 0 regardless of the table
 *  outcome; their partner's rating does not change at all (rating: null). */
export function ratedMatchUpdate(
  teams: [[RatedPlayer, RatedPlayer], [RatedPlayer, RatedPlayer]],
  winner: 0 | 1,
): { userId: string; rating: Rating | null }[] {
  const pooled = (t: [RatedPlayer, RatedPlayer]) => ({
    rating: (t[0].rating.rating + t[1].rating.rating) / 2,
    rd: Math.sqrt((t[0].rating.rd * t[0].rating.rd + t[1].rating.rd * t[1].rating.rd) / 2),
  });

  const out: { userId: string; rating: Rating | null }[] = [];
  for (const t of [0, 1] as const) {
    const opp = pooled(teams[1 - t] as [RatedPlayer, RatedPlayer]);
    for (const i of [0, 1] as const) {
      const me = teams[t][i];
      const partner = teams[t][1 - i]!;
      if (partner.abandoned && !me.abandoned) {
        out.push({ userId: me.userId, rating: null });
        continue;
      }
      const score: 0 | 1 = me.abandoned ? 0 : t === winner ? 1 : 0;
      out.push({ userId: me.userId, rating: glicko2Update(me.rating, [{ rating: opp.rating, rd: opp.rd, score }]) });
    }
  }
  return out;
}
