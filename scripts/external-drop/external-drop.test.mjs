import test from 'node:test';
import assert from 'node:assert/strict';

import {
  EXTERNAL_DROP_SUPPORTED_LABEL,
  buildExternalDropNotice,
  buildExternalDropPlacements,
  buildExternalDropRecipe,
  classifyExternalDropFiles,
  collectDropSnapTargets,
  computeTimelineDropFrame,
  extensionOfPath,
  mediaKindForPath,
  rationalTimeToFramesFloor,
  resolveCompatibleTrackId,
  resolveExternalDropTarget,
  snapDropFrame,
} from '../../src/lib/editor/externalDrop.ts';

const fps = { num: 30, den: 1 };

function makeProject() {
  return {
    timeline: {
      sequence: { fps },
      tracks: [
        { track_id: 'trk_a_guide', kind: 'audio_vocal_guide', order: 3 },
        { track_id: 'trk_a_music', kind: 'audio_bgm', order: 1 },
        { track_id: 'trk_v1', kind: 'video_primary', order: 0 },
      ],
      clips: [
        {
          clip_id: 'clp_a',
          track_id: 'trk_v1',
          tl_range: {
            start: { num: 0, timebase: 30, rate_den: 1 },
            end: { num: 90, timebase: 30, rate_den: 1 },
          },
        },
        {
          clip_id: 'clp_b',
          track_id: 'trk_v1',
          tl_range: {
            start: { num: 120, timebase: 30, rate_den: 1 },
            end: { num: 180, timebase: 30, rate_den: 1 },
          },
        },
      ],
      markers: {
        beats: [{ beat_id: 'B01', time: { num: 240, timebase: 30, rate_den: 1 } }],
        vocal_sync_anchors: [
          { anchor_id: 'A01', song_time: { num: 60, timebase: 30, rate_den: 1 } },
        ],
        reversal_points: [
          { point_id: 'R01', first_frame_time: { num: 180, timebase: 30, rate_den: 1 } },
        ],
      },
    },
  };
}

function makeAsset(id, kind, durationFrames = 60, role = 'other') {
  if (kind === 'audio') {
    return {
      asset_id: id,
      media_kind: 'audio',
      role,
      duration: { num: durationFrames * 1600, timebase: 48000, rate_den: 1 },
    };
  }
  return {
    asset_id: id,
    media_kind: kind,
    role,
    duration: { num: durationFrames, timebase: 30, rate_den: 1 },
  };
}

test('classifies video/audio/image extensions case-insensitively', () => {
  assert.equal(extensionOfPath('/tmp/Clip.MOV'), 'mov');
  assert.equal(mediaKindForPath('a/b/song.WAV'), 'audio');
  assert.equal(mediaKindForPath('photo.PNG'), 'image');
  assert.equal(mediaKindForPath('no-extension'), null);

  const result = classifyExternalDropFiles([
    '/tmp/a.mp4',
    '/tmp/b.m4a',
    '/tmp/c.jpeg',
    '/tmp/d.mkv',
  ]);
  assert.deepEqual(
    result.accepted.map((f) => [f.name, f.mediaKind]),
    [
      ['a.mp4', 'video'],
      ['b.m4a', 'audio'],
      ['c.jpeg', 'image'],
      ['d.mkv', 'video'],
    ]
  );
  assert.deepEqual(result.rejected, []);
});

test('unsupported extensions are rejected with a visible reason, not silently ignored', () => {
  const result = classifyExternalDropFiles([
    '/tmp/clip.mp4',
    '/tmp/notes.txt',
    '/tmp/archive.zip',
    '/tmp/.hidden',
    '',
  ]);
  assert.equal(result.accepted.length, 1);
  assert.equal(result.accepted[0].name, 'clip.mp4');
  assert.equal(result.rejected.length, 4);
  for (const item of result.rejected) {
    assert.match(item.reason, /지원하지 않는 파일 형식/);
    assert.ok(item.reason.includes(EXTERNAL_DROP_SUPPORTED_LABEL));
  }
  assert.match(result.rejected[0].reason, /\.txt/);
  assert.match(result.rejected[1].reason, /\.zip/);
  assert.match(result.rejected[2].reason, /확장자 없음/);
});

test('computes timeline drop frame with 190px track header and clamps at zero', () => {
  // 48px/sec @30fps => 1.6px per frame. 190 header + 160px => 100 frames.
  const frame = computeTimelineDropFrame({
    dropClientX: 350,
    timelineLeftPx: 0,
    pxPerSec: 48,
    fps,
    scrollPx: 0,
  });
  assert.equal(frame, 100);
  // Scrolled right by 48px shifts by 30 frames.
  assert.equal(
    computeTimelineDropFrame({
      dropClientX: 350,
      timelineLeftPx: 0,
      pxPerSec: 48,
      fps,
      scrollPx: 48,
    }),
    130
  );
  // Drop over track header clamps to frame 0.
  assert.equal(
    computeTimelineDropFrame({
      dropClientX: 20,
      timelineLeftPx: 0,
      pxPerSec: 48,
      fps,
      scrollPx: 0,
    }),
    0
  );
});

