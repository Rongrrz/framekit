import { runCleanups, withCleanupOnError } from '#internal/errors.js';
import type { GuiElement } from '#internal/runtime/node/gui-node.js';
import type { Instance } from '#internal/runtime/node/instance.js';
import type { Unsubscribe } from '#state/signal.js';
import type { ReadonlyObservableValue } from '#state/value.js';

import { serializeLatestUpdate } from './latest-update.js';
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
  let views: Map<string | number, Node> | undefined = new Map();
  let stopWatching: Unsubscribe = () => undefined;

  // Ownership starts before initialization and lasts through retirement, independently of keys.
  const ownedViews = new Set<Instance>();

  const releaseViews = (nodes: Iterable<Instance>): void => {
    runCleanups(
      Array.from(nodes, (node) => () => {
        if (ownedViews.delete(node)) {
          node.destroy();
        }
      }),
      'Multiple keyed child cleanups failed.',
    );
  };

  const dispose = (): void => {
    if (!views) {
      return;
    }

    const ownedInOrder = new Set<Instance>([...views.values(), ...ownedViews]);
    views = undefined;

    runCleanups(
      [unregisterDestroy, stopWatching, () => releaseViews(ownedInOrder)],
      'Multiple keyed children cleanups failed.',
    );
  };

  const unregisterDestroy = parent.onDestroy(dispose);

  const createOwnedView = (item: Item): Node => {
    // Destruction clears Parent links while the caller's factory is still running.
    const previousAncestors = collectAncestors(parent);
    const node = options.create(item);
    const ancestors = parent.isDestroyed() ? previousAncestors : collectAncestors(parent);
    validateChildView(node, ownedViews, ancestors);
    ownedViews.add(node);

    return node;
  };

  const reconcile = (items: readonly Item[]): void => {
    const previous = views;

    if (!previous) {
      return;
    }

    const keys = items.map(options.key);

    if (!views) {
      return;
    }

    if (new Set(keys).size !== keys.length) {
      throw new TypeError('Keyed children require unique keys.');
    }

    const next = new Map<string | number, Node>();
    const created: Node[] = [];

    withCleanupOnError(
      () => {
        for (const [index, item] of items.entries()) {
          const key = keys[index]!;
          const retained = previous.get(key);
          const node = retained ?? createOwnedView(item);

          if (retained) {
            if (node.isDestroyed() || node.Parent !== parent) {
              throw new Error('A keyed child was destroyed or reparented outside its binding.');
            }
          } else {
            created.push(node);

            if (!views) {
              releaseViews([node]);

              return;
            }

            initialize?.(node, item);
          }

          if (!views) {
            return;
          }

          next.set(key, node);
          options.update?.(node, item, index);

          if (!views) {
            return;
          }
        }

        for (const node of created) {
          node.Parent = parent;

          if (!views) {
            return;
          }
        }

        const unmanaged = parent.getChildren().filter((child) => !ownedViews.has(child));
        const removed = [...previous].filter(([key]) => !next.has(key)).map(([, node]) => node);
        parent.reorderChildren([...unmanaged, ...next.values(), ...removed]);

        if (!views) {
          return;
        }

        // Commit before release so teardown callbacks see the new keyed list.
        views = next;
        created.length = 0;
        releaseViews(removed);
      },
      () => releaseViews(created),
      'Keyed children update and cleanup failed.',
    );
  };

  const update = serializeLatestUpdate(reconcile, 'Multiple keyed children updates failed.');

  return withCleanupOnError(
    () => {
      stopWatching = watchCurrentValue(parent, source, update);

      if (!views) {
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
  existing: ReadonlySet<Instance>,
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
