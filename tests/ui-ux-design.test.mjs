import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('EditorIcon provides the icon set used by icon-centric toolbar and timeline controls', () => {
  const icon = read('src/components/editor/EditorIcon.svelte');
  for (const name of [
    'undo', 'redo', 'save', 'export', 'more', 'cursor', 'razor', 'snap',
    'zoom-in', 'zoom-out', 'detach', 'focus',
  ]) {
    assert.ok(icon.includes(`'${name}'`), `missing icon name ${name}`);
    assert.ok(icon.includes(`name === '${name}'`), `missing icon path ${name}`);
  }
  assert.match(icon, /aria-hidden="true"/);
  assert.match(icon, /focusable="false"/);
});

test('top toolbar is icon-centric with a single overflow menu instead of 12 text buttons', () => {
  const shell = read('src/components/editor/EditorShell.svelte');
  assert.match(shell, /data-testid="more-menu-btn"/);
  assert.match(shell, /data-testid="more-menu"/);
  assert.match(shell, /data-testid="undo-btn"[\s\S]*?<EditorIcon name="undo"/);
  assert.match(shell, /data-testid="redo-btn"[\s\S]*?<EditorIcon name="redo"/);
  assert.match(shell, /data-testid="open-export-modal-btn"[\s\S]*?<EditorIcon name="export"/);
  // Secondary/dev tools moved into the overflow menu (still reachable by testid).
  const menuStart = shell.indexOf('data-testid="more-menu"');
  const menuEnd = shell.indexOf('</div>\n          {/if}', menuStart);
  const menu = shell.slice(menuStart, menuEnd);
  for (const id of [
    'open-storage-settings-btn',
    'toggle-review-panel-btn',
    'export-ai-recording-btn',
    'ai-view-mode',
  ]) {
    assert.ok(menu.includes(`data-testid="${id}"`), `${id} should live in more-menu`);
  }
  assert.match(shell, /flex-wrap: nowrap;/);
});

test('timeline toolbar uses icon buttons with aria-labels for tools, snap, and zoom', () => {
  const tl = read('src/components/editor/TimelineDom.svelte');
  assert.match(tl, /aria-label=\{tr\('선택 도구'[\s\S]*?<EditorIcon name="cursor"/);
  assert.match(tl, /aria-label=\{tr\('면도날 도구'[\s\S]*?<EditorIcon name="razor"/);
  assert.match(tl, /aria-pressed=\{snapEnabled\}[\s\S]*?<EditorIcon name="snap"/);
  assert.match(tl, /aria-label=\{tr\('타임라인 축소'[\s\S]*?<EditorIcon name="zoom-out"/);
  assert.match(tl, /aria-label=\{tr\('타임라인 확대'[\s\S]*?<EditorIcon name="zoom-in"/);
  assert.match(tl, /aria-label=\{tr\('클립 높이'/);
  assert.match(tl, /function trackKindLabel/);
  assert.ok(tl.includes("tr('오디오'"));
  // Neon §2-3 / M-03: track header toggles are icon buttons with tooltip + aria state.
  assert.match(tl, /data-testid=\{`track-export-toggle-\$\{track\.track_id\}`\}[\s\S]*?<EditorIcon name="export"/);
  assert.match(tl, /data-testid=\{`track-magnetic-toggle-\$\{track\.track_id\}`\}[\s\S]*?<EditorIcon name="magnet"/);
  assert.ok(tl.includes('aria-label={tr(`트랙 마그네틱 모드 ${track.magnetic_mode ? \'켜짐\' : \'꺼짐\'}`'));
  assert.ok(!tl.includes('Export ON'));
  assert.ok(!tl.includes('Mag OFF'));
});

test('media bin clamps insert/overwrite to the remaining sequence length and uses plain Korean filters', () => {
  const bin = read('src/components/editor/MediaBin.svelte');
  assert.match(bin, /function clampRangeToSequence/);
  assert.match(bin, /target_duration\.num/);
  assert.match(bin, /const range = clampRangeToSequence\(rawRange\);/);
  assert.ok(bin.includes('시퀀스 끝에 맞춰 잘림'));
  assert.ok(bin.includes("tr('사용 가능'"));
  assert.ok(!bin.includes('>active_valid<'));
  assert.ok(bin.includes("<h3>{tr('미디어'"));
});

test('viewer shows a short read-only pill with the full notice in title and fills the stage', () => {
  const viewer = read('src/components/editor/ViewerPanel.svelte');
  assert.match(viewer, /const previewNotice = \$derived/);
  assert.match(viewer, /title=\{previewNotice\}/);
  assert.ok(viewer.includes('읽기 전용 · rev ${project.current_rev} 유지'));
  assert.match(viewer, /max-height: 100%;/);
});

test('modals speak user-facing Korean instead of raw API/engine jargon', () => {
  const conflict = read('src/components/editor/ConflictModal.svelte');
  assert.ok(conflict.includes('편집할 수 없습니다'));
  assert.ok(conflict.includes('사유 코드'));
  assert.ok(conflict.includes('해결 방법'));
  assert.ok(!conflict.includes('primary_code</strong>'));
  const align = read('src/components/editor/AudioAlignModal.svelte');
  assert.match(align, /friendlyAlignError/);
  const exportModal = read('src/components/editor/ExportModal.svelte');
  assert.ok(exportModal.includes('출력 준비 완료'));
  assert.ok(exportModal.includes('표준 품질 (medium)'));
  assert.ok(!exportModal.includes('U05/U08 정본 기준'));
  const inspector = read('src/components/editor/InspectorPanel.svelte');
  assert.ok(inspector.includes("<h3>{tr('인스펙터'"));
  assert.ok(inspector.includes("<h4>{tr('자막'"));
  const effects = read('src/components/editor/EffectsPanel.svelte');
  assert.ok(effects.includes('<h4>효과 · 색감</h4>'));
});
