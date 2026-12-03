import { runCleanups, withCleanupOnError } from '#internal/errors.js';

import { createSignalEmitter, emitSignalSafely, type Unsubscribe } from './signal.js';
import type { ReadonlyObservableValue } from './value.js';

/** A readonly value derived from explicitly declared observable dependencies. */
export type ComputedValue<T> = ReadonlyObservableValue<T>;

type Observation<T> = {
  value: T;
  listenerCount: number;
  stop: Unsubscribe;
};

/**
 * Creates a readonly derived value. Every observable read by derive must be included in
 * dependencies so changes can be published while the computed value is observed.
 */
export function createComputedValue<T>(
  dependencies: readonly ReadonlyObservableValue<unknown>[],
  derive: () => T,
): ComputedValue<T> {
  const sources = [...new Set(dependencies)];
  const changedSignal = createSignalEmitter<[T]>();
  let observation: Observation<T> | undefined;

  const startObservingSources = (): Observation<T> => {
    let started: Observation<T> | undefined;
    const unsubscribes: Unsubscribe[] = [];
    const stop = (): void =>
      runCleanups(unsubscribes, 'Multiple computed dependencies failed to unsubscribe.');

    const recompute = (): void => {
      // Sources can deliver from an earlier emission after this observation has ended.
      if (!started || observation !== started) {
        return;
      }

      const next = derive();

      if (observation !== started || Object.is(started.value, next)) {
        return;
      }

      started.value = next;
      emitSignalSafely(changedSignal, next);
    };

    return withCleanupOnError(
      () => {
        for (const source of sources) {
          unsubscribes.push(source.onChange(recompute));
        }

        started = { value: derive(), listenerCount: 0, stop };

        return started;
      },
      stop,
      'Computed subscription and cleanup failed.',
    );
  };

  const onChange = (listener: (value: T) => void): Unsubscribe => {
    const current = (observation ??= startObservingSources());
    const unsubscribeSignal = changedSignal.subscribe(listener);
    current.listenerCount += 1;

    let subscribed = true;

    return () => {
      if (!subscribed) {
        return;
      }

      subscribed = false;
      unsubscribeSignal();
      current.listenerCount -= 1;

      if (current.listenerCount === 0) {
        observation = undefined;
        current.stop();
      }
    };
  };

  return Object.freeze({
    get: () => (observation ? observation.value : derive()),
    onChange,
  });
}
