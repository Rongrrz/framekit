import { setStyleLayer } from '#internal/dom/styles.js';

import type { GuiElement } from '../node/gui-node.js';
import type { Instance, InstanceProperties } from '../node/instance.js';
import { getModifierTarget } from '../node/modifier-types.js';
import { getNodeState, isGuiNode, isModifierState } from '../node/registry.js';
import {
  insertGuiChild,
  refreshLayoutOrder,
  removeGuiChild,
  renderLayout,
} from './layout-rendering.js';
import { composeStyles, type Styles } from './style-output.js';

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
      renderLayout(target);
    } else {
      renderModifierStyles(target);
    }

    return;
  }

  const reconciled = renderNode(node, changedProperties);

  if (state.parent && affectsParentLayout(changedProperties)) {
    refreshLayoutOrder(state.parent);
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
  renderLayout(node);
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

/** Reconciles the output affected by a child joining its parent. */
export function renderInsertedChild(
  parent: Instance,
  child: Instance,
  insertionIndex: number,
): void {
  if (isGuiNode(child)) {
    insertGuiChild(parent, child, insertionIndex);
  } else {
    renderDerivedStyles(parent);
  }
}

/** Reconciles the output affected by a child leaving its parent. */
export function renderRemovedChild(parent: Instance, child: Instance): void {
  if (isGuiNode(child)) {
    removeGuiChild(parent, child);
  } else {
    renderDerivedStyles(parent);
  }
}
