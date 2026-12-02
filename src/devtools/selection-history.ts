import type { Instance } from '#internal/runtime/node/instance.js';

/** Tracks visits by position so returning to an instance creates a distinct history entry. */
export function createSelectionHistory(root: Instance) {
  let visits = [root];
  let currentIndex = 0;

  return {
    get selected(): Instance {
      return visits[currentIndex]!;
    },

    get canGoBack(): boolean {
      return currentIndex > 0;
    },

    get canGoForward(): boolean {
      return currentIndex + 1 < visits.length;
    },

    select(node: Instance): void {
      if (node === visits[currentIndex]) {
        return;
      }

      currentIndex += 1;
      visits.length = currentIndex;
      visits.push(node);
    },

    move(offset: -1 | 1): boolean {
      const destination = currentIndex + offset;

      if (destination < 0 || destination >= visits.length) {
        return false;
      }

      currentIndex = destination;

      return true;
    },

    retain(live: ReadonlySet<Instance>): void {
      const current = visits[currentIndex]!;
      let survivingEarlierVisits = 0;

      visits = visits.filter((node, index) => {
        if (!live.has(node)) {
          return false;
        }

        if (index < currentIndex) {
          survivingEarlierVisits += 1;
        }

        return true;
      });

      // If the selected node left the tree, return to the initial root visit.
      currentIndex = live.has(current) ? survivingEarlierVisits : 0;
    },

    clear(): void {
      visits = [root];
      currentIndex = 0;
    },
  };
}
