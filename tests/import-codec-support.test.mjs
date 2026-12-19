import test from 'node:test';
import assert from 'node:assert/strict';

import {
  IMPORT_STATUS,
  IMPORT_STATUSES,
  IMPORT_REASONS,
  IMPORT_LIMITS,
  IMPORT_STATUS_META,
  IMPORT_REASON_HINTS,
  IMPORT_CONTAINERS,
  IMPORT_VIDEO_CODECS,
  IMPORT_AUDIO_CODECS,
  IMPORT_RECIPE_OPS,
  normalizeMediaMeta,
  evaluateMediaSupport,
  summarizeImportBatch,
  serializeImportVerdict,
  deserializeImportVerdict,
  serializeImportSummary,
  deserializeImportSummary,
  runImportCodecRecipe,
} from '../src/modules/import-codec-support.mjs';

const baseReady = {
  id: 'clip-1',
  fileName: 'clip-1.mp4',
  container: 'mp4',
  videoCodec: 'h264',
  audioCodec: 'aac',
  width: 1920,
  height: 1080,
  fps: 30,
  bitrateMbps: 12,
};

test('상수와 상태 메타가 동결되어 있고 모든 상태를 포함한다', () => {
  assert.ok(Object.isFrozen(IMPORT_STATUS));
  assert.ok(Object.isFrozen(IMPORT_STATUSES));
  assert.ok(Object.isFrozen(IMPORT_LIMITS));
  assert.ok(Object.isFrozen(IMPORT_STATUS_META));
  assert.ok(Object.isFrozen(IMPORT_REASON_HINTS));
  assert.deepEqual(IMPORT_STATUSES, ['ready', 'proxy', 'transcode', 'unsupported']);
  for (const status of IMPORT_STATUSES) {
    assert.ok(IMPORT_STATUS_META[status]);
    assert.equal(typeof IMPORT_STATUS_META[status].icon, 'string');
    assert.equal(typeof IMPORT_STATUS_META[status].label, 'string');
  }
  assert.ok(IMPORT_CONTAINERS.includes('mp4'));
  assert.ok(IMPORT_VIDEO_CODECS.includes('hevc'));
  assert.ok(IMPORT_AUDIO_CODECS.includes('opus'));
  assert.deepEqual(IMPORT_RECIPE_OPS, [
    'evaluate',
    'summarize',
    'serialize-verdict',
    'deserialize-verdict',
    'serialize-summary',
    'deserialize-summary',
  ]);
});

test('기본 지원 조합은 ready로 판정되고 UI 한 줄 안내를 포함한다', () => {
  const verdict = evaluateMediaSupport(baseReady);
  assert.equal(verdict.status, IMPORT_STATUS.READY);
  assert.equal(verdict.primaryReason, IMPORT_REASONS.OK);
  assert.deepEqual(verdict.reasons, [IMPORT_REASONS.OK]);
  assert.equal(verdict.proxyRecommended, false);
  assert.equal(verdict.editableNow, true);
  assert.equal(verdict.usableWithProxy, false);
  assert.equal(verdict.needsTranscode, false);
  assert.equal(verdict.supported, true);
  assert.deepEqual(verdict.ui, {
    icon: IMPORT_STATUS_META.ready.icon,
    label: IMPORT_STATUS_META.ready.label,
    tone: IMPORT_STATUS_META.ready.tone,
    hint: IMPORT_REASON_HINTS.OK,
  });
  assert.ok(Object.isFrozen(verdict));
  assert.ok(Object.isFrozen(verdict.reasons));
  assert.ok(Object.isFrozen(verdict.ui));
});

