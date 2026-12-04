import { placeElement } from '#internal/dom/placement.js';

import type { Instance } from '../../node/instance.js';
import { getChildren, getNodeState, isGuiNode, type NodeState } from '../../node/registry.js';

/** Places a GUI child at the DOM position represented by the authoritative hierarchy. */
export const placeChildElement = (
  parent: Instance,
  parentState: NodeState,
  child: Instance,
  childIndex: number,
): void => {
  if (
    !isGuiNode(child) ||
    !isGuiNode(parent) ||
    child.unsafeElement.parentElement === parent.unsafeElement
  ) {
    return;
  }

  const element = parent.unsafeElement;
  const childState = getNodeState(child);

  placeElement(element, child.unsafeElement, () => {
    if (childState.parent !== parent) {
      return undefined;
    }

    const siblings = getChildren(parentState);
    const currentIndex = siblings[childIndex] === child ? childIndex : siblings.indexOf(child);

    return findNextMountedSibling(element, siblings, currentIndex);
  });
};

/** Finds the next logical sibling already attached to the insertion destination. */
export function findNextMountedSibling(
  parent: HTMLElement,
  siblings: readonly Instance[],
  childIndex: number,
): HTMLElement | null {
  for (let index = childIndex + 1; index < siblings.length; index += 1) {
    const sibling = siblings[index]!;

    if (isGuiNode(sibling) && sibling.unsafeElement.parentElement === parent) {
      return sibling.unsafeElement;
    }
  }

  return null;
}
