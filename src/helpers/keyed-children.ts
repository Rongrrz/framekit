import { runCleanups, throwCollectedErrors, withCleanupOnError } from '#internal/errors.js';
import type { GuiElement } from '#internal/runtime/node/gui-node.js';
import type { Instance } from '#internal/runtime/node/instance.js';
import type { Unsubscribe } from '#state/signal.js';
import type { ReadonlyObservableValue } from '#state/value.js';

import { serializeCollectionUpdates } from './collection-updates.js';
import { watchCurrentValue } from './owned-value.js';

/** Factories produce unattached views; the binding owns their placement and destruction. */
export type KeyedChildrenOptions<Item, Node extends GuiElement> = Readonly<{
  key: (item: Item) => string | number;
  create: (item: Item) => Node;
  /** Runs for new and retained views. Callback mutations are not rolled back on failure. */
  update?: (node: Node, item: Item, index: number) => void;
}>;

/**
 * Reconciles one parent's children by stable key. Duplicate keys are rejected before views
 * change. Retained views keep identity; removal, disposal, and parent destruction release
 * generated views. Do not independently reparent or destroy views owned by this binding.
 */
export const bindKeyedChildren = <Item, Node extends GuiElement>(
  parent: GuiElement,
  source: ReadonlyObservableValue<readonly Item[]>,
  options: KeyedChildrenOptions<Item, Node>,
): Unsubscribe => bindOwnedChildren(parent, source, options);

/** Runs collection-specific setup after taking ownership of each validated factory result. */
export const bindOwnedChildren = <Item, Node extends GuiElement>(
  parent: GuiElement,
  source: ReadonlyObservableValue<readonly Item[]>,
  options: KeyedChildrenOptions<Item, Node>,
  initialize?: (node: Node, item: Item) => void,
): Unsubscribe => {
  let views = new Map<string | number, Node>();
  let disposed = false;
  let stopWatching: Unsubscribe = () => undefined;

  const dispose = (): void => {
    if (disposed) {
      return;
    }

    disposed = true;

    const owned = [...views.values()];
    views.clear();
    runCleanups(
      [unregisterDestroy, stopWatching, () => destroyViews(owned)],
      'Multiple keyed children cleanups failed.',
    );
  };

  const unregisterDestroy = parent.onDestroy(dispose);

  const reconcile = (items: readonly Item[]): void => {
    if (disposed) {
      return;
    }

    const keys = items.map(options.key);

    if (disposed) {
      return;
    }

    if (new Set(keys).size !== keys.length) {
      throw new TypeError('Keyed children require unique keys.');
    }

    const next = new Map<string | number, Node>();
    const created: Node[] = [];
    const identities = new Set(views.values());

    try {
      for (const [index, item] of items.entries()) {
        const key = keys[index]!;
        const retained = views.get(key);
        let node: Node;

        if (retained) {
          node = retained;

          if (node.isDestroyed() || node.Parent !== parent) {
            throw new Error('A keyed child was destroyed or reparented outside its binding.');
          }
        } else {
          // Destruction clears Parent links while the caller's factory is still running.
          const previousAncestors = collectAncestors(parent);
          node = options.create(item);
          const ancestors = parent.isDestroyed() ? previousAncestors : collectAncestors(parent);
          validateChildView(node, identities, ancestors);
          created.push(node);
          identities.add(node);

          if (!disposed) {
            initialize?.(node, item);
          }
        }

        if (!disposed) {
          next.set(key, node);
          options.update?.(node, item, index);
        }

        if (disposed) {
          destroyViews(created.splice(0));

          return;
        }
      }

      for (const node of created) {
        node.Parent = parent;
      }

      const unmanaged = parent.getChildren().filter((child) => !identities.has(child as Node));
      const removed = [...views].filter(([key]) => !next.has(key)).map(([, node]) => node);
      parent.reorderChildren([...unmanaged, ...next.values(), ...removed]);
      views = next;
      // The authoritative map changes first so teardown callbacks see the committed list.
      destroyViews(removed);
    } catch (error) {
      const errors = [error];

      try {
        if (views !== next) {
          destroyViews(created);
        }
      } catch (cleanupError) {
        errors.push(cleanupError);
      }

      throwCollectedErrors(errors, 'Keyed children update and cleanup failed.');
    }
  };

  const update = serializeCollectionUpdates(reconcile, 'Multiple keyed children updates failed.');

  return withCleanupOnError(
    () => {
      stopWatching = watchCurrentValue(parent, source, update);

      if (disposed) {
        stopWatching();
      }

      return dispose;
    },
    dispose,
    'Keyed children setup and cleanup failed.',
  );
};

const validateChildView = (
  node: GuiElement,
  existing: ReadonlySet<GuiElement>,
  ancestors: readonly Instance[],
): void => {
  if (node.isDestroyed() || node.Parent || existing.has(node)) {
    throw new TypeError('A child factory must return a unique, live, unattached view.');
  }

  if (ancestors.includes(node)) {
    throw new TypeError('A child factory cannot return its parent or an ancestor.');
  }
};

const collectAncestors = (node: Instance): Instance[] => {
  const ancestors: Instance[] = [];

  for (let current: Instance | undefined = node; current; current = current.Parent) {
    ancestors.push(current);
  }

  return ancestors;
};

const destroyViews = (nodes: readonly GuiElement[]): void => {
  runCleanups(
    nodes.map((node) => () => node.destroy()),
    'Multiple keyed child cleanups failed.',
  );
};
