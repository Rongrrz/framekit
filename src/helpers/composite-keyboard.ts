import { getEventOrigin } from '#internal/dom/environment.js';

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
  const typedKeys: string[] = [];
  let lastTime = 0;

  return (items, current, event) => {
    const [character, ...remaining] = event.key.normalize();

    if (!character || remaining.length > 0) {
      return;
    }

    const now = performance.now();

    if (now - lastTime > 700) {
      typedKeys.length = 0;
    }

    const key = character.toLocaleLowerCase().normalize();
    typedKeys.push(key);
    lastTime = now;

    const repeating = typedKeys.every((typedKey) => typedKey === key);
    const query = repeating ? key : typedKeys.join('').normalize();
    const matches = (item: Item): boolean =>
      labelFor(item).trim().toLocaleLowerCase().normalize().startsWith(query);

    if (!repeating && current >= 0 && current < items.length && matches(items[current]!)) {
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
