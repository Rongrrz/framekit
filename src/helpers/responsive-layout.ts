import { createRealmAbortController } from '#internal/dom/environment.js';
import { withCleanupOnError } from '#internal/errors.js';
import type { GuiElement } from '#internal/runtime/node/gui-node.js';
import { assertNonNegativeFinite } from '#internal/validation.js';
import type { Unsubscribe } from '#state/signal.js';

import { serializeLatestUpdate } from './latest-update.js';
import { observeSize } from './observe-size.js';

/** Size and breakpoint details supplied when a container layout becomes active. */
export type ResponsiveLayoutContext = Readonly<{
  width: number;
  height: number;
  breakpoint: ResponsiveLayoutBreakpoint;
  previousBreakpoint: ResponsiveLayoutBreakpoint | undefined;
}>;

/** One ordered container-width range and the layout it activates. */
export type ResponsiveLayoutBreakpoint = Readonly<{
  /** Inclusive upper width. Omit only from the final fallback entry. */
  maxWidth?: number;
  apply: (context: ResponsiveLayoutContext) => void;
}>;

/** Existing viewport-based responsive layout configuration. */
export type ViewportResponsiveLayoutOptions = Readonly<{
  breakpoint: number;
  mobile: () => void;
  desktop: () => void;
}>;

/** Container-based layout. Initial application is synchronous; resize changes run next frame. */
export type ContainerResponsiveLayoutOptions = Readonly<{
  observe: GuiElement;
  breakpoints: readonly [ResponsiveLayoutBreakpoint, ...ResponsiveLayoutBreakpoint[]];
}>;

export type ResponsiveLayoutOptions =
  | ViewportResponsiveLayoutOptions
  | ContainerResponsiveLayoutOptions;

type ViewportLayout = 'mobile' | 'desktop';

type BoundBreakpoint = Readonly<{
  breakpoint: ResponsiveLayoutBreakpoint;
  maxWidth: number;
  apply: ResponsiveLayoutBreakpoint['apply'];
}>;

/** Captures the configured layouts and applies them as their breakpoints become active. */
export function bindResponsiveLayout(
  owner: GuiElement,
  options: ResponsiveLayoutOptions,
): Unsubscribe {
  if (owner.isDestroyed()) {
    throw new Error('Responsive layout owner has been destroyed.');
  }

  return 'breakpoints' in options
    ? bindContainerLayout(owner, options)
    : bindViewportLayout(owner, options);
}

function bindViewportLayout(
  owner: GuiElement,
  options: ViewportResponsiveLayoutOptions,
): Unsubscribe {
  const { breakpoint, mobile, desktop } = options;
  assertNonNegativeFinite(breakpoint, 'Breakpoint');

  if (typeof mobile !== 'function') {
    throw new TypeError('Mobile layout must be a function.');
  }

  if (typeof desktop !== 'function') {
    throw new TypeError('Desktop layout must be a function.');
  }

  const ownerWindow = owner.unsafeElement.ownerDocument.defaultView;

  if (!ownerWindow) {
    throw new Error('Responsive layout requires a document with a window.');
  }

  const listenerController = createRealmAbortController(owner.unsafeElement);
  const { signal } = listenerController;
  const layouts = { mobile, desktop };
  let currentLayout: ViewportLayout | undefined;

  const applyLayout = serializeLatestUpdate((next: ViewportLayout) => {
    if (signal.aborted || owner.isDestroyed() || next === currentLayout) {
      return;
    }

    currentLayout = next;
    Reflect.apply(layouts[next], options, []);
  }, 'Multiple viewport layouts failed to apply.');
  const updateLayout = (): void =>
    applyLayout(ownerWindow.innerWidth < breakpoint ? 'mobile' : 'desktop');
  const unregisterDestroy = owner.onDestroy(dispose);

  function dispose(): void {
    listenerController.abort();
    unregisterDestroy();
  }

  return withCleanupOnError(
    () => {
      ownerWindow.addEventListener('resize', updateLayout, { signal });
      updateLayout();

      return dispose;
    },
    dispose,
    'Responsive layout setup and cleanup failed.',
  );
}

function bindContainerLayout(
  owner: GuiElement,
  options: ContainerResponsiveLayoutOptions,
): Unsubscribe {
  const observed = options.observe;

  if (observed.isDestroyed()) {
    throw new Error('Responsive layout container has been destroyed.');
  }

  if (owner.unsafeElement.ownerDocument !== observed.unsafeElement.ownerDocument) {
    throw new TypeError('Responsive layout owner and container must belong to the same document.');
  }

  const breakpoints = prepareBreakpoints(options.breakpoints);
  let currentBreakpoint: ResponsiveLayoutBreakpoint | undefined;

  return observeSize(
    owner,
    (size) => {
      const next = breakpoints.find(({ maxWidth }) => size.X <= maxWidth)!;

      if (next.breakpoint === currentBreakpoint) {
        return;
      }

      const previousBreakpoint = currentBreakpoint;
      currentBreakpoint = next.breakpoint;

      Reflect.apply(next.apply, next.breakpoint, [
        { width: size.X, height: size.Y, breakpoint: next.breakpoint, previousBreakpoint },
      ]);
    },
    observed,
  );
}

function prepareBreakpoints(
  breakpoints: readonly [ResponsiveLayoutBreakpoint, ...ResponsiveLayoutBreakpoint[]],
): readonly BoundBreakpoint[] {
  if (!Array.isArray(breakpoints) || breakpoints.length === 0) {
    throw new TypeError('Responsive layout breakpoints must be a non-empty array.');
  }

  const entries = [...breakpoints];
  const lastIndex = entries.length - 1;
  let previousMaxWidth = -1;

  return entries.map((breakpoint, index) => {
    if (typeof breakpoint !== 'object' || breakpoint === null) {
      throw new TypeError('Each responsive layout breakpoint must provide an apply function.');
    }

    const { maxWidth, apply } = breakpoint;

    if (typeof apply !== 'function') {
      throw new TypeError('Each responsive layout breakpoint must provide an apply function.');
    }

    if (maxWidth === undefined) {
      if (index !== lastIndex) {
        throw new TypeError('Only the final responsive layout breakpoint may omit maxWidth.');
      }

      return { breakpoint, maxWidth: Infinity, apply };
    }

    if (index === lastIndex) {
      throw new TypeError('The final responsive layout breakpoint must omit maxWidth.');
    }

    assertNonNegativeFinite(maxWidth, 'Responsive layout maxWidth');

    if (maxWidth <= previousMaxWidth) {
      throw new TypeError('Responsive layout maxWidth values must be strictly increasing.');
    }

    previousMaxWidth = maxWidth;

    return { breakpoint, maxWidth, apply };
  });
}
