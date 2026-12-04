import { color3FromHex, color3ToCss, type Color3 } from '#values/color3.js';

type ColoredSpan = Readonly<{ element: HTMLElement; color: Color3; opacity: number }>;

/** The rendered content owns only safe inline formatting, never caller-supplied HTML. */
export type RichTextContent = Readonly<{
  element: HTMLElement;
  colors: readonly ColoredSpan[];
}>;

const entities: ReadonlyMap<string, string> = new Map([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
]);

const entityPattern = /&(?:[a-z]+|#\d+|#x[\da-f]+);/gi;

// Consume unfinished markup through the end so each '<' does not scan the same suffix again.
const richTextToken = new RegExp(`<[^>]*(?:>|$)|${entityPattern.source}`, entityPattern.flags);

/** Supports b, i, u, s, br, and six/eight-digit font colors; unknown markup stays literal. */
export function createRichTextContent(document: Document, source: string): RichTextContent {
  const root = document.createElement('span');
  root.style.minWidth = '0';
  root.style.setProperty(
    '-webkit-text-stroke-color',
    'var(--framekit-text-stroke-color, transparent)',
  );
  root.style.setProperty('-webkit-text-stroke-width', 'var(--framekit-text-stroke-width, 0px)');
  root.style.setProperty('paint-order', 'stroke fill');

  const stack = [{ tag: '', element: root }];
  const colors: ColoredSpan[] = [];
  const pendingText: string[] = [];
  let offset = 0;

  function flushText(parent: HTMLElement): void {
    if (pendingText.length > 0) {
      parent.append(pendingText.join(''));
      pendingText.length = 0;
    }
  }

  for (const match of source.matchAll(richTextToken)) {
    const token = match[0];

    if (offset < match.index) {
      pendingText.push(source.slice(offset, match.index));
    }

    offset = match.index + token.length;

    if (token[0] === '&') {
      pendingText.push(decodeEntity(token));
      continue;
    }

    if (!token.endsWith('>')) {
      pendingText.push(token.replace(entityPattern, decodeEntity));
      break;
    }

    const parent = stack.at(-1)!;
    const opening = /^<(b|i|u|s)>$/i.exec(token);
    const closing = /^<\/(b|i|u|s|font)>$/i.exec(token);
    const font = /^<font\s+color\s*=\s*(["'])(#[\da-f]{6}(?:[\da-f]{2})?)\1\s*>$/i.exec(token);

    if (opening || font) {
      const tag = opening?.[1]!.toLowerCase() ?? 'font';
      const element = document.createElement(tag === 'font' ? 'span' : tag);

      if (font) {
        const color = font[2]!;
        colors.push({
          element,
          color: color3FromHex(color.slice(0, 7)),
          opacity: color.length === 9 ? Number.parseInt(color.slice(7), 16) / 255 : 1,
        });
      }

      flushText(parent.element);
      parent.element.append(element);
      stack.push({ tag, element });
    } else if (closing && closing[1]!.toLowerCase() === parent.tag) {
      flushText(parent.element);
      stack.pop();
    } else {
      pendingText.push(/^<br\s*\/?>$/i.test(token) ? '\n' : token);
    }
  }

  if (offset < source.length) {
    pendingText.push(source.slice(offset));
  }

  flushText(stack.at(-1)!.element);

  return { element: root, colors };
}

/** Applies text transparency equally to inherited text and explicitly colored spans. */
export function updateRichTextColors(content: RichTextContent, transparency: number): void {
  for (const { element, color, opacity } of content.colors) {
    element.style.color = color3ToCss(color, 1 - (1 - transparency) * opacity);
    element.style.setProperty(
      '-webkit-text-fill-color',
      'var(--framekit-text-gradient-fill, currentcolor)',
    );
  }
}

function decodeEntity(entity: string): string {
  if (entity.startsWith('&#')) {
    const hexadecimal = entity[2]?.toLowerCase() === 'x';
    const value = Number.parseInt(entity.slice(hexadecimal ? 3 : 2, -1), hexadecimal ? 16 : 10);

    return value > 0 && value <= 0x10ffff && (value < 0xd800 || value > 0xdfff)
      ? String.fromCodePoint(value)
      : '\uFFFD';
  }

  return entities.get(entity.slice(1, -1)) ?? entity;
}
