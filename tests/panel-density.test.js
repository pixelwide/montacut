import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import * as ui from '../src/modules/panel-density/index.js';

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const MODULE_DIR = join(TEST_DIR, '..', 'src', 'modules', 'panel-density');
const REPO_ROOT = join(TEST_DIR, '..');

const MAX_LABEL_LENGTH = 8;
const MAX_TOOLTIP_LENGTH = 20;

test('토큰: 간격 단계·라벨 폭·행 높이·정렬이 상수로 고정된다', () => {
  assert.ok(Object.isFrozen(ui.SPACING_STEPS));
  assert.ok(Object.isFrozen(ui.SPACING));
  assert.ok(Object.isFrozen(ui.LABEL_WIDTH));
  assert.ok(Object.isFrozen(ui.ROW_HEIGHT));
  assert.ok(Object.isFrozen(ui.ALIGNMENT));
  assert.ok(Object.isFrozen(ui.DENSITY_PRESETS));

  assert.ok(ui.SPACING_STEPS.length >= 3);
  for (let i = 1; i < ui.SPACING_STEPS.length; i += 1) {
    assert.ok(ui.SPACING_STEPS[i] > ui.SPACING_STEPS[i - 1], '간격 단계는 오름차순이어야 한다');
  }
  const steps = new Set(ui.SPACING_STEPS);
  for (const [name, value] of Object.entries(ui.SPACING)) {
    assert.ok(steps.has(value), `SPACING.${name}=${value} 이 간격 단계에 없다`);
  }
  for (const [level, preset] of Object.entries(ui.DENSITY_PRESETS)) {
    for (const key of ['fieldGap', 'sectionGap', 'panelPadding']) {
      assert.ok(steps.has(preset[key]), `${level}.${key} 이 간격 단계에 없다`);
    }
    assert.ok(Object.values(ui.ROW_HEIGHT).includes(preset.rowHeight), `${level}.rowHeight`);
  }

  for (const [name, value] of Object.entries(ui.LABEL_WIDTH)) {
    assert.ok(Number.isFinite(value) && value > 0, `LABEL_WIDTH.${name}`);
  }
  assert.ok(ui.LABEL_WIDTH.compact < ui.LABEL_WIDTH.default);
  assert.ok(ui.LABEL_WIDTH.default < ui.LABEL_WIDTH.wide);
  assert.ok(ui.ROW_HEIGHT.compact < ui.ROW_HEIGHT.default);
  assert.ok(ui.ROW_HEIGHT.default < ui.ROW_HEIGHT.relaxed);

  for (const [name, value] of Object.entries(ui.ALIGNMENT)) {
    assert.equal(typeof value, 'string', `ALIGNMENT.${name}`);
    assert.ok(value.length > 0);
  }

  assert.deepEqual([...ui.DENSITY_LEVELS], ['compact', 'default', 'relaxed']);
  assert.equal(ui.DEFAULT_DENSITY, 'default');
  assert.equal(ui.resolveDensityPreset('unknown').id, 'default');
  assert.equal(ui.resolveDensityPreset('compact').rowHeight, ui.ROW_HEIGHT.compact);
  assert.equal(ui.resolveDensityPreset(undefined).id, 'default');
});

