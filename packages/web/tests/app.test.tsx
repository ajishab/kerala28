import { render, screen } from '@testing-library/preact';
import { expect, it } from 'vitest';
import { App } from '../src/app';

it('renders the Kerala28 shell', () => {
  render(<App />);
  expect(screen.getByText('Kerala28')).toBeTruthy();
});
