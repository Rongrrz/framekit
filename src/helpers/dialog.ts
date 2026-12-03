import { getTreeActiveElement } from '#internal/dom/environment.js';
import { installFrameKitShadowStyles, installFrameKitStyles } from '#internal/dom/stylesheet.js';
import { runCleanups } from '#internal/errors.js';
import type { GuiElement } from '#internal/runtime/node/gui-node.js';

/** Native modal lifetime and optional initial focus; label the dialog with aria-label or aria-labelledby. */
export type DialogOptions = Readonly<{ initialFocus?: GuiElement }>;

/** A native modal controller. Closing restores the connected element that opened it. */
export type DialogController = Readonly<{
  open(opener?: GuiElement): void;
  close(): void;
  dispose(): void;
}>;

type DialogFocus = Readonly<{
  opener: Element | null;
  previousFocus: Element | null;
}>;

function readActiveElement(reference: Element): Element | null {
  let active = getTreeActiveElement(reference) ?? reference.ownerDocument.activeElement;

  while (active?.shadowRoot?.activeElement) {
    active = active.shadowRoot.activeElement;
  }

  return active;
}

/** Uses a native dialog for top-layer rendering, background inertness, and nested modal focus. */
export const bindDialog = (node: GuiElement, options: DialogOptions = {}): DialogController => {
  const element = node.unsafeElement;

  if (node.isDestroyed() || element.tagName !== 'DIALOG') {
    throw new TypeError('bindDialog requires a frame created with TagName: dialog.');
  }

  const dialog = element as HTMLDialogElement;
  const document = element.ownerDocument;
  installFrameKitStyles({ ownerDocument: document });
  installFrameKitShadowStyles(dialog);

  let focus: DialogFocus | undefined;
  let disposed = false;

  const finishClose = (closing: DialogFocus | undefined): void => {
    if (!closing || focus !== closing || dialog.open) {
      return;
    }

    focus = undefined;
    const { opener, previousFocus } = closing;
    const active = readActiveElement(opener ?? dialog);

    // Caller focus changes can run during native focus restoration or before the close event.
    if (active !== previousFocus && active !== document.body && !dialog.matches(':focus-within')) {
      return;
    }

    if (opener?.isConnected && 'focus' in opener && typeof opener.focus === 'function') {
      opener.focus({ preventScroll: true });
    }
  };

  const close = (): void => {
    const closing = focus;

    if (dialog.open) {
      dialog.close();
    }

    finishClose(closing);
  };

  const stops = [
    node.on('close', () => finishClose(focus)),
    // Escape belongs to the native topmost dialog, not document-level popover handlers.
    node.on('keydown', (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
      }
    }),
  ];

  const dispose = (): void => {
    if (disposed) {
      return;
    }

    disposed = true;
    runCleanups([unregisterDestroy, ...stops, close], 'Multiple dialog cleanups failed.');
  };

  const unregisterDestroy = node.onDestroy(dispose);

  return Object.freeze({
    open: (trigger?: GuiElement): void => {
      if (disposed || node.isDestroyed()) {
        throw new Error('Dialog binding has been disposed.');
      }

      if (dialog.open) {
        return;
      }

      const initialFocus = options.initialFocus;

      if (
        initialFocus &&
        (initialFocus.isDestroyed() || !dialog.contains(initialFocus.unsafeElement))
      ) {
        throw new TypeError('Initial focus must be a live descendant of the dialog.');
      }

      if (trigger && (trigger.isDestroyed() || trigger.unsafeElement.ownerDocument !== document)) {
        throw new TypeError('The dialog opener must be live and belong to the same document.');
      }

      installFrameKitShadowStyles(dialog);

      const previousFocus = readActiveElement(trigger?.unsafeElement ?? dialog);
      const opening = { opener: trigger?.unsafeElement ?? previousFocus, previousFocus };
      focus = opening;

      try {
        dialog.showModal();
      } catch (error) {
        if (focus === opening) {
          focus = undefined;
        }

        throw error;
      }

      if (focus !== opening) {
        return;
      }

      if (!dialog.open) {
        focus = undefined;
        return;
      }

      // Native focus events can run caller code before showModal returns.
      if (
        initialFocus &&
        !initialFocus.isDestroyed() &&
        dialog.contains(initialFocus.unsafeElement)
      ) {
        initialFocus.focus();
      }
    },

    close: () => {
      if (!disposed) {
        close();
      }
    },
    dispose,
  });
};