test('컨테이너·영상·오디오 별칭을 정규화한다', () => {
  const meta = normalizeMediaMeta({
    id: '  clip-alias  ',
    container: '.MOV',
    videoCodec: 'H.265',
    audioCodec: 'PCM_S16LE',
    width: '3840',
    height: 2160,
    frameRate: '59.94',
    bitrate: '80',
  });
  assert.equal(meta.id, 'clip-alias');
  assert.equal(meta.container, 'mov');
  assert.equal(meta.videoCodec, 'hevc');
  assert.equal(meta.audioCodec, 'pcm');
  assert.equal(meta.width, 3840);
  assert.equal(meta.height, 2160);
  assert.equal(meta.fps, 59.94);
  assert.equal(meta.bitrateMbps, 80);
  assert.deepEqual(meta.warnings, []);

  assert.equal(normalizeMediaMeta({ container: 'm4v' }).container, 'mp4');
  assert.equal(normalizeMediaMeta({ container: 'm2ts' }).container, 'ts');
  assert.equal(normalizeMediaMeta({ videoCodec: 'avc1' }).videoCodec, 'h264');
  assert.equal(normalizeMediaMeta({ videoCodec: 'hev1' }).videoCodec, 'hevc');
  assert.equal(normalizeMediaMeta({ videoCodec: 'av01' }).videoCodec, 'av1');
  assert.equal(normalizeMediaMeta({ videoCodec: 'prores422hq' }).videoCodec, 'prores');
  assert.equal(normalizeMediaMeta({ audioCodec: 'mp4a' }).audioCodec, 'aac');
  assert.equal(normalizeMediaMeta({ audioCodec: 'vorb' }).audioCodec, 'vorbis');
});

test('해상도·프레임레이트·비트레이트가 높으면 프록시를 권장한다', () => {
  const highRes = evaluateMediaSupport({ ...baseReady, width: 3840, height: 2160 });
  assert.equal(highRes.status, IMPORT_STATUS.PROXY);
  assert.deepEqual(highRes.reasons, [IMPORT_REASONS.PROXY_HIGH_RESOLUTION]);
  assert.equal(highRes.proxyRecommended, true);
  assert.equal(highRes.editableNow, false);
  assert.equal(highRes.usableWithProxy, true);
  assert.equal(highRes.ui.icon, IMPORT_STATUS_META.proxy.icon);

  const portrait = evaluateMediaSupport({ ...baseReady, width: 2160, height: 3840 });
  assert.equal(portrait.status, IMPORT_STATUS.PROXY);
  assert.equal(portrait.primaryReason, IMPORT_REASONS.PROXY_HIGH_RESOLUTION);

  const highFps = evaluateMediaSupport({ ...baseReady, fps: 60 });
  assert.equal(highFps.status, IMPORT_STATUS.PROXY);
  assert.deepEqual(highFps.reasons, [IMPORT_REASONS.PROXY_HIGH_FRAMERATE]);

  const highBitrate = evaluateMediaSupport({ ...baseReady, bitrateMbps: 50 });
  assert.equal(highBitrate.status, IMPORT_STATUS.PROXY);
  assert.deepEqual(highBitrate.reasons, [IMPORT_REASONS.PROXY_HIGH_BITRATE]);

  const all = evaluateMediaSupport({
    ...baseReady,
    width: 7680,
    height: 4320,
    fps: 120,
    bitrateMbps: 200,
  });
  assert.equal(all.status, IMPORT_STATUS.PROXY);
  assert.deepEqual(all.reasons, [
    IMPORT_REASONS.PROXY_HIGH_RESOLUTION,
    IMPORT_REASONS.PROXY_HIGH_FRAMERATE,
    IMPORT_REASONS.PROXY_HIGH_BITRATE,
  ]);
  assert.equal(all.primaryReason, IMPORT_REASONS.PROXY_HIGH_RESOLUTION);
});