test('패널 정의: 속성·설정 패널의 핵심/고급 구분과 짧은 라벨·툴팁·도움말 분리', () => {
  assert.deepEqual([...ui.PANEL_IDS], ['property', 'settings']);

  for (const panelId of ui.PANEL_IDS) {
    const definition = ui.getPanelDefinition(panelId);
    assert.equal(definition.id, panelId);
    assert.ok(definition.title.length > 0);

    const tiers = new Set(definition.sections.map((section) => section.tier));
    assert.ok(tiers.has('core'), `${panelId} core 섹션 필요`);
    assert.ok(tiers.has('advanced'), `${panelId} advanced 섹션 필요`);

    const fieldIds = new Set();
    for (const section of definition.sections) {
      assert.equal(section.defaultCollapsed, section.tier === 'advanced', `${panelId}/${section.id}`);
      for (const field of section.fields) {
        assert.ok(!fieldIds.has(field.id), `중복 필드 id ${panelId}/${field.id}`);
        fieldIds.add(field.id);
        assert.equal(field.tier, section.tier, `${panelId}/${field.id} tier`);
        assert.ok(field.label.length > 0 && field.label.length <= MAX_LABEL_LENGTH, `${field.id} label`);
        assert.ok(!/[.\n]/.test(field.label), `${field.id} label 에 문장부호/줄바꿈 금지`);
        assert.ok(field.tooltip.length > 0 && field.tooltip.length <= MAX_TOOLTIP_LENGTH, `${field.id} tooltip`);
        assert.ok(field.help.length > field.tooltip.length, `${field.id} help 는 tooltip 보다 길어야 한다`);
        assert.ok(!('description' in field), `${field.id} 에 인라인 description 금지`);
        assert.ok(Object.values(ui.LABEL_WIDTH).includes(field.labelWidth), `${field.id} labelWidth`);
      }
    }

    const listed = ui.listFieldDefinitions(panelId);
    assert.equal(listed.length, fieldIds.size);
    assert.ok(listed.every((field) => typeof field.sectionId === 'string'));
  }

  assert.throws(() => ui.getPanelDefinition('unknown'), /Unknown panel id/);
  assert.throws(() => ui.getSectionDefinition('property', 'unknown'), /Unknown section id/);
  assert.throws(() => ui.getFieldDefinition('property', 'unknown'), /Unknown field id/);
  assert.equal(ui.hasPanelId('property'), true);
  assert.equal(ui.hasPanelId('unknown'), false);
});

test('기본 밀도 모델: 핵심 항목만 보이고 고급 섹션은 접힌 채로 제공된다', () => {
  const model = ui.buildPanelModel('property', { platform: 'darwin' });
  assert.equal(model.panelId, 'property');
  assert.equal(model.collapsed, false);
  assert.equal(model.density, 'default');

  const basic = model.sections.find((section) => section.id === 'basic');
  const advanced = model.sections.find((section) => section.id === 'advanced');
  assert.equal(basic.collapsed, false);
  assert.equal(basic.visible, true);
  assert.equal(advanced.collapsed, true);
  assert.equal(advanced.visible, false);
  assert.deepEqual(model.collapsedSectionIds, ['advanced']);
  assert.deepEqual(model.advancedSectionIds, ['advanced']);

  const basicIds = basic.items.map((item) => item.id);
  const advancedIds = advanced.items.map((item) => item.id);
  assert.deepEqual(model.visibleFieldIds, basicIds);
  assert.deepEqual(model.hiddenFieldIds, advancedIds);
  assert.equal(model.visibleFieldCount, basicIds.length);

  for (const item of [...basic.items, ...advanced.items]) {
    assert.equal(item.inlineDescription, null);
    assert.equal(item.helpVisible, false);
    assert.ok(item.tooltip.length > 0);
    assert.ok(item.help.length > 0);
    assert.equal(item.rowHeight, ui.ROW_HEIGHT.default);
    assert.equal(item.fieldGap, ui.DENSITY_PRESETS.default.fieldGap);
    assert.ok(Object.values(ui.LABEL_WIDTH).includes(item.labelWidth));
    assert.ok(Object.values(ui.ALIGNMENT).includes(item.alignment.label));
    assert.ok(Object.values(ui.ALIGNMENT).includes(item.alignment.control));
    assert.ok(Object.values(ui.ALIGNMENT).includes(item.alignment.row));
  }
  for (const item of advanced.items) {
    assert.equal(item.visible, false);
  }
  for (const item of basic.items) {
    assert.equal(item.visible, true);
  }

  assert.equal(model.tokens.spacing, ui.SPACING);
  assert.equal(model.tokens.labelWidth, ui.LABEL_WIDTH);
  assert.equal(model.tokens.rowHeight, ui.ROW_HEIGHT);
  assert.equal(model.tokens.alignment, ui.ALIGNMENT);
  assert.equal(model.tokens.panelPadding, ui.DENSITY_PRESETS.default.panelPadding);
  assert.equal(model.tokens.sectionGap, ui.DENSITY_PRESETS.default.sectionGap);
  assert.equal(model.tokens.fieldGap, ui.DENSITY_PRESETS.default.fieldGap);
  assert.equal(model.tokens.rowHeightValue, ui.ROW_HEIGHT.default);
  assert.equal(basic.spacingBefore, ui.DENSITY_PRESETS.default.sectionGap);
});

