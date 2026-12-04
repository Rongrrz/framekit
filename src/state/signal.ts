import { reportObserverError, throwCollectedErrors } from '#internal/errors.js';

/** Stops a subscription or unregisters cleanup work. Safe to call repeatedly. */
export type Unsubscribe = () => void;

/** A synchronous typed signal that consumers can listen to. */
export type Signal<Arguments extends unknown[] = []> = {
  /** Adds a listener and returns an idempotent unsubscribe function. */
  subscribe(listener: (...args: Arguments) => void): Unsubscribe;
};

/** A signal whose owner can publish events and clear listeners. */
export type SignalEmitter<Arguments extends unknown[] = []> = Signal<Arguments> & {
  /** Synchronously publishes an event to current listeners. */
  emit(...args: Arguments): void;
  /** Removes every listener. */
  clear(): void;
};

/** Creates a standalone synchronous signal with explicit publishing methods. */
export function createSignalEmitter<Arguments extends unknown[] = []>(): SignalEmitter<Arguments> {
  const { subscribe, snapshot, clear } = createSignalSubscriptions<Arguments>();

  return Object.freeze({
    subscribe,
    emit: (...args: Arguments) => notifyListeners(snapshot(), args),
    clear,
  });
}

/** Publishes value changes in write order, including writes from inside a listener. */
export function createValueChangeSignal<Value>(): Signal<[Value]> & {
  publish(value: Value): void;
  hasSubscribers(): boolean;
  clear(): void;
} {
  const { subscribe, snapshot, hasSubscribers, clear } = createSignalSubscriptions<[Value]>();
  let pending: { value: Value; listeners: readonly Listener<[Value]>[] }[] | undefined;

  function publish(value: Value): void {
    if (!hasSubscribers()) {
      return;
    }

    // Capture subscriptions when the value changes, even when its delivery is deferred.
    const change = { value, listeners: snapshot() };

    if (pending) {
      pending.push(change);

      return;
    }

    const changes = [change];
    pending = changes;

    try {
      for (const { value, listeners } of changes) {
        try {
          notifyListeners(listeners, [value]);
        } catch (error) {
          reportObserverError(error);
        }
      }
    } finally {
      pending = undefined;
    }
  }

  return { subscribe, publish, hasSubscribers, clear };
}

type Listener<Arguments extends unknown[]> = (...args: Arguments) => void;

function createSignalSubscriptions<Arguments extends unknown[]>() {
  const subscriptions = new Set<{ listener: Listener<Arguments> }>();

  return {
    subscribe: (listener: Listener<Arguments>): Unsubscribe => {
      const subscription = { listener };
      subscriptions.add(subscription);

      return () => {
        subscriptions.delete(subscription);
      };
    },
    snapshot: () => Array.from(subscriptions, ({ listener }) => listener),
    hasSubscribers: () => subscriptions.size > 0,
    clear: () => subscriptions.clear(),
  };
}

function notifyListeners<Arguments extends unknown[]>(
  listeners: readonly Listener<Arguments>[],
  args: Arguments,
): void {
  const errors: unknown[] = [];

  for (const listener of listeners) {
    try {
      listener(...args);
    } catch (error) {
      errors.push(error);
    }
  }

  throwCollectedErrors(errors, 'Multiple signal listeners failed.');
}

/** Hides publishing methods when an event is exposed to consumers. */
export function readonlySignal<Arguments extends unknown[]>(
  emitter: SignalEmitter<Arguments>,
): Signal<Arguments> {
  return Object.freeze({ subscribe: emitter.subscribe });
}

/** Publishes an owned lifecycle event without letting observers alter its outcome. */
export function emitSignalSafely<Arguments extends unknown[]>(
  emitter: SignalEmitter<Arguments>,
  ...args: Arguments
): void {
  try {
    emitter.emit(...args);
  } catch (error) {
    reportObserverError(error);
  }
}