test('임계값 경계: 미만은 ready, 같으면 proxy', () => {
  assert.equal(
    evaluateMediaSupport({ ...baseReady, width: 3839, height: 2159, fps: 59.99, bitrateMbps: 49.9 }).status,
    IMPORT_STATUS.READY,
  );
  assert.equal(
    evaluateMediaSupport({ ...baseReady, width: 3840 }).status,
    IMPORT_STATUS.PROXY,
  );
  assert.equal(
    evaluateMediaSupport({ ...baseReady, height: 2160 }).status,
    IMPORT_STATUS.PROXY,
  );
  assert.equal(
    evaluateMediaSupport({ ...baseReady, fps: 60 }).status,
    IMPORT_STATUS.PROXY,
  );
  assert.equal(
    evaluateMediaSupport({ ...baseReady, bitrateMbps: 50 }).status,
    IMPORT_STATUS.PROXY,
  );
});

test('임계값 옵션으로 프록시 기준을 바꿀 수 있다', () => {
  const verdict = evaluateMediaSupport(
    { ...baseReady, width: 1920, height: 1080, fps: 30, bitrateMbps: 12 },
    { proxyMinWidth: 1920, proxyMinHeight: 1080, proxyMinFps: 30, proxyMinBitrateMbps: 10 },
  );
  assert.equal(verdict.status, IMPORT_STATUS.PROXY);
  assert.deepEqual(verdict.reasons, [
    IMPORT_REASONS.PROXY_HIGH_RESOLUTION,
    IMPORT_REASONS.PROXY_HIGH_FRAMERATE,
    IMPORT_REASONS.PROXY_HIGH_BITRATE,
  ]);
  assert.throws(() => evaluateMediaSupport(baseReady, { proxyMinWidth: -1 }), RangeError);
  assert.throws(() => evaluateMediaSupport(baseReady, { proxyMinWidth: 'big' }), RangeError);
  assert.throws(() => evaluateMediaSupport(baseReady, 'bad'), TypeError);
});

test('오디오가 없으면 오디오 코덱이 없어도 ready다', () => {
  const noAudioFlag = evaluateMediaSupport({ ...baseReady, audioCodec: undefined, hasAudio: false });
  assert.equal(noAudioFlag.status, IMPORT_STATUS.READY);
  assert.equal(noAudioFlag.audioCodec, 'none');

  const explicitNone = evaluateMediaSupport({ ...baseReady, audioCodec: 'none' });
  assert.equal(explicitNone.status, IMPORT_STATUS.READY);
  assert.equal(explicitNone.hasAudio, false);
  assert.equal(explicitNone.audioCodec, 'none');
});

test('알 수 없는 코덱과 메타데이터 누락은 변환 필요(transcode)로 구분한다', () => {
  const unknownVideo = evaluateMediaSupport({ ...baseReady, videoCodec: 'mystery-v' });
  assert.equal(unknownVideo.status, IMPORT_STATUS.TRANSCODE);
  assert.equal(unknownVideo.primaryReason, IMPORT_REASONS.VIDEO_CODEC_UNKNOWN);
  assert.equal(unknownVideo.needsTranscode, true);
  assert.equal(unknownVideo.supported, true);

  const unknownAudio = evaluateMediaSupport({ ...baseReady, audioCodec: 'mystery-a' });
  assert.equal(unknownAudio.status, IMPORT_STATUS.TRANSCODE);
  assert.equal(unknownAudio.primaryReason, IMPORT_REASONS.AUDIO_CODEC_UNKNOWN);

  const missingContainer = evaluateMediaSupport({ ...baseReady, container: '' });
  assert.equal(missingContainer.status, IMPORT_STATUS.TRANSCODE);
  assert.equal(missingContainer.primaryReason, IMPORT_REASONS.CONTAINER_MISSING);

  const missingVideo = evaluateMediaSupport({ ...baseReady, videoCodec: null });
  assert.equal(missingVideo.status, IMPORT_STATUS.TRANSCODE);
  assert.equal(missingVideo.primaryReason, IMPORT_REASONS.VIDEO_CODEC_MISSING);

  const missingAudio = evaluateMediaSupport({ ...baseReady, audioCodec: null });
  assert.equal(missingAudio.status, IMPORT_STATUS.TRANSCODE);
  assert.equal(missingAudio.primaryReason, IMPORT_REASONS.AUDIO_CODEC_MISSING);

  const missingBoth = evaluateMediaSupport({
    container: 'mp4',
    videoCodec: '',
    audioCodec: '',
  });
  assert.equal(missingBoth.status, IMPORT_STATUS.TRANSCODE);
  assert.deepEqual(missingBoth.reasons, [
    IMPORT_REASONS.VIDEO_CODEC_MISSING,
    IMPORT_REASONS.AUDIO_CODEC_MISSING,
  ]);
  assert.equal(missingBoth.ui.hint, IMPORT_REASON_HINTS.VIDEO_CODEC_MISSING);
});

