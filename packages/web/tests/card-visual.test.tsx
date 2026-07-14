import { render, screen } from '@testing-library/preact';
import { describe, expect, it } from 'vitest';
import { Card } from '../src/components/Card';

describe('card corner indices (kerala-identity)', () => {
  it('inert cards carry data-rank/data-suit without changing the visible label', () => {
    render(<Card card="10H" />);
    const el = screen.getByLabelText('10♥');
    expect(el.getAttribute('data-rank')).toBe('10');
    expect(el.getAttribute('data-suit')).toBe('♥');
    expect(el.textContent).toBe('10♥'); // getByText-style queries stay valid
  });

  it('interactive cards carry the same attributes', () => {
    render(<Card card="JS" onTap={() => undefined} />);
    const el = screen.getByLabelText('Play J♠');
    expect(el.tagName).toBe('BUTTON');
    expect(el.getAttribute('data-rank')).toBe('J');
    expect(el.getAttribute('data-suit')).toBe('♠');
  });
});

describe('R5 center art — richer faces that never break the text law', () => {
  it('adds an aria-hidden svg watermark with NO svg text; textContent stays exactly the label', () => {
    const { container } = render(<Card card="10H" />);
    const el = container.querySelector('.card-face')!;
    expect(el.textContent).toBe('10♥'); // the tripwire — unchanged
    const art = el.querySelector('svg.card-art')!;
    expect(art.getAttribute('aria-hidden')).toBe('true');
    expect(art.querySelector('text')).toBeNull();
    // the label is wrapped (z-order), not altered
    expect(el.querySelector('.card-label')!.textContent).toBe('10♥');
  });

  it('courts carry the inner zari frame + a motif; numbers carry neither', () => {
    const { container: k } = render(<Card card="KS" />);
    expect(k.querySelector('.card-face.court')).not.toBeNull();
    expect(k.querySelector('.court-frame')).not.toBeNull();
    expect(k.querySelector('.card-art .motif')).not.toBeNull();
    expect(k.querySelector('.court-frame')!.textContent).toBe(''); // empty — no text leak
    const { container: n } = render(<Card card="9D" />);
    expect(n.querySelector('.court-frame')).toBeNull();
    expect(n.querySelector('.card-art .motif')).toBeNull();
    expect(n.querySelector('.card-art .watermark')).not.toBeNull();
  });

  it('interactive form keeps button-ness, aria label, and data attributes', () => {
    const { container } = render(<Card card="JS" onTap={() => undefined} />);
    const el = container.querySelector('.card-face')!;
    expect(el.tagName).toBe('BUTTON');
    expect(el.getAttribute('aria-label')).toBe('Play J♠');
    expect(el.getAttribute('data-rank')).toBe('J');
    expect(el.getAttribute('data-suit')).toBe('♠');
  });
});
