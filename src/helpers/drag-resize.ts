import type { GuiObject } from '#elements/gui-object.js';
import { preserveAttributes } from '#internal/dom/attributes.js';
import { getEventOrigin } from '#internal/dom/environment.js';
import { preserveInlineStyles } from '#internal/dom/styles.js';
import { runCleanups } from '#internal/errors.js';
import type { GuiElement } from '#internal/runtime/node/gui-node.js';
import { assertNonNegativeFinite } from '#internal/validation.js';
import type { Unsubscribe } from '#state/signal.js';

import { createDragGeometry, type DragGeometry } from './drag-resize-geometry.js';

/** The edge or corner moved by a resize handle. */
export type ResizeEdge =
  | 'Left'
  | 'Right'
  | 'Top'
  | 'Bottom'
  | 'TopLeft'
  | 'TopRight'
  | 'BottomLeft'
  | 'BottomRight';

/** Bounds default to the viewport. Geometry remains expressed through Size and Position. */
export type DragOptions = Readonly<{
  handle?: GuiElement;
  bounds?: GuiElement;
  inset?: number;
}>;

/** Resize limits come from the target's UISizeConstraint, when attached. */
export type ResizeOptions = Readonly<{
  handle: GuiElement;
  edge: ResizeEdge;
  bounds?: GuiElement;
  inset?: number;
}>;

const resizeCursors: Record<ResizeEdge, string> = {
  Left: 'ew-resize',
  Right: 'ew-resize',
  Top: 'ns-resize',
  Bottom: 'ns-resize',
  TopLeft: 'nwse-resize',
  BottomRight: 'nwse-resize',
  TopRight: 'nesw-resize',
  BottomLeft: 'nesw-resize',
};

/**
 * Moves a freely positioned, unrotated GUI with pointer capture or arrow keys (Shift for fine steps).
 * Interactive descendants keep their normal behavior. Disposal releases capture and restores handle styling.
 */
export const bindDraggable = (target: GuiObject, options: DragOptions = {}): Unsubscribe =>
  bindGeometry(target, options.handle ?? target, 'Move', options);

/**
 * Resizes a freely positioned, unrotated GUI using a caller-owned handle. Automatic sizing must be off.
 * Arrow keys resize; Home/End select minimum/maximum size. Anchors and UDim scale components are retained.
 */
export const bindResizable = (target: GuiObject, options: ResizeOptions): Unsubscribe => {
  if (!Object.hasOwn(resizeCursors, options.edge)) {
    throw new TypeError('Unknown resize edge.');
  }

  if (target.AutomaticSize !== 'None') {
    throw new TypeError('Resizable objects must have AutomaticSize set to None.');
  }

  return bindGeometry(target, options.handle, options.edge, options);
};

const bindGeometry = (
  target: GuiObject,
  handle: GuiElement,
  edge: ResizeEdge | 'Move',
  options: Pick<DragOptions, 'bounds' | 'inset'>,
): Unsubscribe => {
  const document = target.unsafeElement.ownerDocument;
  const window = document.defaultView;
  const inset = options.inset ?? 0;
  assertNonNegativeFinite(inset, 'Inset');

  for (const node of [target, handle, options.bounds]) {
    if (node && (node.isDestroyed() || node.unsafeElement.ownerDocument !== document)) {
      throw new TypeError('Dragging and resizing require live GUI objects in the same document.');
    }
  }

  if (!window) {
    throw new Error('Dragging and resizing require a document with a window.');
  }

  const element = handle.unsafeElement;
  const restoreAttributes = preserveAttributes(element, ['tabindex']);
  const restoreStyles = preserveInlineStyles(element, ['touch-action', 'user-select', 'cursor']);
  const cursor = edge === 'Move' ? 'move' : resizeCursors[edge];
  element.style.touchAction = 'none';
  element.style.userSelect = 'none';
  element.style.cursor = cursor;
  element.tabIndex = 0;

  const { read, change } = createDragGeometry(target, window, edge, inset, options.bounds);
  let drag: Readonly<{ id: number; x: number; y: number; geometry: DragGeometry }> | undefined;
  let disposed = false;
  const stops: Unsubscribe[] = [];

  const cancel = (): void => {
    const current = drag;
    drag = undefined;

    if (current && element.hasPointerCapture(current.id)) {
      element.releasePointerCapture(current.id);
    }
  };

  const finishPointer = (event: PointerEvent): void => {
    if (drag?.id === event.pointerId) {
      cancel();
    }
  };

  const dispose = (): void => {
    if (disposed) {
      return;
    }

    disposed = true;
    runCleanups(
      [cancel, ...stops, restoreAttributes, restoreStyles],
      'Multiple drag or resize cleanups failed.',
    );
  };

  stops.push(target.onDestroy(dispose));

  if (handle !== target) {
    stops.push(handle.onDestroy(dispose));
  }

  stops.push(
    handle.on('pointerdown', (event) => {
      if (event.defaultPrevented || event.button !== 0 || drag) {
        return;
      }

      const origin = getEventOrigin(event);

      if (origin instanceof window.Element) {
        const control = origin.closest(
          'button, input, textarea, select, a[href], [contenteditable]:not([contenteditable="false"])',
        );

        if (control && control !== element) {
          return;
        }
      }

      const geometry = read();

      if (!geometry) {
        return;
      }

      event.preventDefault();
      handle.focus({ preventScroll: true });

      if (disposed || drag) {
        return;
      }

      handle.setPointerCapture(event.pointerId);
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY, geometry };
    }),

    handle.on('pointermove', (event) => {
      if (drag?.id === event.pointerId) {
        change(drag.geometry, event.clientX - drag.x, event.clientY - drag.y);
      }
    }),

    handle.on('pointerup', finishPointer),
    handle.on('pointercancel', finishPointer),
    handle.on('lostpointercapture', finishPointer),

    handle.on('keydown', (event) => {
      if (
        event.defaultPrevented ||
        getEventOrigin(event) !== element ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.isComposing
      ) {
        return;
      }

      if (event.key === 'Escape' && drag) {
        event.preventDefault();
        cancel();

        return;
      }

      const extreme =
        edge !== 'Move' && (event.key === 'Home' || event.key === 'End') ? event.key : undefined;

      if (!extreme && !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
        return;
      }

      const geometry = read();

      if (!geometry) {
        return;
      }

      event.preventDefault();
      cancel();
      const step = event.shiftKey ? 8 : 24;
      change(
        geometry,
        event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0,
        event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0,
        extreme,
      );
    }),
  );

  if (options.bounds && options.bounds !== target && options.bounds !== handle) {
    stops.push(options.bounds.onDestroy(dispose));
  }

  const controller = new window.AbortController();
  window.addEventListener('blur', cancel, { signal: controller.signal });
  stops.push(() => controller.abort());

  return dispose;
};
