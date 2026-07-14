import type { JSX } from 'preact';

/** Inline-SVG avatars — zero deps, zero raster (Global Constraints). Four
 *  kerala-flavored bot portraits (direction §5.1) + a deterministic initials
 *  medallion for every other handle (§5.2). Avatars are DECORATIVE:
 *  aria-hidden always; the adjacent name is the accessible label. NEVER
 *  place one inside an element whose exact textContent a test pins — always
 *  a sibling. No <clipPath> ids (avatars repeat in the DOM): the portrait
 *  layer clips with an inline CSS clip-path. Card faces may not use SVG
 *  <text>; medallions may — they never sit inside textContent-pinned nodes. */

export interface AvatarProps {
  handle: string;
  isBot?: boolean;
  /** Rendered box in px; callers pass the --avatar-* token values. */
  size?: number;
}

export const AVATAR_PALETTES: readonly [string, string][] = [
  ['#0e4a38', '#ffdf9e'],
  ['#5d1f1a', '#f6e7d7'],
  ['#99441f', '#fbeede'],
  ['#14555c', '#e4f2ef'],
  ['#4a3a10', '#ffe9b3'],
  ['#31255a', '#e9e2fa'],
]; // all pairs >= 4.5:1

/** h = (h*31 + codepoint) | 0 over the handle; idx = |h| % 6 (direction §5.2). */
export function paletteIndex(handle: string): number {
  let h = 0;
  for (const ch of handle) h = (h * 31 + ch.codePointAt(0)!) | 0;
  return Math.abs(h) % AVATAR_PALETTES.length;
}

/** Uppercase first char + first char of the second word (else second char). */
export function initials(handle: string): string {
  const words = handle.trim().split(/\s+/);
  const a = words[0]?.[0] ?? '?';
  const b = words.length > 1 ? (words[1]?.[0] ?? '') : (words[0]?.[1] ?? '');
  return (a + b).toUpperCase();
}

const CLIP = 'clip-path: circle(48% at 50% 50%)';

/** Thankachen — the senior: green ground, cream jubba + thorthu, bald crown,
 *  thick black horseshoe mustache. */
function Thankachen(): JSX.Element {
  return (
    <g>
      <circle cx="32" cy="32" r="31" fill="#0e4a38" />
      <g style={CLIP}>
        <rect x="28" y="40" width="8" height="10" fill="#a96a3f" />
        <path d="M6 64 L9 53 Q20 48 32 48 Q44 48 55 53 L58 64 Z" fill="#f2ecdc" />
        <path d="M26 49 L32 57 L38 49" fill="none" stroke="#c9a227" stroke-width="2" />
        <path d="M10 48 L24 64 L16 64 L5 53 Z" fill="#e9dcbc" />
        <path d="M10.5 50 L22.5 63.5" stroke="#c9a227" stroke-width="1" />
        <path d="M13 48.5 L25 62" stroke="#c9a227" stroke-width="1" />
        <circle cx="18.5" cy="30" r="2.5" fill="#b5764a" />
        <circle cx="45.5" cy="30" r="2.5" fill="#b5764a" />
        <ellipse cx="32" cy="29" rx="13.5" ry="14.5" fill="#b5764a" />
        <path d="M18.5 25 Q17.5 31 19.5 35" fill="none" stroke="#8f867b" stroke-width="3" stroke-linecap="round" />
        <path d="M45.5 25 Q46.5 31 44.5 35" fill="none" stroke="#8f867b" stroke-width="3" stroke-linecap="round" />
        <rect x="23.5" y="23.5" width="5" height="2" rx="1" fill="#3a2a1c" />
        <rect x="35.5" y="23.5" width="5" height="2" rx="1" fill="#3a2a1c" />
        <circle cx="26.5" cy="27.5" r="1.6" fill="#201409" />
        <circle cx="37.5" cy="27.5" r="1.6" fill="#201409" />
        <path d="M32 28 L28.8 34 L35.2 34 Z" fill="#a96a3f" />
        <path d="M25 42 L25 37 Q32 40.5 39 37 L39 42" fill="none" stroke="#241708" stroke-width="4" stroke-linecap="round" />
      </g>
    </g>
  );
}

/** Kuriakose — the achayan: maroon ground, white shirt + gold cross, long
 *  lean face, slicked-back salt-streaked hair, gold round spectacles, pencil
 *  mustache. */
