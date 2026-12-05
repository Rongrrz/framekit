import type { Instance } from '#internal/runtime/node/instance.js';
import { getChildren, getNodeState } from '#internal/runtime/node/registry.js';

export type HierarchyRow = Readonly<{
  node: Instance;
  level: number;
  name: string;
  className: string;
  hasChildren: boolean;
}>;

type HierarchyProjection = Readonly<{
  rows: readonly HierarchyRow[];
  live: ReadonlySet<Instance>;
}>;

/** Checks an instance against the current ownership tree, independent of the visible rows. */
export function isInHierarchy(root: Instance, node: Instance): boolean {
  if (node.isDestroyed()) {
    return false;
  }

  for (let ancestor: Instance | undefined = node; ancestor; ancestor = ancestor.Parent) {
    if (ancestor === root) {
      return true;
    }
  }

  return false;
}

/** Collects the full live tree and the rows visible under the current collapse and search state. */
export const projectHierarchy = (
  root: Instance,
  collapsed: ReadonlySet<Instance>,
  query: string,
): HierarchyProjection => {
  const term = query.trim().toLowerCase();
  const rows: HierarchyRow[] = [];
  const live = new Set<Instance>();
  const matchedPaths = term ? new Set<Instance>() : undefined;
  const pending = [{ node: root, level: 1, visible: true }];

  while (pending.length > 0) {
    const { node, level, visible } = pending.pop()!;
    const state = getNodeState(node);
    const children = getChildren(state);
    const { className, properties } = state;
    const name = properties.Name;
    live.add(node);

    if (visible) {
      rows.push({ node, level, name, className, hasChildren: children.length > 0 });
    }

    if (matchedPaths && `${name} ${className}`.toLowerCase().includes(term)) {
      for (let ancestor: Instance | undefined = node; ancestor; ancestor = ancestor.Parent) {
        if (matchedPaths.has(ancestor)) {
          break;
        }

        matchedPaths.add(ancestor);

        if (ancestor === root) {
          break;
        }
      }
    }

    const showChildren = visible && (matchedPaths !== undefined || !collapsed.has(node));

    for (let index = children.length - 1; index >= 0; index -= 1) {
      pending.push({ node: children[index]!, level: level + 1, visible: showChildren });
    }
  }

  return { rows: matchedPaths ? rows.filter((row) => matchedPaths.has(row.node)) : rows, live };
};

export const propertyGroup = (name: string): string => {
  if (['Name', 'Enabled', 'Visible', 'DisplayOrder'].includes(name)) {
    return 'Identity';
  }

  if (/Canvas|Scroll/.test(name)) {
    return 'Scrolling';
  }

  if (
    /Size|Position|Anchor|Rotation|Layout|Alignment|Clips|Scale|Padding|Aspect/.test(name) &&
    !name.startsWith('Text')
  ) {
    return 'Layout';
  }

  if (/^Text|^Font|Placeholder/.test(name)) {
    return 'Typography';
  }

  if (/Disabled|Accessible|Input|ReadOnly|AutoComplete|Field|Href|Target|Rel/.test(name)) {
    return 'Interaction';
  }

  return 'Appearance';
};
