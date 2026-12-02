import type { GuiObjectProperties } from '#elements/gui-object.js';
import type { InstanceProperties } from '#internal/runtime/node/instance.js';
import {
  createStyleModifier,
  type ModifierTarget,
  type StyleModifier,
  type Styles,
} from '#internal/runtime/node/modifier.js';
import { mergeProperties } from '#internal/runtime/systems/properties.js';
import { assertAllowedValue, assertPositiveFinite } from '#internal/validation.js';
import { udimToCss } from '#values/udim.js';

/** How an aspect-ratio constraint uses its parent's available size. */
export type AspectType = 'FitWithinMaxSize' | 'ScaleWithParentSize';

/** Axis used to derive the constrained size. */
export type DominantAxis = 'Width' | 'Height';

/** Properties for maintaining a fixed width-to-height ratio. */
export type UIAspectRatioConstraintProperties = InstanceProperties & {
  /** Required width divided by height. */
  AspectRatio: number;
  /** How the constraint uses the parent's available size. */
  AspectType: AspectType;
  /** Axis used to derive the other dimension. */
  DominantAxis: DominantAxis;
};

/** An element-less aspect-ratio constraint. */
export type UIAspectRatioConstraint = StyleModifier<UIAspectRatioConstraintProperties>;

const aspectTypes: readonly AspectType[] = ['FitWithinMaxSize', 'ScaleWithParentSize'];

const dominantAxes: readonly DominantAxis[] = ['Width', 'Height'];

/** Creates a constraint that maintains its GUI parent's width-to-height ratio. */
export function createUIAspectRatioConstraint(
  initialProperties: Partial<UIAspectRatioConstraintProperties> = {},
): UIAspectRatioConstraint {
  return createStyleModifier(
    'UIAspectRatioConstraint',
    mergeProperties(
      {
        Name: 'UIAspectRatioConstraint',
        AspectRatio: 1,
        AspectType: 'FitWithinMaxSize',
        DominantAxis: 'Width',
      },
      initialProperties,
    ),
    resolveAspectRatio,
    validateAspectRatioProperties,
  );
}

function resolveAspectRatio(
  properties: Readonly<UIAspectRatioConstraintProperties>,
  target: ModifierTarget,
): Styles {
  const ratio = `${properties.AspectRatio} / 1`;
  let width = '100%';
  let height = '100%';

  if (properties.AspectType === 'FitWithinMaxSize') {
    if (!target.capabilities.guiObject) {
      return { 'aspect-ratio': ratio };
    }

    const { Size } = target.properties as Readonly<GuiObjectProperties>;
    width = udimToCss(Size.X);
    height = udimToCss(Size.Y);
  }

  return {
    'aspect-ratio': ratio,
    'max-width': width,
    'max-height': height,
    width: properties.DominantAxis === 'Width' ? width : 'auto',
    height: properties.DominantAxis === 'Height' ? height : 'auto',
  };
}

function validateAspectRatioProperties(
  properties: Readonly<UIAspectRatioConstraintProperties>,
): void {
  assertAllowedValue(properties.AspectType, aspectTypes, 'AspectType');
  assertAllowedValue(properties.DominantAxis, dominantAxes, 'DominantAxis');
  assertPositiveFinite(properties.AspectRatio, 'AspectRatio');
}
