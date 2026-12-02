import type { Instance } from '../../node/instance.js';
import { getActiveNodeState, getChildren, getNodeState } from '../../node/registry.js';

export const getParent = (node: Instance): Instance | undefined => getActiveNodeState(node).parent;

export const getClassName = (node: Instance): string => getActiveNodeState(node).className;

/** Returns a snapshot of the node's direct children. */
export const children = (node: Instance): readonly Instance[] => [
  ...getChildren(getActiveNodeState(node)),
];

function* walkDescendants(children: readonly Instance[]): Generator<Instance> {
  const pending = [...children].reverse();

  while (pending.length > 0) {
    const descendant = pending.pop()!;
    yield descendant;

    const descendantChildren = getChildren(getNodeState(descendant));

    for (let index = descendantChildren.length - 1; index >= 0; index -= 1) {
      pending.push(descendantChildren[index]!);
    }
  }
}

/** Returns every descendant in depth-first hierarchy order. */
export const descendants = (node: Instance): readonly Instance[] => [
  ...walkDescendants(getChildren(getActiveNodeState(node))),
];

/** Finds the first child with a matching name, optionally searching all descendants. */
export const findFirstChild = (
  node: Instance,
  name: string,
  recursive = false,
): Instance | undefined => {
  const directChildren = getChildren(getActiveNodeState(node));
  const matches = (child: Instance): boolean => getNodeState(child).properties.Name === name;
  const matchingChild = directChildren.find(matches);

  if (matchingChild || !recursive) {
    return matchingChild;
  }

  for (const descendant of walkDescendants(directChildren)) {
    if (matches(descendant)) {
      return descendant;
    }
  }

  return undefined;
};

/** Returns the dot-separated hierarchy path from the root to this node. */
export const getFullName = (node: Instance): string => {
  getActiveNodeState(node);

  const names: string[] = [];

  for (let current: Instance | undefined = node; current; current = getNodeState(current).parent) {
    names.push(getNodeState(current).properties.Name);
  }

  return names.reverse().join('.');
};