test('컨테이너와 코덱 조합이 맞지 않으면 변환 필요(transcode)다', () => {
  const videoMismatch = evaluateMediaSupport({
    ...baseReady,
    container: 'webm',
    videoCodec: 'h264',
    audioCodec: 'opus',
  });
  assert.equal(videoMismatch.status, IMPORT_STATUS.TRANSCODE);
  assert.equal(videoMismatch.primaryReason, IMPORT_REASONS.CONTAINER_VIDEO_MISMATCH);

  const audioMismatch = evaluateMediaSupport({
    ...baseReady,
    container: 'webm',
    videoCodec: 'vp9',
    audioCodec: 'aac',
  });
  assert.equal(audioMismatch.status, IMPORT_STATUS.TRANSCODE);
  assert.equal(audioMismatch.primaryReason, IMPORT_REASONS.CONTAINER_AUDIO_MISMATCH);

  const webmOk = evaluateMediaSupport({
    ...baseReady,
    container: 'webm',
    videoCodec: 'av1',
    audioCodec: 'opus',
  });
  assert.equal(webmOk.status, IMPORT_STATUS.READY);

  const mkvProRes = evaluateMediaSupport({
    ...baseReady,
    container: 'mkv',
    videoCodec: 'prores',
    audioCodec: 'flac',
  });
  assert.equal(mkvProRes.status, IMPORT_STATUS.READY);
});

test('지원하지 않는 컨테이너·코덱은 미지원(unsupported)으로 구분한다', () => {
  for (const container of ['wmv', 'flv', 'ogv', '3gp', 'weird-container']) {
    const verdict = evaluateMediaSupport({ ...baseReady, container });
    assert.equal(verdict.status, IMPORT_STATUS.UNSUPPORTED, container);
    assert.equal(verdict.primaryReason, IMPORT_REASONS.CONTAINER_UNSUPPORTED);
    assert.equal(verdict.supported, false);
  }

  const wmv3 = evaluateMediaSupport({ ...baseReady, videoCodec: 'wmv3' });
  assert.equal(wmv3.status, IMPORT_STATUS.UNSUPPORTED);
  assert.equal(wmv3.primaryReason, IMPORT_REASONS.VIDEO_CODEC_UNSUPPORTED);

  const wma = evaluateMediaSupport({ ...baseReady, audioCodec: 'wma' });
  assert.equal(wma.status, IMPORT_STATUS.UNSUPPORTED);
  assert.equal(wma.primaryReason, IMPORT_REASONS.AUDIO_CODEC_UNSUPPORTED);

  const unsupportedWins = evaluateMediaSupport({
    ...baseReady,
    container: 'mp4',
    videoCodec: null,
    audioCodec: 'wma',
  });
  assert.equal(unsupportedWins.status, IMPORT_STATUS.UNSUPPORTED);
  assert.deepEqual(unsupportedWins.reasons, [
    IMPORT_REASONS.VIDEO_CODEC_MISSING,
    IMPORT_REASONS.AUDIO_CODEC_UNSUPPORTED,
  ]);
});

