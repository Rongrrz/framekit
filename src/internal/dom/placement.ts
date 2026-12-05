import { getTreeActiveElement } from './environment.js';

// Null appends. Undefined means a callback superseded the requested move.
type InsertionPoint = () => Element | null | undefined;

type FocusedElement = Element & Pick<HTMLElement, 'blur' | 'focus'>;

function getFocusedWithin(element: HTMLElement): FocusedElement | undefined {
  const focused = getTreeActiveElement(element);

  if (focused && element.contains(focused) && 'blur' in focused && 'focus' in focused) {
    if (typeof focused.blur === 'function' && typeof focused.focus === 'function') {
      return focused as FocusedElement;
    }
  }
}

/** Detaches an element if focus callbacks leave the requested removal current. */
export const removeElement = (element: HTMLElement, isCurrent: () => boolean): void => {
  if (!isCurrent()) {
    return;
  }

  getFocusedWithin(element)?.blur();

  if (isCurrent()) {
    element.remove();
  }
};

/** Moves an existing element without losing focus or native text selection. */
export const placeElement = (
  parent: HTMLElement | ShadowRoot,
  element: HTMLElement,
  insertionPoint: InsertionPoint,
): void => {
  const before = insertionPoint();

  if (before === undefined) {
    return;
  }

  if (element.parentNode === parent && element.nextElementSibling === before) {
    return;
  }

  // Native state-preserving moves also retain embedded browsing and animation state.
  if (
    typeof parent.moveBefore === 'function' &&
    element.parentNode &&
    parent.getRootNode({ composed: true }) === element.getRootNode({ composed: true })
  ) {
    parent.moveBefore(element, before);

    return;
  }

  const focused = getFocusedWithin(element);

  if (!focused) {
    parent.insertBefore(element, before);

    return;
  }

  const textControl =
    focused.tagName === 'INPUT' || focused.tagName === 'TEXTAREA'
      ? (focused as HTMLInputElement | HTMLTextAreaElement)
      : undefined;

  const selection =
    textControl && textControl.selectionStart !== null
      ? {
          start: textControl.selectionStart,
          end: textControl.selectionEnd!,
          direction: textControl.selectionDirection!,
        }
      : undefined;

  // Finish native blur callbacks before entering the browser's removal algorithm.
  focused.blur();

  try {
    const next = insertionPoint();

    if (
      next !== undefined &&
      (element.parentNode !== parent || element.nextElementSibling !== next)
    ) {
      parent.insertBefore(element, next);
    }
  } finally {
    const document = focused.ownerDocument;
    const focusedAfterMove = getTreeActiveElement(focused) ?? document.activeElement;

    if (focused.isConnected && (!focusedAfterMove || focusedAfterMove === document.body)) {
      if (textControl && selection && textControl.selectionStart !== null) {
        textControl.setSelectionRange(selection.start, selection.end, selection.direction);
      }

      focused.focus({ preventScroll: true });
    }
  }
};

/** Reconciles the DOM to an ordered sequence, moving only misplaced elements. */
export const placeElements = (
  parent: HTMLElement,
  elements: readonly HTMLElement[],
  isCurrent: () => boolean,
): void => {
  let before: HTMLElement | null = null;

  for (let index = elements.length - 1; index >= 0; index -= 1) {
    if (!isCurrent()) {
      return;
    }

    const element = elements[index]!;
    placeElement(parent, element, () => (isCurrent() ? before : undefined));
    before = element;
  }
};
