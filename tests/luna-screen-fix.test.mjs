import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('small desktop windows keep media/viewer/inspector side by side and timeline visible', () => {
  const shell = read('src/components/editor/EditorShell.svelte');
  const small = shell.slice(shell.indexOf('@media (max-width: 1100px)'), shell.indexOf('@media (max-width: 720px)'));
  assert.match(small, /\.workspace-grid\s*\{[\s\S]*?grid-template-rows:\s*minmax\(230px,\s*44%\)\s*1fr/);
  assert.match(small, /\.upper-row\s*\{[\s\S]*?grid-template-columns:\s*200px\s+minmax\(0,\s*1fr\)\s+240px/);
  const mobile = shell.slice(shell.indexOf('@media (max-width: 720px)'));
  assert.match(mobile, /\.upper-row\s*\{[\s\S]*?flex-direction:\s*column/);
});

test('inspector source block is compact and keeps replace action visible', () => {
  const inspector = read('src/components/editor/InspectorPanel.svelte');
  const source = inspector.slice(inspector.indexOf('data-testid="inspector-source-summary"'), inspector.indexOf('</section>', inspector.indexOf('data-testid="inspector-source-summary"')));
  assert.match(source, /class="source-card-head"[\s\S]*?class="source-thumb"[\s\S]*?class="source-card-body"[\s\S]*?data-testid="inspector-replace-btn"/);
  assert.match(source, /title=\{tr\('선택 클립 교체 \(동일길이\)'/);
  assert.ok(!source.includes('선택 클립 교체 (동일길이)\n                </button>'));
  assert.match(inspector, /@media \(max-width: 1100px\)[\s\S]*?\.inspector-tab :global\(svg\)\s*\{[\s\S]*?display:\s*none/);
});

test('narrow status bar separates selection summary and edit tools with stable height', () => {
  const status = read('src/components/editor/EditorStatusBar.svelte');
  const narrow = status.slice(status.indexOf('@media (max-width: 1100px)'), status.indexOf('@media (max-width: 760px)'));
  assert.match(narrow, /\.editor-status-bar\s*\{[\s\S]*?grid-template-rows:\s*20px\s+minmax\(0,\s*1fr\)/);
  assert.match(narrow, /\.editor-status-bar\s*\{[\s\S]*?height:\s*86px/);
  assert.match(narrow, /\.status-actions\s*\{[\s\S]*?flex-wrap:\s*wrap/);
  assert.match(narrow, /\.status-hint\s*\{[\s\S]*?display:\s*none/);
  const mobile = status.slice(status.indexOf('@media (max-width: 760px)'));
  assert.match(mobile, /\.editor-status-bar\s*\{[\s\S]*?height:\s*auto/);
});

test('preview explains loading, gap frames, and load failure instead of staying silently black', () => {
  const viewer = read('src/components/editor/ViewerPanel.svelte');
  assert.match(viewer, /data-testid="preview-loading"[\s\S]*?미리보기 불러오는 중…/);
  assert.match(viewer, /data-testid="preview-gap"[\s\S]*?tr\(`빈 프레임 · F:\$\{previewUrlFrame\} \(클립 없음\)`/);
  assert.match(viewer, /data-testid="preview-error"[\s\S]*?미리보기를 불러오지 못했습니다/);
  assert.match(viewer, /data-testid="preview-retry-btn"[\s\S]*?다시 시도/);
  assert.match(viewer, /function retryPreview\(\)/);
  assert.match(viewer, /onPreviewStatus\?: \(state: 'loading' \| 'ready' \| 'error', detail\?: string\) => void/);
  const shell = read('src/components/editor/EditorShell.svelte');
  assert.match(shell, /onPreviewStatus=\{handlePreviewStatus\}/);
  assert.ok(shell.includes('로드 완료 · 미리보기 준비됨'));
  assert.ok(shell.includes('로드 완료 · 빈 프레임 (클립 없음)'));
  assert.match(shell, /미리보기 로드 실패/);
});