test('고급 섹션 펼치기·패널 접기: 상태 변경은 새 상태를 반환하고 모델에 반영된다', () => {
  const initial = ui.getDefaultCollapseState();
  const expanded = ui.toggleSectionCollapsed(initial, 'property', 'advanced');
  assert.notEqual(expanded, initial);
  assert.equal(ui.isSectionCollapsed(initial, 'property', 'advanced'), true);
  assert.equal(ui.isSectionCollapsed(expanded, 'property', 'advanced'), false);

  const model = ui.buildPanelModel('property', { collapseState: expanded, platform: 'darwin' });
  const advanced = model.sections.find((section) => section.id === 'advanced');
  assert.equal(advanced.collapsed, false);
  assert.equal(advanced.visible, true);
  assert.ok(model.visibleFieldIds.includes('anchor'));
  assert.ok(model.visibleFieldIds.includes('keyframe-easing'));
  assert.equal(model.hiddenFieldIds.length, 0);

  const collapsedPanel = ui.setPanelCollapsed(expanded, 'property', true);
  const collapsedModel = ui.buildPanelModel('property', { collapseState: collapsedPanel, platform: 'darwin' });
  assert.equal(collapsedModel.collapsed, true);
  assert.equal(collapsedModel.visibleFieldCount, 0);
  assert.ok(collapsedModel.sections.every((section) => section.visible === false));
  assert.ok(collapsedModel.sections.every((section) => section.items.every((item) => item.visible === false)));

  const toggled = ui.togglePanelCollapsed(collapsedPanel, 'property');
  assert.equal(ui.isPanelCollapsed(toggled, 'property'), false);
  assert.equal(ui.isPanelCollapsed(initial, 'property'), false);
  assert.equal(ui.isSectionCollapsed(toggled, 'property', 'advanced'), false);

  const unknown = ui.togglePanelCollapsed(toggled, 'unknown');
  assert.deepEqual(unknown, ui.normalizeCollapseState(toggled));
  assert.deepEqual(ui.setSectionCollapsed(toggled, 'property', 'unknown', true), ui.normalizeCollapseState(toggled));
});

test('밀도 프리셋: 행 높이·간격이 토큰 안에서만 바뀐다', () => {
  const stepSet = new Set(ui.SPACING_STEPS);
  for (const level of ui.DENSITY_LEVELS) {
    const model = ui.buildPanelModel('settings', { density: level, platform: 'darwin' });
    const preset = ui.DENSITY_PRESETS[level];
    assert.equal(model.density, level);
    assert.equal(model.tokens.rowHeightValue, preset.rowHeight);
    assert.equal(model.tokens.fieldGap, preset.fieldGap);
    assert.equal(model.tokens.sectionGap, preset.sectionGap);
    assert.equal(model.tokens.panelPadding, preset.panelPadding);
    assert.ok(stepSet.has(model.tokens.fieldGap));
    assert.ok(stepSet.has(model.tokens.sectionGap));
    assert.ok(stepSet.has(model.tokens.panelPadding));
    const firstItem = model.sections[0].items[0];
    assert.equal(firstItem.rowHeight, preset.rowHeight);
    assert.equal(firstItem.fieldGap, preset.fieldGap);
  }

  const fallback = ui.buildPanelModel('settings', { density: 'nope', platform: 'darwin' });
  assert.equal(fallback.density, ui.DEFAULT_DENSITY);
  assert.equal(fallback.tokens.rowHeightValue, ui.ROW_HEIGHT.default);
});

