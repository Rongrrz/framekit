import { preserveAttributes } from '#internal/dom/attributes.js';
import { getTreeActiveElement } from '#internal/dom/environment.js';
import { runCleanups, withCleanupOnError } from '#internal/errors.js';
import type { GuiElement } from '#internal/runtime/node/gui-node.js';
import type { Unsubscribe } from '#state/signal.js';
import type { ReadonlyObservableValue } from '#state/value.js';

import {
  canHandleCompositeKey,
  createTypeahead,
  getEventOrigin,
  isTextEntry,
} from './composite-keyboard.js';
import { watchCurrentValue } from './owned-value.js';

/** One visible row in a depth-first tree. Collapsed descendants are omitted by the caller. */
export type TreeViewItem = Readonly<{
  node: GuiElement;
  level: number;
  label: string;
  selected?: boolean;
  /** Omit for leaves. */
  expanded?: boolean;
}>;

/** Selection and expansion remain application state rather than hidden widget state. */
export type TreeViewOptions = Readonly<{
  onSelect: (node: GuiElement) => void;
  onToggle: (node: GuiElement, expanded: boolean) => void;
}>;

const rowAttributes = [
  'role',
  'tabindex',
  'aria-level',
  'aria-expanded',
  'aria-selected',
  'aria-posinset',
  'aria-setsize',
];

const itemContaining = (
  items: readonly TreeViewItem[],
  target: EventTarget | null,
): TreeViewItem | undefined =>
  items.findLast((item) => item.node.unsafeElement.contains(target as Node));

const focusRow = (node: GuiElement): void => {
  node.focus();
  node.unsafeElement.scrollIntoView({ block: 'nearest' });
};