test('변환 필요 판정은 프록시 권장보다 우선한다', () => {
  const verdict = evaluateMediaSupport({
    ...baseReady,
    videoCodec: 'mystery-v',
    width: 7680,
    height: 4320,
    fps: 120,
    bitrateMbps: 500,
  });
  assert.equal(verdict.status, IMPORT_STATUS.TRANSCODE);
  assert.equal(verdict.proxyRecommended, false);
  assert.deepEqual(verdict.reasons, [IMPORT_REASONS.VIDEO_CODEC_UNKNOWN]);
});

test('음수·비숫자 수치는 0으로 방어하고 warnings에 기록한다', () => {
  const verdict = evaluateMediaSupport({
    ...baseReady,
    width: -1920,
    height: -1080,
    fps: 'abc',
    bitrateMbps: Number.NaN,
  });
  assert.equal(verdict.status, IMPORT_STATUS.READY);
  assert.equal(verdict.width, 0);
  assert.equal(verdict.height, 0);
  assert.equal(verdict.fps, 0);
  assert.equal(verdict.bitrateMbps, 0);
  assert.deepEqual(verdict.warnings.map((w) => w.field), ['width', 'height', 'fps', 'bitrateMbps']);
  assert.ok(verdict.warnings.every((w) => w.code === 'INVALID_NUMERIC'));
  assert.ok(Object.isFrozen(verdict.warnings[0]));

  const negativeButHighOthers = evaluateMediaSupport({
    ...baseReady,
    width: -1,
    height: 2160,
  });
  assert.equal(negativeButHighOthers.status, IMPORT_STATUS.PROXY);
  assert.equal(negativeButHighOthers.width, 0);
  assert.equal(negativeButHighOthers.primaryReason, IMPORT_REASONS.PROXY_HIGH_RESOLUTION);
});

test('단일 판정 입력 방어: 객체가 아니면 TypeError', () => {
  assert.throws(() => evaluateMediaSupport(null), TypeError);
  assert.throws(() => evaluateMediaSupport(undefined), TypeError);
  assert.throws(() => evaluateMediaSupport('mp4'), TypeError);
  assert.throws(() => evaluateMediaSupport([]), TypeError);
  assert.throws(() => normalizeMediaMeta(null), TypeError);
});

test('입력 객체를 변경하지 않는다', () => {
  const input = Object.freeze({ ...baseReady });
  const verdict = evaluateMediaSupport(input);
  assert.equal(verdict.status, IMPORT_STATUS.READY);
  assert.equal(input.width, 1920);
});

test('일괄 가져오기 요약: 상태별 개수·비율·변환 대상 목록', () => {
  const items = [
    baseReady,
    { ...baseReady, id: 'clip-2', fileName: 'clip-2.mov', container: 'mov', width: 3840, height: 2160 },
    { ...baseReady, id: 'clip-3', fileName: 'clip-3.mkv', container: 'mkv', videoCodec: 'mystery-v' },
    { ...baseReady, id: 'clip-4', fileName: 'clip-4.wmv', container: 'wmv' },
  ];
  const summary = summarizeImportBatch(items);
  assert.equal(summary.total, 4);
  assert.equal(summary.evaluatedCount, 4);
  assert.equal(summary.invalidCount, 0);
  assert.deepEqual(summary.counts, { ready: 1, proxy: 1, transcode: 1, unsupported: 1 });
  assert.equal(summary.readyCount, 1);
  assert.equal(summary.proxyCount, 1);
  assert.equal(summary.transcodeCount, 1);
  assert.equal(summary.unsupportedCount, 1);
  assert.equal(summary.readyRatio, 0.25);
  assert.equal(summary.usableRatio, 0.5);
  assert.equal(summary.transcodeRatio, 0.25);
  assert.equal(summary.unsupportedRatio, 0.25);
  assert.equal(summary.transcodeTargets.length, 1);
  assert.equal(summary.transcodeTargets[0].id, 'clip-3');
  assert.equal(summary.transcodeTargets[0].primaryReason, IMPORT_REASONS.VIDEO_CODEC_UNKNOWN);
  assert.equal(summary.proxyTargets.length, 1);
  assert.equal(summary.proxyTargets[0].id, 'clip-2');
  assert.equal(summary.unsupportedTargets.length, 1);
  assert.equal(summary.unsupportedTargets[0].id, 'clip-4');
  assert.equal(summary.items.length, 4);
  assert.ok(Object.isFrozen(summary));
  assert.ok(Object.isFrozen(summary.counts));
  assert.ok(Object.isFrozen(summary.transcodeTargets[0]));
});

