import { withCleanupOnError } from '#internal/errors.js';
import type { Instance } from '#internal/runtime/node/instance.js';
import type { Unsubscribe } from '#state/signal.js';
import type { ReadonlyObservableValue } from '#state/value.js';

/**
 * Delivers the current value and later changes until disposed or the owner is destroyed.
 * Detaching the owner keeps the subscription alive. Writes from the callback use normal
 * property and animation semantics; manual writes do not unsubscribe this watcher.
 */
export const watchOwnedValue = <T>(
  owner: Instance,
  value: ReadonlyObservableValue<T>,
  listener: (value: T) => void,
): Unsubscribe => subscribeWhileOwned(owner, value, listener, 'emitted');

/** Keeps a rendered binding in sync when a nested change supersedes the emitted value. */
export const watchCurrentValue = <T>(
  owner: Instance,
  value: ReadonlyObservableValue<T>,
  listener: (value: T) => void,
): Unsubscribe => subscribeWhileOwned(owner, value, listener, 'current');

const subscribeWhileOwned = <T>(
  owner: Instance,
  value: ReadonlyObservableValue<T>,
  listener: (value: T) => void,
  delivery: 'emitted' | 'current',
): Unsubscribe => {
  if (owner.isDestroyed()) {
    throw new Error('Observable value subscription owner has been destroyed.');
  }

  // Undefined while connecting, null once disposed, and a cleanup function while active.
  let unsubscribe: Unsubscribe | null | undefined;

  const isActive = (): boolean => typeof unsubscribe === 'function' && !owner.isDestroyed();

  const deliver = (next: T): void => {
    // The source may already have queued this callback in its current emission.
    if (isActive()) {
      listener(next);
    }
  };

  const deliverCurrent = (): void => {
    if (isActive()) {
      deliver(value.get());
    }
  };

  const dispose = (): void => {
    if (unsubscribe === null) {
      return;
    }

    const stop = unsubscribe;
    unsubscribe = null;
    unregisterDestroy();
    stop?.();
  };

  const unregisterDestroy = owner.onDestroy(dispose);

  return withCleanupOnError(
    () => {
      const stop = value.onChange(delivery === 'current' ? deliverCurrent : deliver);

      if (unsubscribe === null) {
        // A custom source can destroy the owner before returning its unsubscribe function.
        stop();
      } else {
        // Changes during connection are reflected in the initial read once cleanup is available.
        unsubscribe = stop;
        deliverCurrent();
      }

      return dispose;
    },
    dispose,
    'Owned value delivery and cleanup failed.',
  );
};
