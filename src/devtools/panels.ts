import { udim2, udim2FromOffset } from '#values/udim.js';

import { colors } from './view.js';
import type { InspectorWorkspace } from './workspace.js';

type Section = 'hierarchy' | 'details';

/** Arranges the wide workspace and owns the tabs used when only one panel fits. */
export function bindInspectorPanels(workspace: InspectorWorkspace) {
  const {
    panel,
    tabs,
    divider,
    hierarchy: { panel: hierarchyPanel, tab: hierarchyTab },
    details: { panel: detailsPanel, tab: detailsTab },
  } = workspace;

  let selected: Section = 'hierarchy';

  const panelTabs = [
    [hierarchyTab, 'hierarchy'],
    [detailsTab, 'details'],
  ] as const;

  const layout = (): void => {
    const panelWidth = panel.Size.X.Offset;
    const compact = panelWidth < 600;
    tabs.Visible = compact;
    hierarchyPanel.unsafeElement.setAttribute('role', compact ? 'tabpanel' : 'region');
    detailsPanel.unsafeElement.setAttribute('role', compact ? 'tabpanel' : 'region');

    const top = compact ? 116 : 65;
    const leftWidth = compact ? panelWidth : Math.max(224, Math.round(panelWidth * 0.42));
    hierarchyPanel.setProperties({
      Position: udim2FromOffset(0, top),
      Size: udim2(0, leftWidth, 1, -top - 38),
      Visible: !compact || selected === 'hierarchy',
    });

    detailsPanel.setProperties({
      Position: udim2FromOffset(compact ? 0 : leftWidth + 1, top),
      Size: udim2(1, compact ? 0 : -leftWidth - 1, 1, -top - 38),
      Visible: !compact || selected === 'details',
    });

    divider.setProperties({
      Position: udim2FromOffset(leftWidth, top),
      Size: udim2(0, 1, 1, -top - 38),
      Visible: !compact,
    });

    for (const [tab, section] of panelTabs) {
      const active = selected === section;
      tab.unsafeElement.setAttribute('role', 'tab');
      tab.unsafeElement.setAttribute('aria-selected', String(active));
      tab.unsafeElement.tabIndex = active ? 0 : -1;
      tab.BackgroundColor3 = active ? colors.selected : colors.canvas;
    }
  };

  const show = (section: Section): void => {
    selected = section;
    layout();
  };

  for (const [tab, section] of panelTabs) {
    tab.onClick(() => show(section));
  }

  tabs.on('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
      return;
    }

    event.preventDefault();
    const target =
      event.key === 'Home'
        ? 'hierarchy'
        : event.key === 'End' || selected === 'hierarchy'
          ? 'details'
          : 'hierarchy';
    show(target);
    (target === 'hierarchy' ? hierarchyTab : detailsTab).focus();
  });

  return { layout, showDetails: () => show('details') };
}