test('일괄 요약 방어: null 항목·id 누락·중복 id는 invalid로 기록하고 건너뛴다', () => {
  const items = [
    baseReady,
    null,
    undefined,
    'not-an-object',
    { ...baseReady, id: '   ' },
    { ...baseReady }, // duplicate clip-1
    { ...baseReady, id: 'clip-2', fileName: 'clip-2.mp4' },
    { ...baseReady, id: 'clip-2', fileName: 'clip-2-dup.mp4' },
  ];
  const summary = summarizeImportBatch(items);
  assert.equal(summary.total, 8);
  assert.equal(summary.evaluatedCount, 2);
  assert.equal(summary.invalidCount, 6);
  assert.deepEqual(summary.invalid.map((entry) => entry.reason), [
    'null_entry',
    'null_entry',
    'invalid_entry',
    'missing_id',
    'duplicate_id',
    'duplicate_id',
  ]);
  assert.deepEqual(summary.duplicateIds, ['clip-1', 'clip-2']);
  assert.deepEqual(summary.items.map((v) => v.id), ['clip-1', 'clip-2']);
  assert.equal(summary.items[1].fileName, 'clip-2.mp4');
  assert.equal(summary.readyCount, 2);
  assert.equal(summary.readyRatio, 1);
});

test('일괄 요약: 음수 수치는 0으로 방어되어 프록시로 오판하지 않는다', () => {
  const summary = summarizeImportBatch([
    { ...baseReady, id: 'neg', width: -3840, height: -2160, fps: -60, bitrateMbps: -100 },
  ]);
  assert.equal(summary.evaluatedCount, 1);
  assert.equal(summary.counts.ready, 1);
  assert.equal(summary.items[0].width, 0);
  assert.equal(summary.items[0].warnings.length, 4);
});

test('빈 배열과 잘못된 배열 입력', () => {
  const empty = summarizeImportBatch([]);
  assert.equal(empty.total, 0);
  assert.equal(empty.evaluatedCount, 0);
  assert.equal(empty.readyRatio, 0);
  assert.equal(empty.usableRatio, 0);
  assert.deepEqual(empty.counts, { ready: 0, proxy: 0, transcode: 0, unsupported: 0 });
  assert.deepEqual(empty.items, []);
  assert.deepEqual(empty.transcodeTargets, []);
  assert.throws(() => summarizeImportBatch(null), TypeError);
  assert.throws(() => summarizeImportBatch({}), TypeError);
});

test('판정 결과 직렬화/복원 왕복이 동일하다', () => {
  for (const sample of [
    baseReady,
    { ...baseReady, id: 'proxy', width: 3840, height: 2160 },
    { ...baseReady, id: 'transcode', videoCodec: 'mystery-v', width: -10 },
    { ...baseReady, id: 'unsupported', container: 'wmv' },
  ]) {
    const verdict = evaluateMediaSupport(sample);
    const json = serializeImportVerdict(verdict);
    assert.equal(typeof json, 'string');
    const restored = deserializeImportVerdict(json);
    assert.deepEqual(restored, verdict);
    assert.ok(Object.isFrozen(restored));
    assert.ok(Object.isFrozen(restored.reasons));
    assert.ok(Object.isFrozen(restored.ui));

    const restoredFromObject = deserializeImportVerdict(JSON.parse(json));
    assert.deepEqual(restoredFromObject, verdict);
  }
});

