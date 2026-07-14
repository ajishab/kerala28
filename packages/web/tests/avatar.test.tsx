import { render } from '@testing-library/preact';
import { describe, expect, it } from 'vitest';
import { Avatar, AVATAR_PALETTES, initials, paletteIndex } from '../src/components/Avatar';

const BOTS = ['Thankachen', 'Kuriakose', 'Thankamma', 'Pathrose'] as const;

describe('Avatar', () => {
  it.each(BOTS)('%s renders its named portrait (case-insensitive), decorative, with the zari rim', (name) => {
    const { container } = render(<Avatar handle={name.toUpperCase()} isBot size={36} />);
    const svg = container.querySelector('svg.avatar')!;
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.getAttribute('data-portrait')).toBe(name.toLowerCase());
    expect(svg.getAttribute('viewBox')).toBe('0 0 64 64');
    // zari rim closes every avatar
    const rim = svg.querySelector('circle[stroke="rgba(201,162,39,0.55)"]');
    expect(rim).not.toBeNull();
    // avatars repeat in the DOM: no id-based clipPath anywhere
    expect(svg.querySelector('clipPath')).toBeNull();
  });

  it('the four portraits are distinct trees', () => {
    const html = BOTS.map((b) => render(<Avatar handle={b} isBot />).container.innerHTML);
    expect(new Set(html).size).toBe(4);
  });

  it('an unknown bot handle falls back to the medallion (no crash, no portrait)', () => {
    const { container } = render(<Avatar handle="Chackochan" isBot />);
    expect(container.querySelector('svg[data-portrait]')).toBeNull();
    expect(container.querySelector('svg.avatar text')!.textContent).toBe('CH');
  });

  it('human medallion is deterministic: same handle, same palette, same initials', () => {
    const a = render(<Avatar handle="Ajish" />).container.innerHTML;
    const b = render(<Avatar handle="Ajish" />).container.innerHTML;
    expect(a).toBe(b);
    const [bg, fg] = AVATAR_PALETTES[paletteIndex('Ajish')]!;
    const { container } = render(<Avatar handle="Ajish" />);
    expect(container.querySelector(`circle[fill="${bg}"]`)).not.toBeNull();
    expect(container.querySelector('svg.avatar text')!.getAttribute('fill')).toBe(fg);
  });

  it('pins the hash formula: h = (h*31 + codepoint) | 0 over the handle, idx = |h| % 6', () => {
    const expected = (handle: string): number => {
      let h = 0;
      for (const ch of handle) h = (h * 31 + ch.codePointAt(0)!) | 0;
      return Math.abs(h) % 6;
    };
    for (const handle of ['Ajish', 'guest-AB12', 'Two Words', 'x1']) {
      expect(paletteIndex(handle)).toBe(expected(handle));
    }
  });

  it('initials: first char + first char of second word, else second char, uppercased', () => {
    expect(initials('Ajish')).toBe('AJ');
    expect(initials('Anu P')).toBe('AP');
    expect(initials('  bo  ')).toBe('BO');
    expect(initials('X')).toBe('X');
  });

  it('non-bot named Thankachen still gets a medallion — portraits are bot-only', () => {
    const { container } = render(<Avatar handle="Thankachen" />);
    expect(container.querySelector('svg[data-portrait]')).toBeNull();
  });
});
