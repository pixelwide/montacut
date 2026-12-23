import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('타임라인 상단 툴바는 항상 고정 높이로 유지되고 구간 편집 메뉴는 앱 하단 상태 표시줄로 이동한다', () => {
  const tl = read('src/components/editor/TimelineDom.svelte');
  const toolbarStart = tl.indexOf('<div class="tl-toolbar" data-testid="timeline-toolbar">');
  assert.notEqual(toolbarStart, -1, 'timeline toolbar must exist');
  const viewportStart = tl.indexOf('data-testid="timeline-focus-target"', toolbarStart);
  assert.ok(viewportStart > toolbarStart);
  const toolbarMarkup = tl.slice(toolbarStart, viewportStart);
  assert.ok(!toolbarMarkup.includes('data-testid="range-toolbar"'), 'range toolbar moved to app bottom status bar');
  assert.ok(toolbarMarkup.includes('data-testid="timeline-split-btn"'));
  assert.ok(toolbarMarkup.includes('data-testid="timeline-snap-toggle"'));
  assert.ok(toolbarMarkup.includes('class="zoom-cluster"'));
  assert.ok(!toolbarMarkup.includes('data-testid="range-hint"'), 'hint bar must be removed');
  assert.ok(!tl.includes('class="range-hint"'), 'hint bar css/markup must be removed');
  assert.ok(!tl.includes('class="range-slot"'), 'separate range slot must be removed');

  const barCss = tl.match(/\.tl-toolbar\s*\{([^}]*)\}/s)?.[1] ?? '';
  assert.match(barCss, /height:\s*40px;/);
  assert.match(barCss, /min-height:\s*40px;/);
  assert.match(barCss, /max-height:\s*40px;/);
  assert.match(barCss, /overflow:\s*hidden;/);

  const status = read('src/components/editor/EditorStatusBar.svelte');
  assert.match(status, /data-testid="editor-status-bar"/);
  assert.match(status, /data-testid="range-toolbar"/);
  assert.match(status, /data-testid="selection-status"/);
  const statusCss = status.match(/\.editor-status-bar\s*\{([^}]*)\}/s)?.[1] ?? '';
  assert.match(statusCss, /height:\s*46px;/);
  assert.match(statusCss, /min-height:\s*46px;/);
  assert.match(statusCss, /max-height:\s*46px;/);
  assert.match(statusCss, /overflow:\s*hidden;/);
  const actionsCss = status.match(/\.status-actions\s*\{([^}]*)\}/s)?.[1] ?? '';
  assert.match(actionsCss, /flex-wrap:\s*nowrap;/);
  assert.match(actionsCss, /overflow-x:\s*auto;/);
  assert.match(actionsCss, /height:\s*100%;/);
});
