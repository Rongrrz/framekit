import { createFrame } from '#elements/frame.js';
import type { GuiObject } from '#elements/gui-object.js';
import type { ScrollingFrame } from '#elements/scrolling-frame.js';
import { preserveAttributes } from '#internal/dom/attributes.js';
import { preserveInlineStyles } from '#internal/dom/styles.js';
import { runCleanups, withCleanupOnError } from '#internal/errors.js';
import { assertNonNegativeFinite, assertInteger } from '#internal/validation.js';
import type { Unsubscribe } from '#state/signal.js';
import type { ObservableValue, ReadonlyObservableValue } from '#state/value.js';
import { udim2 } from '#values/udim.js';
import { vector2 } from '#values/vector2.js';

import type { KeyedChildrenOptions } from './keyed-children.js';
import { serializeLatestUpdate } from './latest-update.js';
import { watchCurrentValue } from './owned-value.js';
import { bindVirtualListKeyboard } from './virtual-list-keyboard.js';
import {
  observeVirtualRows,
  type RowMeasurement,
  type RowObserver,
} from './virtual-list-measurement.js';
import {
  createVirtualListModel,
  type VirtualItemHeight,
  type VirtualListEntry,
} from './virtual-list-model.js';
import { bindVirtualRows } from './virtual-list-rows.js';

/** Data selection persists independently of mounted views; heights can be fixed or measured. */
export type VirtualListOptions<Item, Node extends GuiObject> = KeyedChildrenOptions<Item, Node> &
  Readonly<{
    /** A fixed pixel height, or a positive estimate for measured rows whose heights are owned by the caller. */
    itemHeight: VirtualItemHeight;
    overscan?: number;
    selection: ObservableValue<string | number | undefined>;
  }>;

/** Controls the viewport without exposing or retaining offscreen views. */
export type VirtualListController = Readonly<{
  scrollToKey(key: string | number): void;
  dispose(): void;
}>;

/**
 * Virtualizes a dedicated scrolling frame with listbox keyboard selection. Retained visible
 * keys keep their views. Offscreen views are destroyed; application data and selection remain.
 * Source changes preserve the first visible key and its pixel offset when that key survives.
 * Measured mode observes row border boxes, preserving anchors during height and width changes;
 * unseen rows use estimates. Rows must have positive, untransformed, canvas-independent heights.
 */
