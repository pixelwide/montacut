import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('타임라인 선택 툴바는 고정 높이 슬롯에 상시 예약되어 선택/해제 시 레이아웃을 밀지 않는다', () => {
  const tl = read('src/components/editor/TimelineDom.svelte');
  const slotStart = tl.indexOf('<div class="range-slot" data-testid="range-slot">');
  assert.notEqual(slotStart, -1, 'range-slot wrapper must exist');
  const viewportStart = tl.indexOf('data-testid="timeline-focus-target"', slotStart);
  assert.ok(viewportStart > slotStart);
  const slotMarkup = tl.slice(slotStart, viewportStart);
  assert.match(slotMarkup, /data-testid="range-toolbar"/);
  assert.match(slotMarkup, /data-testid="range-hint"/);

  const slotCss = tl.match(/\.range-slot\s*\{([^}]*)\}/s)?.[1] ?? '';
  assert.match(slotCss, /height:\s*40px;/);
  assert.match(slotCss, /min-height:\s*40px;/);
  assert.match(slotCss, /max-height:\s*40px;/);
  assert.match(slotCss, /overflow:\s*hidden;/);

  const barCss = tl.match(/\.range-bar\s*\{([^}]*)\}/s)?.[1] ?? '';
  assert.match(barCss, /flex-wrap:\s*nowrap;/);
  assert.match(barCss, /overflow-x:\s*auto;/);
  assert.match(barCss, /height:\s*100%;/);

  const hintCss = tl.match(/\.range-hint\s*\{([^}]*)\}/s)?.[1] ?? '';
  assert.match(hintCss, /height:\s*100%;/);
  assert.match(hintCss, /white-space:\s*nowrap;/);
});
