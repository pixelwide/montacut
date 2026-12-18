import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import * as ui from '../src/modules/icon-toolbar/index.js';

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const MODULE_DIR = join(TEST_DIR, '..', 'src', 'modules', 'icon-toolbar');
const REPO_ROOT = join(TEST_DIR, '..');

const SHORT_LABEL_MAX = 6;
const PRIMARY_EXPECTED = [
  'import',
  'play',
  'split',
  'align-sound',
  'subtitle',
  'export',
  'save',
];

test('동작 id는 안정적이고 서로 겹치지 않는다', () => {
  const values = Object.values(ui.ACTION_IDS);
  assert.equal(new Set(values).size, values.length);
  assert.deepEqual([...ui.PRIMARY_ACTION_IDS], PRIMARY_EXPECTED);
  assert.equal(
    new Set([...ui.PRIMARY_ACTION_IDS, ...ui.SECONDARY_ACTION_IDS]).size,
    ui.ALL_ACTION_IDS.length,
  );
  for (const id of ui.PRIMARY_ACTION_IDS) {
    assert.equal(ui.ACTION_IDS[id.toUpperCase().replace(/-/g, '_')], id);
  }
});

test('동작 카탈로그: 아이콘·짧은 라벨·접근성 라벨·툴팁·단축키 계약', () => {
  const actions = ui.listActions();
  assert.equal(actions.length, ui.ALL_ACTION_IDS.length);

  const shortcuts = new Set();
  for (const action of actions) {
    assert.ok(ui.hasIcon(action.icon), `missing icon for ${action.id}: ${action.icon}`);
    assert.ok(action.label.length > 0 && action.label.length <= SHORT_LABEL_MAX);
    assert.ok(action.ariaLabel.length > 0);
    assert.ok(action.tooltip.length > 0);
    assert.ok(action.shortcut.length > 0);
    assert.ok(!shortcuts.has(action.shortcut), `duplicate shortcut ${action.shortcut}`);
    shortcuts.add(action.shortcut);
  }

  assert.equal(ui.listPrimaryActions().length, PRIMARY_EXPECTED.length);
  assert.ok(ui.listSecondaryActions().length > 0);
  assert.equal(ui.resolveActionId('가져오기'), 'import');
  assert.equal(ui.resolveActionId('사운드 위치 정렬'), 'align-sound');
  assert.equal(ui.resolveActionId('split'), 'split');
  assert.throws(() => ui.resolveActionId('없는동작'), /Unknown action id or label/);
  assert.throws(() => ui.getAction('nope'), /Unknown action id/);
});

test('아이콘 규격이 한 세트로 일관된다', () => {
  for (const [iconId, icon] of Object.entries(ui.ICONS)) {
    assert.equal(icon.viewBox, ui.ICON_VIEWBOX, `${iconId} viewBox`);
    assert.ok(Array.isArray(icon.paths) && icon.paths.length > 0, `${iconId} paths`);
    for (const path of icon.paths) {
      assert.equal(typeof path, 'string');
      assert.ok(path.length > 0);
    }
  }
  assert.equal(ui.ICON_VIEWBOX, '0 0 24 24');
  assert.equal(ui.ICON_STROKE_WIDTH, 1.75);
  assert.equal(ui.ICON_LINE_CAP, 'round');
  assert.equal(ui.ICON_LINE_JOIN, 'round');
  assert.equal(ui.getIcon('more'), ui.ICONS.more);
  assert.throws(() => ui.getIcon('missing-icon'), /Unknown icon id/);
});

test('플랫폼 경계: 맥 어댑터에만 의존하고 맥 전용 항목을 표시한다', () => {
  const adapter = ui.getPlatformAdapter('darwin');
  assert.equal(adapter.platform, 'darwin');
  assert.equal(adapter.macOnly, true);
  assert.deepEqual([...ui.SUPPORTED_PLATFORMS], ['darwin']);
  assert.equal(adapter.formatShortcut('Mod+Shift+A'), '⌘⇧A');
  assert.equal(adapter.formatShortcut('Mod+O'), '⌘O');
  assert.equal(adapter.formatShortcut('Space'), 'Space');
  assert.equal(adapter.formatShortcut('Mod+,'), '⌘,');
  assert.equal(adapter.formatAccelerator('Mod+Shift+A'), 'Cmd+Shift+A');
  assert.equal(adapter.formatAccelerator('Mod+Ctrl+F'), 'Cmd+Ctrl+F');
  assert.equal(adapter.menuRoles.edit, 'editMenu');

  assert.ok(ui.MAC_ONLY_FEATURES.length > 0);
  for (const feature of ui.MAC_ONLY_FEATURES) {
    assert.ok(feature.id && feature.label && feature.detail);
  }

  assert.throws(
    () => ui.createPlatformAdapter('win32'),
    (error) => error instanceof ui.UnsupportedPlatformError && error.platform === 'win32',
  );
});

