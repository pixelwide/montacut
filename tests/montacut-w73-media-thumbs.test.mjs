import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createPreviewFailures } from '../src/modules/montacut-workflow.mjs';

const timeline = readFileSync(new URL('../src/components/editor/TimelineDom.svelte', import.meta.url), 'utf8');
const board = readFileSync(new URL('../src/components/editor/WorkflowBoard.svelte', import.meta.url), 'utf8');

test('timeline filmstrip keys preview URLs by clip media identity and retries failed extraction', () => {
  assert.match(timeline, /function clipMediaRevision\(clip: JsonClip\)/);
  for (const field of ['clip.clip_id', 'clip.asset_id', 'asset?.rel_path', 'asset?.content_sha256']) {
    assert.ok(timeline.includes(field), `missing clip media identity field: ${field}`);
  }
  assert.match(timeline, /revision: clipMediaRevision\(clip\)/);
  assert.match(timeline, /const delays = \[250, 750, 1500\]/);
  assert.match(timeline, /attempt >= 3/);
  assert.match(timeline, /onDestroy\(\(\) =>/);
  assert.match(timeline, /class:loaded=\{filmstripThumbStates\[thumbKey\] === 'loaded'\}/);
  assert.match(timeline, /class="thumb-loading"/);
});

test('workflow media previews accept paths without known image extensions and videos use metadata preload', () => {
  assert.match(board, /onerror=\{imageFailed\}/);
  assert.match(board, /previewImageSource\(slot\.previewThumbnail, slot\.previewFile\)/);
  assert.match(board, /preload="metadata"/);
  assert.match(board, /\/api\/workflow\/cut-thumbnail/);
  assert.match(board, /poster=\{cutThumbnailPoster\(/);
  assert.match(board, /isPlaceholderThumb/);
  assert.match(board, /preview-failed/);
  assert.doesNotMatch(board, /<span class="slot-thumb still"[^>]*>[\s\S]*?\{#if slot\.state === 'unborn'/);
});

test('preview classification respects MIME, signed paths and failed thumbnails', async () => {
  const { stripTypeScriptTypes } = await import('node:module');
  const helpers = board.slice(board.indexOf('  function mediaUrl'), board.indexOf('  function previewAsset'));
  const create = new Function('SvelteSet', 'createPreviewFailures', 'onDestroy', stripTypeScriptTypes(helpers) +
    'return { previewImageSource, isPlayablePreview, imageFailed, previewVideoSource, videoFailed, previewFailed }');
  const { previewImageSource, isPlayablePreview, imageFailed, previewVideoSource, videoFailed, previewFailed } = create(Set, createPreviewFailures, () => {});
  for (const file of ['blob:https://montacut.test/id', 'data:video/mp4,abc.png', 'clip.mp4?token=a#b', '/stream']) {
    assert.equal(previewImageSource(null, file), null);
    assert.equal(isPlayablePreview(file), true);
  }
  assert.equal(previewImageSource(null, 'data:image/png,abc.mp4'), 'data:image/png,abc.mp4');
  for (const audio of ['mix.wav?q=1', 'data:audio/mp3,abc.png']) {
    assert.equal(previewImageSource(audio, audio), null);
    assert.equal(isPlayablePreview(audio), false);
  }
  const url = previewImageSource('cover', 'clip.mp4');
  assert.equal(url, '/media/cover');
  imageFailed({ currentTarget: { getAttribute: () => url } });
  assert.equal(previewImageSource('cover', 'clip.mp4'), null);
  assert.equal(previewVideoSource({ thumbnail: 'cover' }), url);
  assert.equal(previewVideoSource({ thumbnail: 'cover', file: url }), url);
  const sameUnknownUrl = { thumbnail: 'cover', file: 'cover' };
  const sameUrl = '/media/cover';
  assert.equal(previewImageSource(sameUnknownUrl.thumbnail, sameUnknownUrl.file), null);
  assert.equal(previewVideoSource(sameUnknownUrl), sameUrl);
  videoFailed({ currentTarget: { getAttribute: () => sameUrl } });
  assert.equal(previewVideoSource(sameUnknownUrl), null);
  const preview = { thumbnail: 'cover', file: 'clip.mp4' };
  assert.equal(previewVideoSource(preview), '/media/clip.mp4');
  videoFailed({ currentTarget: { getAttribute: () => '/media/clip.mp4' } });
  assert.equal(previewVideoSource(preview), null);
  const syntheticThumb = 'data:image/svg+xml;charset=utf-8,%3Csvg%3E';
  assert.equal(previewImageSource(syntheticThumb, 'generated/S02_v1.mp4'), null);
  assert.equal(previewImageSource(syntheticThumb, 'stills/fallback_04.jpg'), '/media/stills/fallback_04.jpg');
  const failedPreview = { thumbnail: syntheticThumb, file: 'generated/broken.mp4' };
  assert.equal(previewFailed(failedPreview), false);
  videoFailed({ currentTarget: { getAttribute: () => '/media/generated/broken.mp4' } });
  assert.equal(previewFailed(failedPreview), true);
});

test('filmstrip replaces the image on revision changes and disposes its retry', () => {
  assert.match(timeline, /as frame, idx \(filmstripThumbKey\(clip, frame, idx\)/);
  assert.match(timeline, /use:trackThumb=\{thumbKey\}/);
  assert.match(timeline, /destroy\(\)[\s\S]*?clearTimeout\(timer\)[\s\S]*?filmstripRetryTimers.delete\(img\)/);
});

test('duplicate frame slots retain independent loading state after destroy', () => {
  const keyBody = timeline.match(/function filmstripThumbKey[^\n]+\{\n([^}]+\}.*;)/)[1];
  const action = timeline.slice(timeline.indexOf('function trackThumb'), timeline.indexOf('function loadFilmstripThumb'));
  const states = {};
  const [key, track] = Function('clipMediaRevision', 'filmstripThumbStates', 'filmstripRetryTimers',
    `return [(clip, frame, idx) => { ${keyBody} }, ${action.replace('img: HTMLImageElement, key: string', 'img, key')}]`
  )(() => 'clip', states, new Map());
  const first = key({}, 7, 0);
  const second = key({}, 7, 1);
  states[first] = 'loading';
  states[second] = 'loaded';
  assert.equal(states[first], 'loading');
  track({}, first).destroy();
  assert.equal(states[second], 'loaded');
  assert.equal(states[first], undefined);
});
