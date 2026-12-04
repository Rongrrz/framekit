import type { GuiObject } from '#elements/gui-object.js';
import { createScreenGui, mountScreenGui } from '#elements/screen-gui.js';
import { preserveAttributes } from '#internal/dom/attributes.js';
import { canReferenceElementId, createScopedId } from '#internal/dom/element-id.js';
import { getContainingShadowRoot } from '#internal/dom/environment.js';
import { preserveInlineStyles, removeStyle, setStyle } from '#internal/dom/styles.js';
import { runCleanups, withCleanupOnError } from '#internal/errors.js';
import type { GuiElement } from '#internal/runtime/node/gui-node.js';
import { udim2FromOffset } from '#values/udim.js';
import { vector2 } from '#values/vector2.js';

import type { PanelOptions } from './types.js';

const interactiveContent =
  'button, input, select, textarea, a[href], [tabindex], [contenteditable]:not([contenteditable="false"])';

export type FloatingPanelPortal = Readonly<{
  target: HTMLElement;
  panel: HTMLElement;
  content: GuiObject;
  document: Document;
  window: Window & typeof globalThis;
  layerElement: HTMLElement;
  isVisible(): boolean;
  show(): boolean;
  hide(): void;
  setExpanded(expanded: boolean): void;
  syncAppearance(): void;
  dispose(): void;
}>;

