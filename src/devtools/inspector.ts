import { createScreenGui, type ScreenGui } from '#elements/screen-gui.js';
import { isTextEntry } from '#helpers/composite-keyboard.js';
import { getEventOrigin } from '#internal/dom/environment.js';
import type { Instance } from '#internal/runtime/node/instance.js';

import { bindInspectorDetails } from './details-view.js';
import { bindInspectorHierarchy } from './hierarchy-view.js';
import { isInHierarchy, projectHierarchy } from './model.js';
import { bindInspectorPanels } from './panels.js';
import { bindInspectorPicker } from './picker.js';
import { createSelectionHistory } from './selection-history.js';
import { inspectionDocument } from './snapshot.js';
import { bindInspectorWindow } from './window.js';
import { createInspectorWorkspace } from './workspace.js';

/** An independently mounted inspector. Destroying gui stops observation and picking. */
export type RuntimeInspector = Readonly<{
  gui: ScreenGui;
  select(node: Instance): void;
  refresh(): void;
}>;

/** A read-only developer workspace that never becomes part of the inspected ownership tree. */
export const createRuntimeInspector = (root: Instance): RuntimeInspector => {
  if (root.isDestroyed()) {
    throw new Error('Cannot inspect a destroyed root.');
  }

  const document = inspectionDocument(root);
  const window = document.defaultView!;

  const gui = createScreenGui(
    { Name: 'FrameKitRuntimeInspector', DisplayOrder: 10000 },
    { ownerDocument: document },
  );

  const workspace = createInspectorWorkspace(gui);

  const {
    panel,
    header,
    pick,
    tabs,
    hierarchy: { expand, collapse, search, tree, empty: treeEmpty, count: treeCount },
    details: { tab: detailsTab, back, forward, search: propertySearch },
  } = workspace;

  const history = createSelectionHistory(root);

  const collapsed = new Set(
    projectHierarchy(root, new Set(), '')
      .rows.filter((row) => row.level >= 3 && row.hasChildren)
      .map((row) => row.node),
  );

  const panels = bindInspectorPanels(workspace);
  const updateWindow = bindInspectorWindow(panel, header, panels.layout);

  const selectFromView = (node: Instance): void => {
    if (!trySelect(node)) {
      refresh();
    }
  };

  const hierarchyView = bindInspectorHierarchy(tree, {
    onSelect: selectFromView,

    onToggle: (node, expanded) => {
      if (expanded) {
        collapsed.delete(node);
      } else {
        collapsed.add(node);
      }

      refresh();
    },
  });

  const updateDetails = bindInspectorDetails(workspace.details, selectFromView);

  const refresh = (): void => {
    if (gui.isDestroyed()) {
      return;
    }

    if (root.isDestroyed()) {
      gui.destroy();

      return;
    }

    const query = search.Text;
    const { rows, live } = projectHierarchy(root, collapsed, query);

    for (const node of collapsed) {
      if (!live.has(node)) {
        collapsed.delete(node);
      }
    }

    history.retain((node) => live.has(node));

    const selected = history.selected;
    hierarchyView.render(rows, selected, collapsed, query);

    if (gui.isDestroyed() || history.selected !== selected) {
      return;
    }

    treeEmpty.Visible = rows.length === 0;
    treeCount.Text = `${rows.length} shown · ${live.size} instances`;
    expand.Disabled = collapse.Disabled = Boolean(query.trim());
    back.Disabled = !history.canGoBack;
    forward.Disabled = !history.canGoForward;

    updateDetails(selected, ancestorPath(root, selected), propertySearch.Text);
  };

  const showSelection = (): void => {
    const selected = history.selected;

    for (const parent of ancestorPath(root, selected)) {
      collapsed.delete(parent);
    }

    if (
      search.Text.trim() &&
      !projectHierarchy(root, collapsed, search.Text).rows.some((row) => row.node === selected)
    ) {
      search.Text = '';
    }

    panels.showDetails();
    refresh();

    if (gui.isDestroyed() || history.selected !== selected) {
      return;
    }

    if (tabs.Visible) {
      hierarchyView.reveal(selected, false);
      detailsTab.focus();
    } else {
      hierarchyView.reveal(selected, true);
    }
  };

  function trySelect(node: Instance): boolean {
    if (!isInHierarchy(root, node)) {
      return false;
    }

    history.select(node);
    showSelection();

    return true;
  }

  const select = (node: Instance): void => {
    if (!trySelect(node)) {
      throw new TypeError('Selection must belong to the inspected hierarchy.');
    }
  };

  const navigateHistory = (offset: -1 | 1): void => {
    history.retain((node) => isInHierarchy(root, node));

    if (history.move(offset)) {
      showSelection();
    } else {
      refresh();
    }
  };

  back.onClick(() => navigateHistory(-1));
  forward.onClick(() => navigateHistory(1));

  expand.onClick(() => {
    collapsed.clear();
    refresh();
  });

  collapse.onClick(() => {
    collapsed.add(root);
    refresh();
  });
  search.onTextChanged(refresh);
  propertySearch.onTextChanged(refresh);

  const cancelPicking = bindInspectorPicker(root, gui, workspace, selectFromView);

  const keydown = (event: KeyboardEvent): void => {
    if (event.defaultPrevented) {
      return;
    }

    if (event.key === 'Escape') {
      if (cancelPicking()) {
        event.preventDefault();
        pick.focus();
      } else if (panel.unsafeElement.contains(event.target as Node)) {
        event.preventDefault();

        if (event.target === search.unsafeElement && search.Text) {
          search.Text = '';
          refresh();
        } else if (event.target === propertySearch.unsafeElement && propertySearch.Text) {
          propertySearch.Text = '';
          refresh();
        } else {
          gui.destroy();
        }
      }
    } else if (
      event.key === '/' &&
      !isTextEntry(getEventOrigin(event)) &&
      panel.unsafeElement.contains(event.target as Node)
    ) {
      event.preventDefault();
      search.focus();
    }
  };

  document.addEventListener('keydown', keydown);

  const interval = window.setInterval(refresh, 250);
  const unregisterRoot = root.onDestroy(() => gui.destroy());
  gui.onDestroy(() => {
    window.clearInterval(interval);
    unregisterRoot();
    document.removeEventListener('keydown', keydown);
    collapsed.clear();
    history.clear();
  });
  updateWindow();
  refresh();

  return Object.freeze({ gui, select, refresh });
};

function ancestorPath(root: Instance, node: Instance): Instance[] {
  const path: Instance[] = [];

  for (let parent = node === root ? undefined : node.Parent; parent; parent = parent.Parent) {
    path.push(parent);

    if (parent === root) {
      break;
    }
  }

  return path.reverse();
}
