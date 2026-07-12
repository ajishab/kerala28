import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { collectAssets, stampSw } from '../scripts/build-sw.mjs';

function fixtureDist(): string {
  const dir = mkdtempSync(join(tmpdir(), 'k28-dist-'));
  mkdirSync(join(dir, 'assets'));
  mkdirSync(join(dir, 'icons'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html>');
  writeFileSync(join(dir, 'sw.js'), 'sw-body-excluded-from-assets');
  writeFileSync(join(dir, 'assets', 'index-Ab12Cd34.js'), 'js');
  writeFileSync(join(dir, 'assets', 'index-Ef56Gh78.css'), 'css');
  writeFileSync(join(dir, 'icons', 'icon.svg'), '<svg/>');
  return dir;
}

describe('collectAssets', () => {
  it('returns only hashed /assets/* paths, sorted', () => {
    expect(collectAssets(fixtureDist())).toEqual(['/assets/index-Ab12Cd34.js', '/assets/index-Ef56Gh78.css']);
  });
});

describe('stampSw', () => {
  const minifiedish = 'const A=["__K28_ASSETS__"],C=`k28-__K28_BUILD__`;register(A,C);';

  it('replaces the asset token array and every build-id token, even minified/folded', () => {
    const out = stampSw(minifiedish, ['/assets/a.js', '/assets/b.css']);
    expect(out).toContain('["/assets/a.js","/assets/b.css"]');
    expect(out).not.toContain('__K28_ASSETS__');
    expect(out).not.toContain('__K28_BUILD__');
    expect(out).toMatch(/k28-[0-9a-f]{12}/);
  });

  it('is deterministic per asset list (build id = content hash)', () => {
    const a = stampSw(minifiedish, ['/assets/a.js']);
    const b = stampSw(minifiedish, ['/assets/a.js']);
    const c = stampSw(minifiedish, ['/assets/other.js']);
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it('throws loudly when the tokens are missing (guards against a broken build)', () => {
    expect(() => stampSw('no tokens here', ['/assets/a.js'])).toThrow(/token/);
  });

  it('throws when the built sw.js is not self-contained (Rollup hoisted a shared chunk)', () => {
    const chunked = 'import{classifyRequest as c}from"./assets/sw-pure-Ab12Cd34.js";const A=["__K28_ASSETS__"],C=`k28-__K28_BUILD__`;';
    expect(() => stampSw(chunked, ['/assets/a.js'])).toThrow(/self-contained/);
  });
});
