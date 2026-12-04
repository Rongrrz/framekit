import { placeElement, placeElements } from '#internal/dom/placement.js';
import { setStyleLayer } from '#internal/dom/styles.js';

import type { GuiElement } from '../node/gui-node.js';
import type { Instance } from '../node/instance.js';
import type { LayoutChild, LayoutStyles } from '../node/modifier-types.js';
import { getNodeState, isGuiNode, type GuiNodeState } from '../node/registry.js';
import { findNextMountedSibling, placeChildElement } from './hierarchy/placement.js';
import type { Styles } from './style-output.js';

type RenderedLayout = Pick<LayoutStyles, 'child' | 'compareChildren'> & {
  children: GuiElement[];
};

// An entry exists while a GUI node has a resolved layout. Only this renderer owns the cache;
// modifiers, sort-key changes, reorders, and rollback rebuild it before later child edits.
const layoutsByNode = new WeakMap<Instance, RenderedLayout>();

// A nested layout pass replaces the DOM order being applied by a focus-triggering move.
const layoutPasses = new WeakMap<Instance, object>();

/** Reorders children when a property changes a sort key on an active layout. */
export function refreshLayoutOrder(parent: Instance): void {
  if (layoutsByNode.has(parent)) {
    renderLayout(parent);
  }
}

/** Recomputes layout output and removes only declarations no longer produced by a layout. */
export function renderLayout(node: Instance): void {
  const state = getNodeState(node);

  if (state.kind !== 'gui') {
    return;
  }

  const guiNode = node as GuiElement;
  const layout = resolveAttachedLayout(state);
  const previousChildren = layoutsByNode.get(node)?.children;
  const children = state.children.filter(isGuiNode);
  const childStyles: Styles = layout ? { ...layout.child, order: '0' } : {};

  if (layout) {
    const { compareChildren } = layout;
    const propertiesByChild = new Map(
      children.map((child) => [child, getLayoutChildProperties(child)]),
    );

    children.sort((left, right) =>
      compareChildren(propertiesByChild.get(left)!, propertiesByChild.get(right)!),
    );

    // DOM order already matches visual, reading, and tab order. A neutral CSS order also
    // overrides any lower style layer without renumbering siblings after every edit.
    layoutsByNode.set(node, { child: childStyles, compareChildren, children });
  } else {
    layoutsByNode.delete(node);
  }

  setStyleLayer(guiNode.unsafeElement, 'layout', layout?.parent ?? {});

  if (previousChildren?.length) {
    const retainedChildren = layout ? new Set(children) : undefined;

    for (const child of previousChildren) {
      if (!retainedChildren?.has(child) && !getNodeState(child).destroyed) {
        setStyleLayer(child.unsafeElement, 'parent-layout', {});
      }
    }
  }

  if (layout) {
    for (const child of children) {
      renderChildLayout(child, childStyles);
    }
  }

  // Layout sorting affects reading and tab order as well as visual placement. The logical
  // hierarchy retains explicit insertion order, including modifiers and equal-order ties.
  const pass = {};
  layoutPasses.set(node, pass);

  const isCurrent = (): boolean => layoutPasses.get(node) === pass;

  try {
    placeElements(
      guiNode.unsafeElement,
      children.map((child) => child.unsafeElement),
      isCurrent,
    );
  } finally {
    if (isCurrent()) {
      layoutPasses.delete(node);
    }
  }
}

function resolveAttachedLayout(state: GuiNodeState): LayoutStyles | undefined {
  for (const modifier of state.modifiers.values()) {
    const modifierState = getNodeState(modifier);

    if (modifierState.kind === 'layout') {
      return modifierState.resolveLayout(modifierState.properties);
    }
  }

  return undefined;
}

/** Releases derived layout references when their owner is destroyed. */
export function releaseLayout(node: Instance): void {
  layoutsByNode.delete(node);
  layoutPasses.delete(node);
}

/** Inserts a GUI child in layout order or falls back to its logical position. */
export function insertGuiChild(parent: Instance, child: GuiElement, insertionIndex: number): void {
  const layout = layoutsByNode.get(parent);

  if (layoutPasses.has(parent)) {
    renderLayout(parent);

    return;
  }

  if (!layout) {
    const state = getNodeState(parent);
    placeChildElement(parent, state, child, insertionIndex);

    return;
  }

  const element = (parent as GuiElement).unsafeElement;

  if (child.unsafeElement.parentElement === element && layout.children.includes(child)) {
    return;
  }

  const properties = getLayoutChildProperties(child);
  let start = 0;
  let end = layout.children.length;

  while (start < end) {
    const middle = Math.floor((start + end) / 2);

    if (
      layout.compareChildren(properties, getLayoutChildProperties(layout.children[middle]!)) < 0
    ) {
      end = middle;
    } else {
      start = middle + 1;
    }
  }

  // Record the child before touching DOM so normal hierarchy rollback can clear its layer.
  layout.children.splice(start, 0, child);
  renderChildLayout(child, layout.child);
  const childState = getNodeState(child);

  placeElement(element, child.unsafeElement, () => {
    if (childState.parent !== parent || layoutsByNode.get(parent) !== layout) {
      return undefined;
    }

    const index = layout.children[start] === child ? start : layout.children.indexOf(child);

    return findNextMountedSibling(element, layout.children, index);
  });
}

/** Releases placement rules owned by the child's former parent. */
export function removeGuiChild(parent: Instance, child: GuiElement): void {
  const layout = layoutsByNode.get(parent);

  if (layoutPasses.has(parent)) {
    renderLayout(parent);

    return;
  }

  if (!layout) {
    return;
  }

  const index = layout.children.indexOf(child);

  if (index < 0) {
    renderLayout(parent);

    return;
  }

  layout.children.splice(index, 1);
  setStyleLayer(child.unsafeElement, 'parent-layout', {});
}

function renderChildLayout(child: GuiElement, styles: Styles): void {
  // Native dialogs occupy the top layer, even when their logical parent arranges its children.
  setStyleLayer(
    child.unsafeElement,
    'parent-layout',
    child.unsafeElement.tagName === 'DIALOG' ? {} : styles,
  );
}

function getLayoutChildProperties(child: GuiElement): LayoutChild {
  const state = getNodeState(child);
  const properties = state.properties;

  const layoutOrder =
    state.kind === 'gui' && state.capabilities.guiObject && 'LayoutOrder' in properties
      ? properties.LayoutOrder
      : 0;

  return {
    Name: properties.Name,
    LayoutOrder: typeof layoutOrder === 'number' ? layoutOrder : 0,
  };
}
