import type { ButtonElement } from '#elements/button-events.js';
import type { GuiObject } from '#elements/gui-object.js';
import { preserveAttributes } from '#internal/dom/attributes.js';
import { getTreeActiveElement } from '#internal/dom/environment.js';
import { runCleanups, withCleanupOnError } from '#internal/errors.js';
import type { GuiElement } from '#internal/runtime/node/gui-node.js';
import { assertAllowedValue } from '#internal/validation.js';
import type { Unsubscribe } from '#state/signal.js';
import type { ObservableValue } from '#state/value.js';

import { setAccessibility } from './accessibility.js';
import { watchOwnedValue } from './owned-value.js';

/** One caller-owned tab button and its content panel, identified by application state. */
export type TabItem<Key extends string | number = string | number> = Readonly<{
  key: Key;
  tab: ButtonElement;
  panel: GuiObject;
}>;

/** Tabs use automatic activation when arrows move focus; panels retain their instances and state. */
export type TabsOptions<Key extends string | number = string | number> = Readonly<{
  selection: ObservableValue<Key>;
  orientation?: 'Horizontal' | 'Vertical';
}>;

/**
 * Binds a fixed set of tab buttons inside a tablist to panels outside it. Selection must name
 * a supplied key. Arrows wrap past disabled buttons; Home/End select the first/last enabled tab.
 * Owns panel visibility and tab semantics until disposed or any supplied node is destroyed.
 */