test('resolves compatible track and falls back away from guides', () => {
  const project = makeProject();
  assert.equal(resolveCompatibleTrackId(project, 'trk_v1', 'video'), 'trk_v1');
  assert.equal(resolveCompatibleTrackId(project, 'trk_v1', 'image'), 'trk_v1');
  // Combined tracks accept both video and audio on the track under the pointer.
  assert.equal(resolveCompatibleTrackId(project, 'trk_v1', 'audio'), 'trk_v1');
  assert.equal(resolveCompatibleTrackId(project, 'trk_a_music', 'video'), 'trk_a_music');
  // Explicit audio guide track is respected when dropped there.
  assert.equal(resolveCompatibleTrackId(project, 'trk_a_guide', 'audio'), 'trk_a_guide');
  // Guide-role assets prefer the matching guide track instead of a general export track.
  assert.equal(resolveCompatibleTrackId(project, 'trk_v1', 'audio', 'vocal_guide'), 'trk_a_guide');
  const guidePlan = buildExternalDropPlacements({
    assets: [makeAsset('ast_guide', 'audio', 30, 'vocal_guide')],
    target: { kind: 'timeline', trackId: null, trackKind: null },
    project,
    playheadFrame: 0,
    pxPerSec: 48,
    scrollPx: 0,
    timelineLeftPx: 0,
    dropClientX: 190 + 48 * 2,
    snapEnabled: false,
    newClipIdSuffix: 'guide',
  });
  assert.equal(guidePlan.placements.length, 1);
  assert.equal(guidePlan.placements[0].DropAssetOverwrite.track_id, 'trk_a_guide');
});

test('collects snap targets and snaps within tolerance deterministically', () => {
  const project = makeProject();
  const targets = collectDropSnapTargets(project, 10, fps);
  const ids = targets.map((t) => t.target_id);
  assert.ok(ids.includes('playhead'));
  assert.ok(ids.includes('clp_a:start'));
  assert.ok(ids.includes('clp_b:end'));
  assert.ok(ids.includes('beat:B01'));
  assert.ok(ids.includes('anchor:A01'));
  assert.ok(ids.includes('rev:R01'));
  assert.equal(snapDropFrame(122, targets, 4, true), 120);
  assert.equal(snapDropFrame(115, targets, 4, true), 115);
  assert.equal(snapDropFrame(122, targets, 4, false), 122);
});

test('media-bin drop registers only and creates no placements', () => {
  const plan = buildExternalDropPlacements({
    assets: [makeAsset('ast_1', 'video')],
    target: { kind: 'media-bin' },
    project: makeProject(),
    pxPerSec: 48,
    scrollPx: 0,
    timelineLeftPx: 0,
    dropClientX: 500,
  });
  assert.deepEqual(plan.placements, []);
  assert.deepEqual(plan.skipped, []);
});

test('timeline drop builds existing DropAssetOverwrite intents sequentially for multiple files', () => {
  const project = makeProject();
  const plan = buildExternalDropPlacements({
    assets: [makeAsset('ast_v1', 'video', 60), makeAsset('ast_v2', 'video', 30)],
    target: { kind: 'timeline', trackId: 'trk_v1', trackKind: 'video_primary' },
    project,
    playheadFrame: 0,
    pxPerSec: 48,
    scrollPx: 0,
    timelineLeftPx: 0,
    dropClientX: 190 + 48 * 2, // 2 seconds = 60 frames
    snapEnabled: false,
    newClipIdSuffix: 't1',
  });
  assert.equal(plan.skipped.length, 0);
  assert.equal(plan.placements.length, 2);
  for (const p of plan.placements) assert.ok('DropAssetOverwrite' in p);

  const first = plan.placements[0].DropAssetOverwrite;
  assert.equal(first.track_id, 'trk_v1');
  assert.equal(first.asset_id, 'ast_v1');
  assert.equal(first.target_time.num, 60);
  assert.equal(first.duration.num, 60);
  assert.deepEqual([first.src_range.start.num, first.src_range.end.num], [0, 60]);
  assert.equal(first.new_clip_id, 'clp_drop_t1_0');

  const second = plan.placements[1].DropAssetOverwrite;
  assert.equal(second.asset_id, 'ast_v2');
  assert.equal(second.target_time.num, 120);
  assert.equal(second.duration.num, 30);
  assert.deepEqual([second.src_range.start.num, second.src_range.end.num], [0, 30]);
  assert.equal(second.new_clip_id, 'clp_drop_t1_1');
});

