import { getTreeActiveElement } from '#internal/dom/environment.js';
import type { Unsubscribe } from '#state/signal.js';

import type { FloatingPanelController } from './controller.js';
import type { FloatingPanelPortal } from './portal.js';

type Panel = Readonly<{
  portal: FloatingPanelPortal;
  controller: FloatingPanelController;
  popover: boolean;
}>;

type DocumentKeyboard = Readonly<{
  panels: Set<Panel>;
  disconnect: Unsubscribe;
}>;

const keyboardByDocument = new WeakMap<Document, DocumentKeyboard>();

/** Shares keyboard modality and Escape routing across the document's panels. */
export function registerPanelKeyboard(
  portal: FloatingPanelPortal,
  controller: FloatingPanelController,
  popover: boolean,
): Unsubscribe {
  const { document } = portal;
  let keyboard = keyboardByDocument.get(document);

  if (!keyboard) {
    keyboard = connectDocumentKeyboard(document);
    keyboardByDocument.set(document, keyboard);
  }

  const { panels, disconnect } = keyboard;
  const entry = { portal, controller, popover };
  panels.add(entry);

  return () => {
    if (panels.delete(entry) && panels.size === 0) {
      keyboardByDocument.delete(document);
      disconnect();
    }
  };
}

function connectDocumentKeyboard(document: Document): DocumentKeyboard {
  const panels = new Set<Panel>();

  const keydown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      if (!event.defaultPrevented) {
        dismissTopPanel(event, panels);
      }

      return;
    }

    // A keyboard callback can add or dispose bindings during dispatch.
    const recipients = [...panels];

    for (const entry of recipients) {
      if (!entry.popover && panels.has(entry)) {
        // Tab originates on the previous control, before the tooltip trigger gains focus.
        entry.controller.keyboardInput();
      }
    }
  };

  document.addEventListener('keydown', keydown);

  return { panels, disconnect: () => document.removeEventListener('keydown', keydown) };
}

function dismissTopPanel(event: KeyboardEvent, panels: ReadonlySet<Panel>): void {
  let top: Panel | undefined;
  let priority = -1;

  for (const panel of panels) {
    const order = panel.controller.escapePriority();

    if (order !== undefined && order >= priority) {
      priority = order;
      top = panel;
    }
  }

  if (!top) {
    return;
  }

  const { target, panel, document } = top.portal;
  const previousFocus = getTreeActiveElement(panel);
  const restoreFocus = top.popover && panel.contains(previousFocus);
  event.preventDefault();
  top.controller.dismiss();

  const active = getTreeActiveElement(panel) ?? document.activeElement;

  if (
    restoreFocus &&
    target.isConnected &&
    (active === previousFocus || active === document.body)
  ) {
    target.focus();
  }
}
