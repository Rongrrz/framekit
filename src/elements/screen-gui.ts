import { resolveOwnerDocument, type DomOptions } from '#internal/dom/environment.js';
import { setStyle } from '#internal/dom/styles.js';
import { installFrameKitShadowStyles, installFrameKitStyles } from '#internal/dom/stylesheet.js';
import { guiEventMethods } from '#internal/runtime/node/gui-events.js';
import { createGuiNode, type GuiElement } from '#internal/runtime/node/gui-node.js';
import type { InstanceProperties } from '#internal/runtime/node/instance.js';
import { getActiveNodeState } from '#internal/runtime/node/registry.js';
import * as lifecycle from '#internal/runtime/systems/lifecycle.js';
import { mergeProperties } from '#internal/runtime/systems/properties.js';
import { assertAllowedValue, assertBoolean, assertInteger } from '#internal/validation.js';

/** Native controls and scrollbars follow the system or an explicit light/dark appearance. */
export type ColorScheme = 'System' | 'Light' | 'Dark';

/** Properties controlling a full-viewport GUI root. */
export type ScreenGuiProperties = InstanceProperties & {
  /** Whether this GUI is rendered while mounted. */
  Enabled: boolean;
  /** Stacking order relative to other mounted ScreenGuis. */
  DisplayOrder: number;
  /** Native browser appearance for this GUI's subtree. Defaults to System. */
  ColorScheme: ColorScheme;
};

/** Mounting operations unique to ScreenGui roots. */
type ScreenGuiMethods = {
  /** Mounts this GUI beneath a DOM element or selector. */
  mount(target: string | HTMLElement): void;
  /** Removes this GUI from the DOM without destroying it. */
  unmount(): void;
  /** Reports whether this GUI is mounted to its current target. */
  isMounted(): boolean;
};

/** A mountable full-viewport hierarchy root. */
export type ScreenGui = GuiElement<ScreenGuiProperties> & ScreenGuiMethods;

const screenGuiMethods = Object.freeze({
  ...guiEventMethods,

  mount(this: ScreenGui, target: string | HTMLElement): void {
    mountScreenGui(this, target);
  },

  unmount(this: ScreenGui): void {
    unmountScreenGui(this);
  },

  isMounted(this: ScreenGui): boolean {
    return isScreenGuiMounted(this);
  },
} satisfies typeof guiEventMethods & ScreenGuiMethods);

const mountTargets = new WeakMap<ScreenGui, HTMLElement | ShadowRoot>();

/** Creates an unmounted full-viewport GUI root. */
export function createScreenGui(
  initialProperties: Partial<ScreenGuiProperties> = {},
  options: DomOptions = {},
): ScreenGui {
  const element = resolveOwnerDocument(options).createElement('div');
  installFrameKitStyles({ ownerDocument: element.ownerDocument });
  element.dataset.framekit = 'ScreenGui';
  Object.assign(element.style, {
    position: 'fixed',
    inset: '0',
    width: '100%',
    height: '100%',
    boxSizing: 'border-box',
    overflow: 'hidden',
    overscrollBehavior: 'none',
  });

  const gui = createGuiNode({
    className: 'ScreenGui',
    properties: mergeProperties(
      { Name: 'ScreenGui', Enabled: true, DisplayOrder: 0, ColorScheme: 'System' },
      initialProperties,
    ),
    element,

    renderProperties: (properties, changedProperties) => {
      if (changedProperties.has('Enabled')) {
        setStyle(element, 'display', properties.Enabled ? '' : 'none');
      }

      if (changedProperties.has('DisplayOrder')) {
        setStyle(element, 'z-index', String(properties.DisplayOrder));
      }

      if (changedProperties.has('ColorScheme')) {
        setStyle(
          element,
          'color-scheme',
          properties.ColorScheme === 'System' ? 'light dark' : properties.ColorScheme.toLowerCase(),
        );
      }
    },

    validateProperties: validateScreenGuiProperties,
    methods: screenGuiMethods,
    canHaveParent: false,
  }) as ScreenGui;

  lifecycle.onDestroy(gui, () => mountTargets.delete(gui));

  return gui;
}

function validateScreenGuiProperties(properties: Readonly<ScreenGuiProperties>): void {
  assertBoolean(properties.Enabled, 'Enabled');
  assertInteger(properties.DisplayOrder, 'DisplayOrder');
  assertAllowedValue(properties.ColorScheme, ['System', 'Light', 'Dark'], 'ColorScheme');
}

/** Mounts a full-viewport ScreenGui beneath the supplied DOM owner. */
export function mountScreenGui(gui: ScreenGui, target: string | HTMLElement | ShadowRoot): void {
  getActiveNodeState(gui);

  const element = resolveMountTarget(gui, target);

  if (element.ownerDocument !== gui.unsafeElement.ownerDocument) {
    throw new TypeError('ScreenGui cannot be mounted into a different document.');
  }

  installFrameKitShadowStyles(element);

  if (mountTargets.get(gui) === element && gui.unsafeElement.parentNode === element) {
    return;
  }

  element.append(gui.unsafeElement);
  mountTargets.set(gui, element);
}

function unmountScreenGui(gui: ScreenGui): void {
  getActiveNodeState(gui);
  gui.unsafeElement.remove();
  mountTargets.delete(gui);
}

function isScreenGuiMounted(gui: ScreenGui): boolean {
  getActiveNodeState(gui);

  const target = mountTargets.get(gui);

  if (!target || gui.unsafeElement.parentNode !== target) {
    mountTargets.delete(gui);

    return false;
  }

  return true;
}

function resolveMountTarget(
  gui: ScreenGui,
  target: string | HTMLElement | ShadowRoot,
): HTMLElement | ShadowRoot {
  if (typeof target !== 'string') {
    return target;
  }

  let element: HTMLElement | null;

  try {
    element = gui.unsafeElement.ownerDocument.querySelector<HTMLElement>(target);
  } catch {
    throw new TypeError(`Unable to mount ScreenGui: "${target}" is not a valid selector.`);
  }

  if (!element) {
    throw new Error(`Unable to mount ScreenGui: target "${target}" was not found.`);
  }

  return element;
}
