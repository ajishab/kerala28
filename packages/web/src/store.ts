import { useEffect, useState } from 'preact/hooks';

/** ~25-line observable store. No library: subscribers get the new value after
 *  every set; useStore re-renders a component on change. */

export interface Store<T> {
  get(): T;
  set(next: T): void;
  update(fn: (cur: T) => T): void;
  subscribe(fn: (v: T) => void): () => void;
}

export function createStore<T>(initial: T): Store<T> {
  let value = initial;
  const subs = new Set<(v: T) => void>();
  const get = (): T => value;
  const set = (next: T): void => {
    if (Object.is(next, value)) return;
    value = next;
    for (const fn of [...subs]) fn(value);
  };
  const update = (fn: (cur: T) => T): void => set(fn(value));
  const subscribe = (fn: (v: T) => void): (() => void) => {
    subs.add(fn);
    return () => {
      subs.delete(fn);
    };
  };
  return { get, set, update, subscribe };
}

export function useStore<T>(store: Store<T>): T {
  const [v, setV] = useState(store.get());
  useEffect(() => {
    setV(store.get()); // catch changes between render and effect
    return store.subscribe(setV);
  }, [store]);
  return v;
}
