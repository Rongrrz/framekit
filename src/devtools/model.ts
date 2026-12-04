import type { Instance } from '#internal/runtime/node/instance.js';

import { inspectInstance, type InstanceSnapshot } from './snapshot.js';

export type HierarchyRow = Readonly<{ node: Instance; level: number; snapshot: InstanceSnapshot }>;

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

/** Search retains ancestor paths and reveals matches even under collapsed nodes. */
export const projectHierarchy = (
  root: Instance,
  collapsed: ReadonlySet<Instance>,
  query: string,
): readonly HierarchyRow[] => {
  const term = query.trim().toLowerCase();
  const rows: HierarchyRow[] = [];
  const included = new Set<Instance>();
  const pending = [{ node: root, level: 1 }];

  while (pending.length > 0) {
    const { node, level } = pending.pop()!;
    const snapshot = inspectInstance(node);
    rows.push({ node, level, snapshot });

    if (term && `${node.Name} ${snapshot.className}`.toLowerCase().includes(term)) {
      for (let ancestor: Instance | undefined = node; ancestor; ancestor = ancestor.Parent) {
        if (included.has(ancestor)) {
          break;
        }

        included.add(ancestor);

        if (ancestor === root) {
          break;
        }
      }
    }

    if (!term && collapsed.has(node)) {
      continue;
    }

    for (let index = snapshot.children.length - 1; index >= 0; index -= 1) {
      pending.push({ node: snapshot.children[index]!, level: level + 1 });
    }
  }

  return term ? rows.filter((row) => included.has(row.node)) : rows;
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
