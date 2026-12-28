import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('Neon §0 tokens define neutral dark surfaces and tungsten amber accent', () => {
  const css = read('src/app.css');
  for (const token of [
    '--mc-neutral-950',
    '--mc-neutral-900',
    '--mc-neutral-850',
    '--mc-neutral-800',
    '--mc-text',
    '--mc-text-muted',
    '--mc-tungsten-amber',
    '--mc-tungsten-amber-hover',
    '--mc-tungsten-amber-soft',
    '--mc-border',
  ]) {
    assert.ok(css.includes(token), `missing token ${token}`);
  }
  assert.match(css, /--mc-tungsten-amber:\s*#f2a33c/i);
});

test('ExportModal implements Neon §1 frame, hierarchy, states and post actions', () => {
  const modal = read('src/components/editor/ExportModal.svelte');
  // Frame/size/margins + non-clipping scroll body and fixed footer.
  assert.match(modal, /width:\s*min\(900px,\s*94vw\)/);
  assert.match(modal, /max-height:\s*88vh/);
  assert.match(modal, /flex-direction:\s*column/);
  assert.match(modal, /\.modal-body[\s\S]*?overflow-y:\s*auto/);
  assert.match(modal, /data-testid="export-modal-body"/);
  assert.match(modal, /data-testid="export-modal-footer"/);
  // Info hierarchy + output format/aspect/resolution/fps/bitrate settings.
  for (const id of [
    'export-settings', 'export-settings-summary', 'export-fps-select',
    'export-folder-select-btn', 'export-state-badge',
  ]) {
    assert.ok(modal.includes(`data-testid="${id}"`), `missing ${id}`);
  }
  // M-07: advanced QA collapsed by default, project FPS sync (24fps), folder picker, footer alignment.
  assert.match(modal, /<details class="advanced-qa panel" data-testid="export-advanced-qa">/);
  assert.match(modal, /projectFps/);
  assert.match(modal, /프로젝트 \{projectFpsRounded\}fps 연동/);
  assert.match(modal, /\.footer-actions[\s\S]*?justify-content:\s*flex-end/);
  // State-specific actions: running cancel, failure/cancel retry, success post actions.
  assert.ok(modal.includes('data-testid="export-progress"'));
  assert.ok(modal.includes('data-testid="export-cancel-btn"'));
  assert.ok(modal.includes('data-testid="export-retry-btn"'));
  assert.ok(modal.includes('data-testid="export-result-card"'));
  assert.ok(modal.includes('data-testid="export-result-play-btn"'));
  assert.ok(modal.includes('data-testid="export-result-reveal-btn"'));
  assert.ok(modal.includes('data-testid="export-result-copy-btn"'));
  // Delivery11 Neon blockers: no debug strings in the user result view.
  assert.ok(!modal.includes('data-testid="export-result-qa-details"'));
  assert.ok(!modal.includes('QA 상세 로그'));
  assert.ok(!modal.includes('mode={result.compare_mode}'));
  assert.ok(!modal.includes('elapsed={result.elapsed_ms}'));
  assert.ok(!modal.includes('LOCAL EXPORT'));
  // Existing contracts kept.
  assert.match(modal, /range_start_frame/);
  assert.match(modal, /range_end_frame/);
  assert.match(modal, /preRenderGate\.ok \? 'PASS' : 'BLOCKED'/);
  // B-05 integrated: an empty timeline disables output with a consistent '클립 없음' notice.
  assert.match(modal, /const hasClips = \$derived\(clips\.length > 0\)/);
  assert.match(modal, /hasClips \? \(preRenderGate\.ok \? TX\.gateReady : TX\.gateBlocked\) : TX\.clipNone/);
  assert.match(modal, /타임라인에 클립이 없어 출력할 수 없습니다/);
  assert.ok(modal.includes('출력 준비 완료'));
  assert.ok(modal.includes('표준 품질 (medium)'));
});

test('EditorShell passes project FPS to the export modal', () => {
  const shell = read('src/components/editor/EditorShell.svelte');
  assert.match(shell, /projectFps=\{Math\.round\(boot\.fps_float \|\| 30\)\}/);
});

test('AudioAlignModal unifies light default buttons with dark/amber tokens (M-01)', () => {
  const align = read('src/components/editor/AudioAlignModal.svelte');
  assert.match(align, /var\(--mc-neutral-900/);
  assert.match(align, /var\(--mc-tungsten-amber/);
  assert.match(align, /\.primary-btn[\s\S]*?background:\s*var\(--mc-tungsten-amber/);
  assert.match(align, /button\s*\{[\s\S]*?background:\s*var\(--mc-neutral-800/);
  assert.match(align, /friendlyAlignError/);
  assert.ok(align.includes('data-testid="audio-align-apply"'));
});

test('API/backend expose cancel, reveal, play, folder picker and matching output extension', () => {
  const api = read('src/lib/editor/api.ts');
  for (const fn of ['cancelLocalRender', 'revealRenderPath', 'playRenderPath', 'selectExportFolder']) {
    assert.ok(api.includes(`export async function ${fn}`), `missing ${fn}`);
  }
  const server = read('desktop/src/server.rs');
  for (const route of [
    '/api/render/cancel', '/api/render/reveal', '/api/render/play', '/api/export/select_folder',
  ]) {
    assert.ok(server.includes(`route("${route}"`), `missing route ${route}`);
  }
  const renderHost = read('desktop/src/render_host.rs');
  assert.match(renderHost, /Some\("mov"\) => "mov"/);
  assert.match(renderHost, /Some\("gif"\) => "gif"/);
  const mediaLib = read('engine/crates/montacut-media/src/lib.rs');
  assert.match(mediaLib, /pub fn request_render_cancel/);
  assert.match(mediaLib, /render cancelled/);
});
