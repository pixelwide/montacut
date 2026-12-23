import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('타임라인 툴바는 고정 높이 슬롯에서 선택 툴바로 교체되어 레이아웃을 밀지 않고 힌트바를 제거한다', () => {
  const tl = read('src/components/editor/TimelineDom.svelte');
  const toolbarStart = tl.indexOf('<div class="tl-toolbar" data-testid="timeline-toolbar">');
  assert.notEqual(toolbarStart, -1, 'timeline toolbar must exist');
  const viewportStart = tl.indexOf('data-testid="timeline-focus-target"', toolbarStart);
  assert.ok(viewportStart > toolbarStart);
  const toolbarMarkup = tl.slice(toolbarStart, viewportStart);
  assert.match(toolbarMarkup, /data-testid="range-toolbar"/);
  assert.ok(!toolbarMarkup.includes('data-testid="range-hint"'), 'hint bar must be removed');
  assert.ok(!tl.includes('class="range-hint"'), 'hint bar css/markup must be removed');
  assert.ok(!tl.includes('class="range-slot"'), 'separate range slot must be removed');

  const barCss = tl.match(/\.tl-toolbar\s*\{([^}]*)\}/s)?.[1] ?? '';
  assert.match(barCss, /height:\s*40px;/);
  assert.match(barCss, /min-height:\s*40px;/);
  assert.match(barCss, /max-height:\s*40px;/);
  assert.match(barCss, /overflow:\s*hidden;/);

  const rangeCss = tl.match(/\.range-bar\s*\{([^}]*)\}/s)?.[1] ?? '';
  assert.match(rangeCss, /flex-wrap:\s*nowrap;/);
  assert.match(rangeCss, /overflow-x:\s*auto;/);
  assert.match(rangeCss, /height:\s*100%;/);
});
