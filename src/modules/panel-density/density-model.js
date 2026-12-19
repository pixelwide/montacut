/**
 * 패널 밀도 모델.
 * 패널 정의 + 접기 상태 + 밀도 프리셋 + 플랫폼 어댑터를 합쳐
 * 렌더러가 그대로 소비할 순수 모델을 만든다.
 */
import {
  SPACING,
  LABEL_WIDTH,
  ROW_HEIGHT,
  ALIGNMENT,
  resolveDensityPreset,
} from './tokens.js';
import {
  PANEL_IDS,
  getPanelDefinition,
  getFieldDefinition,
} from './panels.js';
import {
  getDefaultCollapseState,
  normalizeCollapseState,
} from './collapse-state.js';
import {
  MAC_ONLY_FEATURES,
  getPlatformAdapter,
} from './platform.js';

function toHelpIdSet(openHelpFieldIds) {
  if (openHelpFieldIds instanceof Set) return new Set(openHelpFieldIds);
  if (Array.isArray(openHelpFieldIds)) return new Set(openHelpFieldIds);
  return new Set();
}

export function buildPanelModel(panelId, options = {}) {
  const definition = getPanelDefinition(panelId);
  const { collapseState, density, platform, openHelpFieldIds } = options;
  const state = collapseState === undefined
    ? getDefaultCollapseState()
    : normalizeCollapseState(collapseState);
  const preset = resolveDensityPreset(density);
  const adapter = getPlatformAdapter(platform);
  const helpIds = toHelpIdSet(openHelpFieldIds);
  const panelCollapsed = Boolean(state.panels[definition.id]);

  const sections = definition.sections.map((sectionDef) => {
    const collapsed = Boolean(state.sections[definition.id][sectionDef.id]);
    const sectionVisible = !panelCollapsed && !collapsed;
    const items = sectionDef.fields.map((fieldDef) => {
      const numeric = fieldDef.control === 'number';
      return {
        id: fieldDef.id,
        label: fieldDef.label,
        control: fieldDef.control,
        unit: fieldDef.unit,
        tier: fieldDef.tier,
        tooltip: fieldDef.tooltip,
        help: fieldDef.help,
        helpVisible: helpIds.has(fieldDef.id),
        inlineDescription: null,
        visible: sectionVisible,
        labelWidth: fieldDef.labelWidth,
        rowHeight: preset.rowHeight,
        fieldGap: preset.fieldGap,
        alignment: {
          label: ALIGNMENT.label,
          control: numeric ? ALIGNMENT.numeric : ALIGNMENT.control,
          row: ALIGNMENT.row,
        },
      };
    });
    return {
      id: sectionDef.id,
      title: sectionDef.title,
      tier: sectionDef.tier,
      defaultCollapsed: Boolean(sectionDef.defaultCollapsed),
      collapsed,
      visible: sectionVisible,
      spacingBefore: preset.sectionGap,
      itemCount: items.length,
      items,
    };
  });

  const visibleFieldIds = [];
  const hiddenFieldIds = [];
  for (const section of sections) {
    for (const item of section.items) {
      if (section.visible) visibleFieldIds.push(item.id);
      else hiddenFieldIds.push(item.id);
    }
  }

  return {
    panelId: definition.id,
    title: definition.title,
    collapsed: panelCollapsed,
    density: preset.id,
    tokens: {
      spacing: SPACING,
      labelWidth: LABEL_WIDTH,
      rowHeight: ROW_HEIGHT,
      alignment: ALIGNMENT,
      panelPadding: preset.panelPadding,
      sectionGap: preset.sectionGap,
      fieldGap: preset.fieldGap,
      rowHeightValue: preset.rowHeight,
    },
    platform: {
      platform: adapter.platform,
      name: adapter.name,
      macOnly: adapter.macOnly,
      pathSeparator: adapter.pathSeparator,
      scrollbarStyle: adapter.scrollbarStyle,
      tooltipDelayMs: adapter.tooltipDelayMs,
      shortcuts: {
        togglePanel: adapter.formatShortcut(adapter.shortcuts.togglePanel),
        toggleHelp: adapter.formatShortcut(adapter.shortcuts.toggleHelp),
        toggleAdvanced: adapter.formatShortcut(adapter.shortcuts.toggleAdvanced),
      },
      macOnlyFeatureIds: MAC_ONLY_FEATURES.map((feature) => feature.id),
    },
    sections,
    visibleFieldIds,
    hiddenFieldIds,
    visibleFieldCount: visibleFieldIds.length,
    advancedSectionIds: sections.filter((section) => section.tier === 'advanced').map((section) => section.id),
    collapsedSectionIds: sections.filter((section) => section.collapsed).map((section) => section.id),
  };
}

export function buildAllPanelModels(options = {}) {
  const models = {};
  for (const panelId of PANEL_IDS) {
    models[panelId] = buildPanelModel(panelId, options);
  }
  return models;
}

export function getFieldHelpText(panelId, fieldId) {
  const fieldDef = getFieldDefinition(panelId, fieldId);
  return {
    panelId,
    fieldId: fieldDef.id,
    label: fieldDef.label,
    tooltip: fieldDef.tooltip,
    help: fieldDef.help,
  };
}
