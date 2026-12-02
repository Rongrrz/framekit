import type { GuiObjectProperties } from '#elements/gui-object.js';
import { textGradientFillProperty, textGradientImageProperty } from '#elements/text/gradient.js';
import type { TextStyleProperties } from '#elements/text/style.js';
import type { InstanceProperties } from '#internal/runtime/node/instance.js';
import {
  createStyleModifier,
  type ModifierTarget,
  type StyleModifier,
  type Styles,
} from '#internal/runtime/node/modifier.js';
import { mergeProperties } from '#internal/runtime/systems/properties.js';
import {
  assertAllowedValue,
  assertBoolean,
  assertFiniteNumber,
  assertUnitInterval,
} from '#internal/validation.js';
import { color3FromRGB, color3ToCss, type Color3 } from '#values/color3.js';
import {
  assertColorSequence,
  assertNumberSequence,
  colorSequence,
  numberSequence,
  type ColorSequence,
  type NumberSequence,
} from '#values/sequence.js';
import { assertVector2, vector2, type Vector2 } from '#values/vector2.js';

/** The visual surface painted by a UIGradient. */
export type GradientTarget = 'Background' | 'Text';

/** Properties for a gradient applied to a GUI parent's background or text. */
export type UIGradientProperties = InstanceProperties & {
  /** Whether the gradient currently affects its parent. */
  Enabled: boolean;
  /** Colors sampled from the beginning to the end of the gradient. */
  Color: ColorSequence;
  /** Roblox-style transparency sampled along the gradient. */
  Transparency: NumberSequence;
  /** Clockwise gradient direction in degrees. */
  Rotation: number;
  /** Normalized translation of the gradient. */
  Offset: Vector2;
  /** Whether the gradient paints the parent's background or rendered text. */
  ApplyTo: GradientTarget;
};

/** An element-less gradient modifier. */
export type UIGradient = StyleModifier<UIGradientProperties>;

/** Creates a gradient modifier for a GUI parent's background or text. */
export function createUIGradient(
  initialProperties: Partial<UIGradientProperties> = {},
): UIGradient {
  return createStyleModifier(
    'UIGradient',
    mergeProperties(
      {
        Name: 'UIGradient',
        Enabled: true,
        Color: colorSequence(color3FromRGB(255, 255, 255), color3FromRGB(255, 255, 255)),
        Transparency: numberSequence(0, 0),
        Rotation: 0,
        Offset: vector2(0, 0),
        ApplyTo: 'Background',
      },
      initialProperties,
    ),
    resolveGradientStyles,
    validateGradientProperties,
    validateGradientTarget,
  );
}

function resolveGradientStyles(
  properties: Readonly<UIGradientProperties>,
  target: ModifierTarget,
): Styles {
  if (!properties.Enabled) {
    return {};
  }

  const paint = readTargetPaint(target, properties.ApplyTo);
  const times = mergeSequenceTimes(properties.Color, properties.Transparency);
  const offset = gradientOffset(properties.Offset, properties.Rotation);
  const cssAngle = properties.Rotation + 90;

  const stops = times.map((time) => {
    const color = multiplyColors(paint.color, sampleColor(properties.Color, time));
    const gradientTransparency = sampleNumber(properties.Transparency, time);
    const transparency = combineTransparency(paint.transparency, gradientTransparency);

    return `${color3ToCss(color, transparency)} ${formatPercentage(time + offset)}`;
  });

  const image = `linear-gradient(${cssAngle}deg, ${stops.join(', ')})`;

  return properties.ApplyTo === 'Text'
    ? {
        [textGradientFillProperty]: 'transparent',
        [textGradientImageProperty]: image,
      }
    : {
        'background-color': 'transparent',
        'background-image': image,
      };
}

function validateGradientTarget(
  properties: Readonly<UIGradientProperties>,
  target: ModifierTarget,
): void {
  if (properties.ApplyTo === 'Text' && !target.capabilities.displayText) {
    throw new TypeError('A text UIGradient must be attached to a TextLabel or TextButton.');
  }
}

