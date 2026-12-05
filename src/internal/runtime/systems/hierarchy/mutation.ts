import { removeElement } from '#internal/dom/placement.js';

import type { Instance } from '../../node/instance.js';
import { getModifierTarget } from '../../node/modifier-types.js';
import {
  getActiveNodeState,
  getNodeState,
  isGuiNode,
  isModifierState,
} from '../../node/registry.js';
import * as rendering from '../rendering.js';
import { linkNodeToParent, unlinkNodeFromParent } from './links.js';
import { placeChildElement } from './placement.js';

/** Reparents a node, or detaches it when `newParent` is undefined. */
export const setParent = (node: Instance, newParent: Instance | undefined): void => {
  if (newParent) {
    append(newParent, node);
  } else {
    detach(node);
  }
};

const append = (parent: Instance, child: Instance): void => {
  const parentState = getActiveNodeState(parent);
  const childState = getActiveNodeState(child);

  if (parent === child || isAncestor(child, parent)) {
    throw new Error('A node cannot be appended to itself or one of its descendants.');
  }

  if (!childState.canHaveParent) {
    throw new TypeError(`${childState.properties.Name} must remain a hierarchy root.`);
  }

  if (isModifierState(parentState)) {
    throw new TypeError('UI modifiers cannot contain child nodes.');
  }

  if (parentState.kind === 'gui' && isGuiNode(child) && !parentState.canContainGuiChildren) {
    throw new TypeError(`${parentState.properties.Name} cannot contain GUI children.`);
  }

  if (
    isGuiNode(parent) &&
    isGuiNode(child) &&
    parent.unsafeElement.ownerDocument !== child.unsafeElement.ownerDocument
  ) {
    throw new TypeError('GUI parent and child must belong to the same document.');
  }

  if (childState.kind === 'style') {
    childState.validateTarget?.(childState.properties, getModifierTarget(parentState));
  }

  if (childState.parent === parent) {
    placeChildElement(parent, parentState, child, parentState.children.indexOf(child));

    return;
  }

  if (isModifierState(childState) && parentState.modifiers.has(childState.className)) {
    throw new Error(
      `${parentState.properties.Name} already has a ${childState.className} modifier.`,
    );
  }

  if (
    childState.kind === 'layout' &&
    [...parentState.modifiers.values()].some((modifier) => getNodeState(modifier).kind === 'layout')
  ) {
    throw new Error(`${parentState.properties.Name} already has a layout modifier.`);
  }

  const previous = unlinkNodeFromParent(child, childState);

  try {
    const insertionIndex = linkNodeToParent(parent, parentState, child, childState);

    if (previous) {
      rendering.renderRemovedChild(previous.parent, child);
    }

    if (childState.parent === parent) {
      rendering.renderInsertedChild(parent, child, insertionIndex);
    }
  } catch (error) {
    if (childState.parent !== parent) {
      throw error;
    }

    unlinkNodeFromParent(child, childState);

    if (
      isGuiNode(child) &&
      isGuiNode(parent) &&
      child.unsafeElement.parentElement === parent.unsafeElement
    ) {
      removeElement(child.unsafeElement, () => !childState.parent && !childState.destroyed);
    }

    if (
      previous &&
      !childState.parent &&
      !childState.destroyed &&
      !previous.parentState.destroyed
    ) {
      linkNodeToParent(previous.parent, previous.parentState, child, childState, previous.index);
    }

    restoreRendering(
      parent,
      previous?.parent,
      error,
      'Appending the node failed, and rendering could not be fully restored.',
    );
  }
};

const detach = (node: Instance): void => {
  const state = getActiveNodeState(node);

  if (!state.canHaveParent) {
    return;
  }

  const previous = unlinkNodeFromParent(node, state);

  if (!previous) {
    return;
  }

  try {
    rendering.renderRemovedChild(previous.parent, node);

    if (isGuiNode(node)) {
      removeElement(node.unsafeElement, () => !state.parent && !state.destroyed);
    }
  } catch (error) {
    if (state.destroyed || state.parent || previous.parentState.destroyed) {
      throw error;
    }

    linkNodeToParent(previous.parent, previous.parentState, node, state, previous.index);
    restoreRendering(
      previous.parent,
      undefined,
      error,
      'Detaching the node failed, and rendering could not be fully restored.',
    );
  }
};

const restoreRendering = (
  parent: Instance,
  previousParent: Instance | undefined,
  originalError: unknown,
  rollbackMessage: string,
): never => {
  try {
    rendering.renderDerivedStyles(parent);

    if (previousParent) {
      rendering.renderDerivedStyles(previousParent);
    }
  } catch (rollbackError) {
    throw new AggregateError([originalError, rollbackError], rollbackMessage);
  }

  throw originalError;
};

const isAncestor = (candidate: Instance, node: Instance): boolean => {
  for (let current = getNodeState(node).parent; current; current = getNodeState(current).parent) {
    if (current === candidate) {
      return true;
    }
  }

  return false;
};

/** Reorders the exact set of direct children in one hierarchy and layout transaction. */
export const reorderChildren = (parent: Instance, orderedChildren: readonly Instance[]): void => {
  const state = getActiveNodeState(parent);

  if (state.kind !== 'gui') {
    throw new TypeError('Only GUI nodes can contain children.');
  }

  const previous = state.children;
  const next = [...orderedChildren];
  const remaining = new Set(previous);

  if (next.length !== previous.length || next.some((child) => !remaining.delete(child))) {
    throw new TypeError('Expected every direct child exactly once.');
  }

  if (hasSameOrder(previous, next)) {
    return;
  }

  const appliedOrder = [...next];
  state.children = appliedOrder;

  try {
    rendering.renderDerivedStyles(parent);
  } catch (error) {
    // Focus callbacks may have already committed a newer order or changed membership.
    if (state.children !== appliedOrder || !hasSameOrder(appliedOrder, next)) {
      throw error;
    }

    state.children = previous;
    restoreRendering(
      parent,
      undefined,
      error,
      'Reordering failed, and rendering could not be fully restored.',
    );
  }
};

function hasSameOrder(left: readonly Instance[], right: readonly Instance[]): boolean {
  return left.length === right.length && left.every((child, index) => child === right[index]);
}