test('긴 설명 분리: 도움말은 툴팁과 별도 채널로 열고 닫는다', () => {
  const model = ui.buildPanelModel('property', {
    platform: 'darwin',
    openHelpFieldIds: ['rotation', 'position-x'],
  });
  const items = model.sections.flatMap((section) => section.items);
  for (const item of items) {
    assert.equal(item.inlineDescription, null);
    assert.equal(item.helpVisible, item.id === 'rotation' || item.id === 'position-x');
  }

  const help = ui.getFieldHelpText('property', 'rotation');
  assert.equal(help.panelId, 'property');
  assert.equal(help.fieldId, 'rotation');
  assert.equal(help.label, '회전');
  assert.ok(help.tooltip.length > 0 && help.tooltip.length <= MAX_TOOLTIP_LENGTH);
  assert.ok(help.help.length > help.tooltip.length);
  assert.throws(() => ui.getFieldHelpText('property', 'missing'), /Unknown field id/);
});

test('접기 상태 정규화: 부분/손상 입력을 기본값으로 복구하고 입력을 변경하지 않는다', () => {
  const defaults = ui.getDefaultCollapseState();
  assert.equal(defaults.version, ui.COLLAPSE_STATE_VERSION);
  assert.deepEqual(defaults.panels, { property: false, settings: false });
  assert.deepEqual(defaults.sections.property, { basic: false, advanced: true });
  assert.deepEqual(defaults.sections.settings, { general: false, advanced: true });

  const partial = {
    panels: { property: true, ghost: true },
    sections: {
      settings: { advanced: false, ghost: true },
      property: 'broken',
    },
    version: 99,
  };
  const snapshot = JSON.parse(JSON.stringify(partial));
  const normalized = ui.normalizeCollapseState(partial);
  assert.deepEqual(partial, snapshot, '입력 객체를 변경하면 안 된다');
  assert.equal(normalized.version, ui.COLLAPSE_STATE_VERSION);
  assert.equal(normalized.panels.property, true);
  assert.equal(normalized.panels.settings, false);
  assert.equal(normalized.sections.settings.advanced, false);
  assert.equal(normalized.sections.settings.general, false);
  assert.equal(normalized.sections.property.basic, false);
  assert.equal(normalized.sections.property.advanced, true);
  assert.ok(!('ghost' in normalized.panels));
  assert.ok(!('ghost' in normalized.sections.settings));

  const objectShape = ui.normalizeCollapseState({
    panels: { property: { collapsed: true } },
    sections: { property: { advanced: { collapsed: false } } },
  });
  assert.equal(objectShape.panels.property, true);
  assert.equal(objectShape.sections.property.advanced, false);

  assert.deepEqual(ui.normalizeCollapseState(null), defaults);
  assert.deepEqual(ui.normalizeCollapseState('nope'), defaults);
  assert.equal(ui.isSectionCollapsed(defaults, 'property', 'advanced'), true);
  assert.equal(ui.isPanelCollapsed(defaults, 'unknown'), false);
});