test('mixed audio/video drop routes each file to compatible track and per-track cursor', () => {
  const project = makeProject();
  const plan = buildExternalDropPlacements({
    assets: [
      makeAsset('ast_v1', 'video', 30),
      makeAsset('ast_a1', 'audio', 60, 'bgm'),
      makeAsset('ast_v2', 'video', 45),
      makeAsset('ast_a2', 'audio', 30, 'bgm'),
    ],
    target: { kind: 'timeline', trackId: 'trk_v1', trackKind: 'video_primary' },
    project,
    playheadFrame: 0,
    pxPerSec: 48,
    scrollPx: 0,
    timelineLeftPx: 0,
    dropClientX: 190 + 48 * 3, // frame 90
    snapEnabled: false,
    newClipIdSuffix: 'mix',
  });
  assert.equal(plan.placements.length, 4);
  const byAsset = Object.fromEntries(
    plan.placements.map((p) => [p.DropAssetOverwrite.asset_id, p.DropAssetOverwrite])
  );
  assert.equal(byAsset.ast_v1.track_id, 'trk_v1');
  assert.equal(byAsset.ast_v2.track_id, 'trk_v1');
  assert.equal(byAsset.ast_a1.track_id, 'trk_v1');
  assert.equal(byAsset.ast_a2.track_id, 'trk_v1');
  assert.equal(byAsset.ast_v1.target_time.num, 90);
  assert.equal(byAsset.ast_a1.target_time.num, 120);
  assert.equal(byAsset.ast_v2.target_time.num, 180);
  assert.equal(byAsset.ast_a2.target_time.num, 225);
});

test('snap applies to the initial drop frame only and skipped reasons are reported', () => {
  const project = makeProject();
  const plan = buildExternalDropPlacements({
    assets: [makeAsset('ast_v1', 'video', 30), makeAsset('ast_sub', 'subtitle', 10)],
    target: { kind: 'timeline', trackId: 'trk_v1' },
    project,
    playheadFrame: 0,
    pxPerSec: 48,
    scrollPx: 0,
    timelineLeftPx: 0,
    dropClientX: 190 + 48 * 4 + 2, // raw ~122f, snaps to clip end 120f
    snapEnabled: true,
    snapToleranceFrames: 4,
    newClipIdSuffix: 'snap',
  });
  assert.equal(plan.placements.length, 1);
  assert.equal(plan.placements[0].DropAssetOverwrite.target_time.num, 120);
  assert.equal(plan.skipped.length, 1);
  assert.match(plan.skipped[0].reason, /지원하지 않는 미디어 종류/);
});

test('fractional asset duration floors to available frames instead of rounding past source end', () => {
  // Repro: a 3-frame 25fps clip is 0.12s = 3.6 frames on a 30fps timeline.
  // Rounding to 4 requested one frame past the asset and the engine rejected
  // the placement with CONFLICT_SOURCE_SHORTAGE (asset added, no clip).
  const project = makeProject();
  const fracAsset = {
    asset_id: 'ast_frac',
    media_kind: 'video',
    role: 'other',
    duration: { num: 3, timebase: 25, rate_den: 1 },
  };
  assert.equal(rationalTimeToFramesFloor(fracAsset.duration, fps), 3);
  const plan = buildExternalDropPlacements({
    assets: [fracAsset, makeAsset('ast_next', 'video', 30)],
    target: { kind: 'timeline', trackId: 'trk_v1', trackKind: 'video_primary' },
    project,
    playheadFrame: 0,
    pxPerSec: 48,
    scrollPx: 0,
    timelineLeftPx: 0,
    dropClientX: 190 + 48 * 2, // frame 60
    snapEnabled: false,
    newClipIdSuffix: 'frac',
  });
  assert.equal(plan.skipped.length, 0);
  assert.equal(plan.placements.length, 2);
  const first = plan.placements[0].DropAssetOverwrite;
  assert.equal(first.target_time.num, 60);
  assert.equal(first.duration.num, 3);
  assert.deepEqual([first.src_range.start.num, first.src_range.end.num], [0, 3]);
  const second = plan.placements[1].DropAssetOverwrite;
  assert.equal(second.target_time.num, 63);
});

