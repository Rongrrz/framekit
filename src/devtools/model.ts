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

/** Formats common immutable values for reading, rather than exposing raw JSON everywhere. */
export const formatValue = (value: unknown): Readonly<{ text: string; swatch?: string }> => {
  if (value === undefined) {
    return { text: '—' };
  }

  if (typeof value === 'boolean') {
    return { text: value ? 'True' : 'False' };
  }

  if (typeof value === 'number') {
    return { text: String(Math.round(value * 1000) / 1000) };
  }

  if (typeof value === 'string') {
    return { text: value || '—' };
  }

  if (value && typeof value === 'object') {
    if (
      'R' in value &&
      'G' in value &&
      'B' in value &&
      [value.R, value.G, value.B].every((part) => typeof part === 'number')
    ) {
      const hex = [value.R, value.G, value.B]
        .map((part) => Math.round(Number(part)).toString(16).padStart(2, '0'))
        .join('');

      return { text: `#${hex.toUpperCase()}`, swatch: `#${hex}` };
    }

    if ('Scale' in value && 'Offset' in value) {
      const scale = Number(value.Scale) * 100;

      return {
        text:
          scale === 0
            ? `${formatValue(Number(value.Offset)).text}px`
            : `${Math.round(scale * 100) / 100}% ${Number(value.Offset) < 0 ? '−' : '+'} ${formatValue(Math.abs(Number(value.Offset))).text}px`,
      };
    }

    if ('X' in value && 'Y' in value) {
      return { text: `${formatValue(value.X).text}  /  ${formatValue(value.Y).text}` };
    }
  }

  return { text: JSON.stringify(value) ?? String(value) };
};
