/**
 * 패널·섹션 접기/펼치기 상태 저장·복원.
 * 상태는 순수 객체이며 모든 변경 함수는 새 정규화 상태를 반환한다.
 *
 * 상태 형태:
 * {
 *   version: 1,
 *   panels: { property: false, settings: false }, // true = 접힘
 *   sections: { property: { basic: false, advanced: true }, settings: { ... } }
 * }
 */
import { PANEL_IDS, getPanelDefinition, hasPanelId } from './panels.js';

export const COLLAPSE_STATE_VERSION = 1;
export const COLLAPSE_STORAGE_KEY = 'montacut.panel-density.collapse.v1';

export function getDefaultCollapseState() {
  const panels = {};
  const sections = {};
  for (const panelId of PANEL_IDS) {
    const definition = getPanelDefinition(panelId);
    panels[panelId] = false;
    sections[panelId] = {};
    for (const sectionDef of definition.sections) {
      sections[panelId][sectionDef.id] = Boolean(sectionDef.defaultCollapsed);
    }
  }
  return { version: COLLAPSE_STATE_VERSION, panels, sections };
}

function readCollapsedFlag(raw) {
  if (typeof raw === 'boolean') return raw;
  if (raw && typeof raw === 'object' && typeof raw.collapsed === 'boolean') return raw.collapsed;
  return null;
}

export function normalizeCollapseState(state) {
  const next = getDefaultCollapseState();
  if (!state || typeof state !== 'object') return next;

  const panelsIn = state.panels && typeof state.panels === 'object' ? state.panels : {};
  const sectionsIn = state.sections && typeof state.sections === 'object' ? state.sections : {};

  for (const panelId of PANEL_IDS) {
    const panelFlag = readCollapsedFlag(panelsIn[panelId]);
    if (panelFlag !== null) next.panels[panelId] = panelFlag;

    const panelSectionsIn = sectionsIn[panelId];
    if (!panelSectionsIn || typeof panelSectionsIn !== 'object') continue;
    for (const sectionDef of getPanelDefinition(panelId).sections) {
      const sectionFlag = readCollapsedFlag(panelSectionsIn[sectionDef.id]);
      if (sectionFlag !== null) next.sections[panelId][sectionDef.id] = sectionFlag;
    }
  }
  return next;
}

export function isPanelCollapsed(state, panelId) {
  if (!hasPanelId(panelId)) return false;
  return Boolean(normalizeCollapseState(state).panels[panelId]);
}

export function isSectionCollapsed(state, panelId, sectionId) {
  if (!hasPanelId(panelId)) return false;
  const normalized = normalizeCollapseState(state);
  return Boolean(normalized.sections[panelId][sectionId]);
}

export function setPanelCollapsed(state, panelId, collapsed) {
  const next = normalizeCollapseState(state);
  if (hasPanelId(panelId)) {
    next.panels[panelId] = Boolean(collapsed);
  }
  return next;
}

export function togglePanelCollapsed(state, panelId) {
  const next = normalizeCollapseState(state);
  if (!hasPanelId(panelId)) return next;
  next.panels[panelId] = !next.panels[panelId];
  return next;
}

export function setSectionCollapsed(state, panelId, sectionId, collapsed) {
  const next = normalizeCollapseState(state);
  if (!hasPanelId(panelId)) return next;
  const exists = getPanelDefinition(panelId).sections.some((sectionDef) => sectionDef.id === sectionId);
  if (exists) {
    next.sections[panelId][sectionId] = Boolean(collapsed);
  }
  return next;
}

export function toggleSectionCollapsed(state, panelId, sectionId) {
  const next = normalizeCollapseState(state);
  if (!hasPanelId(panelId)) return next;
  const exists = getPanelDefinition(panelId).sections.some((sectionDef) => sectionDef.id === sectionId);
  if (exists) {
    next.sections[panelId][sectionId] = !next.sections[panelId][sectionId];
  }
  return next;
}

export function serializeCollapseState(state) {
  return JSON.stringify(normalizeCollapseState(state));
}

export function deserializeCollapseState(text) {
  if (typeof text !== 'string' || text.trim().length === 0) {
    return getDefaultCollapseState();
  }
  try {
    return normalizeCollapseState(JSON.parse(text));
  } catch {
    return getDefaultCollapseState();
  }
}

/**
 * 저장소 어댑터(getItem/setItem/removeItem)를 주입해 접기 상태를 저장·복원한다.
 * 저장소가 없거나 예외를 던져도 기본값/정규화 상태로 안전하게 동작한다.
 */
export function createCollapseStateStore({ storage, key = COLLAPSE_STORAGE_KEY } = {}) {
  const storeKey = typeof key === 'string' && key.length > 0 ? key : COLLAPSE_STORAGE_KEY;
  return Object.freeze({
    key: storeKey,
    load() {
      let raw = null;
      try {
        if (storage && typeof storage.getItem === 'function') {
          raw = storage.getItem(storeKey);
        }
      } catch {
        raw = null;
      }
      return deserializeCollapseState(raw);
    },
    save(state) {
      const normalized = normalizeCollapseState(state);
      try {
        if (storage && typeof storage.setItem === 'function') {
          storage.setItem(storeKey, serializeCollapseState(normalized));
        }
      } catch {
        // 저장 실패 시에도 현재 정규화 상태를 반환한다.
      }
      return normalized;
    },
    reset() {
      try {
        if (storage && typeof storage.removeItem === 'function') {
          storage.removeItem(storeKey);
        }
      } catch {
        // 삭제 실패는 무시하고 기본값을 반환한다.
      }
      return getDefaultCollapseState();
    },
  });
}
