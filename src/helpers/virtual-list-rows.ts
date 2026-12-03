import type { GuiObject } from '#elements/gui-object.js';
import type { ScrollingFrame } from '#elements/scrolling-frame.js';
import { canReferenceElementId, createScopedId } from '#internal/dom/element-id.js';
import { getEventOrigin } from '#internal/dom/environment.js';
import { createSignalEmitter } from '#state/signal.js';
import type { ObservableValue } from '#state/value.js';
import { udim2 } from '#values/udim.js';

import { isTextEntry } from './composite-keyboard.js';
import { bindOwnedChildren, type KeyedChildrenOptions } from './keyed-children.js';
import type { RowObserver } from './virtual-list-measurement.js';
import type { VirtualListModel, VirtualListEntry } from './virtual-list-model.js';

/** Owns mounted option views, native row interaction, and active-descendant references. */
export const bindVirtualRows = <Item, Node extends GuiObject>(
  viewport: ScrollingFrame,
  content: GuiObject,
  model: VirtualListModel<Item>,
  options: Pick<KeyedChildrenOptions<Item, Node>, 'create' | 'update'> &
    Readonly<{ selection: ObservableValue<string | number | undefined> }>,
  observation: RowObserver,
): ((next: readonly VirtualListEntry<Item>[]) => void) => {
  const element = viewport.unsafeElement;
  const { measured, estimatedHeight, offset: offsetAt } = model;
  let visible: readonly VirtualListEntry<Item>[] = [];
  const visibleChanged = createSignalEmitter<[readonly VirtualListEntry<Item>[]]>();
  const views = new Map<string | number, Node>();
  const rowIds = new Set<string>();
  bindOwnedChildren(
    content,
    { get: () => visible, onChange: visibleChanged.subscribe },
    {
      key: (entry) => entry.key,

      create: (entry) => options.create(entry.item),

      update: (node, entry) => {
        options.update?.(node, entry.item, entry.index);

        if (content.isDestroyed()) {
          return;
        }

        node.setProperties({
          Position: udim2(0, 0, 0, offsetAt(entry.index)),
          Size: measured
            ? udim2(1, 0, node.Size.Y.Scale, node.Size.Y.Offset)
            : udim2(1, 0, 0, estimatedHeight),
        });
        node.unsafeElement.setAttribute('aria-posinset', String(entry.index + 1));
        node.unsafeElement.setAttribute('aria-setsize', String(model.entries.length));
      },
    },
    (node, entry) => {
      const row = node.unsafeElement;

      if (row.id && (rowIds.has(row.id) || !canReferenceElementId(element, row))) {
        throw new TypeError('Virtual list rows require a unique element ID.');
      }

      const id = row.id || createScopedId(element, 'framekit-option', (id) => rowIds.has(id));
      row.id = id;
      row.setAttribute('role', 'option');
      row.tabIndex = -1;
      node.on('click', (event) => {
        if (isTextEntry(getEventOrigin(event))) {
          return;
        }

        options.selection.set(entry.key);

        if (!content.isDestroyed()) {
          viewport.focus({ preventScroll: true });
        }
      });

      node.onDestroy(() => {
        rowIds.delete(id);
        views.delete(entry.key);
        observation.unobserveRow(row);
      });
      views.set(entry.key, node);
      rowIds.add(id);
      observation.observeRow(row, entry.key);
    },
  );

  content.onDestroy(() => {
    visible = [];
    views.clear();
    rowIds.clear();
  });

  return (next): void => {
    const previous = visible;

    if (next.length !== previous.length || next.some((entry, index) => entry !== previous[index])) {
      visible = next;

      try {
        visibleChanged.emit(next);
      } catch (error) {
        visible = previous;

        throw error;
      }
    }

    const selection = options.selection.get();

    for (const [key, view] of views) {
      if (measured) {
        view.Position = udim2(0, 0, 0, offsetAt(model.indexOf(key)!));
      }

      view.unsafeElement.setAttribute('aria-selected', String(key === selection));
    }

    const active = selection === undefined ? undefined : views.get(selection);

    if (active) {
      element.setAttribute('aria-activedescendant', active.unsafeElement.id);
    } else {
      element.removeAttribute('aria-activedescendant');
    }
  };
};