test('상단 툴바: 주요 7동작은 아이콘+짧은 라벨, 보조 동작은 더보기로 접힘', () => {
  const toolbar = ui.buildToolbarModel({ platform: 'darwin' });

  assert.equal(toolbar.id, 'main-toolbar');
  assert.equal(toolbar.role, 'toolbar');
  assert.ok(toolbar.ariaLabel.length > 0);
  assert.equal(toolbar.groups.length, 3);
  assert.deepEqual(
    toolbar.primaryItems.map((item) => item.actionId),
    PRIMARY_EXPECTED,
  );

  for (const item of toolbar.primaryItems) {
    assert.equal(item.tier, 'primary');
    assert.equal(item.showLabel, true);
    assert.equal(item.labelPosition, 'below');
    assert.ok(item.label.length <= SHORT_LABEL_MAX);
    assert.ok(item.ariaLabel.length > 0);
    assert.ok(item.tooltip.includes(item.label.replace('사운드 정렬', '사운드 위치 정렬')));
    assert.ok(item.shortcut && item.shortcut.display.length > 0);
    assert.ok(item.shortcut.accelerator.length > 0);
    assert.ok(item.tooltip.includes(item.shortcut.display));
    assert.ok(ui.hasIcon(item.icon));
    assert.deepEqual(item.iconSpec, ui.getIcon(item.icon));

    const aria = ui.toAriaAttributes(item);
    assert.equal(aria['aria-label'], item.ariaLabel);
    assert.equal(aria.title, item.tooltip);
  }

  assert.equal(toolbar.overflow.id, 'more');
  assert.equal(toolbar.overflow.kind, 'overflow');
  assert.equal(toolbar.overflow.label, '더보기');
  assert.equal(toolbar.overflow.showLabel, false);
  assert.equal(toolbar.overflow.icon, 'more');
  assert.ok(toolbar.overflow.ariaLabel.length > 0);
  assert.ok(toolbar.overflow.tooltip.length > 0);
  assert.deepEqual(
    toolbar.overflow.items.map((item) => item.actionId),
    [...ui.SECONDARY_ACTION_IDS],
  );
  for (const item of toolbar.overflow.items) {
    assert.equal(item.tier, 'secondary');
    assert.ok(item.ariaLabel.length > 0);
    assert.ok(item.tooltip.length > 0);
    assert.ok(ui.hasIcon(item.icon));
  }

  const allIds = ui.listToolbarActionIds(toolbar);
  assert.equal(new Set(allIds).size, allIds.length);
  assert.equal(allIds.length, ui.ALL_ACTION_IDS.length);
  for (const id of ui.PRIMARY_ACTION_IDS) {
    assert.ok(!toolbar.overflow.itemIds.includes(id));
  }
});

test('좌측 메뉴: 기본 구성은 텍스트만 나열된 항목이 없다', () => {
  const menu = ui.buildSideMenuModel({ platform: 'darwin' });
  assert.equal(menu.id, 'left-menu');
  assert.equal(menu.role, 'navigation');
  assert.ok(menu.ariaLabel.length > 0);
  assert.equal(menu.textOnlyCount, 0);
  assert.equal(menu.unmappedCount, 0);
  assert.equal(menu.groups.length, 2);
  assert.equal(menu.groups[0].id, 'panels');
  assert.equal(menu.groups[1].id, 'project-actions');

  const ids = menu.items.map((item) => item.id);
  assert.equal(new Set(ids).size, ids.length);

  for (const item of menu.items) {
    assert.ok(item.icon, `menu item ${item.id} needs icon`);
    assert.ok(ui.hasIcon(item.icon));
    assert.ok(item.label.length > 0 && item.label.length <= SHORT_LABEL_MAX + 1);
    assert.ok(item.ariaLabel.length > 0);
    assert.ok(item.tooltip.length > 0);
    assert.equal(item.showLabel, true);
  }

  const exportItem = menu.items.find((item) => item.actionId === 'export');
  assert.equal(exportItem.icon, 'export');
  assert.ok(exportItem.tooltip.includes('⌘E'));
});

test('레거시 텍스트 메뉴 매핑: 아이콘 항목으로 치환하고 미지 항목은 기본 아이콘 처리', () => {
  const mapped = ui.mapLegacyMenuItems(
    [
      '가져오기',
      '사운드 위치 정렬',
      '자막',
      '내보내기',
      '저장',
      '미디어',
      '플러그인',
      { actionId: 'split' },
    ],
    { platform: 'darwin' },
  );

  assert.equal(mapped.length, 8);
  assert.deepEqual(
    mapped.map((item) => item.icon),
    ['import', 'align-sound', 'subtitle', 'export', 'save', 'media', 'menu-item', 'split'],
  );
  assert.deepEqual(
    mapped.slice(0, 5).map((item) => item.actionId),
    ['import', 'align-sound', 'subtitle', 'export', 'save'],
  );
  assert.equal(mapped[5].id, 'panel-media');
  assert.equal(mapped[5].menuItemType, 'panel');
  assert.equal(mapped[6].mapped, false);
  assert.equal(mapped[6].ariaLabel, '플러그인');
  assert.equal(mapped[6].tooltip, '플러그인');
  assert.equal(mapped[7].actionId, 'split');
  assert.equal(mapped[7].icon, 'split');

  for (const item of mapped) {
    assert.ok(item.icon && ui.hasIcon(item.icon));
    assert.ok(item.ariaLabel.length > 0);
    assert.ok(item.tooltip.length > 0);
  }

  const menu = ui.buildSideMenuModel({
    platform: 'darwin',
    legacyItems: ['가져오기', '미디어', '플러그인'],
  });
  assert.equal(menu.textOnlyCount, 0);
  assert.equal(menu.unmappedCount, 1);
  assert.equal(menu.items.length, 3);
});

