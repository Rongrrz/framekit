/** Reads the first event-path target available to the current listener. */
export const getEventOrigin = (event: Event): EventTarget | null =>
  event.composedPath()[0] ?? event.target;

/** Native text editing keeps its keyboard behavior inside composite controls. */
export const isTextEntry = (target: EventTarget | null): boolean => {
  const element = target as HTMLElement | null;

  return Boolean(
    element &&
    (['INPUT', 'TEXTAREA', 'SELECT'].includes(element.tagName) || element.isContentEditable),
  );
};

/** Lets composed controls share the rules for claiming a navigation keystroke. */
export const canHandleCompositeKey = (event: KeyboardEvent): boolean =>
  !event.defaultPrevented &&
  !event.isComposing &&
  !event.altKey &&
  !event.ctrlKey &&
  !event.metaKey &&
  !isTextEntry(getEventOrigin(event));

/** Buffered typeahead with repeated-letter cycling and no timer resources. */
export const createTypeahead = <Item>(
  labelFor: (item: Item) => string,
): ((items: readonly Item[], current: number, event: KeyboardEvent) => number | undefined) => {
  let prefix = '';
  let lastTime = 0;

  return (items, current, event) => {
    if (event.key.length !== 1) {
      return undefined;
    }

    const now = performance.now();
    prefix = (now - lastTime > 700 ? '' : prefix) + event.key.toLocaleLowerCase();
    lastTime = now;

    const query = [...prefix].every((letter) => letter === prefix[0]) ? prefix[0]! : prefix;
    const matches = (item: Item): boolean =>
      labelFor(item).trim().toLocaleLowerCase().startsWith(query);

    if (query.length > 1 && current >= 0 && current < items.length && matches(items[current]!)) {
      return current;
    }

    for (let offset = 1; offset <= items.length; offset += 1) {
      const index = (current + offset) % items.length;

      if (matches(items[index]!)) {
        return index;
      }
    }

    return undefined;
  };
};
