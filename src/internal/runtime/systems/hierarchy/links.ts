import type { Instance } from '../../node/instance.js';
import type { Modifier } from '../../node/modifier-types.js';
import {
  getNodeState,
  isModifierState,
  type GuiNodeState,
  type NodeState,
} from '../../node/registry.js';

type ChildLocation = Readonly<{
  parent: Instance;
  parentState: GuiNodeState;
  index: number;
}>;

/** Removes a child's logical links and records its former position for rollback. */
export function unlinkNodeFromParent(
  child: Instance,
  childState: NodeState,
): ChildLocation | undefined {
  const parent = childState.parent;

  if (!parent) {
    return undefined;
  }

  // Only GUI nodes can own children.
  const parentState = getNodeState(parent) as GuiNodeState;
  const index = parentState.children.indexOf(child);

  if (index >= 0) {
    parentState.children.splice(index, 1);
  }

  if (isModifierState(childState)) {
    parentState.modifiers.delete(childState.className);
  }

  childState.parent = undefined;

  return { parent, parentState, index };
}

/** Records a validated parent relationship and returns the child's logical position. */
export function linkNodeToParent(
  parent: Instance,
  parentState: GuiNodeState,
  child: Instance,
  childState: NodeState,
  index = parentState.children.length,
): number {
  const siblings = parentState.children;
  const insertionIndex = Math.max(0, Math.min(index, siblings.length));

  if (insertionIndex === siblings.length) {
    siblings.push(child);
  } else {
    siblings.splice(insertionIndex, 0, child);
  }

  childState.parent = parent;

  if (isModifierState(childState)) {
    parentState.modifiers.set(childState.className, child as Modifier);
  }

  return insertionIndex;
}
