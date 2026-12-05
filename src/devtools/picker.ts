import type { ScreenGui } from '#elements/screen-gui.js';
import { createRealmAbortController } from '#internal/dom/environment.js';
import { withCleanupOnError } from '#internal/errors.js';
import type { GuiElement } from '#internal/runtime/node/gui-node.js';
import type { Instance } from '#internal/runtime/node/instance.js';
import { findGuiNodeForTarget } from '#internal/runtime/node/registry.js';
import { udim2FromOffset } from '#values/udim.js';

import { isInHierarchy } from './model.js';
import { colors } from './view.js';
import type { InspectorWorkspace } from './workspace.js';

/** Owns native picking listeners and the highlight; cancellation reports whether picking was active. */
export const bindInspectorPicker = (
  root: Instance,
  gui: ScreenGui,
  workspace: Pick<InspectorWorkspace, 'pick' | 'footer' | 'highlight' | 'highlightLabel'>,
  select: (node: Instance) => void,
): (() => boolean) => {
  const { pick, footer, highlight, highlightLabel } = workspace;
  const document = gui.unsafeElement.ownerDocument;
  let listeners: AbortController | undefined;

  const releaseListeners = (): void => {
    const active = listeners;
    listeners = undefined;
    active?.abort();
  };

  const renderPickingState = (active: boolean): void => {
    pick.BackgroundColor3 = active ? colors.selected : colors.canvas;
    pick.unsafeElement.setAttribute('aria-pressed', String(active));

    if (!active) {
      highlight.Visible = false;
    }

    footer.Text = active
      ? 'Click an element in your app to inspect it · Esc cancels'
      : '● Live · Read only    Drag title · Resize edges';
  };

  const stopPicking = (): boolean => {
    if (!listeners) {
      return false;
    }

    releaseListeners();
    renderPickingState(false);

    return true;
  };

  const pickTarget = (event: Event): GuiElement | undefined => {
    const path = event.composedPath();

    if (path.includes(gui.unsafeElement)) {
      return;
    }

    for (const target of path) {
      const node = findGuiNodeForTarget(target);

      if (node && isInHierarchy(root, node)) {
        return node;
      }
    }
  };

  const movePicker = (event: PointerEvent): void => {
    const node = pickTarget(event);

    if (!node) {
      highlight.Visible = false;

      return;
    }

    const rect = node.unsafeElement.getBoundingClientRect();
    highlight.setProperties({
      Visible: true,
      Position: udim2FromOffset(rect.left, rect.top),
      Size: udim2FromOffset(rect.width, rect.height),
    });
    highlightLabel.Text = ` ${node.Name} · ${node.ClassName}`;
    highlightLabel.Position = udim2FromOffset(-2, rect.top < 28 ? 0 : -26);
  };

  const blockPickerPointer = (event: PointerEvent): void => {
    if (pickTarget(event)) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  const clickPicker = (event: MouseEvent): void => {
    const node = pickTarget(event);

    if (!node) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    stopPicking();
    select(node);
  };

  pick.unsafeElement.setAttribute('aria-pressed', 'false');
  pick.onClick(() => {
    if (stopPicking()) {
      return;
    }

    const active = createRealmAbortController(gui.unsafeElement);
    listeners = active;
    const options = { capture: true, signal: active.signal };

    withCleanupOnError(
      () => {
        document.addEventListener('pointerdown', blockPickerPointer, options);
        document.addEventListener('pointerup', blockPickerPointer, options);
        document.addEventListener('pointermove', movePicker, options);
        document.addEventListener('click', clickPicker, options);
        renderPickingState(true);
      },
      releaseListeners,
      'Inspector picking setup and cleanup failed.',
    );
  });
  gui.onDestroy(releaseListeners);

  return stopPicking;
};