test('접기 상태 저장·복원: 직렬화 라운드트립과 저장소 어댑터', () => {
  const changed = ui.setSectionCollapsed(
    ui.setPanelCollapsed(ui.getDefaultCollapseState(), 'settings', true),
    'property',
    'advanced',
    false,
  );
  const serialized = ui.serializeCollapseState(changed);
  assert.equal(typeof serialized, 'string');
  assert.deepEqual(ui.deserializeCollapseState(serialized), ui.normalizeCollapseState(changed));
  assert.deepEqual(ui.deserializeCollapseState('{broken'), ui.getDefaultCollapseState());
  assert.deepEqual(ui.deserializeCollapseState(''), ui.getDefaultCollapseState());
  assert.deepEqual(ui.deserializeCollapseState(null), ui.getDefaultCollapseState());

  const backing = new Map();
  const storage = {
    getItem: (key) => (backing.has(key) ? backing.get(key) : null),
    setItem: (key, value) => backing.set(key, value),
    removeItem: (key) => backing.delete(key),
  };
  const store = ui.createCollapseStateStore({ storage, key: 'test.collapse.key' });
  assert.equal(store.key, 'test.collapse.key');
  assert.deepEqual(store.load(), ui.getDefaultCollapseState());

  const saved = store.save(changed);
  assert.deepEqual(saved, ui.normalizeCollapseState(changed));
  assert.ok(backing.has('test.collapse.key'));
  assert.deepEqual(store.load(), ui.normalizeCollapseState(changed));

  const reset = store.reset();
  assert.deepEqual(reset, ui.getDefaultCollapseState());
  assert.ok(!backing.has('test.collapse.key'));
  assert.equal(ui.COLLAPSE_STORAGE_KEY, 'montacut.panel-density.collapse.v1');

  const brokenStorage = {
    getItem() {
      throw new Error('read failed');
    },
    setItem() {
      throw new Error('write failed');
    },
    removeItem() {
      throw new Error('remove failed');
    },
  };
  const brokenStore = ui.createCollapseStateStore({ storage: brokenStorage });
  assert.equal(brokenStore.key, ui.COLLAPSE_STORAGE_KEY);
  assert.deepEqual(brokenStore.load(), ui.getDefaultCollapseState());
  assert.deepEqual(brokenStore.save(changed), ui.normalizeCollapseState(changed));
  assert.deepEqual(brokenStore.reset(), ui.getDefaultCollapseState());

  const noStorageStore = ui.createCollapseStateStore();
  assert.deepEqual(noStorageStore.load(), ui.getDefaultCollapseState());
  assert.deepEqual(noStorageStore.save(changed), ui.normalizeCollapseState(changed));
});

test('플랫폼 경계: 맥 어댑터 단축키·지연·스크롤바와 맥 전용 목록', () => {
  assert.deepEqual([...ui.SUPPORTED_PLATFORMS], ['darwin']);
  const adapter = ui.getPlatformAdapter('darwin');
  assert.equal(adapter.platform, 'darwin');
  assert.equal(adapter.name, 'macOS');
  assert.equal(adapter.macOnly, true);
  assert.equal(adapter.pathSeparator, '/');
  assert.equal(adapter.scrollbarStyle, 'overlay');
  assert.ok(adapter.tooltipDelayMs > 0);
  assert.equal(adapter.formatShortcut(adapter.shortcuts.togglePanel), '⌘⌥P');
  assert.equal(adapter.formatShortcut(adapter.shortcuts.toggleHelp), '⌘/');
  assert.equal(adapter.formatShortcut('Shift+Mod+Z'), '⇧⌘Z');
  assert.throws(() => adapter.formatShortcut(''), /Shortcut must be a non-empty string/);

  assert.ok(ui.MAC_ONLY_FEATURES.length > 0);
  const featureIds = ui.MAC_ONLY_FEATURES.map((feature) => feature.id);
  assert.ok(featureIds.includes('overlay-scrollbars'));
  assert.ok(featureIds.includes('help-tag-delay'));
  assert.ok(featureIds.includes('modifier-symbols'));
  for (const feature of ui.MAC_ONLY_FEATURES) {
    assert.ok(Object.isFrozen(feature));
    assert.ok(feature.label.length > 0);
    assert.ok(feature.detail.length > 0);
  }

  assert.throws(() => ui.getPlatformAdapter('win32'), ui.UnsupportedPlatformError);
  assert.throws(() => ui.createPlatformAdapter('linux'), /Unsupported platform "linux"/);

  const model = ui.buildPanelModel('property', { platform: 'darwin' });
  assert.equal(model.platform.platform, 'darwin');
  assert.equal(model.platform.name, 'macOS');
  assert.equal(model.platform.macOnly, true);
  assert.equal(model.platform.pathSeparator, '/');
  assert.equal(model.platform.scrollbarStyle, 'overlay');
  assert.equal(model.platform.tooltipDelayMs, adapter.tooltipDelayMs);
  assert.deepEqual(model.platform.shortcuts, {
    togglePanel: '⌘⌥P',
    toggleHelp: '⌘/',
    toggleAdvanced: '⌘⌥A',
  });
  assert.deepEqual(model.platform.macOnlyFeatureIds, featureIds);
});

