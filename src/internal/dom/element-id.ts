const lastIdByPrefix = new Map<string, number>();

/** Finds IDs in the reference's DOM tree, including a detached subtree awaiting mount. */
function findScopedElementById(reference: HTMLElement, id: string): Element | null {
  const root = reference.getRootNode();

  if (root.nodeType === root.DOCUMENT_NODE || root.nodeType === root.DOCUMENT_FRAGMENT_NODE) {
    return (root as Document | DocumentFragment).getElementById(id);
  }

  const mounted = reference.ownerDocument.getElementById(id);

  if (mounted || root.nodeType !== root.ELEMENT_NODE) {
    return mounted;
  }

  const detached = root as Element;

  if (detached.id === id) {
    return detached;
  }

  for (const element of detached.querySelectorAll('[id]')) {
    if (element.id === id) {
      return element;
    }
  }

  return null;
}

/** Checks whether the current ID can refer to this element from the given DOM tree. */
export function canReferenceElementId(reference: HTMLElement, element: HTMLElement): boolean {
  const { id } = element;

  if (!id || /[\t\n\f\r ]/.test(id)) {
    return false;
  }

  const existing = findScopedElementById(reference, id);

  return existing === null || existing === element;
}

/** Allocates an ID without taking an existing name or a pending reservation. */
export function createScopedId(
  reference: HTMLElement,
  prefix: string,
  isReserved?: (id: string) => boolean,
): string {
  let sequence = lastIdByPrefix.get(prefix) ?? 0;
  let id: string;

  do {
    sequence += 1;
    id = `${prefix}-${sequence}`;
  } while (isReserved?.(id) || findScopedElementById(reference, id));

  lastIdByPrefix.set(prefix, sequence);

  return id;
}
