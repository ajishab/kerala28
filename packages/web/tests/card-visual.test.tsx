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