function Kuriakose(): JSX.Element {
  return (
    <g>
      <circle cx="32" cy="32" r="31" fill="#5d1f1a" />
      <g style={CLIP}>
        <rect x="29" y="40" width="6" height="10" fill="#b57f55" />
        <path d="M7 64 L10 53 Q21 48 32 48 Q43 48 54 53 L57 64 Z" fill="#f6f3ea" />
        <path d="M27 48 L32 56 L37 48" fill="none" stroke="#d8d2c4" stroke-width="1.2" />
        <path d="M27 49 Q32 54 37 49" fill="none" stroke="#d9a62e" stroke-width="0.8" />
        <path d="M31 52 h2 v2 h2 v2 h-2 v3 h-2 v-3 h-2 v-2 h2 z" fill="#d9a62e" />
        <circle cx="20" cy="30" r="2.2" fill="#c98f63" />
        <circle cx="44" cy="30" r="2.2" fill="#c98f63" />
        <ellipse cx="32" cy="29" rx="11.5" ry="15" fill="#c98f63" />
        <path d="M21 26 Q21 12 32 12 Q43 12 43 26 Q43 17.5 32 16 Q21 17.5 21 26 Z" fill="#4a423a" />
        <rect x="20.6" y="25" width="1.6" height="6" fill="#4a423a" />
        <rect x="41.8" y="25" width="1.6" height="6" fill="#4a423a" />
        <path d="M27 13.6 L27 16.4" stroke="#9a9186" stroke-width="1" />
        <path d="M32 12.8 L32 15.8" stroke="#9a9186" stroke-width="1" />
        <path d="M37 13.6 L37 16.4" stroke="#9a9186" stroke-width="1" />
        <circle cx="26" cy="28" r="5" fill="none" stroke="#d9a62e" stroke-width="1.2" />
        <circle cx="38" cy="28" r="5" fill="none" stroke="#d9a62e" stroke-width="1.2" />
        <path d="M31 28 L33 28" stroke="#d9a62e" stroke-width="1.2" />
        <path d="M21 28 L20 27.2" stroke="#d9a62e" stroke-width="1.2" />
        <path d="M43 28 L44 27.2" stroke="#d9a62e" stroke-width="1.2" />
        <circle cx="26" cy="28" r="1.4" fill="#241708" />
        <circle cx="38" cy="28" r="1.4" fill="#241708" />
        <path d="M32 29 L30.8 33.5 L33.2 33.5 Z" fill="#b57f55" />
        <rect x="27" y="35.8" width="10" height="1.4" rx="0.7" fill="#2a1c12" />
        <path d="M28.5 39.5 Q33 41.5 36.5 39" fill="none" stroke="#7a4a2a" stroke-width="1" />
      </g>
    </g>
  );
}

/** Thankamma — the matriarch: terracotta ground, kasavu sari drape, low side
 *  bun with jasmine, gold earrings + nose stud, pottu, warm smile. */
function Thankamma(): JSX.Element {
  return (
    <g>
      <circle cx="32" cy="32" r="31" fill="#99441f" />
      <g style={CLIP}>
        <rect x="28.5" y="40" width="7" height="10" fill="#96552f" />
        <path d="M7 64 L10 54 Q20 49 32 49 Q44 49 54 54 L57 64 Z" fill="#7a2f16" />
        <path d="M12 54 L44 64 L54 64 L18 49 Z" fill="#f2ecdc" stroke="#c9a227" stroke-width="1.5" />
        <circle cx="19.5" cy="30" r="2.2" fill="#a9663f" />
        <circle cx="44.5" cy="30" r="2.2" fill="#a9663f" />
        <ellipse cx="32" cy="29" rx="13" ry="13.5" fill="#a9663f" />
        <path d="M18.5 28 Q19 14.5 32 14 Q45 14.5 45.5 28 Q42 19 32 18.5 Q22 19 18.5 28 Z" fill="#6e655a" />
        <path d="M32 14 L32 18.5" stroke="#4c463e" stroke-width="0.8" />
        <circle cx="46" cy="20" r="5.5" fill="#6e655a" />
        <circle cx="43" cy="24" r="1.3" fill="#f7f4ec" />
        <circle cx="46" cy="25.5" r="1.3" fill="#f7f4ec" />
        <circle cx="49" cy="24" r="1.3" fill="#f7f4ec" />
        <circle cx="19.5" cy="33" r="1.8" fill="#d9a62e" />
        <circle cx="44.5" cy="33" r="1.8" fill="#d9a62e" />
        <path d="M23.5 24.5 Q26.5 23 29.5 24.5" fill="none" stroke="#4a3527" stroke-width="1.2" />
        <path d="M34.5 24.5 Q37.5 23 40.5 24.5" fill="none" stroke="#4a3527" stroke-width="1.2" />
        <circle cx="26.5" cy="27.5" r="1.5" fill="#26160c" />
        <circle cx="37.5" cy="27.5" r="1.5" fill="#26160c" />
        <path d="M32 29 L30.9 33 L33.1 33 Z" fill="#96552f" />
        <circle cx="34" cy="31" r="0.9" fill="#d9a62e" />
        <circle cx="32" cy="21" r="1.2" fill="#7a1f12" />
        <path d="M28 36 q4 3 8 0" fill="none" stroke="#5e3018" stroke-width="1.2" />
      </g>
    </g>
  );
}

