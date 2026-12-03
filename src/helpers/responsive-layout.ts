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

/** Applies a viewport or container layout now and whenever its active breakpoint changes. */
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
  assertNonNegativeFinite(options.breakpoint, 'Breakpoint');

  if (typeof options.mobile !== 'function') {
    throw new TypeError('Mobile layout must be a function.');
  }

  if (typeof options.desktop !== 'function') {
    throw new TypeError('Desktop layout must be a function.');
  }

  const ownerWindow = owner.unsafeElement.ownerDocument.defaultView;

  if (!ownerWindow) {
    throw new Error('Responsive layout requires a document with a window.');
  }

  const listenerController = createRealmAbortController(owner.unsafeElement);
  const { signal } = listenerController;
  let currentLayout: ViewportLayout | undefined;
  const applyLayout = serializeLatestUpdate((next: ViewportLayout) => {
    if (signal.aborted || owner.isDestroyed() || next === currentLayout) {
      return;
    }

    currentLayout = next;
    options[next]();
  }, 'Multiple viewport layouts failed to apply.');
  const updateLayout = (): void =>
    applyLayout(ownerWindow.innerWidth < options.breakpoint ? 'mobile' : 'desktop');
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

  const breakpoints = options.breakpoints;
  validateBreakpoints(breakpoints);

  let currentBreakpoint: ResponsiveLayoutBreakpoint | undefined;

  return observeSize(
    owner,
    (size) => {
      const next = breakpoints.find(
        ({ maxWidth }) => maxWidth === undefined || size.X <= maxWidth,
      )!;

      if (next === currentBreakpoint) {
        return;
      }

      const previousBreakpoint = currentBreakpoint;
      currentBreakpoint = next;
      next.apply({
        width: size.X,
        height: size.Y,
        breakpoint: next,
        previousBreakpoint,
      });
    },
    observed,
  );
}

function validateBreakpoints(
  breakpoints: readonly [ResponsiveLayoutBreakpoint, ...ResponsiveLayoutBreakpoint[]],
): void {
  if (!Array.isArray(breakpoints) || breakpoints.length === 0) {
    throw new TypeError('Responsive layout breakpoints must be a non-empty array.');
  }

  for (const breakpoint of breakpoints) {
    if (
      typeof breakpoint !== 'object' ||
      breakpoint === null ||
      typeof breakpoint.apply !== 'function'
    ) {
      throw new TypeError('Each responsive layout breakpoint must provide an apply function.');
    }
  }

  const boundedBreakpoints = breakpoints.slice(0, -1);

  for (const breakpoint of boundedBreakpoints) {
    if (breakpoint.maxWidth === undefined) {
      throw new TypeError('Only the final responsive layout breakpoint may omit maxWidth.');
    }

    assertNonNegativeFinite(breakpoint.maxWidth, 'Responsive layout maxWidth');
  }

  if (breakpoints.at(-1)?.maxWidth !== undefined) {
    throw new TypeError('The final responsive layout breakpoint must omit maxWidth.');
  }

  const widths = boundedBreakpoints.map(({ maxWidth }) => maxWidth!);

  if (widths.some((width, index) => index > 0 && width <= widths[index - 1]!)) {
    throw new TypeError('Responsive layout maxWidth values must be strictly increasing.');
  }
}
