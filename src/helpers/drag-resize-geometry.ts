import type { GuiObject } from '#elements/gui-object.js';
import type { GuiElement } from '#internal/runtime/node/gui-node.js';
import { udim2, type UDim2 } from '#values/udim.js';

import type { ResizeEdge } from './drag-resize.js';

type Rectangle = Readonly<{ left: number; top: number; width: number; height: number }>;
type ResizeSide = 'start' | 'end' | undefined;
type ResizeExtreme = 'Home' | 'End' | undefined;

export type DragGeometry = Readonly<{
  rectangle: Rectangle;
  position: GuiObject['Position'];
  size: GuiObject['Size'];
  sizeScaleX: number;
  sizeScaleY: number;
  targetScale: number;
}>;

type AxisResize = Readonly<{
  start: number;
  length: number;
  boundStart: number;
  boundEnd: number;
  minimumSize: number;
  maximumSize: number;
  pixelScale: number;
  delta: number;
  side: ResizeSide;
}>;

const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(value, Math.max(min, max)));

const shiftOffsets = (value: UDim2, x: number, y: number): UDim2 =>
  udim2(value.X.Scale, value.X.Offset + x, value.Y.Scale, value.Y.Offset + y);

function resizeAxis(
  axis: AxisResize,
  extreme: ResizeExtreme,
): Readonly<{ start: number; length: number }> {
  if (!axis.side) {
    return { start: axis.start, length: axis.length };
  }

  const movesStart = axis.side === 'start';
  const end = axis.start + axis.length;
  const available = Math.max(0, movesStart ? end - axis.boundStart : axis.boundEnd - axis.start);
  const maximum = Math.min(available, axis.maximumSize * axis.pixelScale);
  const minimum = Math.min(maximum, axis.minimumSize * axis.pixelScale);
  const preferred = axis.length + (movesStart ? -axis.delta : axis.delta);
  const length =
    extreme === 'Home' ? minimum : extreme === 'End' ? maximum : clamp(preferred, minimum, maximum);

  return { start: movesStart ? end - length : axis.start, length };
}

/** Converts browser geometry to FrameKit properties while retaining anchors and UDim scales. */
export const createDragGeometry = (
  target: GuiObject,
  window: Window,
  edge: ResizeEdge | 'Move',
  inset: number,
  bounds: GuiElement | undefined,
) => {
  const horizontalSide: ResizeSide = edge.includes('Left')
    ? 'start'
    : edge.includes('Right')
      ? 'end'
      : undefined;

  const verticalSide: ResizeSide = edge.includes('Top')
    ? 'start'
    : edge.includes('Bottom')
      ? 'end'
      : undefined;

  const read = (): DragGeometry | undefined => {
    // Layout and rotation own placement differently from the free-positioned geometry below.
    if (
      target.Rotation !== 0 ||
      target.Parent?.getChildren().some(
        (node) => node.isA('UIListLayout') || node.isA('UIGridLayout'),
      )
    ) {
      return undefined;
    }

    const rectangle = target.unsafeElement.getBoundingClientRect();

    if (!rectangle.width || !rectangle.height) {
      return undefined;
    }

    const style = window.getComputedStyle(target.unsafeElement);
    const scale = target.getChildren().find((child) => child.isA('UIScale'));

    return {
      rectangle,
      position: target.Position,
      size: target.Size,
      sizeScaleX: rectangle.width / (parseFloat(style.width) || rectangle.width),
      sizeScaleY: rectangle.height / (parseFloat(style.height) || rectangle.height),
      targetScale: scale?.Scale ?? 1,
    };
  };

  const change = (start: DragGeometry, dx: number, dy: number, extreme?: ResizeExtreme): void => {
    const boundary = bounds?.unsafeElement.getBoundingClientRect() ?? {
      left: 0,
      top: 0,
      width: window.innerWidth,
      height: window.innerHeight,
    };

    const left = boundary.left + inset;
    const top = boundary.top + inset;
    const right = boundary.left + boundary.width - inset;
    const bottom = boundary.top + boundary.height - inset;

    const { rectangle, sizeScaleX, sizeScaleY, targetScale } = start;
    // Position is expressed in the parent space. Size also passes through the target's scale.
    const positionScaleX = sizeScaleX / targetScale;
    const positionScaleY = sizeScaleY / targetScale;

    if (edge === 'Move') {
      const movedLeft = clamp(rectangle.left + dx, left, right - rectangle.width);
      const movedTop = clamp(rectangle.top + dy, top, bottom - rectangle.height);
      target.Position = shiftOffsets(
        start.position,
        (movedLeft - rectangle.left) / positionScaleX,
        (movedTop - rectangle.top) / positionScaleY,
      );

      return;
    }

    if (target.AutomaticSize !== 'None') {
      return;
    }

    const constraint = target.getChildren().find((node) => node.isA('UISizeConstraint'));
    const horizontal = resizeAxis(
      {
        start: rectangle.left,
        length: rectangle.width,
        boundStart: left,
        boundEnd: right,
        minimumSize: constraint?.MinSize.X ?? 0,
        maximumSize: constraint?.MaxSize.X ?? Number.MAX_SAFE_INTEGER,
        pixelScale: sizeScaleX,
        delta: dx,
        side: horizontalSide,
      },
      extreme,
    );

    const vertical = resizeAxis(
      {
        start: rectangle.top,
        length: rectangle.height,
        boundStart: top,
        boundEnd: bottom,
        minimumSize: constraint?.MinSize.Y ?? 0,
        maximumSize: constraint?.MaxSize.Y ?? Number.MAX_SAFE_INTEGER,
        pixelScale: sizeScaleY,
        delta: dy,
        side: verticalSide,
      },
      extreme,
    );

    const widthChange = (horizontal.length - rectangle.width) / sizeScaleX;
    const heightChange = (vertical.length - rectangle.height) / sizeScaleY;
    const anchor = target.AnchorPoint;
    // UIScale uses the center as its transform origin, so resizing also moves that origin.
    const centerCorrection = (targetScale - 1) / 2;

    target.setProperties({
      Position: shiftOffsets(
        start.position,
        (horizontal.start - rectangle.left) / positionScaleX +
          (anchor.X * targetScale + centerCorrection) * widthChange,
        (vertical.start - rectangle.top) / positionScaleY +
          (anchor.Y * targetScale + centerCorrection) * heightChange,
      ),
      Size: shiftOffsets(start.size, widthChange, heightChange),
    });
  };

  return { read, change };
};
