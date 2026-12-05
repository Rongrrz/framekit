type DisplayValue = Readonly<{ text: string; swatch?: string }>;

export type FormattedPropertyValue = DisplayValue & Readonly<{ title: string }>;

/** Prepares one property for display, search, and its full-text tooltip. */
export function formatPropertyValue(value: unknown): FormattedPropertyValue {
  const display = describeValue(value);
  const title = serializeValue(value) ?? display?.text ?? '[Unserializable value]';

  return display ? { ...display, title } : { text: title, title };
}

function serializeValue(value: unknown): string | undefined {
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return undefined;
  }
}

function describeValue(value: unknown): DisplayValue | undefined {
  if (value === undefined || value === '') {
    return { text: '—' };
  }

  if (typeof value === 'boolean') {
    return { text: value ? 'True' : 'False' };
  }

  if (typeof value === 'string') {
    return { text: value };
  }

  if (typeof value === 'number') {
    return { text: roundedText(value, 1000) };
  }

  if (typeof value !== 'object' || value === null) {
    return;
  }

  if ('R' in value && 'G' in value && 'B' in value) {
    const channels = [value.R, value.G, value.B];

    if (
      channels.every((channel) => typeof channel === 'number') &&
      channels.every((channel) => channel >= 0 && channel <= 255)
    ) {
      const hex = channels
        .map((channel) => Math.round(channel).toString(16).padStart(2, '0'))
        .join('');

      return { text: `#${hex.toUpperCase()}`, swatch: `#${hex}` };
    }
  }

  const dimension = describeAxis(value);

  if (dimension !== undefined) {
    return { text: dimension };
  }

  if ('X' in value && 'Y' in value) {
    const x = describeAxis(value.X);
    const y = describeAxis(value.Y);

    if (x !== undefined && y !== undefined) {
      return { text: `${x}  /  ${y}` };
    }
  }

  return undefined;
}

function describeAxis(value: unknown): string | undefined {
  if (typeof value === 'number') {
    return roundedText(value, 1000);
  }

  if (typeof value !== 'object' || value === null || !('Scale' in value) || !('Offset' in value)) {
    return;
  }

  const { Scale, Offset } = value;

  if (typeof Scale !== 'number' || typeof Offset !== 'number') {
    return;
  }

  if (Scale === 0) {
    return `${roundedText(Offset, 1000)}px`;
  }

  const percent = roundedText(Scale * 100, 100);
  const sign = Offset < 0 ? '−' : '+';
  const offset = roundedText(Math.abs(Offset), 1000);

  return `${percent}% ${sign} ${offset}px`;
}

function roundedText(value: number, multiplier: number): string {
  const scaled = value * multiplier;

  return String(Number.isFinite(scaled) ? Math.round(scaled) / multiplier : value);
}
