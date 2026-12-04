/** Selects the browser document that owns newly created DOM. */
export type DomOptions = Readonly<{ ownerDocument?: Document }>;

export function resolveOwnerDocument(options: DomOptions): Document {
  const ownerDocument = options.ownerDocument ?? globalThis.document;

  if (!ownerDocument) {
    throw new Error('Creating a GUI node requires an ownerDocument.');
  }

  return ownerDocument;
}

/** Creates DOM helpers in the same realm as their element when possible. */
export function createRealmAbortController(element: Element): AbortController {
  const AbortControllerConstructor = element.ownerDocument.defaultView?.AbortController;

  return AbortControllerConstructor ? new AbortControllerConstructor() : new AbortController();
}

/** Reads focus in an element's document or shadow root. */
export function getTreeActiveElement(element: Element): Element | null {
  const root = element.getRootNode();

  return 'activeElement' in root ? (root as Document | ShadowRoot).activeElement : null;
}

/** Finds the containing shadow root even when its host uses closed mode. */
export function getContainingShadowRoot(node: Node): ShadowRoot | undefined {
  const root = node.getRootNode();

  if (root.nodeType === root.DOCUMENT_FRAGMENT_NODE && 'host' in root) {
    return root as ShadowRoot;
  }
}

/** Reads the first event-path target available to the current listener. */
export function getEventOrigin(event: Event): EventTarget | null {
  return event.composedPath()[0] ?? event.target;
}
