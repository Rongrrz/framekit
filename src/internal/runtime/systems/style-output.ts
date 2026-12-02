/** CSS declarations currently supported by FrameKit modifiers and layouts. */
export type StyleProperty =
  | `--${string}`
  | 'align-content'
  | 'align-items'
  | 'aspect-ratio'
  | 'background-color'
  | 'background-image'
  | 'border-radius'
  | 'box-shadow'
  | 'display'
  | 'filter'
  | 'flex-direction'
  | 'flex-grow'
  | 'flex-shrink'
  | 'flex-wrap'
  | 'gap'
  | 'grid-auto-columns'
  | 'grid-auto-flow'
  | 'grid-auto-rows'
  | 'grid-template-columns'
  | 'grid-template-rows'
  | 'height'
  | 'justify-content'
  | 'left'
  | 'max-height'
  | 'max-width'
  | 'min-height'
  | 'min-width'
  | 'order'
  | 'padding-bottom'
  | 'padding-left'
  | 'padding-right'
  | 'padding-top'
  | 'position'
  | 'scale'
  | 'top'
  | 'transform'
  | 'transform-origin'
  | 'width';

/** Typed CSS output returned by style and layout resolvers. */
export type Styles = Readonly<Partial<Record<StyleProperty, string>>>;

const separatorByProperty = new Map<StyleProperty, string>([
  ['background-image', ', '],
  ['box-shadow', ', '],
  ['filter', ' '],
  ['transform', ' '],
]);

/** Combines modifier output according to the CSS grammar of each composable property. */
export function composeStyles(sources: readonly Styles[]): Styles {
  const composed: Partial<Record<StyleProperty, string>> = {};

  for (const source of sources) {
    for (const property of Object.keys(source) as StyleProperty[]) {
      const value = source[property];

      if (value === undefined) {
        continue;
      }

      const previousValue = composed[property];
      const separator = separatorByProperty.get(property);
      composed[property] =
        previousValue && value && separator ? `${previousValue}${separator}${value}` : value;
    }
  }

  return composed;
}