function validateGradientProperties(properties: Readonly<UIGradientProperties>): void {
  assertBoolean(properties.Enabled, 'Enabled');
  assertColorSequence(properties.Color);
  assertNumberSequence(properties.Transparency);

  for (const keypoint of properties.Transparency) {
    assertUnitInterval(keypoint.Value, 'Transparency');
  }

  assertFiniteNumber(properties.Rotation, 'Rotation');
  assertVector2(properties.Offset, 'Offset');
  assertAllowedValue(properties.ApplyTo, ['Background', 'Text'], 'ApplyTo');
}

function mergeSequenceTimes(
  colors: ColorSequence,
  transparencies: NumberSequence,
): readonly number[] {
  return [...new Set([...colors, ...transparencies].map((keypoint) => keypoint.Time))].sort(
    (first, second) => first - second,
  );
}

function sampleColor(sequence: ColorSequence, time: number): Color3 {
  const [start, end] = surroundingKeypoints(sequence, time);
  const alpha = interpolationAlpha(start.Time, end.Time, time);

  return color3FromRGB(
    interpolate(start.Value.R, end.Value.R, alpha),
    interpolate(start.Value.G, end.Value.G, alpha),
    interpolate(start.Value.B, end.Value.B, alpha),
  );
}

function sampleNumber(sequence: NumberSequence, time: number): number {
  const [start, end] = surroundingKeypoints(sequence, time);

  return interpolate(start.Value, end.Value, interpolationAlpha(start.Time, end.Time, time));
}

function surroundingKeypoints<Keypoint extends { Time: number }>(
  sequence: readonly Keypoint[],
  time: number,
): readonly [Keypoint, Keypoint] {
  if (time === 0) {
    return [sequence[0]!, sequence[0]!];
  }

  // Stops come from validated sequences, so each sample time is within 0 through 1.
  let left = 1;
  let right = sequence.length - 1;

  while (left < right) {
    const middle = Math.floor((left + right) / 2);

    if (sequence[middle]!.Time < time) {
      left = middle + 1;
    } else {
      right = middle;
    }
  }

  return [sequence[left - 1]!, sequence[left]!];
}

function interpolationAlpha(start: number, end: number, time: number): number {
  return start === end ? 0 : (time - start) / (end - start);
}

function interpolate(start: number, end: number, alpha: number): number {
  return start + (end - start) * alpha;
}

function gradientOffset(offset: Vector2, rotation: number): number {
  const radians = (rotation * Math.PI) / 180;

  return offset.X * Math.cos(radians) + offset.Y * Math.sin(radians);
}

function readTargetPaint(
  target: ModifierTarget,
  surface: GradientTarget,
): Readonly<{ color: Color3; transparency: number }> {
  if (surface === 'Text' && target.capabilities.displayText) {
    const properties = target.properties as Readonly<
      InstanceProperties & Pick<TextStyleProperties, 'TextColor3' | 'TextTransparency'>
    >;

    return { color: properties.TextColor3, transparency: properties.TextTransparency };
  }

  if (surface === 'Background' && target.capabilities.guiObject) {
    const properties = target.properties as Readonly<GuiObjectProperties>;

    return { color: properties.BackgroundColor3, transparency: properties.BackgroundTransparency };
  }

  return { color: color3FromRGB(255, 255, 255), transparency: 0 };
}

function multiplyColors(first: Color3, second: Color3): Color3 {
  return color3FromRGB(
    (first.R * second.R) / 255,
    (first.G * second.G) / 255,
    (first.B * second.B) / 255,
  );
}

function combineTransparency(first: number, second: number): number {
  return 1 - (1 - first) * (1 - second);
}

function formatPercentage(value: number): string {
  return `${Number((value * 100).toFixed(6))}%`;
}
