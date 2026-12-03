import { assertString } from '#internal/validation.js';

import { resolveOwnerDocument, type DomOptions } from './environment.js';

/** Installation options for FrameKit's shared pseudo-element and interaction styles. */
export type StyleOptions = DomOptions & Readonly<{ nonce?: string }>;

const stylesheetSelector = 'style[data-framekit-styles]';

/** Installs shared styles once. Supply a CSP nonce before creating nodes in a protected document. */
export function installFrameKitStyles(options: StyleOptions = {}): void {
  const ownerDocument = resolveOwnerDocument(options);

  if (options.nonce !== undefined) {
    assertString(options.nonce, 'Style nonce');
  }

  const existing = ownerDocument.querySelector<HTMLStyleElement>(stylesheetSelector);

  if (existing) {
    if (options.nonce !== undefined && existing.nonce !== options.nonce) {
      throw new Error('Install FrameKit styles with the required nonce before creating nodes.');
    }

    return;
  }

  appendSharedStyles(ownerDocument.head, options.nonce);
}

/** Makes shared rules available within a shadow tree, using the document's stylesheet nonce. */
export function installFrameKitShadowStyles(element: Element): void {
  const root = element.getRootNode();

  if (root.nodeType !== root.DOCUMENT_FRAGMENT_NODE || !('host' in root)) {
    return;
  }

  const shadow = root as ShadowRoot;

  if (!shadow.querySelector(stylesheetSelector)) {
    const source = element.ownerDocument.querySelector<HTMLStyleElement>(stylesheetSelector);
    appendSharedStyles(shadow, source?.nonce || undefined);
  }
}

function appendSharedStyles(parent: HTMLElement | ShadowRoot, nonce?: string): void {
  const style = parent.ownerDocument.createElement('style');
  style.dataset.framekitStyles = '';

  if (nonce !== undefined) {
    style.nonce = nonce;
  }

  style.textContent = sharedStyles;
  parent.append(style);
}

const sharedStyles = `
  [data-framekit]::selection,
  [data-framekit] ::selection {
    color: var(--framekit-selection-text, revert);
    background-color: var(--framekit-selection-background, revert);
    -webkit-text-fill-color: currentcolor;
  }

  [data-framekit]:focus-visible {
    outline: var(--framekit-focus-outline, revert);
    outline-offset: var(--framekit-focus-offset, revert);
  }

  [data-framekit][popover]:not(:popover-open),
  dialog[data-framekit]:not([open]) {
    display: none !important;
  }

  [data-framekit-button][data-framekit-auto-button-color] {
    transition: filter 140ms ease;
  }

  [data-framekit-button][data-framekit-auto-button-color]:not(:disabled):hover {
    filter: brightness(1.06);
  }

  [data-framekit-button][data-framekit-auto-button-color]:not(:disabled):active {
    filter: brightness(0.92);
  }

  @media (prefers-reduced-motion: reduce) {
    [data-framekit-button][data-framekit-auto-button-color] {
      transition-duration: 0.001ms;
    }
  }

  [data-framekit-text-control]::placeholder {
    color: var(--framekit-placeholder-color);
    opacity: 1;
  }

  [data-framekit-text-stroke-host]::before {
    content: var(--framekit-text-stroke-content, none) / "";
    position: absolute;
    inset: 0;
    display: flex;
    align-items: var(--framekit-text-stroke-align);
    justify-content: var(--framekit-text-stroke-justify);
    pointer-events: none;
    user-select: none;
    color: transparent;
    white-space: inherit;
    text-align: inherit;
    font: inherit;
    line-height: inherit;
    letter-spacing: inherit;
    padding: inherit;
    box-sizing: border-box;
    -webkit-text-fill-color: transparent;
    -webkit-text-stroke-color: var(--framekit-text-stroke-color, transparent);
    -webkit-text-stroke-width: var(--framekit-text-stroke-width, 0px);
    paint-order: stroke fill;
  }

  [data-framekit="ScrollingFrame"] {
    scrollbar-color: var(--framekit-scrollbar-color) transparent;
    scrollbar-gutter: stable;
  }

  [data-framekit-rich-text]::before {
    content: none;
  }

  [data-framekit="ScrollingFrame"]::-webkit-scrollbar {
    width: var(--framekit-scrollbar-thickness);
    height: var(--framekit-scrollbar-thickness);
  }

  [data-framekit="ScrollingFrame"]::-webkit-scrollbar-track,
  [data-framekit="ScrollingFrame"]::-webkit-scrollbar-corner {
    background: transparent;
  }

  [data-framekit="ScrollingFrame"]::-webkit-scrollbar-thumb {
    min-height: 48px;
    border: 3px solid transparent;
    border-radius: 999px;
    background: var(--framekit-scrollbar-color);
    background-clip: padding-box;
  }
`;
