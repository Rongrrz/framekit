import { createRealmAbortController, getEventOrigin } from '#internal/dom/environment.js';
import * as lifecycle from '#internal/runtime/systems/lifecycle.js';
import { vector2 } from '#values/vector2.js';

import type { ScrollingFrame } from '../scrolling-frame.js';

type ScrollAxis = 'X' | 'Y';

type KeyboardScrollIntent = Readonly<{
  axis: ScrollAxis;
  direction: -1 | 1;
  distance: 'Line' | 'Page';
}>;

/** Scrolls focused regions consistently and forwards unsupported axes to a scrolling ancestor. */
export const connectKeyboardScrolling = (node: ScrollingFrame): void => {
  const listeners = createRealmAbortController(node.unsafeElement);
  node.unsafeElement.addEventListener('keydown', (event) => handleKeyboardScroll(node, event), {
    signal: listeners.signal,
  });
  lifecycle.onDestroy(node, () => listeners.abort());
};

const handleKeyboardScroll = (node: ScrollingFrame, event: KeyboardEvent): void => {
  if (
    getEventOrigin(event) !== node.unsafeElement ||
    event.defaultPrevented ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    (event.shiftKey && event.key !== ' ')
  ) {
    return;
  }

  const intent = resolveKeyboardScrollIntent(event);

  if (!intent) {
    return;
  }

  const target = acceptsScrollAxis(node, intent.axis)
    ? node
    : findScrollingAncestor(node, intent.axis);

  if (!target) {
    return;
  }

  const element = target.unsafeElement;
  const { axis, direction } = intent;
  const distance = intent.distance === 'Line' ? 40 : element.clientHeight;
  const isRtl =
    axis === 'X' &&
    element.ownerDocument.defaultView?.getComputedStyle(element).direction === 'rtl';
  const extent = target.MaxCanvasPosition[axis];
  // The browser's horizontal origin is on the right in RTL, so moving left uses negative offsets.
  const min = isRtl ? -extent : 0;
  const max = isRtl ? 0 : extent;
  event.preventDefault();
  const current = target.CanvasPosition;
  const next = Math.max(min, Math.min(max, current[axis] + direction * distance));

  // A key at a scroll boundary must not cancel a running CanvasPosition animation.
  if (next !== current[axis]) {
    target.scrollTo(axis === 'X' ? vector2(next, current.Y) : vector2(current.X, next));
  }
};

const resolveKeyboardScrollIntent = (event: KeyboardEvent): KeyboardScrollIntent | undefined => {
  switch (event.key) {
    case 'ArrowLeft':
      return { axis: 'X', direction: -1, distance: 'Line' };
    case 'ArrowRight':
      return { axis: 'X', direction: 1, distance: 'Line' };
    case 'ArrowUp':
      return { axis: 'Y', direction: -1, distance: 'Line' };
    case 'ArrowDown':
      return { axis: 'Y', direction: 1, distance: 'Line' };
    case 'PageUp':
      return { axis: 'Y', direction: -1, distance: 'Page' };
    case 'PageDown':
      return { axis: 'Y', direction: 1, distance: 'Page' };
    case ' ':
      return { axis: 'Y', direction: event.shiftKey ? -1 : 1, distance: 'Page' };
    default:
      return undefined;
  }
};

const findScrollingAncestor = (
  node: ScrollingFrame,
  axis: ScrollAxis,
): ScrollingFrame | undefined => {
  for (let ancestor = node.Parent; ancestor; ancestor = ancestor.Parent) {
    if (ancestor.isA('ScrollingFrame') && acceptsScrollAxis(ancestor, axis)) {
      return ancestor;
    }
  }

  return undefined;
};

const acceptsScrollAxis = (node: ScrollingFrame, axis: ScrollAxis): boolean => {
  if (!node.ScrollingEnabled) {
    return false;
  }

  return node.ScrollingDirection === axis || node.ScrollingDirection === 'XY';
};
