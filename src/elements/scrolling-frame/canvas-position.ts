import { createRealmAbortController } from '#internal/dom/environment.js';
import * as lifecycle from '#internal/runtime/systems/lifecycle.js';
import { getNodeProperty, setNodeProperties } from '#internal/runtime/systems/properties.js';
import { vector2, type Vector2 } from '#values/vector2.js';

import type { ScrollingFrame } from '../scrolling-frame.js';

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

const readCanvasPosition = (element: HTMLElement): Vector2 =>
  vector2(element.scrollLeft, element.scrollTop);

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