test('판정 직렬화/복원 방어: 잘못된 페이로드 거부', () => {
  const verdict = evaluateMediaSupport(baseReady);
  const json = serializeImportVerdict(verdict);
  const envelope = JSON.parse(json);

  assert.throws(() => deserializeImportVerdict('not json'), TypeError);
  assert.throws(() => deserializeImportVerdict(null), TypeError);
  assert.throws(() => deserializeImportVerdict('[]'), TypeError);
  assert.throws(
    () => deserializeImportVerdict({ ...envelope, version: 99 }),
    RangeError,
  );
  assert.throws(
    () => deserializeImportVerdict({ ...envelope, kind: 'wrong' }),
    RangeError,
  );
  assert.throws(
    () => deserializeImportVerdict({
      version: 1,
      kind: 'import-codec-verdict',
      verdict: { ...envelope.verdict, status: 'nope' },
    }),
    RangeError,
  );
  assert.throws(
    () => deserializeImportVerdict({
      version: 1,
      kind: 'import-codec-verdict',
      verdict: { ...envelope.verdict, reasons: [] },
    }),
    TypeError,
  );
  assert.throws(
    () => deserializeImportVerdict({
      version: 1,
      kind: 'import-codec-verdict',
      verdict: { ...envelope.verdict, primaryReason: 'OTHER' },
    }),
    RangeError,
  );
  assert.throws(
    () => deserializeImportVerdict({
      version: 1,
      kind: 'import-codec-verdict',
      verdict: { ...envelope.verdict, width: -1 },
    }),
    RangeError,
  );
});

test('일괄 요약 직렬화/복원 왕복이 동일하다', () => {
  const summary = summarizeImportBatch([
    baseReady,
    { ...baseReady, id: 'clip-2', width: 3840, height: 2160 },
    null,
    { ...baseReady, id: 'clip-3', container: 'wmv' },
  ]);
  const json = serializeImportSummary(summary);
  const restored = deserializeImportSummary(json);
  assert.deepEqual(restored, summary);
  assert.ok(Object.isFrozen(restored));
  assert.ok(Object.isFrozen(restored.items[0]));

  assert.throws(() => deserializeImportSummary('bad'), TypeError);
  assert.throws(() => deserializeImportSummary({ version: 2, summary }), RangeError);
  assert.throws(() => deserializeImportSummary({ version: 1, kind: 'import-codec-summary', summary: {} }), TypeError);
  assert.throws(
    () => deserializeImportSummary({
      version: 1,
      kind: 'import-codec-summary',
      summary: { ...summary, counts: { ...summary.counts, ready: -1 } },
    }),
    RangeError,
  );
});

test('AI/API 레시피 실행기로 같은 판정·요약·직렬화를 호출한다', () => {
  const verdict = runImportCodecRecipe({ op: 'evaluate', media: baseReady });
  assert.deepEqual(verdict, evaluateMediaSupport(baseReady));

  const summary = runImportCodecRecipe({
    op: 'summarize',
    items: [baseReady, { ...baseReady, id: 'clip-2', container: 'wmv' }],
  });
  assert.deepEqual(
    summary,
    summarizeImportBatch([baseReady, { ...baseReady, id: 'clip-2', container: 'wmv' }]),
  );

  const serialized = runImportCodecRecipe({ op: 'serialize-verdict', verdict });
  const restored = runImportCodecRecipe({ op: 'deserialize-verdict', payload: serialized });
  assert.deepEqual(restored, verdict);

  const summaryJson = runImportCodecRecipe({ op: 'serialize-summary', summary });
  const restoredSummary = runImportCodecRecipe({ op: 'deserialize-summary', payload: summaryJson });
  assert.deepEqual(restoredSummary, summary);

  assert.throws(() => runImportCodecRecipe({ op: 'nope' }), RangeError);
  assert.throws(() => runImportCodecRecipe(null), TypeError);
  assert.throws(() => runImportCodecRecipe({ op: 'evaluate' }), TypeError);
});
