import { throwCollectedErrors } from '#internal/errors.js';

/** Lets the current reconciliation finish before applying the latest queued collection. */
export const serializeCollectionUpdates = <Item>(
  reconcile: (items: readonly Item[]) => void,
  errorMessage: string,
): ((items: readonly Item[]) => void) => {
  let pending: readonly Item[] | undefined;
  let updating = false;

  return (items): void => {
    pending = items;

    if (updating) {
      return;
    }

    updating = true;
    const errors: unknown[] = [];

    try {
      while (pending) {
        const next = pending;
        pending = undefined;

        try {
          reconcile(next);
        } catch (error) {
          // A failed reconciliation can still have queued a usable replacement.
          errors.push(error);
        }
      }
    } finally {
      updating = false;
    }

    throwCollectedErrors(errors, errorMessage);
  };
};
