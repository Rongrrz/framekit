import { throwCollectedErrors } from '#internal/errors.js';

/** Lets the current update finish before applying the latest queued value. */
export const serializeLatestUpdate = <Value>(
  apply: (value: Value) => void,
  errorMessage: string,
): ((value: Value) => void) => {
  let pending: { value: Value } | undefined;
  let updating = false;

  return (value): void => {
    pending = { value };

    if (updating) {
      return;
    }

    updating = true;
    const errors: unknown[] = [];

    try {
      while (pending) {
        const next = pending.value;
        pending = undefined;

        try {
          apply(next);
        } catch (error) {
          // A failed update can still have queued a usable replacement.
          errors.push(error);
        }
      }
    } finally {
      updating = false;
    }

    throwCollectedErrors(errors, errorMessage);
  };
};
