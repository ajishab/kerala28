import { defineConfig } from 'vitest/config';

export default defineConfig({
  esbuild: { jsx: 'automatic', jsxImportSource: 'preact' },
  test: {
    environment: 'jsdom',
    include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'],
    setupFiles: ['./tests/setup.ts'],
    // Node >=24's stabilized Web Storage API defines a global `localStorage`
    // before jsdom's environment sets up; jsdom's global-population allowlist
    // predates that global and — since the key already exists on `global` —
    // never overrides it with the real jsdom Storage-backed implementation,
    // leaving `localStorage` a non-functional stub in every test. Disabling
    // Node's own implementation in the test workers restores the intended
    // jsdom-backed `localStorage` (this task's first test to touch it directly).
    poolOptions: {
      forks: { execArgv: ['--no-experimental-webstorage'] },
      threads: { execArgv: ['--no-experimental-webstorage'] },
    },
  },
});
