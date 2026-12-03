import { canReferenceElementId, createScopedId } from '#internal/dom/element-id.js';
import type { GuiElement } from '#internal/runtime/node/gui-node.js';
import {
  assertBoolean,
  assertFiniteNumber,
  assertInteger,
  assertPositiveFinite,
  assertString,
} from '#internal/validation.js';

/** Persistent semantic information. Omitted fields stay unchanged; null removes a field. */
export type AccessibilityProperties = {
  role?: string | null;
  label?: string | null;
  description?: string | null;
  level?: number | null;
  expanded?: boolean | null;
  current?: boolean | 'page' | 'step' | 'location' | 'date' | 'time' | null;
  controls?: GuiElement | null;
  labelledBy?: GuiElement | null;
  describedBy?: GuiElement | null;
  valueMin?: number | null;
  valueMax?: number | null;
  valueNow?: number | null;
  valueText?: string | null;
  orientation?: 'horizontal' | 'vertical' | null;
  /** True joins the tab order; false allows programmatic focus only. */
  focusable?: boolean | null;
};

const attributes = {
  role: 'role',
  label: 'aria-label',
  description: 'aria-description',
  level: 'aria-level',
  expanded: 'aria-expanded',
  current: 'aria-current',
  controls: 'aria-controls',
  labelledBy: 'aria-labelledby',
  describedBy: 'aria-describedby',
  valueMin: 'aria-valuemin',
  valueMax: 'aria-valuemax',
  valueNow: 'aria-valuenow',
  valueText: 'aria-valuetext',
  orientation: 'aria-orientation',
  focusable: 'tabindex',
} as const;

/** Sets native semantics without exposing DOM attributes or requiring callers to manage IDs. */
export const setAccessibility = (node: GuiElement, patch: AccessibilityProperties): void => {
  if (node.isDestroyed()) {
    throw new Error('Accessibility requires a live GUI object.');
  }

  const element = node.unsafeElement;
  const entries = Object.entries(patch) as [
    keyof AccessibilityProperties,
    AccessibilityProperties[keyof AccessibilityProperties],
  ][];
  const relationshipIds = new Map<string, HTMLElement>();
  const control =
    'AccessibleLabel' in node ? (node as GuiElement & { AccessibleLabel: string }) : undefined;

  // Validate the whole patch before changing semantics or allocating relationship IDs.
  for (const [key, value] of entries) {
    if (!Object.hasOwn(attributes, key)) {
      throw new TypeError(`Unknown accessibility property: ${key}.`);
    }

    if (value === null || value === undefined) {
      continue;
    }

    if (key === 'controls' || key === 'labelledBy' || key === 'describedBy') {
      const related = value as GuiElement;

      if (related.isDestroyed() || related.unsafeElement.ownerDocument !== element.ownerDocument) {
        throw new TypeError(
          'Accessibility relationships require live GUI objects in the same document.',
        );
      }

      const target = related.unsafeElement;

      if (
        element.isConnected &&
        target.isConnected &&
        element.getRootNode() !== target.getRootNode()
      ) {
        throw new TypeError('Accessibility relationships require elements in the same DOM tree.');
      }

      if (target.id) {
        const scope = target.isConnected ? target : element;
        const reserved = relationshipIds.get(target.id);

        if ((reserved && reserved !== target) || !canReferenceElementId(scope, target)) {
          throw new TypeError('Accessibility relationships require a unique element ID.');
        }

        relationshipIds.set(target.id, target);
      }
    } else if (key === 'expanded' || key === 'focusable') {
      assertBoolean(value, key);
    } else if (key === 'level') {
      assertPositiveFinite(value, key);
      assertInteger(value, key);
    } else if (key === 'valueMin' || key === 'valueMax' || key === 'valueNow') {
      assertFiniteNumber(value, key);
    } else if (key === 'current') {
      if (
        ![true, false, 'page', 'step', 'location', 'date', 'time'].includes(
          value as string | boolean,
        )
      ) {
        throw new TypeError('Unknown accessibility current value.');
      }
    } else {
      assertString(value, key);

      if (key === 'orientation' && value !== 'horizontal' && value !== 'vertical') {
        throw new TypeError('Unknown accessibility orientation.');
      }
    }
  }

  let controlLabel: string | undefined;

  for (const [key, value] of entries) {
    if (value === undefined) {
      continue;
    }

    const attribute = attributes[key];

    if (key === 'label' && control) {
      controlLabel = (value as string | null) ?? '';
    } else if (value === null) {
      element.removeAttribute(attribute);
    } else if (key === 'controls' || key === 'labelledBy' || key === 'describedBy') {
      const related = (value as GuiElement).unsafeElement;

      if (!related.id) {
        const scope = related.isConnected ? related : element;
        related.id = createScopedId(scope, 'framekit-accessible', (id) => relationshipIds.has(id));
        relationshipIds.set(related.id, related);
      }

      element.setAttribute(attribute, related.id);
    } else {
      element.setAttribute(attribute, key === 'focusable' ? (value ? '0' : '-1') : String(value));
    }
  }

  // Commit the native attributes before the label setter notifies property observers.
  if (control && controlLabel !== undefined) {
    control.AccessibleLabel = controlLabel;
  }
};
