import { cleanup } from '@testing-library/preact';
import { afterEach } from 'vitest';

// @testing-library/preact auto-registers its DOM cleanup ONLY when Vitest's
// `globals` option is on (it checks the *global* afterEach at import time).
// This suite deliberately keeps globals OFF and imports test APIs explicitly,
// so cleanup must be wired here. Without it, every render() accumulates in the
// shared jsdom document for the whole test file: cross-test getByRole/testid
// queries throw "Found multiple elements", and never-unmounted components'
// intervals (TurnTimer, ConnectionOverlay, Queue) keep firing against stale
// closures. Do not remove; do not switch individual files to manual cleanup.
afterEach(cleanup);
