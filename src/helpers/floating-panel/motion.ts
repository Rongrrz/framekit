import { createRealmAbortController } from '#internal/dom/environment.js';
import { setStyle } from '#internal/dom/styles.js';

import type { FloatingPanelPortal } from './portal.js';
import { springPanel } from './transition.js';
import type { PanelOptions } from './types.js';

type PanelMotion = Readonly<{
  showing: boolean | undefined;
  prepare(): void;
  run(showing: boolean): void;
  cancel(): void;
}>;

/** Owns transition cancellation, hook failures, and retained spring velocity. */
export const createPanelMotion = (
  portal: FloatingPanelPortal,
  options: PanelOptions,
  onHidden: () => void,
): PanelMotion => {
  const { target, content, window, layerElement } = portal;
  let active: Readonly<{ controller: AbortController; showing: boolean }> | undefined;
  const springMotion = { value: 0, velocity: 0 };

  const cancel = (): void => {
    const previous = active;
    active = undefined;
    previous?.controller.abort();
  };

  const run = (showing: boolean): void => {
    if (active?.showing === showing) {
      return;
    }

    const previous = active;
    const current = { controller: createRealmAbortController(target), showing };
    const { signal } = current.controller;
    active = current;

    // An abort listener can synchronously request another transition or dispose the panel.
    previous?.controller.abort();

    if (active !== current) {
      return;
    }

    const hook = showing ? options.onShow : options.onHide;

    const finish = (): void => {
      if (active !== current || showing) {
        return;
      }

      active = undefined;

      // Commit the hidden state before abort listeners can reopen the panel.
      try {
        onHidden();
      } finally {
        current.controller.abort();
      }
    };

    const fail = (error: unknown): void => {
      if (active !== current) {
        return;
      }

      finish();
      window.console.error('Floating panel animation hook failed.', error);
    };

    try {
      if (hook) {
        springMotion.velocity = 0;
        setStyle(layerElement, 'opacity', '1');
      }

      const result = hook
        ? hook({ content, signal })
        : springPanel(layerElement, showing, signal, window, springMotion);

      if (!result) {
        finish();
      } else {
        void result.then(finish, fail);
      }
    } catch (error) {
      fail(error);
    }
  };

  return Object.freeze({
    get showing() {
      return active?.showing;
    },

    cancel,
    run,

    prepare: (): void => {
      springMotion.velocity = 0;
      setStyle(layerElement, 'opacity', options.onShow ? '1' : '0');
    },
  });
};
