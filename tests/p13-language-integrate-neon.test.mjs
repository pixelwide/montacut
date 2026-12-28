import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('M-08: language toggle is small, top-right, and wired through shell and export modal', () => {
  const toggle = read('src/components/LanguageToggleButton.svelte');
  assert.match(toggle, /height:\s*24px/);
  assert.match(toggle, /min-width:\s*28px/);
  assert.match(toggle, /data-testid=\{testId\}/);
  assert.match(toggle, /data-language=\{language\}/);
  const shell = read('src/components/editor/EditorShell.svelte');
  assert.match(shell, /<LanguageToggleButton[\s\S]*?\{language\}[\s\S]*?onLanguageChange/);
  assert.match(shell, /<ExportModal[\s\S]*?projectId=\{boot\.project\.project_id\}[\s\S]*?\{language\}/);
  const modal = read('src/components/editor/ExportModal.svelte');
  assert.match(modal, /language\?: Language/);
  assert.match(modal, /const T = \$derived\(language === 'en' \? TEXT\.en : TEXT\.ko\)/);
});

test('p14 new strings have KO/EN dictionaries with identical key sets and English-only EN block', () => {
  const modal = read('src/components/editor/ExportModal.svelte');
  const koMatch = modal.match(/\n    ko: \{([\s\S]*?)\n    \},\n    en: \{/);
  const enMatch = modal.match(/\n    en: \{([\s\S]*?)\n    \},\n  \} as const;/);
  assert.ok(koMatch && enMatch, 'TEXT ko/en blocks missing');
  const keys = (block) => [...block.matchAll(/^\s{6}([A-Za-z0-9_]+):/gm)].map((m) => m[1]).sort();
  const koKeys = keys(koMatch[1]);
  const enKeys = keys(enMatch[1]);
  assert.ok(koKeys.length > 60, `unexpected ko key count ${koKeys.length}`);
  assert.deepEqual(enKeys, koKeys);
  assert.doesNotMatch(enMatch[1], /[\uac00-\ud7a3]/, 'English dictionary must not contain Hangul');
  for (const literal of [
    '클립 없음', '출력 준비 완료', '표준 품질 (medium)',
    '타임라인에 클립이 없어 출력할 수 없습니다', '고급 옵션',
  ]) {
    assert.ok(modal.includes(literal), `missing p14 string ${literal}`);
  }
});

test('I-01: save/output CTA hierarchy uses neutral save and tungsten amber output primary', () => {
  const shell = read('src/components/editor/EditorShell.svelte');
  assert.match(shell, /class="tbtn icon-text"\s+onclick=\{\(\) => handleSave\(\)\}[\s\S]*?data-testid="toolbar-save-btn"/);
  assert.match(shell, /class="tbtn primary icon-text"\s+onclick=\{\(\) => weddingActive \? void openWeddingExportModal\(\) : openExportModal\(\)\}[\s\S]*?data-testid="open-export-modal-btn"/);
  assert.match(shell, /\.tbtn\.primary\s*\{[\s\S]*?var\(--mc-tungsten-amber/);
  assert.match(shell, /\.tbtn\.primary\s*\{[\s\S]*?color:\s*var\(--mc-neutral-950/);
  const app = read('src/app.css');
  for (const token of ['--mc-accent:', '--mc-accent-soft:', '--mc-accent-border:', '--mc-on-accent:']) {
    assert.ok(app.includes(token), `missing accent alias ${token}`);
  }
});

test('I-01: bright blue/lime/teal/cyan accents are consolidated into Neon tokens', () => {
  const stale = ['#60a5fa', '#3b82f6', '#2563eb', '#1d4ed8', '#93c5fd', '#bfdbfe', '#dbeafe', '#84cc16', '#14b8a6', '#0f766e', '#06b6d4', '#cffafe', '#38bdf8', '#172554', '#1e3a8a'];
  for (const file of fs.readdirSync(path.join(ROOT, 'src/components/editor'))) {
    if (!file.endsWith('.svelte')) continue;
    const text = read(`src/components/editor/${file}`);
    for (const hex of stale) {
      assert.ok(!text.includes(hex), `${file} still contains ${hex}`);
    }
  }
});

test('I-02: topbar status strings drop debug fields and duplicate rev/project text', () => {
  const shell = read('src/components/editor/EditorShell.svelte');
  assert.ok(shell.includes("statusBanner = '로드 완료';"));
  assert.ok(shell.includes("statusBanner = tr('편집 완료', 'Edit applied', '編集完了');"));
  assert.ok(shell.includes("statusBanner = '실행 취소';"));
  assert.ok(shell.includes("statusBanner = '다시 실행';"));
  assert.ok(shell.includes("statusBanner = '저장 완료';"));
  assert.ok(!shell.includes('core=${resp.engine_core_ms'));
  assert.ok(!shell.includes('로드 완료 · ${data.project.project_id}'));
  assert.match(shell, /title=\{tr\('프로젝트 개정'[^}]*\)\}>rev \{boot\.project\.current_rev\}<\/span>/);
  assert.ok(!shell.includes('audit_seq}'));
});

test('I-03: preview overlays default OFF and play/pause state is exposed', () => {
  const shell = read('src/components/editor/EditorShell.svelte');
  assert.match(shell, /let showSafeArea = \$state\(false\)/);
  assert.match(shell, /let showTimecode = \$state\(false\)/);
  assert.match(shell, /let showSubtitles = \$state\(false\)/);
  const api = read('src/lib/editor/api.ts');
  assert.match(api, /show_safe_area=\$\{params\.showSafeArea \?\? false\}/);
  assert.match(api, /show_timecode=\$\{params\.showTimecode \?\? false\}/);
  assert.match(api, /show_subtitles=\$\{params\.showSubtitles \?\? false\}/);
  const viewer = read('src/components/editor/ViewerPanel.svelte');
  assert.match(viewer, /data-testid="preview-overlay-safe"/);
  assert.match(viewer, /data-testid="preview-overlay-tc"/);
  assert.match(viewer, /data-testid="preview-overlay-sub"/);
  assert.match(viewer, /isPlaying \? 'pause' : 'play'/);
  assert.match(viewer, /data-play-icon=\{actionId === 'ACT-01' \? \(isPlaying \? 'pause' : 'play'\) : undefined\}/);
});