export const bindTabs = <Key extends string | number>(
  root: GuiElement,
  items: readonly TabItem<Key>[],
  options: TabsOptions<Key>,
): Unsubscribe => {
  const orientation = options.orientation ?? 'Horizontal';
  assertAllowedValue(orientation, ['Horizontal', 'Vertical'], 'tabs orientation');
  const entries = [...items];
  const element = root.unsafeElement;
  const document = element.ownerDocument;
  const nodes = entries.flatMap(({ tab, panel }) => [tab, panel]);

  const selectedItem = (): TabItem<Key> => {
    const selectedKey = options.selection.get();
    const selected = entries.find(({ key }) => key === selectedKey);

    if (!selected) {
      throw new RangeError('Tab selection must name a supplied key.');
    }

    return selected;
  };

  if (
    root.isDestroyed() ||
    entries.length === 0 ||
    new Set(entries.map(({ key }) => key)).size !== entries.length ||
    new Set(nodes).size !== nodes.length ||
    nodes.some(
      (node) =>
        node.isDestroyed() || node === root || node.unsafeElement.ownerDocument !== document,
    ) ||
    entries.some(
      ({ tab, panel }) =>
        !element.contains(tab.unsafeElement) ||
        element.contains(panel.unsafeElement) ||
        panel.unsafeElement.contains(element),
    ) ||
    entries.some(({ panel }) =>
      entries.some(
        (other) => other.panel !== panel && panel.unsafeElement.contains(other.panel.unsafeElement),
      ),
    )
  ) {
    throw new TypeError(
      'Tabs require unique live buttons inside the tablist and separate panels outside it.',
    );
  }

  selectedItem();

  const restoreRoot = preserveAttributes(element, ['role', 'aria-orientation']);
  const originals = entries.map(({ tab, panel }) => ({
    visible: panel.Visible,
    restoreTab: preserveAttributes(tab.unsafeElement, [
      'id',
      'role',
      'tabindex',
      'aria-selected',
      'aria-controls',
    ]),
    restorePanel: preserveAttributes(panel.unsafeElement, [
      'id',
      'role',
      'tabindex',
      'aria-labelledby',
    ]),
  }));
  let disposed = false;
  const stops: Unsubscribe[] = [];

  const dispose = (): void => {
    if (disposed) {
      return;
    }

    disposed = true;
    const restoreItems = entries.map(({ panel }, index) => () => {
      const original = originals[index]!;
      original.restoreTab();
      original.restorePanel();

      if (!panel.isDestroyed()) {
        panel.Visible = original.visible;
      }
    });

    runCleanups([...stops, restoreRoot, ...restoreItems], 'Multiple tabs cleanups failed.');
  };

  const readFocus = (): Element | null => getTreeActiveElement(element) ?? document.activeElement;

  const focusWasMoved = (previous: Element | null): boolean => {
    const current = readFocus();

    // The browser can clear focus when a panel hides or a tab becomes disabled.
    return current !== null && current !== document.body && current !== previous;
  };

  const update = (): void => {
    if (disposed) {
      return;
    }

    const selected = selectedItem();
    const active = readFocus();

    for (const { tab } of entries) {
      tab.unsafeElement.setAttribute('aria-selected', String(tab === selected.tab));
    }

    for (const { panel } of entries) {
      panel.Visible = panel === selected.panel;

      // Property observers can change selection or destroy the binding synchronously.
      if (disposed || options.selection.get() !== selected.key) {
        return;
      }
    }

    // Visibility observers may change which tabs are disabled.
    const focusable = selected.tab.Disabled ? entries.find(({ tab }) => !tab.Disabled) : selected;

    for (const { tab } of entries) {
      tab.unsafeElement.tabIndex = tab === focusable?.tab ? 0 : -1;
    }

    const restoreFocus = entries.some(
      ({ tab, panel }) =>
        (tab.unsafeElement === active && tab !== focusable?.tab) ||
        (panel !== selected.panel && panel.unsafeElement.contains(active)),
    );

    if (restoreFocus && focusable && !focusWasMoved(active)) {
      focusable.tab.focus();
    }
  };

  return withCleanupOnError(
    () => {
      element.setAttribute('role', 'tablist');
      element.setAttribute(
        'aria-orientation',
        orientation === 'Horizontal' ? 'horizontal' : 'vertical',
      );
      stops.push(root.onDestroy(dispose));

      for (const { key, tab, panel } of entries) {
        setAccessibility(tab, { role: 'tab', controls: panel });
        setAccessibility(panel, { role: 'tabpanel', labelledBy: tab, focusable: true });
        stops.push(
          tab.onDestroy(dispose),
          panel.onDestroy(dispose),
          tab.onPropertyChanged('Disabled', update),
          tab.on('click', (event) => {
            if (!event.defaultPrevented && !tab.Disabled) {
              options.selection.set(key);
            }
          }),
          tab.on('keydown', (event) => {
            if (
              event.defaultPrevented ||
              event.isComposing ||
              event.altKey ||
              event.ctrlKey ||
              event.metaKey ||
              tab.Disabled ||
              event.target !== tab.unsafeElement
            ) {
              return;
            }

            const enabled = entries.filter(({ tab }) => !tab.Disabled);
            const index = enabled.findIndex((item) => item.tab === tab);
            const forward = orientation === 'Horizontal' ? 'ArrowRight' : 'ArrowDown';
            const backward = orientation === 'Horizontal' ? 'ArrowLeft' : 'ArrowUp';
            let next: TabItem<Key> | undefined;

            if (event.key === forward) {
              next = enabled[(index + 1) % enabled.length];
            } else if (event.key === backward) {
              next = enabled[(index - 1 + enabled.length) % enabled.length];
            } else if (event.key === 'Home') {
              next = enabled[0];
            } else if (event.key === 'End') {
              next = enabled.at(-1);
            } else {
              return;
            }

            event.preventDefault();

            if (next) {
              const active = readFocus();
              options.selection.set(next.key);

              if (
                !disposed &&
                options.selection.get() === next.key &&
                !next.tab.Disabled &&
                !focusWasMoved(active)
              ) {
                next.tab.focus();
              }
            }
          }),
        );
      }

      const unwatch = watchOwnedValue(root, options.selection, update);

      if (disposed) {
        unwatch();
      } else {
        stops.push(unwatch);
      }

      return dispose;
    },
    dispose,
    'Tabs setup and cleanup failed.',
  );
};
