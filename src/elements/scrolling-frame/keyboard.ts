import { createRealmAbortController, getEventOrigin } from '#internal/dom/environment.js';
import * as lifecycle from '#internal/runtime/systems/lifecycle.js';

import type { ScrollingFrame } from '../scrolling-frame.js';
import {
  allowsUserScroll,
  getClampedCanvasDestination,
  type ScrollAxis,
} from './canvas-scrolling.js';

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

  const target = allowsUserScroll(node, intent.axis)
    ? node
    : findScrollingAncestor(node, intent.axis);

  if (!target) {
    return;
  }

  const element = target.unsafeElement;
  const { axis, direction } = intent;
  const distance = intent.distance === 'Line' ? 40 : element.clientHeight;
  const destination = getClampedCanvasDestination(element, axis, direction * distance);
  event.preventDefault();

  if (destination) {
    target.scrollTo(destination);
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
    if (ancestor.isA('ScrollingFrame') && allowsUserScroll(ancestor, axis)) {
      return ancestor;
    }
  }

  return undefined;
};
