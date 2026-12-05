import { assertPositiveFinite } from '#internal/validation.js';

import { createRowGeometry } from './virtual-list-geometry.js';

type Key = string | number;

export type VirtualItemHeight = number | Readonly<{ estimate: number }>;

export type VirtualListEntry<Item> = Readonly<{ item: Item; index: number; key: Key }>;

export type VirtualListModel<Item> = Readonly<{
  entries: readonly VirtualListEntry<Item>[];
  measured: boolean;
  estimatedHeight: number;
  indexOf(key: Key): number | undefined;
  offset(index: number): number;
  height(index: number): number;
  indexAt(offset: number): number;
  visibleEntries(
    top: number,
    viewportHeight: number,
    overscan: number,
  ): readonly VirtualListEntry<Item>[];
  pageIndex(current: number, viewportHeight: number, direction: -1 | 1): number;
  findSurvivingIndex(
    previous: readonly VirtualListEntry<Item>[],
    preferredIndex: number,
  ): number | undefined;
  replace(items: readonly Item[]): void;
  resize(width: number): boolean;
  measure(key: Key, height: number): boolean;
}>;

/** Owns keyed data and its height index; browser observation and scroll intent stay in the binding. */
export const createVirtualListModel = <Item>(
  keyOf: (item: Item) => Key,
  itemHeight: VirtualItemHeight,
  initialWidth: number,
): VirtualListModel<Item> => {
  const measured = typeof itemHeight !== 'number';
  const estimatedHeight = typeof itemHeight === 'number' ? itemHeight : itemHeight.estimate;
  assertPositiveFinite(estimatedHeight, 'Virtual list itemHeight');

  let entries: readonly VirtualListEntry<Item>[] = [];
  let indices = new Map<Key, number>();
  const heights = new Map<Key, number>();
  let geometry = createRowGeometry([]);
  let width = initialWidth;

  const offset = (index: number): number =>
    measured ? geometry.offset(index) : index * estimatedHeight;

  const indexAt = (position: number): number =>
    measured ? geometry.indexAt(position) : Math.floor(position / estimatedHeight);

  return {
    get entries() {
      return entries;
    },

    measured,
    estimatedHeight,
    indexOf: (key): number | undefined => indices.get(key),
    offset,
    height: (index): number => (measured ? geometry.height(index) : estimatedHeight),
    indexAt,

    visibleEntries: (top, viewportHeight, overscan): readonly VirtualListEntry<Item>[] => {
      const bottom = top + Math.max(estimatedHeight, viewportHeight);
      const start = Math.max(0, indexAt(top) - overscan);
      const end = measured ? indexAt(bottom) + 1 : Math.ceil(bottom / estimatedHeight);

      return entries.slice(start, Math.min(entries.length, end + overscan));
    },

    pageIndex: (current, viewportHeight, direction): number => {
      const last = entries.length - 1;

      if (!measured) {
        const steps = Math.max(1, Math.floor(viewportHeight / estimatedHeight));

        return direction > 0
          ? Math.min(Math.max(0, current) + steps, last)
          : Math.max(current - steps, 0);
      }

      const currentTop = offset(Math.max(0, current));
      const target = indexAt(Math.max(0, currentTop + direction * viewportHeight));
      const adjacent = Math.min(last, Math.max(0, current + direction));

      // A row taller than the viewport still advances to its neighbor.
      return direction > 0 ? Math.max(adjacent, target) : Math.min(adjacent, target);
    },

    findSurvivingIndex: (previous, preferredIndex): number | undefined => {
      const start = Math.max(0, Math.min(preferredIndex, previous.length));

      // Prefer a surviving row at or after the old position, then look back.
      for (let index = start; index < previous.length; index += 1) {
        const current = indices.get(previous[index]!.key);

        if (current !== undefined) {
          return current;
        }
      }

      for (let index = start - 1; index >= 0; index -= 1) {
        const current = indices.get(previous[index]!.key);

        if (current !== undefined) {
          return current;
        }
      }

      return undefined;
    },

    replace: (items): void => {
      const next = items.map((item, index) => ({ item, index, key: keyOf(item) }));
      const nextIndices = new Map(next.map((entry) => [entry.key, entry.index]));

      if (nextIndices.size !== next.length) {
        throw new TypeError('Virtual list requires unique keys.');
      }

      if (measured) {
        for (const key of heights.keys()) {
          if (!nextIndices.has(key)) {
            heights.delete(key);
          }
        }

        geometry = createRowGeometry(
          next.map((entry) => heights.get(entry.key) ?? estimatedHeight),
        );
      }

      entries = next;
      indices = nextIndices;
    },

    resize: (nextWidth): boolean => {
      if (!measured || width === nextWidth) {
        return false;
      }

      width = nextWidth;
      heights.clear();
      geometry = createRowGeometry(entries.map(() => estimatedHeight));

      return true;
    },

    measure: (key, height): boolean => {
      const index = indices.get(key);

      if (index === undefined || !Number.isFinite(height) || height <= 0) {
        return false;
      }

      heights.set(key, height);

      if (height === geometry.height(index)) {
        return false;
      }

      geometry.set(index, height);

      return true;
    },
  };
};