test('AI/API 레시피: 같은 동작 id와 안정 invoke 계약을 공유한다', () => {
  assert.ok(ui.listActionRecipes().includes('import-and-split'));

  const recipe = ui.buildActionRecipe('import-and-split', { platform: 'darwin' });
  assert.equal(recipe.id, 'import-and-split');
  assert.deepEqual([...recipe.actionIds], ['import', 'split']);
  assert.equal(recipe.steps.length, 2);
  assert.equal(recipe.steps[0].invoke.type, 'action');
  assert.equal(recipe.steps[0].invoke.actionId, 'import');
  assert.equal(recipe.steps[0].shortcut.display, '⌘O');
  assert.equal(recipe.steps[1].invoke.actionId, 'split');
  assert.equal(recipe.steps[1].icon, 'split');

  const fromLabels = ui.buildActionRecipe(['가져오기', '저장', '내보내기'], {
    platform: 'darwin',
  });
  assert.equal(fromLabels.id, null);
  assert.deepEqual([...fromLabels.actionIds], ['import', 'save', 'export']);

  const catalog = ui.getActionCatalog({ platform: 'darwin' });
  assert.equal(catalog.length, ui.ALL_ACTION_IDS.length);
  const catalogIds = catalog.map((entry) => entry.id);
  assert.deepEqual(catalogIds, [...ui.ALL_ACTION_IDS]);
  for (const entry of catalog) {
    assert.ok(entry.ariaLabel && entry.tooltip && entry.icon);
    assert.ok(entry.shortcut.display.length > 0);
  }

  assert.throws(() => ui.buildActionRecipe('unknown-recipe'), /Unknown action id or label/);
});

test('export 이름 충돌 없음: 모듈 공개 이름이 중복되지 않고 배럴에 모두 노출된다', () => {
  const moduleFiles = readdirSync(MODULE_DIR)
    .filter((file) => file.endsWith('.js') && file !== 'index.js')
    .sort();
  const barrelSource = readFileSync(join(MODULE_DIR, 'index.js'), 'utf8');

  const exportNames = [];
  const byFile = new Map();
  for (const file of moduleFiles) {
    const source = readFileSync(join(MODULE_DIR, file), 'utf8');
    const names = [...source.matchAll(/^export\s+(?:const|let|var|function|class)\s+([A-Za-z0-9_$]+)/gm)]
      .map((match) => match[1]);
    assert.ok(names.length > 0, `${file} should export something`);
    byFile.set(file, names);
    exportNames.push(...names);
  }

  const duplicates = exportNames.filter(
    (name, index) => exportNames.indexOf(name) !== index,
  );
  assert.deepEqual(duplicates, [], `duplicate export names: ${duplicates.join(', ')}`);
  assert.equal(new Set(exportNames).size, exportNames.length);

  const barrelNames = [...barrelSource.matchAll(/\b([A-Za-z0-9_$]+)\s*,?\n?\s*\}\s+from/g)]
    .map((match) => match[1]);
  // 위 정규식은 마지막 항목만 잡으므로 블록 단위로 다시 추출한다.
  const exportedFromBarrel = [];
  for (const block of barrelSource.matchAll(/export\s*\{([^}]+)\}\s*from/g)) {
    for (const part of block[1].split(',')) {
      const name = part.trim();
      if (name) exportedFromBarrel.push(name);
    }
  }
  assert.ok(barrelNames.length > 0);
  assert.equal(new Set(exportedFromBarrel).size, exportedFromBarrel.length);
  assert.deepEqual([...exportedFromBarrel].sort(), [...exportNames].sort());

  for (const name of exportedFromBarrel) {
    assert.ok(Object.prototype.hasOwnProperty.call(ui, name), `barrel missing ${name}`);
  }
});

test('개인 절대 경로가 저장소 파일에 남지 않는다', () => {
  const files = [
    join(REPO_ROOT, 'docs', 'modules', 'icon-toolbar.md'),
    ...readdirSync(MODULE_DIR)
      .filter((file) => file.endsWith('.js'))
      .map((file) => join(MODULE_DIR, file)),
  ];
  for (const file of files) {
    const source = readFileSync(file, 'utf8');
    const personalMarker = ['', 'Users', ''].join('/');
    assert.ok(!source.includes(personalMarker), `${file} contains a personal absolute path`);
  }
});
