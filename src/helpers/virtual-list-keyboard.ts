import type { ScrollingFrame } from '#elements/scrolling-frame.js';
import type { Unsubscribe } from '#state/signal.js';
import type { ObservableValue } from '#state/value.js';

import { canHandleCompositeKey } from './composite-keyboard.js';
import type { VirtualListModel } from './virtual-list-model.js';

/** Listbox keys share data selection even when their target view is not mounted. */
export const bindVirtualListKeyboard = <Item>(
  viewport: ScrollingFrame,
  selectionValue: ObservableValue<string | number | undefined>,
  model: VirtualListModel<Item>,
  scrollToKey: (key: string | number) => void,
): Unsubscribe => {
  const element = viewport.unsafeElement;

  // Composite selection handles navigation before the frame's default keyboard scrolling.
  return viewport.on(
    'keydown',
    (event) => {
      const entries = model.entries;

      if (!canHandleCompositeKey(event) || entries.length === 0) {
        return;
      }

      const selection = selectionValue.get();
      const current = selection === undefined ? -1 : (model.indexOf(selection) ?? -1);
      const last = entries.length - 1;
      let index: number;

      if (event.key === 'ArrowDown') {
        index = Math.min(current + 1, last);
      } else if (event.key === 'ArrowUp') {
        index = Math.max(current - 1, 0);
      } else if (event.key === 'Home') {
        index = 0;
      } else if (event.key === 'End') {
        index = last;
      } else if (event.key === 'PageDown' || event.key === 'PageUp') {
        index = model.pageIndex(current, element.clientHeight, event.key === 'PageDown' ? 1 : -1);
      } else {
        return;
      }

      event.preventDefault();

      const key = entries[index]!.key;
      scrollToKey(key);

      // Canvas observers can replace the collection or change selection during the jump.
      if (model.indexOf(key) !== undefined && Object.is(selectionValue.get(), selection)) {
        selectionValue.set(key);
      }
    },
    { capture: true },
  );
};