/** Pathrose — the young one: teal ground, kaili-check shirt, square jaw,
 *  curly black hair, full short beard, one raised brow. */
function Pathrose(): JSX.Element {
  return (
    <g>
      <circle cx="32" cy="32" r="31" fill="#14555c" />
      <g style={CLIP}>
        <rect x="28.5" y="38" width="7" height="12" fill="#7a4a2e" />
        <path d="M7 64 L10 53 Q21 48 32 48 Q43 48 54 53 L57 64 Z" fill="#2e6b74" />
        <g stroke="rgba(246,241,227,0.35)" stroke-width="0.8">
          <path d="M16 50 L16 64" /><path d="M24 49 L24 64" /><path d="M40 49 L40 64" /><path d="M48 50 L48 64" />
          <path d="M8 53 L56 53" /><path d="M8 57 L56 57" /><path d="M8 61 L56 61" />
        </g>
        <rect x="21" y="17" width="22" height="25" rx="8" fill="#8d5a3b" />
        <path d="M21 28 Q21 44 32 44 Q43 44 43 28 L43 33 Q43 40 32 40.5 Q21 40 21 33 Z" fill="#1c140d" />
        <path d="M26.5 34.5 Q32 37.5 37.5 34.5 L37.5 36.2 Q32 39 26.5 36.2 Z" fill="#1c140d" />
        <path d="M30 37.4 h4" stroke="#5a3a28" stroke-width="1" />
        <path d="M18 28 Q16.5 20 21 19.5 Q20 14 25 14.5 Q25.5 10.5 30 12 Q33 9.5 36 12 Q40.5 10.5 41 15 Q45.5 15 44.5 20 Q47.5 21 46 28 L43 28 Q43 22 42 20 Q37 16 32 16 Q27 16 22 20 Q21 22 21 28 Z" fill="#1c140d" />
        <rect x="23.5" y="22.5" width="5.5" height="2" rx="1" fill="#1c140d" transform="rotate(-8 26.2 23.5)" />
        <rect x="35" y="22.8" width="5.5" height="2" rx="1" fill="#1c140d" />
        <circle cx="26.5" cy="26" r="1.6" fill="#17100a" />
        <circle cx="37.5" cy="26" r="1.6" fill="#17100a" />
        <path d="M32 27 L30.8 32 L33.2 32 Z" fill="#7a4a2e" />
      </g>
    </g>
  );
}

const PORTRAITS: Record<string, () => JSX.Element> = {
  thankachen: Thankachen,
  kuriakose: Kuriakose,
  thankamma: Thankamma,
  pathrose: Pathrose,
};

function Medallion({ handle }: { handle: string }): JSX.Element {
  const [bg, fg] = AVATAR_PALETTES[paletteIndex(handle)]!;
  return (
    <g>
      <circle cx="32" cy="32" r="31" fill={bg} />
      <text
        x="32"
        y="32"
        text-anchor="middle"
        dominant-baseline="central"
        font-family="system-ui, -apple-system, 'Segoe UI', sans-serif"
        font-weight="800"
        font-size="24"
        fill={fg}
      >
        {initials(handle)}
      </text>
    </g>
  );
}

export function Avatar({ handle, isBot = false, size = 36 }: AvatarProps) {
  const key = handle.trim().toLowerCase();
  const Portrait = isBot ? PORTRAITS[key] : undefined;
  return (
    <svg
      viewBox="0 0 64 64"
      width={size}
      height={size}
      class="avatar"
      aria-hidden="true"
      data-portrait={Portrait !== undefined ? key : undefined}
    >
      {Portrait !== undefined ? <Portrait /> : <Medallion handle={handle} />}
      <circle cx="32" cy="32" r="30.5" fill="none" stroke="rgba(201,162,39,0.55)" stroke-width="1.5" />
    </svg>
  );
}
