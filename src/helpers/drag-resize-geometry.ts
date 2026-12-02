import type { GuiObject } from '#elements/gui-object.js';
import type { GuiElement } from '#internal/runtime/node/gui-node.js';
import { udim2 } from '#values/udim.js';

import type { ResizeEdge } from './drag-resize.js';

type Rectangle = Readonly<{ left: number; top: number; width: number; height: number }>;
type ResizeSide = 'start' | 'end' | undefined;
type ResizeExtreme = 'Home' | 'End' | undefined;

export type DragGeometry = Readonly<{
  rectangle: Rectangle;
  position: GuiObject['Position'];
  size: GuiObject['Size'];
  scaleX: number;
  scaleY: number;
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

    return {
      rectangle,
      position: target.Position,
      size: target.Size,
      scaleX: rectangle.width / (parseFloat(style.width) || rectangle.width),
      scaleY: rectangle.height / (parseFloat(style.height) || rectangle.height),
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
    const original = start.rectangle;
    let rectangle: Rectangle;

    if (edge === 'Move') {
      rectangle = {
        left: clamp(original.left + dx, left, right - original.width),
        top: clamp(original.top + dy, top, bottom - original.height),
        width: original.width,
        height: original.height,
      };
    } else {
      if (target.AutomaticSize !== 'None') {
        return;
      }

      const constraint = target.getChildren().find((node) => node.isA('UISizeConstraint'));
      const horizontal = resizeAxis(
        {
          start: original.left,
          length: original.width,
          boundStart: left,
          boundEnd: right,
          minimumSize: constraint?.MinSize.X ?? 0,
          maximumSize: constraint?.MaxSize.X ?? Number.MAX_SAFE_INTEGER,
          pixelScale: start.scaleX,
          delta: dx,
          side: horizontalSide,
        },
        extreme,
      );

      const vertical = resizeAxis(
        {
          start: original.top,
          length: original.height,
          boundStart: top,
          boundEnd: bottom,
          minimumSize: constraint?.MinSize.Y ?? 0,
          maximumSize: constraint?.MaxSize.Y ?? Number.MAX_SAFE_INTEGER,
          pixelScale: start.scaleY,
          delta: dy,
          side: verticalSide,
        },
        extreme,
      );

      rectangle = {
        left: horizontal.start,
        top: vertical.start,
        width: horizontal.length,
        height: vertical.length,
      };
    }

    const widthChange = (rectangle.width - original.width) / start.scaleX;
    const heightChange = (rectangle.height - original.height) / start.scaleY;
    const anchor = target.AnchorPoint;
    const position = udim2(
      start.position.X.Scale,
      start.position.X.Offset +
        (rectangle.left - original.left) / start.scaleX +
        anchor.X * widthChange,
      start.position.Y.Scale,
      start.position.Y.Offset +
        (rectangle.top - original.top) / start.scaleY +
        anchor.Y * heightChange,
    );

    if (edge === 'Move') {
      target.setProperties({ Position: position });

      return;
    }

    target.setProperties({
      Position: position,
      Size: udim2(
        start.size.X.Scale,
        start.size.X.Offset + widthChange,
        start.size.Y.Scale,
        start.size.Y.Offset + heightChange,
      ),
    });
  };

  return { read, change };
};
