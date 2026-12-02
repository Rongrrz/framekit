import type { GuiObject } from '#elements/gui-object.js';
import { runCleanups, withCleanupOnError } from '#internal/errors.js';
import type { GuiElement } from '#internal/runtime/node/gui-node.js';
import type { Unsubscribe } from '#state/signal.js';

import { createFloatingPanelController } from './controller.js';
import { connectFloatingPanelInteractions } from './interactions.js';
import { createFloatingPanelPortal } from './portal.js';
import type { PanelOptions } from './types.js';
import { validatePanelOptions } from './validation.js';

/** Owns the complete binding lifetime while focused modules handle each panel responsibility. */
export const bindFloatingPanel = (
  target: GuiElement,
  content: GuiObject,
  options: PanelOptions,
): Unsubscribe => {
  validatePanelOptions(target, options);

  const portal = createFloatingPanelPortal(target, content, options);
  const stops: Unsubscribe[] = [];
  let disposed = false;

  const dispose = (): void => {
    if (disposed) {
      return;
    }

    disposed = true;
    runCleanups([...stops, portal.dispose], 'Multiple floating panel cleanups failed.');
  };

  return withCleanupOnError(
    () => {
      const controller = createFloatingPanelController(portal, options);
      stops.push(controller.dispose);
      stops.push(connectFloatingPanelInteractions(portal, controller, options));
      stops.push(target.onDestroy(dispose));
      stops.push(content.onDestroy(dispose));
      controller.start();

      return dispose;
    },
    dispose,
    'Floating panel binding and cleanup failed.',
  );
};
