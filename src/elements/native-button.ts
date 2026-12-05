import { setOptionalAttribute } from '#internal/dom/attributes.js';
import { createRealmAbortController } from '#internal/dom/environment.js';
import { installFrameKitStyles } from '#internal/dom/stylesheet.js';
import { emitNodeEvent } from '#internal/runtime/node/events.js';
import {
  buttonEventMethods,
  guiEventKeys,
  type ButtonEventMethods,
} from '#internal/runtime/node/gui-events.js';
import type { GuiElement } from '#internal/runtime/node/gui-node.js';
import * as lifecycle from '#internal/runtime/systems/lifecycle.js';
import { assertBoolean, assertString } from '#internal/validation.js';

import type { GuiObjectNodeOptions, GuiObjectProperties } from './gui-object.js';

export type ButtonProperties = {
  /** Disables interaction and keyboard activation. */
  Disabled: boolean;
  /** Whether FrameKit applies standard hover and pressed feedback. */
  AutoButtonColor: boolean;
  /** Optional accessible name when visible content is not descriptive enough. */
  AccessibleLabel: string;
};

const defaultButtonProperties = {
  Disabled: false,
  AutoButtonColor: true,
  AccessibleLabel: '',
} satisfies ButtonProperties;

/** Shared instance shape for text and image buttons. */
export type ButtonElement<
  Properties extends GuiObjectProperties & ButtonProperties = GuiObjectProperties &
    ButtonProperties,
> = GuiElement<Properties> &
  ButtonEventMethods & {
    /** The underlying browser button element. */
    readonly unsafeElement: HTMLButtonElement;
  };

type NativeButtonOptions<Properties extends GuiObjectProperties> = Readonly<{
  className: string;
  ownerDocument: Document;
  defaultProperties: Properties;
  initialProperties: Partial<Properties & ButtonProperties>;
}>;

/** Adds one native button shell and event lifecycle to a content renderer. */
export function createNativeButton<Properties extends GuiObjectProperties>(
  createContentNode: (
    options: GuiObjectNodeOptions<Properties & ButtonProperties>,
  ) => GuiElement<Properties & ButtonProperties>,
  {
    className,
    ownerDocument,
    defaultProperties,
    initialProperties,
  }: NativeButtonOptions<Properties>,
): ButtonElement<Properties & ButtonProperties> {
  const element = ownerDocument.createElement('button');
  const button = createContentNode({
    className,
    element,
    defaultProperties: { ...defaultProperties, ...defaultButtonProperties, Name: className },
    initialProperties,
    renderProperties: (properties, changedProperties) =>
      renderButtonProperties(element, properties, changedProperties),
    methods: buttonEventMethods,
    validateProperties: validateButtonProperties,
    canContainGuiChildren: false,
  }) as ButtonElement<Properties & ButtonProperties>;

  initializeButtonElement(button, element);

  return button;
}

function initializeButtonElement<Properties extends GuiObjectProperties & ButtonProperties>(
  node: ButtonElement<Properties>,
  element: HTMLButtonElement,
): void {
  const listenerController = createRealmAbortController(element);
  const listenerOptions = { signal: listenerController.signal };
  let secondaryButtonIsDown = false;

  element.type = 'button';
  element.dataset.framekitButton = '';
  Object.assign(element.style, {
    appearance: 'none',
    border: '0',
    margin: '0',
    padding: '0',
    font: 'inherit',
    color: 'inherit',
    cursor: element.disabled ? 'not-allowed' : 'pointer',
  });
  installFrameKitStyles({ ownerDocument: element.ownerDocument });

  element.addEventListener(
    'click',
    (event) => {
      if (!element.disabled) {
        emitNodeEvent(node, guiEventKeys.click, event);
      }
    },
    listenerOptions,
  );

  element.addEventListener(
    'mousedown',
    (event) => {
      if (element.disabled) {
        return;
      }

      if (event.button === 0) {
        emitNodeEvent(node, guiEventKeys.primaryButtonDown, event);
      }

      if (event.button === 2) {
        secondaryButtonIsDown = true;
        emitNodeEvent(node, guiEventKeys.secondaryButtonDown, event);
      }
    },
    listenerOptions,
  );

  element.addEventListener(
    'mouseup',
    (event) => {
      if (element.disabled) {
        secondaryButtonIsDown = false;

        return;
      }

      if (event.button === 0) {
        emitNodeEvent(node, guiEventKeys.primaryButtonUp, event);
      }

      if (event.button === 2) {
        emitNodeEvent(node, guiEventKeys.secondaryButtonUp, event);

        if (secondaryButtonIsDown) {
          emitNodeEvent(node, guiEventKeys.secondaryClick, event);
        }

        secondaryButtonIsDown = false;
      }
    },
    listenerOptions,
  );

  element.addEventListener(
    'mouseleave',
    () => {
      secondaryButtonIsDown = false;
    },
    listenerOptions,
  );

  lifecycle.onDestroy(node, () => listenerController.abort());
}

/** Synchronizes properties shared by every FrameKit button. */
function renderButtonProperties(
  element: HTMLButtonElement,
  properties: Readonly<ButtonProperties>,
  changedProperties: ReadonlySet<PropertyKey>,
): void {
  if (
    !changedProperties.has('Disabled') &&
    !changedProperties.has('AutoButtonColor') &&
    !changedProperties.has('AccessibleLabel')
  ) {
    return;
  }

  element.disabled = properties.Disabled;
  element.style.cursor = properties.Disabled ? 'not-allowed' : 'pointer';
  element.toggleAttribute('data-framekit-auto-button-color', properties.AutoButtonColor);

  setOptionalAttribute(element, 'aria-label', properties.AccessibleLabel);
}

/** Validates properties shared by every FrameKit button. */
function validateButtonProperties(properties: Readonly<ButtonProperties>): void {
  assertBoolean(properties.Disabled, 'Disabled');
  assertBoolean(properties.AutoButtonColor, 'AutoButtonColor');
  assertString(properties.AccessibleLabel, 'AccessibleLabel');
}
