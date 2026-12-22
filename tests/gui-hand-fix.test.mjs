import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('timeline and media bin right-click expose a sound-align context menu item', () => {
  const timeline = read('src/components/editor/TimelineDom.svelte');
  assert.match(timeline, /data-testid="timeline-context-menu"/);
  assert.match(timeline, /data-testid="timeline-sound-align-menu-item"/);
  assert.match(timeline, /oncontextmenu=\{\(e\) => openClipContextMenu\(e, clip\)\}/);
  assert.match(timeline, /onSoundAlign\?\.\(ids\)/);
  const mediaBin = read('src/components/editor/MediaBin.svelte');
  assert.match(mediaBin, /data-testid="media-bin-context-menu"/);
  assert.match(mediaBin, /data-testid="media-bin-sound-align-menu-item"/);
  assert.match(mediaBin, /oncontextmenu=\{\(e\) => openAssetContextMenu\(e, asset\)\}/);
});

test('Cmd+Q is wired to the quit endpoint before modal/input guards', () => {
  const shell = read('src/components/editor/EditorShell.svelte');
  assert.match(shell, /quitApplication/);
  assert.match(shell, /isQuitShortcut\(ev\)/);
  assert.ok(shell.indexOf('if (isQuitShortcut(ev))') < shell.indexOf('if (conflictState?.open || keymapModalOpen'));
  const api = read('src/lib/editor/api.ts');
  assert.match(api, /\/api\/quit/);
  const server = read('desktop/src/server.rs');
  assert.match(server, /\.route\("\/api\/quit", post\(api_quit\)\)/);
});

test('GUI render output default is based on an absolute out_dir (no out/renders nesting)', () => {
  const server = read('desktop/src/server.rs');
  assert.match(server, /fn resolve_server_out_dir/);
  assert.match(server, /let out_dir = server_out_dir\(&state\);/);
  const modal = read('src/components/editor/ExportModal.svelte');
  assert.ok(modal.includes('/renders'));
});

test('blocked pre-render gate still enters local export modal from header and toolbar', () => {
  const shell = read('src/components/editor/EditorShell.svelte');
  assert.match(shell, /function openExportModal\(\)/);
  assert.match(shell, /data-testid="export-blocked-btn"[\s\S]*?onclick=\{\(\) => openExportModal\(\)\}/);
  assert.match(shell, /onclick=\{\(\) => openExportModal\(\)\}[\s\S]*?data-testid="open-export-modal-btn"/);
  const modal = read('src/components/editor/ExportModal.svelte');
  assert.match(modal, /\{#if open\}[\s\S]*?data-testid="export-modal"/);
  assert.match(modal, /preRenderGate\.ok \? 'PASS' : 'BLOCKED'/);
});
test('macOS native activation uses NSApp.activate on macOS 14+ and makes main window key', () => {
  const pw = read('desktop/src/platform_window.rs');
  assert.match(pw, /sel!\(activate\)/);
  assert.match(pw, /respondsToSelector: activate_sel/);
  assert.match(pw, /msg_send!\[app, activate\]/);
  assert.match(pw, /activateWithOptions: 1_usize/);
  assert.match(pw, /makeKeyWindow/);
});