/** Adds single-selection tree semantics, roving focus, typeahead, and keyboard navigation. */
export const bindTreeView = (
  root: GuiElement,
  source: ReadonlyObservableValue<readonly TreeViewItem[]>,
  options: TreeViewOptions,
): Unsubscribe => {
  const element = root.unsafeElement;
  const restoreRoot = preserveAttributes(element, ['role', 'tabindex']);
  const originals = new Map<GuiElement, () => void>();
  const typeahead = createTypeahead((item: TreeViewItem) => item.label);
  let items: readonly TreeViewItem[] = [];
  let active: GuiElement | undefined;
  let lastFocusedRow: GuiElement | undefined;

  const setActive = (node: GuiElement): void => {
    if (active && active !== node) {
      active.unsafeElement.tabIndex = -1;
    }

    active = node;
    node.unsafeElement.tabIndex = 0;
  };

  const update = (next: readonly TreeViewItem[]): void => {
    const nodes = new Set(next.map((item) => item.node));

    if (
      nodes.size !== next.length ||
      next.some(
        (item, index) =>
          item.node.isDestroyed() ||
          item.node === root ||
          !element.contains(item.node.unsafeElement) ||
          !Number.isInteger(item.level) ||
          item.level < 1 ||
          item.level > (index === 0 ? 1 : next[index - 1]!.level + 1) ||
          (index > 0 && item.level > next[index - 1]!.level && next[index - 1]!.expanded !== true),
      )
    ) {
      throw new TypeError(
        'Tree rows must be unique live descendants with visible depth-first levels starting at 1.',
      );
    }

    const document = element.ownerDocument;
    const focused = getTreeActiveElement(element) ?? document.activeElement;
    const focusedRow = itemContaining(next, focused);
    const previousFocusedRow = itemContaining(items, focused);

    // Removing the focused row can return native focus to the body before the source updates.
    const removedFocusedRow =
      (previousFocusedRow !== undefined && !nodes.has(previousFocusedRow.node)) ||
      (focused === document.body &&
        lastFocusedRow !== undefined &&
        !element.contains(lastFocusedRow.unsafeElement));
    const restoreFocus = focused === element || removedFocusedRow;
    const previousIndex = items.findIndex((item) => item.node === active);
    const fallback = next[Math.max(0, Math.min(previousIndex, next.length - 1))];
    const chosen =
      focusedRow ??
      next.find((item) => item.node === active) ??
      next.find((item) => item.selected) ??
      fallback;

    for (const [node, restore] of originals) {
      if (!nodes.has(node)) {
        originals.delete(node);
        restore();
      }
    }

    items = next;
    active = chosen?.node;
    lastFocusedRow = focusedRow?.node;
    element.setAttribute('role', 'tree');
    element.tabIndex = chosen ? -1 : 0;

    const groups = new Map<GuiElement | undefined, TreeViewItem[]>();
    const ancestors: GuiElement[] = [];

    for (const item of items) {
      ancestors.length = item.level - 1;

      const parent = ancestors.at(-1);
      const siblings = groups.get(parent) ?? [];
      siblings.push(item);
      groups.set(parent, siblings);
      ancestors.push(item.node);

      const child = item.node.unsafeElement;

      if (!originals.has(item.node)) {
        originals.set(item.node, preserveAttributes(child, rowAttributes));
      }

      child.setAttribute('role', 'treeitem');
      child.setAttribute('aria-level', String(item.level));
      child.setAttribute('aria-selected', String(item.selected ?? false));
      child.tabIndex = item.node === active ? 0 : -1;

      if (item.expanded === undefined) {
        child.removeAttribute('aria-expanded');
      } else {
        child.setAttribute('aria-expanded', String(item.expanded));
      }
    }

    for (const siblings of groups.values()) {
      siblings.forEach((item, index) => {
        item.node.unsafeElement.setAttribute('aria-posinset', String(index + 1));
        item.node.unsafeElement.setAttribute('aria-setsize', String(siblings.length));
      });
    }

    if (restoreFocus) {
      if (chosen) {
        focusRow(chosen.node);
      } else if (focused !== element) {
        root.focus();
      }
    }
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (!canHandleCompositeKey(event)) {
      return;
    }

    const item = itemContaining(items, event.target);

    if (!item) {
      return;
    }

    const index = items.indexOf(item);
    let next: number | undefined;

    if (event.key === 'ArrowDown') {
      next = Math.min(index + 1, items.length - 1);
    } else if (event.key === 'ArrowUp') {
      next = Math.max(index - 1, 0);
    } else if (event.key === 'Home') {
      next = 0;
    } else if (event.key === 'End') {
      next = items.length - 1;
    } else if (event.key === 'ArrowRight') {
      if (item.expanded === false) {
        options.onToggle(item.node, true);
      } else if (items[index + 1]?.level === item.level + 1) {
        next = index + 1;
      }
    } else if (event.key === 'ArrowLeft') {
      if (item.expanded) {
        options.onToggle(item.node, false);
      } else {
        next = items.findLastIndex(
          (candidate, candidateIndex) => candidateIndex < index && candidate.level < item.level,
        );
      }
    } else if (event.key === 'Enter' || event.key === ' ') {
      options.onSelect(item.node);
    } else {
      next = typeahead(items, index, event);

      if (next === undefined) {
        return;
      }
    }

    event.preventDefault();

    if (next !== undefined && next >= 0) {
      const node = items[next]!.node;
      setActive(node);
      focusRow(node);
    }
  };

  const stops: Unsubscribe[] = [];
  let disposed = false;

  const dispose = (): void => {
    if (disposed) {
      return;
    }

    disposed = true;
    const cleanups = [...stops, ...originals.values(), restoreRoot];
    stops.length = 0;
    originals.clear();
    items = [];
    active = undefined;
    lastFocusedRow = undefined;

    runCleanups(cleanups, 'Multiple tree view cleanups failed.');
  };

  return withCleanupOnError(
    () => {
      stops.push(
        root.onDestroy(dispose),
        root.on('focusin', (event) => {
          const item = itemContaining(items, event.target);
          lastFocusedRow = item?.node;

          if (item) {
            setActive(item.node);
          }
        }),
        root.on('focusout', (event) => {
          if (event.relatedTarget) {
            lastFocusedRow = undefined;
          }
        }),
        root.on('click', (event) => {
          if (isTextEntry(getEventOrigin(event))) {
            return;
          }

          const item = itemContaining(items, event.target);

          if (item) {
            setActive(item.node);
            focusRow(item.node);
            options.onSelect(item.node);
          }
        }),
        root.on('keydown', onKeyDown),
      );

      const stopWatching = watchCurrentValue(root, source, update);

      if (disposed) {
        stopWatching();
      } else {
        stops.push(stopWatching);
      }

      return dispose;
    },
    dispose,
    'Tree view setup and cleanup failed.',
  );
};
