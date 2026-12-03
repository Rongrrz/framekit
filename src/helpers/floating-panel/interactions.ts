import {
  createRealmAbortController,
  getEventOrigin,
  getTreeActiveElement,
} from '#internal/dom/environment.js';
import { withCleanupOnError } from '#internal/errors.js';

import type { FloatingPanelController } from './controller.js';
import type { FloatingPanelPortal } from './portal.js';
import type { PanelOptions } from './types.js';

const escapeControllers = new WeakMap<Document, Set<FloatingPanelController>>();

const focusableContent = 'button, input, select, textarea, a[href], [tabindex]';

/** Connects pointer, focus, keyboard, and outside-click input to a panel controller. */
export const connectFloatingPanelInteractions = (
  portal: FloatingPanelPortal,
  controller: FloatingPanelController,
  options: PanelOptions,
): (() => void) => {
  const { target, panel, document } = portal;
  const popover = options.kind === 'popover';
  const listeners = createRealmAbortController(target);
  const listenerOptions = { signal: listeners.signal };
  const controllers = escapeControllers.get(document) ?? new Set<FloatingPanelController>();

  const dispose = (): void => {
    controllers.delete(controller);
    listeners.abort();
  };

  return withCleanupOnError(
    () => {
      escapeControllers.set(document, controllers);
      controllers.add(controller);
      target.addEventListener('pointerenter', controller.targetPointerEnter, listenerOptions);
      target.addEventListener('pointerleave', controller.targetPointerLeave, listenerOptions);
      target.addEventListener('pointermove', controller.targetPointerMove, listenerOptions);
      target.addEventListener('focusin', controller.focusIn, listenerOptions);
      target.addEventListener(
        'focusout',
        (event) => controller.focusOut(event.relatedTarget),
        listenerOptions,
      );
      panel.addEventListener('pointerenter', controller.panelPointerEnter, listenerOptions);
      panel.addEventListener('pointerleave', controller.panelPointerLeave, listenerOptions);

      if (popover) {
        connectPopoverInteractions(portal, controller, listenerOptions);
      } else {
        target.addEventListener('pointerdown', controller.targetPointerDown, listenerOptions);
      }

      document.addEventListener(
        'keydown',
        (event) => {
          if (!popover) {
            // Tab originates on the previous control, before the tooltip trigger gains focus.
            controller.keyboardInput(event);
          }

          if (
            event.defaultPrevented ||
            event.key !== 'Escape' ||
            [...controllers].findLast((candidate) => candidate.shouldHandleEscape()) !== controller
          ) {
            return;
          }

          const restoreFocus = popover && panel.contains(getTreeActiveElement(panel));
          event.preventDefault();
          controller.dismiss();

          if (restoreFocus) {
            target.focus();
          }
        },
        listenerOptions,
      );

      return dispose;
    },
    dispose,
    'Floating panel listener setup and cleanup failed.',
  );
};

function connectPopoverInteractions(
  portal: FloatingPanelPortal,
  controller: FloatingPanelController,
  listenerOptions: AddEventListenerOptions,
): void {
  const { target, panel, document, window } = portal;
  const tabStops = (): HTMLElement[] =>
    [
      ...(panel.matches(focusableContent) ? [panel] : []),
      ...panel.querySelectorAll<HTMLElement>(focusableContent),
    ]
      .filter(
        (control) =>
          control.tabIndex >= 0 &&
          !control.matches(':disabled') &&
          !control.closest('[inert]') &&
          control.getClientRects().length > 0 &&
          !['hidden', 'collapse'].includes(window.getComputedStyle(control).visibility),
      )
      .sort((first, second) => tabOrder(first) - tabOrder(second));

  panel.addEventListener('focusin', controller.focusIn, listenerOptions);
  panel.addEventListener(
    'focusout',
    (event) => controller.focusOut(event.relatedTarget),
    listenerOptions,
  );
  target.addEventListener('click', controller.togglePinned, listenerOptions);
  target.addEventListener(
    'keydown',
    (event) => {
      if (!canNavigate(event) || getEventOrigin(event) !== target) {
        return;
      }

      if (event.key === 'ArrowDown') {
        event.preventDefault();
        controller.enterPanel();
        tabStops()[0]?.focus();
      } else if (event.key === 'Tab' && !event.shiftKey && controller.isVisible()) {
        const first = tabStops()[0];

        if (first) {
          event.preventDefault();
          controller.enterPanel();
          first.focus();
        }
      }
    },
    listenerOptions,
  );

  panel.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Tab' || !canNavigate(event)) {
        return;
      }

      const active = getTreeActiveElement(panel);
      const controls = tabStops();

      if (event.shiftKey && active === controls[0]) {
        event.preventDefault();
        target.focus();
      } else if (!event.shiftKey && active === controls.at(-1)) {
        // The browser continues Tab from the trigger's position in the page's focus order.
        target.focus();
      }
    },
    listenerOptions,
  );

  document.addEventListener(
    'pointerdown',
    (event) => {
      if (controller.isVisible() && !event.composedPath().some(controller.inside)) {
        controller.dismiss();
      }
    },
    { ...listenerOptions, capture: true },
  );
}

const tabOrder = (element: HTMLElement): number => element.tabIndex || Number.MAX_SAFE_INTEGER;

const canNavigate = (event: KeyboardEvent): boolean =>
  !event.defaultPrevented &&
  !event.isComposing &&
  !event.altKey &&
  !event.ctrlKey &&
  !event.metaKey;
