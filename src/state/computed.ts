import { runCleanups, withCleanupOnError } from '#internal/errors.js';

import { createValueChangeSignal, type Unsubscribe } from './signal.js';
import type { ReadonlyObservableValue } from './value.js';

/** A readonly value derived from explicitly declared observable dependencies. */
export type ComputedValue<T> = ReadonlyObservableValue<T>;

type Observation<T> = {
  cache?: { value: T };
  sourceCleanups: Unsubscribe[];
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
  const changedSignal = createValueChangeSignal<T>();
  let observation: Observation<T> | undefined;

  function stopObservingSources(current: Observation<T>): void {
    observation = undefined;
    changedSignal.clear();

    runCleanups(
      current.sourceCleanups.splice(0),
      'Multiple computed dependencies failed to unsubscribe.',
    );
  }

  function startObservingSources(current: Observation<T>): void {
    function recompute(): void {
      const cache = current.cache;

      // Setup can still be in progress, or a source can deliver after cleanup.
      if (!cache || observation !== current) {
        return;
      }

      const next = derive();

      if (observation !== current || Object.is(cache.value, next)) {
        return;
      }

      cache.value = next;
      changedSignal.publish(next);
    }

    withCleanupOnError(
      () => {
        for (const source of sources) {
          current.sourceCleanups.push(source.onChange(recompute));
        }

        current.cache = { value: derive() };
      },
      () => stopObservingSources(current),
      'Computed subscription and cleanup failed.',
    );
  }

  function onChange(listener: (value: T) => void): Unsubscribe {
    const current = observation ?? { sourceCleanups: [] };
    const unsubscribeSignal = changedSignal.subscribe(listener);

    if (!observation) {
      // Dependencies can register additional observers while they connect.
      observation = current;
      startObservingSources(current);
    }

    return () => {
      unsubscribeSignal();

      if (observation === current && !changedSignal.hasSubscribers()) {
        stopObservingSources(current);
      }
    };
  }

  return Object.freeze({
    get: () => {
      const cache = observation?.cache;

      return cache ? cache.value : derive();
    },
    onChange,
  });
}