/** Owns the floating layer, accessibility relationship, and caller-content restoration. */
export const createFloatingPanelPortal = (
  target: GuiElement,
  content: GuiObject,
  options: PanelOptions,
): FloatingPanelPortal => {
  const element = target.unsafeElement;
  const document = element.ownerDocument;
  const window = document.defaultView!;
  const panel = content.unsafeElement;
  const popover = options.kind === 'popover';
  const followCursor = options.kind === 'tooltip' && options.followCursor;

  if (content.isDestroyed()) {
    throw new Error('Floating panel content has been destroyed.');
  }

  if (content === target || content.Parent || panel.isConnected) {
    throw new Error('Floating panel content must be detached.');
  }

  if (panel.ownerDocument !== document) {
    throw new TypeError('Floating panel content must belong to the target document.');
  }

  if (!popover && (panel.matches(interactiveContent) || panel.querySelector(interactiveContent))) {
    throw new TypeError('Tooltip content must be non-interactive.');
  }

  const originalId = panel.id;

  if (originalId && !canReferenceElementId(element, panel)) {
    throw new Error('Floating panel content must have a unique id.');
  }

  const original = {
    Position: content.Position,
    AnchorPoint: content.AnchorPoint,
    Visible: content.Visible,
  };

  const originalRole = panel.getAttribute('role');
  const restorePanelAttributes = preserveAttributes(panel, ['id', 'role']);
  const restorePanelStyles = preserveInlineStyles(panel, ['pointer-events']);
  const restoreExpanded = preserveAttributes(element, ['aria-expanded']);
  const idPrefix = `framekit-${options.kind}`;
  let id = originalId || createScopedId(element, idPrefix);
  const relation = popover ? 'aria-controls' : 'aria-describedby';
  let addedRelation = false;

  const layer = createScreenGui(
    { Name: popover ? 'PopoverLayer' : 'TooltipLayer', Enabled: false, DisplayOrder: 2147483647 },
    { ownerDocument: document },
  );

  const layerElement = layer.unsafeElement;
  const supportsPopover = typeof layerElement.showPopover === 'function';

  const unlinkPanel = (): void => {
    if (!addedRelation) {
      return;
    }

    const remaining = (element.getAttribute(relation) ?? '')
      .split(/\s+/)
      .filter((token) => token && token !== id);

    if (remaining.length) {
      element.setAttribute(relation, remaining.join(' '));
    } else {
      element.removeAttribute(relation);
    }

    addedRelation = false;
  };

  const mountLayer = (): void => {
    if (!canReferenceElementId(element, panel)) {
      unlinkPanel();

      if (originalId) {
        throw new Error('Floating panel content must have a unique id.');
      }

      id = createScopedId(element, idPrefix);
      panel.id = id;
    }

    mountScreenGui(layer, resolvePanelMount(element));

    const existingRelation = element.getAttribute(relation) ?? '';

    if (!existingRelation.split(/\s+/).includes(id)) {
      element.setAttribute(relation, [existingRelation, id].filter(Boolean).join(' '));
      addedRelation = true;
    }
  };

  const syncAppearance = (): void => {
    const appearance = window.getComputedStyle(element);
    layer.ColorScheme =
      appearance.colorScheme === 'dark'
        ? 'Dark'
        : appearance.colorScheme === 'light'
          ? 'Light'
          : 'System';

    // Portals leave the owner's DOM subtree. Bridge only FrameKit's inherited decorations;
    // modifiers on the content retain precedence and normal descendant inheritance.
    for (const property of [
      '--framekit-focus-outline',
      '--framekit-focus-offset',
      '--framekit-selection-text',
      '--framekit-selection-background',
    ]) {
      const value = appearance.getPropertyValue(property).trim();

      if (value) {
        setStyle(layerElement, property, value);
      } else {
        removeStyle(layerElement, property);
      }
    }
  };

  const isVisible = (): boolean =>
    !layer.isDestroyed() &&
    layer.Enabled &&
    (!supportsPopover || layerElement.matches(':popover-open'));

  const hide = (): void => {
    if (layer.isDestroyed()) {
      return;
    }

    runCleanups(
      [
        () => {
          if (supportsPopover && layerElement.matches(':popover-open')) {
            layerElement.hidePopover();
          }
        },
        () => {
          if (!layer.isDestroyed() && layer.Enabled) {
            layer.Enabled = false;
          }
        },
      ],
      'Multiple floating panel hide operations failed.',
    );
  };

  const show = (): boolean => {
    if (isVisible()) {
      return true;
    }

    const shown = withCleanupOnError(
      () => {
        mountLayer();
        syncAppearance();

        if (layer.isDestroyed()) {
          return false;
        }

        layer.Enabled = true;

        if (supportsPopover && !layer.isDestroyed() && layer.Enabled) {
          layerElement.showPopover();
        }

        return isVisible();
      },
      hide,
      'Floating panel opening and cleanup failed.',
    );

    if (!shown) {
      // A native beforetoggle listener can cancel opening.
      hide();
    }

    return shown;
  };

  const setExpanded = (expanded: boolean): void => {
    if (popover) {
      element.setAttribute('aria-expanded', String(expanded));
    }
  };

  const restoreTrigger = (): void => {
    unlinkPanel();

    if (popover) {
      restoreExpanded();
    }
  };

  const restoreContent = (): void => {
    if (content.isDestroyed()) {
      return;
    }

    if (content.Parent === layer) {
      content.Parent = undefined;
    }

    if (options.kind === 'tooltip' && options.destroyContent) {
      content.destroy();
    } else {
      restorePanelAttributes();
      restorePanelStyles();
      content.setProperties(original);
    }
  };

  const dispose = (): void =>
    runCleanups(
      [restoreTrigger, restoreContent, () => layer.destroy()],
      'Multiple floating panel portal cleanups failed.',
    );

  return withCleanupOnError(
    () => {
      Object.assign(layerElement.style, {
        pointerEvents: 'none',
        margin: '0',
        padding: '0',
        border: '0',
        background: 'transparent',
      });

      if (supportsPopover) {
        layerElement.setAttribute('popover', 'manual');
      }

      content.setProperties({
        Position: udim2FromOffset(0, 0),
        AnchorPoint: vector2(0, 0),
        Visible: true,
      });

      if (target.isDestroyed() || content.isDestroyed()) {
        throw new Error('Floating panel trigger or content was destroyed during setup.');
      }

      if (content.Parent || panel.isConnected) {
        throw new Error('Floating panel content must be detached.');
      }

      panel.id = id;
      panel.setAttribute('role', popover ? (originalRole ?? 'group') : 'tooltip');
      panel.style.pointerEvents = followCursor ? 'none' : 'auto';
      content.Parent = layer;
      mountLayer();
      setExpanded(false);

      return Object.freeze({
        target: element,
        panel,
        content,
        document,
        window,
        layerElement,
        isVisible,
        show,
        hide,
        setExpanded,
        syncAppearance,
        dispose,
      });
    },
    dispose,
    'Floating panel portal setup and cleanup failed.',
  );
};

function resolvePanelMount(trigger: HTMLElement): HTMLElement | ShadowRoot {
  const document = trigger.ownerDocument;
  // Modal dialogs keep their descendants interactive. ARIA ID references stay within the tree.
  const localMount = trigger.closest('dialog') ?? getContainingShadowRoot(trigger);

  if (localMount) {
    return localMount;
  }

  // Carry a portal along with its detached GUI when the caller mounts the tree later.
  const root = trigger.getRootNode();

  if (root !== trigger && root instanceof document.defaultView!.HTMLElement) {
    return root;
  }

  return document.body ?? document.documentElement;
}
