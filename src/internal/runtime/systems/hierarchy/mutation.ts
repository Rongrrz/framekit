import { removeElement } from '#internal/dom/placement.js';

import type { Instance } from '../../node/instance.js';
import { getModifierTarget, type Modifier } from '../../node/modifier-types.js';
import {
  getActiveNodeState,
  getChildren,
  getNodeState,
  isGuiNode,
  isModifierState,
  type NodeState,
} from '../../node/registry.js';
import * as rendering from '../rendering.js';
import { placeChildElement } from './placement.js';

/** Reparents a node, or detaches it when `newParent` is undefined. */
export const setParent = (node: Instance, newParent: Instance | undefined): void => {
  if (newParent) {
    append(newParent, node);
  } else {
    detach(node);
  }
};

/** Removes a node from the authoritative hierarchy state and returns its previous parent. */
export const unlinkNodeFromParent = (node: Instance, state: NodeState): Instance | undefined => {
  const previousParent = state.parent;

  if (!previousParent) {
    return undefined;
  }

  const parentState = getNodeState(previousParent);
  const siblings = getChildren(parentState);
  const index = siblings.indexOf(node);

  if (index >= 0) {
    siblings.splice(index, 1);
  }

  if (isModifierState(state) && parentState.kind === 'gui') {
    parentState.modifiers.delete(state.className);
  }

  state.parent = undefined;

  return previousParent;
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
    placeChildElement(parent, parentState, child, getChildren(parentState).indexOf(child));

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

  const previousParent = childState.parent;

  const previousIndex = previousParent
    ? getChildren(getNodeState(previousParent)).indexOf(child)
    : -1;

  try {
    unlinkNodeFromParent(child, childState);

    const insertionIndex = linkNodeToParent(parent, parentState, child, childState);

    if (previousParent) {
      rendering.renderRemovedChild(previousParent, child);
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
      previousParent &&
      !childState.parent &&
      !childState.destroyed &&
      !getNodeState(previousParent).destroyed
    ) {
      const previousParentState = getNodeState(previousParent);

      const restoredIndex = linkNodeToParent(
        previousParent,
        previousParentState,
        child,
        childState,
        previousIndex,
      );

      placeChildElement(previousParent, previousParentState, child, restoredIndex);
    }

    restoreRendering(
      parent,
      previousParent,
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

  const previousParent = state.parent;

  if (!previousParent) {
    return;
  }

  const previousParentState = getNodeState(previousParent);
  const previousIndex = getChildren(previousParentState).indexOf(node);

  try {
    unlinkNodeFromParent(node, state);
    rendering.renderRemovedChild(previousParent, node);

    if (isGuiNode(node)) {
      removeElement(node.unsafeElement, () => !state.parent && !state.destroyed);
    }
  } catch (error) {
    if (state.destroyed || state.parent) {
      throw error;
    }

    const restoredIndex = linkNodeToParent(
      previousParent,
      previousParentState,
      node,
      state,
      previousIndex,
    );

    placeChildElement(previousParent, previousParentState, node, restoredIndex);
    restoreRendering(
      previousParent,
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

const linkNodeToParent = (
  parent: Instance,
  parentState: NodeState,
  child: Instance,
  childState: NodeState,
  index = getChildren(parentState).length,
): number => {
  childState.parent = parent;

  const siblings = getChildren(parentState);
  const insertionIndex = Math.max(0, Math.min(index, siblings.length));

  if (insertionIndex === siblings.length) {
    siblings.push(child);
  } else {
    siblings.splice(insertionIndex, 0, child);
  }

  if (isModifierState(childState) && parentState.kind === 'gui') {
    parentState.modifiers.set(childState.className, child as Modifier);
  }

  return insertionIndex;
};

/** Reorders the exact set of direct children in one hierarchy and layout transaction. */
export const reorderChildren = (parent: Instance, orderedChildren: readonly Instance[]): void => {
  const state = getActiveNodeState(parent);

  if (state.kind !== 'gui') {
    throw new TypeError('Only GUI nodes can contain children.');
  }

  const previous = state.children;
  const next = [...orderedChildren];
  const existing = new Set(previous);

  if (
    next.length !== previous.length ||
    new Set(next).size !== next.length ||
    next.some((child) => !existing.has(child))
  ) {
    throw new TypeError('Expected every direct child exactly once.');
  }

  if (next.every((child, index) => child === previous[index])) {
    return;
  }

  state.children = next;

  try {
    rendering.renderDerivedStyles(parent);
  } catch (error) {
    state.children = previous;
    restoreRendering(
      parent,
      undefined,
      error,
      'Reordering failed, and rendering could not be fully restored.',
    );
  }
};