export const bindVirtualList = <Item, Node extends GuiObject>(
  viewport: ScrollingFrame,
  source: ReadonlyObservableValue<readonly Item[]>,
  options: VirtualListOptions<Item, Node>,
): VirtualListController => {
  const element = viewport.unsafeElement;
  const model = createVirtualListModel(options.key, options.itemHeight, element.clientWidth);
  const { measured, estimatedHeight, offset: offsetAt, height: heightAt, indexAt } = model;
  const overscan = options.overscan ?? 2;
  assertNonNegativeFinite(overscan, 'Virtual list overscan');
  assertInteger(overscan, 'Virtual list overscan');

  const saved = {
    CanvasSize: viewport.CanvasSize,
    CanvasPosition: viewport.CanvasPosition,
    AutomaticCanvasSize: viewport.AutomaticCanvasSize,
    ScrollingDirection: viewport.ScrollingDirection,
  };

  const restoreAttributes = preserveAttributes(element, [
    'role',
    'tabindex',
    'aria-activedescendant',
  ]);
  const restoreOverflowAnchor = preserveInlineStyles(element, ['overflow-anchor']);

  const content = createFrame(
    { Name: 'VirtualListContent', BackgroundTransparency: 1 },
    { ownerDocument: element.ownerDocument },
  );

  let disposed = false;
  let observation: RowObserver | undefined;
  let renderRows: ((next: readonly VirtualListEntry<Item>[]) => void) | undefined;
  let pendingScroll: Readonly<{ key: string | number; top: number }> | undefined;
  let scrollCorrection: Readonly<{ actual: number; desired: number }> | undefined;

  const setCanvasSize = (): boolean => {
    const size = udim2(1, 0, 0, offsetAt(model.entries.length));
    content.Size = size;

    if (disposed) {
      return false;
    }

    viewport.CanvasSize = size;

    return !disposed;
  };

  const readAnchor = (): Readonly<{ index: number; offset: number }> => {
    const top =
      scrollCorrection?.actual === element.scrollTop ? scrollCorrection.desired : element.scrollTop;

    const index = indexAt(top);

    return { index, offset: top - offsetAt(index) };
  };

  const restoreAnchor = (index: number, offset: number): void => {
    const desired = Math.max(0, offsetAt(index) + Math.min(offset, heightAt(index)));
    viewport.CanvasPosition = vector2(0, desired);

    const actual = element.scrollTop;
    // Preserve fractional intent across browser-rounded writes, but accept real range clamping.
    scrollCorrection = Math.abs(desired - actual) <= 1 ? { actual, desired } : undefined;
  };

  const applyMeasurements = (changes: readonly RowMeasurement[]): void => {
    if (disposed || viewport.isDestroyed()) {
      return;
    }

    const previous = readAnchor();
    const resized = model.resize(element.clientWidth);

    const request = pendingScroll?.top === element.scrollTop ? pendingScroll : undefined;

    pendingScroll = undefined;

    let changed = resized;

    for (const { key, height } of changes) {
      changed = model.measure(key, height) || changed;
    }

    if (changed && setCanvasSize()) {
      restoreAnchor(previous.index, previous.offset);
    }

    if (disposed) {
      return;
    }

    if (request) {
      scrollToKey(request.key);
    } else {
      render();
    }
  };

  const render = (): void => {
    if (disposed || viewport.isDestroyed() || !renderRows) {
      return;
    }

    const top = element.scrollTop;
    const height = Math.max(estimatedHeight, element.clientHeight);
    const start = Math.max(0, indexAt(top) - overscan);

    const end = Math.min(
      model.entries.length,
      measured
        ? indexAt(top + height) + 1 + overscan
        : Math.ceil((top + height) / estimatedHeight) + overscan,
    );

    const next = model.entries.slice(start, end);
    renderRows(next);
  };

  const scrollToKey = (key: string | number): void => {
    if (disposed) {
      throw new Error('Virtual list binding has been disposed.');
    }

    pendingScroll = undefined;
    scrollCorrection = undefined;

    const index = model.indexOf(key);

    if (index === undefined) {
      return;
    }

    const entries = model.entries;
    const top = offsetAt(index);
    const bottom = top + heightAt(index);
    const viewportTop = element.scrollTop;
    const viewportHeight = element.clientHeight;
    let targetTop = Math.min(top, viewportTop);

    if (bottom > viewportTop + viewportHeight) {
      targetTop = Math.min(top, bottom - viewportHeight);
    }

    if (targetTop !== viewportTop) {
      viewport.CanvasPosition = vector2(0, targetTop);
    }

    render();

    const actualTop = element.scrollTop;

    // A canvas or row observer can scroll again or replace the data before this write returns.
    if (
      measured &&
      !disposed &&
      !pendingScroll &&
      model.entries === entries &&
      Math.abs(actualTop - targetTop) <= 1
    ) {
      pendingScroll = { key, top: actualTop };
    }
  };

  const findSurvivingKey = (
    previous: readonly VirtualListEntry<Item>[],
    index: number,
  ): string | number | undefined => {
    const start = Math.max(0, Math.min(index, previous.length));

    // Prefer a surviving row at or after the old position, then look back.
    for (let next = start; next < previous.length; next += 1) {
      const { key } = previous[next]!;

      if (model.indexOf(key) !== undefined) {
        return key;
      }
    }

    for (let next = start - 1; next >= 0; next -= 1) {
      const { key } = previous[next]!;

      if (model.indexOf(key) !== undefined) {
        return key;
      }
    }

    return undefined;
  };

  const reconcile = (items: readonly Item[]): void => {
    if (disposed) {
      return;
    }

    const previous = model.entries;
    const { index: oldIndex, offset } = readAnchor();
    const selection = options.selection.get();

    const selectedIndex =
      selection === undefined ? oldIndex : (model.indexOf(selection) ?? oldIndex);

    model.replace(items);

    if (disposed) {
      return;
    }

    pendingScroll = undefined;

    const anchor = findSurvivingKey(previous, oldIndex);
    const nextSelection =
      selection === undefined ? undefined : findSurvivingKey(previous, selectedIndex);
    if (!setCanvasSize()) {
      return;
    }

    const anchorIndex =
      anchor === undefined
        ? 0
        : (model.indexOf(anchor) ?? Math.min(oldIndex, model.entries.length - 1));

    restoreAnchor(anchorIndex, offset);

    if (
      !disposed &&
      selection !== undefined &&
      Object.is(options.selection.get(), selection) &&
      model.indexOf(selection) === undefined
    ) {
      const fallback = model.entries[Math.min(selectedIndex, model.entries.length - 1)];
      options.selection.set(nextSelection ?? fallback?.key);
    }

    render();
  };

  const updateSource = serializeLatestUpdate(reconcile, 'Multiple virtual list updates failed.');
  const stops: Unsubscribe[] = [];

  const subscribe = (connect: () => Unsubscribe): void => {
    if (disposed) {
      return;
    }

    const stop = connect();

    if (disposed) {
      stop();
    } else {
      stops.push(stop);
    }
  };

  const dispose = (): void => {
    if (disposed) {
      return;
    }

    disposed = true;
    pendingScroll = undefined;
    scrollCorrection = undefined;
    renderRows = undefined;
    const observer = observation;
    observation = undefined;

    runCleanups(
      [
        unregisterDestroy,
        ...stops.splice(0),
        () => observer?.dispose(),
        () => content.destroy(),

        () => {
          model.replace([]);

          if (!viewport.isDestroyed()) {
            viewport.setProperties(saved);
          }
        },

        restoreOverflowAnchor,
        restoreAttributes,
      ],
      'Multiple virtual list cleanups failed.',
    );
  };

  const unregisterDestroy = viewport.onDestroy(dispose);

  withCleanupOnError(
    () => {
      content.Parent = viewport;

      if (disposed) {
        return;
      }

      element.setAttribute('role', 'listbox');
      element.tabIndex = 0;
      // The binding owns anchoring; allowing native anchoring would apply corrections twice.
      element.style.setProperty('overflow-anchor', 'none');
      viewport.setProperties({ AutomaticCanvasSize: 'None', ScrollingDirection: 'Y' });

      if (disposed) {
        return;
      }

      const observer = observeVirtualRows(element, measured, measured ? applyMeasurements : render);

      if (disposed) {
        observer.dispose();

        return;
      }

      observation = observer;
      renderRows = bindVirtualRows(viewport, content, model, options, observer);
      subscribe(() => watchCurrentValue(viewport, source, updateSource));
      subscribe(() =>
        watchCurrentValue(viewport, options.selection, (selected) => {
          if (pendingScroll && pendingScroll.key !== selected) {
            pendingScroll = undefined;
          }

          render();
        }),
      );
      subscribe(() => viewport.onPropertyChanged('CanvasPosition', render));
      subscribe(() => viewport.on('scroll', render));
      subscribe(() => bindVirtualListKeyboard(viewport, options.selection, model, scrollToKey));
    },
    dispose,
    'Virtual list setup and cleanup failed.',
  );

  return Object.freeze({ scrollToKey, dispose });
};
