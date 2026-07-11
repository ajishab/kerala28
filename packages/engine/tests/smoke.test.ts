import { describe, it, expect } from 'vitest';
import { ENGINE_VERSION } from '../src/index';

describe('workspace', () => {
  it('resolves the engine package', () => {
    expect(ENGINE_VERSION).toBe('0.1.0');
  });
});
