import { createRealmAbortController } from '#internal/dom/environment.js';
import * as lifecycle from '#internal/runtime/systems/lifecycle.js';
import { getNodeProperty, setNodeProperties } from '#internal/runtime/systems/properties.js';
import { vector2, type Vector2 } from '#values/vector2.js';

import type { ScrollingFrame, ScrollingFrameProperties } from '../scrolling-frame.js';

export type ScrollAxis = keyof Vector2;

/** Controls both native overflow and keyboard routing for a scrolling axis. */
export function allowsUserScroll(
  properties: Pick<ScrollingFrameProperties, 'ScrollingEnabled' | 'ScrollingDirection'>,
  axis: ScrollAxis,
): boolean {
  return (
    properties.ScrollingEnabled &&
    (properties.ScrollingDirection === axis || properties.ScrollingDirection === 'XY')
  );
}

/** Reads the live offset, including native movements whose scroll event has yet to fire. */
export const readCanvasPosition = (element: HTMLElement): Vector2 =>
  vector2(element.scrollLeft, element.scrollTop);

/** Reads the magnitude of the canvas's scrollable range along an axis. */
export function readCanvasExtent(element: HTMLElement, axis: ScrollAxis): number {
  const extent =
    axis === 'X'
      ? element.scrollWidth - element.clientWidth
      : element.scrollHeight - element.clientHeight;

  return Math.max(0, extent);
}

/** Resolves a step within the native range, leaving animation ownership intact at the edge. */
export function getClampedCanvasDestination(
  element: HTMLElement,
  axis: ScrollAxis,
  delta: number,
): Vector2 | undefined {
  const current = readCanvasPosition(element);
  const extent = readCanvasExtent(element, axis);
  const isRtl =
    axis === 'X' &&
    element.ownerDocument.defaultView?.getComputedStyle(element).direction === 'rtl';

  // The browser's horizontal origin is on the right in RTL, so moving left uses negative offsets.
  const min = isRtl ? -extent : 0;
  const max = isRtl ? 0 : extent;
  const next = Math.max(min, Math.min(max, current[axis] + delta));

  if (next !== current[axis]) {
    return axis === 'X' ? vector2(next, current.Y) : vector2(current.X, next);
  }
}

/** Writes a canvas offset and reports any rounding or clamping applied by the browser. */
export const renderCanvasPosition = (
  element: HTMLElement,
  position: Vector2,
): Vector2 | undefined => {
  if (positionsMatch(readCanvasPosition(element), position)) {
    return undefined;
  }

  writeCanvasPosition(element, position);

  const acceptedPosition = readCanvasPosition(element);

  return positionsMatch(acceptedPosition, position) ? undefined : acceptedPosition;
};

/** Publishes native scroll changes after ignoring events that echo the committed offset. */
export const connectCanvasScrolling = (node: ScrollingFrame): void => {
  const element = node.unsafeElement;
  const listeners = createRealmAbortController(element);

  element.addEventListener(
    'scroll',
    () => {
      const browserPosition = readCanvasPosition(element);

      // An echoed write would cancel an animation even though the offset has not changed.
      if (!positionsMatch(browserPosition, getNodeProperty(node, 'CanvasPosition'))) {
        setNodeProperties(node, { CanvasPosition: browserPosition });
      }
    },
    { passive: true, signal: listeners.signal },
  );

  lifecycle.onDestroy(node, () => listeners.abort());
};

const writeCanvasPosition = (element: HTMLElement, position: Vector2): void => {
  if (typeof element.scrollTo === 'function') {
    // The renderer reads back the accepted position in this same property write.
    element.scrollTo({ left: position.X, top: position.Y, behavior: 'instant' });

    return;
  }

  element.scrollLeft = position.X;
  element.scrollTop = position.Y;
};

const positionsMatch = (first: Vector2, second: Vector2): boolean =>
  first.X === second.X && first.Y === second.Y;
