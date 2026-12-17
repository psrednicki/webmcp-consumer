/** Listener sets shared by the core and `/rpc`. */

/** Calls every listener; a throwing listener does not break the others or the library. */
export function emit<T>(listeners: Set<(value: T) => void>, value: T): void {
  for (const listener of [...listeners]) {
    try {
      listener(value);
    } catch (error) {
      queueMicrotask(() => {
        throw error;
      });
    }
  }
}

/** Adds a listener and returns its unsubscribe function. */
export function subscribe<T>(listeners: Set<T>, listener: T): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Compare ids instead of serializing page schemas. A changed definition always gets a new id. */
export function stateEvents(read: () => unknown[]): {
  onStateChange(listener: () => void): () => void;
  notify(): void;
  clear(): void;
} {
  const listeners = new Set<() => void>();
  let last: string | undefined;
  return {
    onStateChange: (listener) => subscribe(listeners, listener),
    notify() {
      const key = JSON.stringify(read());
      if (key === last) return;
      last = key;
      emit(listeners, undefined);
    },
    clear: () => listeners.clear(),
  };
}
