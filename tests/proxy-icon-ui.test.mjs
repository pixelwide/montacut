import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('프록시 상태 아이콘 4종과 선형 아이콘 규격이 EditorIcon에 존재한다', () => {
  const icon = read('src/components/editor/EditorIcon.svelte');
  for (const name of ['proxy-use', 'proxy-original', 'proxy-generating', 'proxy-none']) {
    assert.ok(icon.includes(`'${name}'`), `missing type ${name}`);
    assert.ok(icon.includes(`name === '${name}'`), `missing path ${name}`);
  }
  assert.match(icon, /viewBox="0 0 24 24"/);
  assert.match(icon, /stroke-width="1\.75"/);
  assert.match(icon, /stroke-linecap="round"/);
  assert.match(icon, /stroke-linejoin="round"/);
  for (const name of ['folder-open', 'keyboard', 'compare', 'split-columns', 'split-rows', 'storage', 'review', 'reference', 'copy', 'paste', 'speed', 'style']) {
    assert.ok(icon.includes(`name === '${name}'`), `missing menu icon ${name}`);
  }
});

test('미디어 영역과 하단 상태 구간이 프록시 상태 아이콘·툴팁을 표시한다', () => {
  const bin = read('src/components/editor/MediaBin.svelte');
  assert.match(bin, /import \{ deriveProxyAssetDisplay \} from '\.\.\/\.\.\/modules\/proxy-status-icon-ui\.mjs';/);
  assert.match(bin, /data-testid="asset-proxy-status"[\s\S]*?data-proxy-state=\{proxy\.state\}[\s\S]*?title=\{proxy\.tooltip\}[\s\S]*?<EditorIcon name=\{proxy\.icon\}/);
  assert.match(bin, /data-testid="source-proxy-status"[\s\S]*?title=\{selectedProxyDisplay\.tooltip\}/);
  assert.match(bin, /data-testid="media-import-btn"[\s\S]*?<EditorIcon name="import"/);
  assert.match(bin, /data-testid="media-bin-sound-align-menu-item"[\s\S]*?<EditorIcon name="sound-align"/);

  const status = read('src/components/editor/EditorStatusBar.svelte');
  assert.match(status, /import \{ summarizeProxyIconStatus \} from '\.\.\/\.\.\/modules\/proxy-status-icon-ui\.mjs';/);
  assert.match(status, /data-testid="status-proxy-icon"[\s\S]*?data-proxy-state=\{proxyDisplay\.state\}[\s\S]*?title=\{proxyDisplay\.tooltip\}[\s\S]*?<EditorIcon name=\{proxyDisplay\.icon\}/);
  for (const id of ['range-split-btn', 'range-delete-btn', 'range-ripple-delete-btn', 'range-copy-btn', 'range-paste-btn', 'range-speed-apply-btn', 'range-volume-apply-btn', 'range-style-apply-btn', 'range-export-btn', 'range-clear-btn', 'status-split-btn', 'status-ripple-delete-btn']) {
    const idx = status.indexOf(`data-testid="${id}"`);
    assert.ok(idx >= 0, `missing ${id}`);
    const chunk = status.slice(idx, idx + 420);
    assert.ok(chunk.includes('<EditorIcon'), `${id} should render an icon`);
    assert.ok(chunk.includes('title='), `${id} should have a tooltip`);
  }
});

test('상단 메뉴·파일 메뉴·더보기 메뉴가 아이콘·툴팁·단축키를 병기한다', () => {
  const shell = read('src/components/editor/EditorShell.svelte');
  assert.match(shell, /data-testid="file-menu-btn"[\s\S]*?<EditorIcon name="folder-open"/);
  assert.match(shell, /data-testid="open-proxy-settings-btn"[\s\S]*?data-proxy-state=\{proxyTriggerDisplay\.state\}[\s\S]*?title=\{`\$\{proxyTriggerDisplay\.tooltip\}/);
  const fileStart = shell.indexOf('data-testid="file-menu"');
  const fileEnd = shell.indexOf('</div>', fileStart);
  const fileMenu = shell.slice(fileStart, fileEnd);
  for (const icon of ['folder-open', 'save', 'history']) {
    assert.ok(fileMenu.includes(`<EditorIcon name="${icon}"`), `file menu missing ${icon}`);
  }
  assert.ok(fileMenu.includes('class="menu-shortcut"'));
  const moreStart = shell.indexOf('data-testid="more-menu"');
  const moreEnd = shell.indexOf('</div>\n          {/if}', moreStart);
  const moreMenu = shell.slice(moreStart, moreEnd);
  for (const icon of ['keyboard', 'help', 'compare', 'storage', 'record', 'review', 'user-check', 'reference']) {
    assert.ok(moreMenu.includes(`<EditorIcon name="${icon}"`), `more menu missing ${icon}`);
  }
  assert.ok(moreMenu.includes('class="menu-shortcut"'));
  assert.match(shell, /\{proxyStatus\}/);
});

test('뷰어·타임라인 메뉴와 프록시 설정 모달도 선형 아이콘을 사용한다', () => {
  const viewer = read('src/components/editor/ViewerPanel.svelte');
  assert.match(viewer, /data-testid="preview-split-toggle"[\s\S]*?<EditorIcon name="compare"/);
  assert.match(viewer, /data-testid="preview-split-mode-left_right"[\s\S]*?<EditorIcon name="split-columns"/);
  assert.match(viewer, /data-testid="preview-split-mode-top_bottom"[\s\S]*?<EditorIcon name="split-rows"/);
  for (const [id, icon] of [['preview-overlay-safe', 'safe-area'], ['preview-overlay-tc', 'timecode'], ['preview-overlay-sub', 'subtitle'], ['preview-overlay-visualizer', 'visualizer']]) {
    assert.match(viewer, new RegExp(`data-testid="${id}"[\\s\\S]*?<EditorIcon name="${icon}"`));
  }

  const tl = read('src/components/editor/TimelineDom.svelte');
  for (const id of ['timeline-toggle-enabled-menu-item', 'timeline-detach-audio-menu-item', 'timeline-reattach-audio-menu-item', 'timeline-sound-align-menu-item', 'timeline-replace-menu-item', 'timeline-duplicate-menu-item']) {
    const idx = tl.indexOf(`data-testid="${id}"`);
    assert.ok(idx >= 0, `missing ${id}`);
    const chunk = tl.slice(idx, idx + 520);
    assert.ok(chunk.includes('<EditorIcon'), `${id} should render an icon`);
    assert.ok(chunk.includes('title='), `${id} should have a tooltip`);
  }
  assert.ok(tl.includes('tl-menu-shortcut'));

  const modal = read('src/components/editor/ProxySettingsModal.svelte');
  assert.match(modal, /data-testid="proxy-modal-status-icon"[\s\S]*?<EditorIcon name=\{proxyIcon\.icon\}/);
  assert.match(modal, /data-proxy-state=\{display\.state\}[\s\S]*?title=\{display\.tooltip\}/);
  assert.match(modal, /data-testid="proxy-save-btn"[\s\S]*?<EditorIcon name="save"/);
});