test('timeline empty area without a track row still targets a compatible track', () => {
  const project = makeProject();
  const emptyArea = resolveExternalDropTarget({ inTimeline: true });
  assert.deepEqual(emptyArea, { kind: 'timeline', trackId: null, trackKind: null });
  assert.deepEqual(
    resolveExternalDropTarget({ mediaBin: true, inTimeline: true, trackId: 'trk_v1' }),
    { kind: 'media-bin' }
  );
  assert.deepEqual(
    resolveExternalDropTarget({ trackId: 'trk_v1', trackKind: 'video_primary', inTimeline: true }),
    { kind: 'timeline', trackId: 'trk_v1', trackKind: 'video_primary' }
  );
  assert.deepEqual(resolveExternalDropTarget({}), { kind: 'other' });

  const videoPlan = buildExternalDropPlacements({
    assets: [makeAsset('ast_v_empty', 'video', 30)],
    target: emptyArea,
    project,
    playheadFrame: 0,
    pxPerSec: 48,
    scrollPx: 0,
    timelineLeftPx: 0,
    dropClientX: 190 + 48,
    snapEnabled: false,
    newClipIdSuffix: 'emptyarea',
  });
  assert.equal(videoPlan.placements.length, 1);
  assert.equal(videoPlan.placements[0].DropAssetOverwrite.track_id, 'trk_v1');

  const audioPlan = buildExternalDropPlacements({
    assets: [makeAsset('ast_a_empty', 'audio', 30, 'bgm')],
    target: emptyArea,
    project,
    playheadFrame: 0,
    pxPerSec: 48,
    scrollPx: 0,
    timelineLeftPx: 0,
    dropClientX: 190 + 48,
    snapEnabled: false,
    newClipIdSuffix: 'emptyarea',
  });
  assert.equal(audioPlan.placements.length, 1);
  assert.equal(audioPlan.placements[0].DropAssetOverwrite.track_id, 'trk_a_music');
});

test('notice always surfaces unsupported/rejected reasons on screen', () => {
  const notice = buildExternalDropNotice({
    importedCount: 2,
    placedCount: 2,
    rejected: [
      { name: 'notes.txt', reason: '지원하지 않는 파일 형식(.txt)' },
      { name: 'broken.mov', reason: 'ffprobe parse error' },
    ],
  });
  assert.match(notice, /미디어 풀에 등록/);
  assert.match(notice, /타임라인에 2개 배치/);
  assert.match(notice, /notes\.txt: 지원하지 않는 파일 형식\(\.txt\)/);
  assert.match(notice, /broken\.mov: ffprobe parse error/);

  const empty = buildExternalDropNotice({ importedCount: 0, placedCount: 0, rejected: [] });
  assert.match(empty, /가져올 외부 파일이 없습니다/);
});

test('AI/API recipe is deterministic and reuses import + DropAssetOverwrite path', () => {
  const input = {
    paths: ['/tmp/a.mp4', '/tmp/b.wav', '/tmp/readme.txt'],
    target: { kind: 'timeline', trackId: 'trk_v1' },
    assets: [makeAsset('ast_a', 'video', 60), makeAsset('ast_b', 'audio', 30, 'bgm')],
    project: makeProject(),
    playheadFrame: 0,
    pxPerSec: 48,
    scrollPx: 0,
    timelineLeftPx: 0,
    dropClientX: 190 + 48,
    snapEnabled: false,
    newClipIdSuffix: 'recipe',
  };
  const a = buildExternalDropRecipe(input);
  const b = buildExternalDropRecipe(JSON.parse(JSON.stringify(input)));
  assert.equal(JSON.stringify(a), JSON.stringify(b));
  assert.equal(a.kind, 'external-drop');
  assert.equal(a.version, 1);
  assert.deepEqual(a.import.paths, ['/tmp/a.mp4', '/tmp/b.wav']);
  assert.equal(a.rejected.length, 1);
  assert.equal(a.rejected[0].name, 'readme.txt');
  assert.equal(a.placements.length, 2);
  assert.equal(a.placements[0].DropAssetOverwrite.asset_id, 'ast_a');
  assert.equal(a.placements[1].DropAssetOverwrite.asset_id, 'ast_b');
});

test('24fps asset dropped into 30fps timeline snaps src_range to shared 5-frame grid', () => {
  const project = makeProject();
  const asset24 = {
    asset_id: 'ast_24fps',
    media_kind: 'video',
    role: 'other',
    duration: { num: 159, timebase: 24, rate_den: 1 },
  };
  const plan = buildExternalDropPlacements({
    assets: [asset24],
    target: { kind: 'timeline', trackId: 'trk_v1', trackKind: 'video_primary' },
    project,
    playheadFrame: 0,
    pxPerSec: 48,
    scrollPx: 0,
    timelineLeftPx: 0,
    dropClientX: 190,
    snapEnabled: false,
    newClipIdSuffix: 'fps24',
  });
  assert.equal(plan.placements.length, 1);
  const p = plan.placements[0].DropAssetOverwrite;
  assert.equal(p.duration.num, 195);
  assert.deepEqual([p.src_range.start.num, p.src_range.end.num], [0, 195]);
});
