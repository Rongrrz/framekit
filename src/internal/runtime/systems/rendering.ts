import { placeElement, placeElements } from '#internal/dom/placement.js';
import { setStyleLayer } from '#internal/dom/styles.js';

import type { GuiElement } from '../node/gui-node.js';
import type { Instance, InstanceProperties } from '../node/instance.js';
import { getModifierTarget, type LayoutChild, type LayoutStyles } from '../node/modifier-types.js';
import { getNodeState, isGuiNode, isModifierState } from '../node/registry.js';
import { findNextMountedSibling, placeChildElement } from './hierarchy/placement.js';
import { composeStyles, type Styles } from './style-output.js';

type RenderedLayout = Pick<LayoutStyles, 'child' | 'compareChildren'> & {
  children: GuiElement[];
};

// An entry exists while a GUI node has a resolved layout. Only this renderer owns the cache;
// modifiers, sort-key changes, reorders, and rollback rebuild it before later child edits.
const layoutsByNode = new WeakMap<Instance, RenderedLayout>();

// A nested layout pass replaces the DOM order being applied by a focus-triggering move.
const layoutPasses = new WeakMap<Instance, object>();

/** Renders the node surfaces affected by a committed property change. */
export function renderPropertyChanges<Properties extends InstanceProperties>(
  node: Instance<Properties>,
  changedProperties: ReadonlySet<keyof Properties>,
): Partial<Properties> | void {
  const state = getNodeState(node);

  if (isModifierState(state)) {
    const target = state.parent;

    if (!target) {
      return;
    }

    if (state.kind === 'layout') {
      renderLayouts(target);
    } else {
      renderModifierStyles(target);
    }

    return;
  }

  const reconciled = renderNode(node, changedProperties);

  if (state.parent && affectsParentLayout(changedProperties) && layoutsByNode.has(state.parent)) {
    renderLayouts(state.parent);
  }

  return reconciled;
}

/** Renders changed base properties and reconciles target-dependent style modifiers. */
export function renderNode<Properties extends InstanceProperties>(
  node: Instance<Properties>,
  changedProperties: ReadonlySet<keyof Properties>,
): Partial<Properties> | void {
  const state = getNodeState(node);

  if (state.kind !== 'gui') {
    return;
  }

  const requested = state.properties;
  let reconciled = state.renderProperties?.(requested, changedProperties);

  if (reconciled) {
    if (state.properties !== requested) {
      // A callback reached during rendering may already have replaced a proposed value.
      reconciled = { ...reconciled };

      for (const property of Object.keys(reconciled) as (keyof Properties)[]) {
        if (!Object.is(state.properties[property], requested[property])) {
          delete reconciled[property];
        }
      }
    }

    state.properties = { ...state.properties, ...reconciled };
  }

  if (state.modifiers.size > 0) {
    renderModifierStyles(node);
  }

  return reconciled;
}

function affectsParentLayout<Properties extends InstanceProperties>(
  changedProperties: ReadonlySet<keyof Properties>,
): boolean {
  for (const property of changedProperties) {
    if (property === 'Name' || property === 'LayoutOrder') {
      return true;
    }
  }

  return false;
}

/** Reconciles modifier and layout output without replaying base property renderers. */
export function renderDerivedStyles(node: Instance): void {
  renderModifierStyles(node);
  renderLayouts(node);
}

function renderModifierStyles(node: Instance): void {
  const state = getNodeState(node);

  if (state.kind !== 'gui') {
    return;
  }

  const sources: Styles[] = [];

  for (const modifier of state.modifiers.values()) {
    const modifierState = getNodeState(modifier);

    if (modifierState.kind !== 'style') {
      continue;
    }

    sources.push(modifierState.resolveStyles(modifierState.properties, getModifierTarget(state)));
  }

  setStyleLayer((node as GuiElement).unsafeElement, 'modifier', composeStyles(sources));
}

/** Recomputes layout output and removes only declarations no longer produced by a layout. */
function renderLayouts(node: Instance): void {
  const state = getNodeState(node);

  if (state.kind !== 'gui') {
    return;
  }

  const guiNode = node as GuiElement;
  const children = state.children.filter(isGuiNode);
  let layout: LayoutStyles | undefined;

  for (const modifier of state.modifiers.values()) {
    const modifierState = getNodeState(modifier);

    if (modifierState.kind === 'layout') {
      layout = modifierState.resolveLayout(modifierState.properties);
      break;
    }
  }

  const previousChildren = layoutsByNode.get(node)?.children ?? [];
  const currentChildren = new Set(children);
  const ordered = [...children];
  const compare = layout?.compareChildren;
  const childStyles: Styles = layout ? { ...layout.child, order: '0' } : {};

  if (compare) {
    const propertiesByChild = new Map(
      children.map((child) => [child, getLayoutChildProperties(child)]),
    );

    ordered.sort((left, right) =>
      compare(propertiesByChild.get(left)!, propertiesByChild.get(right)!),
    );
    // DOM order already matches visual, reading, and tab order. A neutral CSS order also
    // overrides any lower style layer without renumbering siblings after every edit.
    layoutsByNode.set(node, { child: childStyles, compareChildren: compare, children: ordered });
  } else {
    layoutsByNode.delete(node);
  }

  setStyleLayer(guiNode.unsafeElement, 'layout', layout?.parent ?? {});

  for (const child of previousChildren) {
    if ((!compare || !currentChildren.has(child)) && !getNodeState(child).destroyed) {
      setStyleLayer(child.unsafeElement, 'parent-layout', {});
    }
  }

  if (compare) {
    for (const child of ordered) {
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
      ordered.map((child) => child.unsafeElement),
      isCurrent,
    );
  } finally {
    if (isCurrent()) {
      layoutPasses.delete(node);
    }
  }
}

/** Releases derived layout references when their owner is destroyed. */
export function releaseLayout(node: Instance): void {
  layoutsByNode.delete(node);
  layoutPasses.delete(node);
}

/** Reconciles an attached modifier or inserts a GUI child into the resolved layout. */
export function renderInsertedChild(
  parent: Instance,
  child: Instance,
  insertionIndex: number,
): void {
  if (!isGuiNode(child)) {
    renderDerivedStyles(parent);

    return;
  }

  const layout = layoutsByNode.get(parent);

  if (layoutPasses.has(parent)) {
    renderLayouts(parent);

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

/** Reconciles a departed modifier or restores a GUI child's own placement rules. */
export function renderRemovedChild(parent: Instance, child: Instance): void {
  if (!isGuiNode(child)) {
    renderDerivedStyles(parent);

    return;
  }

  const layout = layoutsByNode.get(parent);

  if (layoutPasses.has(parent)) {
    renderLayouts(parent);

    return;
  }

  if (!layout) {
    return;
  }

  const index = layout.children.indexOf(child);

  if (index < 0) {
    renderDerivedStyles(parent);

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
    state.kind === 'gui' && state.capabilities.guiObject
      ? (properties as InstanceProperties & { LayoutOrder: number }).LayoutOrder
      : 0;

  return {
    Name: properties.Name,
    LayoutOrder: typeof layoutOrder === 'number' ? layoutOrder : 0,
  };
}