test('전체 패널 모델: 속성·설정 모두 기본 핵심 항목을 노출한다', () => {
  const models = ui.buildAllPanelModels({ platform: 'darwin' });
  assert.deepEqual(Object.keys(models).sort(), ['property', 'settings']);
  for (const panelId of ui.PANEL_IDS) {
    const model = models[panelId];
    assert.equal(model.panelId, panelId);
    assert.ok(model.visibleFieldCount > 0);
    assert.equal(model.visibleFieldCount, model.visibleFieldIds.length);
    assert.ok(model.hiddenFieldIds.length > 0);
    assert.deepEqual(model.collapsedSectionIds, ['advanced']);
    assert.equal(model.platform.platform, 'darwin');
  }
  assert.ok(models.settings.visibleFieldIds.includes('autosave'));
  assert.ok(!models.settings.visibleFieldIds.includes('cache-location'));
});

test('export 이름 충돌 없음: 모듈 공개 이름이 중복되지 않고 배럴에 모두 노출된다', () => {
  const moduleFiles = readdirSync(MODULE_DIR)
    .filter((file) => file.endsWith('.js') && file !== 'index.js')
    .sort();
  const barrelSource = readFileSync(join(MODULE_DIR, 'index.js'), 'utf8');

  const exportNames = [];
  for (const file of moduleFiles) {
    const source = readFileSync(join(MODULE_DIR, file), 'utf8');
    const names = [...source.matchAll(/^export\s+(?:const|let|var|function|class)\s+([A-Za-z0-9_$]+)/gm)]
      .map((match) => match[1]);
    assert.ok(names.length > 0, `${file} should export something`);
    exportNames.push(...names);
  }

  const duplicates = exportNames.filter((name, index) => exportNames.indexOf(name) !== index);
  assert.deepEqual(duplicates, [], `duplicate export names: ${duplicates.join(', ')}`);
  assert.equal(new Set(exportNames).size, exportNames.length);

  const exportedFromBarrel = [];
  for (const block of barrelSource.matchAll(/export\s*\{([^}]+)\}\s*from/g)) {
    for (const part of block[1].split(',')) {
      const name = part.trim();
      if (name) exportedFromBarrel.push(name);
    }
  }
  assert.ok(exportedFromBarrel.length > 0);
  assert.equal(new Set(exportedFromBarrel).size, exportedFromBarrel.length);
  assert.deepEqual([...exportedFromBarrel].sort(), [...exportNames].sort());

  for (const name of exportedFromBarrel) {
    assert.ok(Object.prototype.hasOwnProperty.call(ui, name), `barrel missing ${name}`);
  }
});

test('개인 절대 경로가 저장소 파일에 남지 않고 테스트 스크립트가 설정되어 있다', () => {
  const files = [
    join(REPO_ROOT, 'docs', 'modules', 'panel-density.md'),
    join(REPO_ROOT, 'package.json'),
    ...readdirSync(MODULE_DIR)
      .filter((file) => file.endsWith('.js'))
      .map((file) => join(MODULE_DIR, file)),
    ...readdirSync(TEST_DIR)
      .filter((file) => file.endsWith('.js'))
      .map((file) => join(TEST_DIR, file)),
  ];
  const personalMarkers = ['/' + 'Users' + '/', '/' + 'home' + '/'];
  for (const file of files) {
    const source = readFileSync(file, 'utf8');
    for (const marker of personalMarkers) {
      assert.ok(!source.includes(marker), `${file} contains a personal absolute path`);
    }
  }
  const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.type, 'module');
  assert.equal(pkg.scripts.test, 'vitest run && node --test "tests/**/*.test.mjs" "tests/**/*.test.js"');
});
