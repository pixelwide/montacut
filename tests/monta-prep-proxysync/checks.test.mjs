import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_POLICY,
  checkChannels,
  checkDuration,
  checkFrameAlignment,
  checkFrameRate,
  checkPadding,
  checkSampleRate,
  checkTimecode,
  resolveSampleCount,
} from '../../src/modules/monta-prep-proxysync/scripts/proxy-sync/index.mjs';
import { makeMedia } from './helpers.mjs';

const policy = (overrides = {}) => ({ ...DEFAULT_POLICY, ...overrides });

test('길이 차이: 허용치 이내와 경계값은 통과한다', () => {
  const original = makeMedia({ durationMs: 10000 });
  const within = checkDuration(original, makeMedia({ durationMs: 10010 }), policy({ maxDurationDiffMs: 20 }));
  assert.equal(within.status, '통과');
  assert.equal(within.code, '길이_차이_정상');
  assert.equal(within.details.durationDiffMs, 10);

  const boundary = checkDuration(original, makeMedia({ durationMs: 10020 }), policy({ maxDurationDiffMs: 20 }));
  assert.equal(boundary.status, '통과');
  assert.equal(boundary.details.durationDiffMs, 20);
});

test('길이 차이: 허용치를 초과하면 오류다', () => {
  const original = makeMedia({ durationMs: 10000 });
  const item = checkDuration(original, makeMedia({ durationMs: 10020.5 }), policy({ maxDurationDiffMs: 20 }));
  assert.equal(item.status, '오류');
  assert.equal(item.code, '길이_차이_초과');
  assert.equal(item.details.signedDurationDiffMs, 20.5);
});

test('프레임레이트: 허용 오차 이내는 통과, 초과는 오류다', () => {
  const original = makeMedia({ frameRate: 30 });
  const pass = checkFrameRate(original, makeMedia({ frameRate: 30.0005 }), policy({ frameRateTolerance: 0.001 }));
  assert.equal(pass.status, '통과');
  assert.equal(pass.code, '프레임레이트_일치');

  const fail = checkFrameRate(original, makeMedia({ frameRate: 30.002 }), policy({ frameRateTolerance: 0.001 }));
  assert.equal(fail.status, '오류');
  assert.equal(fail.code, '프레임레이트_불일치');
});

test('샘플레이트: 동일 샘플레이트에서 길이 기반 샘플 수와 일치하면 통과한다', () => {
  const original = makeMedia({ durationMs: 1000, audioSampleRate: 48000 });
  const proxy = makeMedia({ durationMs: 1000, audioSampleRate: 48000 });
  const item = checkSampleRate(original, proxy, policy());
  assert.equal(item.status, '통과');
  assert.equal(item.code, '샘플레이트_동일');
  assert.equal(item.details.diffSamples, 0);
});

test('샘플레이트: 동일 샘플레이트에서 명시 sampleCount가 기대값과 다르면 오류다', () => {
  const original = makeMedia({ durationMs: 1000, audioSampleRate: 48000, sampleCount: 48001 });
  const proxy = makeMedia({ durationMs: 1000, audioSampleRate: 48000 });
  const boundary = checkSampleRate(original, proxy, policy({ maxSampleRoundingSamples: 1 }));
  assert.equal(boundary.status, '통과');

  const mismatch = checkSampleRate(
    makeMedia({ durationMs: 1000, audioSampleRate: 48000, sampleCount: 48010 }),
    proxy,
    policy({ maxSampleRoundingSamples: 1 }),
  );
  assert.equal(mismatch.status, '오류');
  assert.equal(mismatch.code, '샘플_수_불일치');
  assert.equal(mismatch.details.diffSamples, 10);
});

test('샘플레이트 변환: 반올림 오차가 허용치 이내면 통과한다', () => {
  const original = makeMedia({ durationMs: 1000.5, audioSampleRate: 48000 });
  const proxy = makeMedia({ durationMs: 1000.5, audioSampleRate: 44100 });
  const item = checkSampleRate(original, proxy, policy({ maxSampleRoundingSamples: 1 }));
  assert.equal(item.status, '통과');
  assert.equal(item.code, '샘플레이트_변환_정상');
  assert.equal(item.details.converted, true);
  assert.equal(item.details.originalSamples, 48024);
  assert.equal(item.details.expectedProxySamples, 44122);
  assert.equal(item.details.proxySamples, 44122);
  assert.equal(item.details.roundingErrorSamples, 0.05);
});

test('샘플레이트 변환: 반올림 오차가 허용치를 초과하면 오류다', () => {
  const original = makeMedia({ durationMs: 1000.5, audioSampleRate: 48000 });
  const proxy = makeMedia({ durationMs: 1000.5, audioSampleRate: 44100, sampleCount: 44130 });
  const item = checkSampleRate(original, proxy, policy({ maxSampleRoundingSamples: 1 }));
  assert.equal(item.status, '오류');
  assert.equal(item.code, '샘플레이트_반올림_오차');
  assert.equal(item.details.roundingErrorSamples, 7.95);
  assert.equal(item.details.deltaSamples, 8);
});

test('resolveSampleCount는 명시값 우선, 없으면 길이·레이트로 추정한다', () => {
  assert.equal(resolveSampleCount(makeMedia({ durationMs: 1000, audioSampleRate: 48000 })), 48000);
  assert.equal(
    resolveSampleCount(makeMedia({ durationMs: 1000, audioSampleRate: 48000, sampleCount: 47999 })),
    47999,
  );
});

test('채널 구성: 수와 순서가 같으면 통과한다', () => {
  const item = checkChannels(makeMedia(), makeMedia());
  assert.equal(item.status, '통과');
  assert.equal(item.code, '채널_구성_일치');
});

test('채널 다운믹스: 5.1에서 스테레오 L→R은 정상이다', () => {
  const original = makeMedia({ channelCount: 6, channelLayout: ['L', 'R', 'C', 'LFE', 'Ls', 'Rs'] });
  const proxy = makeMedia({ channelCount: 2, channelLayout: ['L', 'R'] });
  const item = checkChannels(original, proxy);
  assert.equal(item.status, '통과');
  assert.equal(item.code, '채널_다운믹스_정상');
});

test('채널 다운믹스: 필수 채널이 빠지면 채널_다운믹스_누락이다', () => {
  const original = makeMedia({ channelCount: 6, channelLayout: ['L', 'R', 'C', 'LFE', 'Ls', 'Rs'] });
  const proxy = makeMedia({ channelCount: 2, channelLayout: ['L', 'C'] });
  const item = checkChannels(original, proxy);
  assert.equal(item.status, '오류');
  assert.equal(item.code, '채널_다운믹스_누락');
  assert.deepEqual(item.details.missing, ['R']);
});

test('채널 다운믹스: 스테레오 순서가 R→L이면 순서 불일치다', () => {
  const original = makeMedia({ channelCount: 6, channelLayout: ['L', 'R', 'C', 'LFE', 'Ls', 'Rs'] });
  const proxy = makeMedia({ channelCount: 2, channelLayout: ['R', 'L'] });
  const item = checkChannels(original, proxy);
  assert.equal(item.status, '오류');
  assert.equal(item.code, '채널_순서_불일치');
});

test('채널 다운믹스: 원본에 L/R 기준 채널이 없으면 누락 오류다', () => {
  const original = makeMedia({ channelCount: 4, channelLayout: ['C', 'LFE', 'Ls', 'Rs'] });
  const proxy = makeMedia({ channelCount: 2, channelLayout: ['L', 'R'] });
  const item = checkChannels(original, proxy);
  assert.equal(item.status, '오류');
  assert.equal(item.code, '채널_다운믹스_누락');
  assert.deepEqual(item.details.missing, ['L', 'R']);
});

test('채널: 같은 수인데 채널이 다르면 채널_누락 오류다', () => {
  const item = checkChannels(
    makeMedia({ channelLayout: ['L', 'R'] }),
    makeMedia({ channelLayout: ['L', 'C'] }),
  );
  assert.equal(item.status, '오류');
  assert.equal(item.code, '채널_누락');
  assert.deepEqual(item.details.missing, ['R']);
  assert.deepEqual(item.details.extra, ['C']);
});

test('채널: 같은 수·같은 채널 집합이지만 순서가 다르면 순서 불일치다', () => {
  const item = checkChannels(
    makeMedia({ channelLayout: ['L', 'R'] }),
    makeMedia({ channelLayout: ['R', 'L'] }),
  );
  assert.equal(item.status, '오류');
  assert.equal(item.code, '채널_순서_불일치');
});

test('채널: 프록시 채널 수가 더 많으면 채널_수_불일치다', () => {
  const item = checkChannels(
    makeMedia({ channelCount: 2, channelLayout: ['L', 'R'] }),
    makeMedia({ channelCount: 3, channelLayout: ['L', 'R', 'C'] }),
  );
  assert.equal(item.status, '오류');
  assert.equal(item.code, '채널_수_불일치');
});

test('채널 다운믹스: 모노 M/C는 정상, 그 외 레이아웃은 누락 오류다', () => {
  const original = makeMedia({ channelCount: 6, channelLayout: ['L', 'R', 'C', 'LFE', 'Ls', 'Rs'] });
  const okM = checkChannels(original, makeMedia({ channelCount: 1, channelLayout: ['M'] }));
  assert.equal(okM.status, '통과');
  assert.equal(okM.code, '채널_다운믹스_정상');

  const okC = checkChannels(original, makeMedia({ channelCount: 1, channelLayout: ['C'] }));
  assert.equal(okC.status, '통과');

  const bad = checkChannels(original, makeMedia({ channelCount: 1, channelLayout: ['L'] }));
  assert.equal(bad.status, '오류');
  assert.equal(bad.code, '채널_다운믹스_누락');
});

test('채널 부분 다운믹스: 부분집합과 순서가 맞으면 통과한다', () => {
  const original = makeMedia({ channelCount: 6, channelLayout: ['L', 'R', 'C', 'LFE', 'Ls', 'Rs'] });
  const proxy = makeMedia({ channelCount: 3, channelLayout: ['L', 'R', 'C'] });
  const item = checkChannels(original, proxy);
  assert.equal(item.status, '통과');
  assert.equal(item.code, '채널_다운믹스_정상');
});

test('채널 부분 다운믹스: 누락 수가 다르면 다운믹스 누락 오류다', () => {
  const original = makeMedia({ channelCount: 6, channelLayout: ['L', 'R', 'C', 'LFE', 'Ls', 'Rs'] });
  const proxy = makeMedia({ channelCount: 3, channelLayout: ['L', 'R', 'X'] });
  const item = checkChannels(original, proxy);
  assert.equal(item.status, '오류');
  assert.equal(item.code, '채널_다운믹스_누락');
});

test('채널 부분 다운믹스: 순서가 다르면 순서 불일치다', () => {
  const original = makeMedia({ channelCount: 6, channelLayout: ['L', 'R', 'C', 'LFE', 'Ls', 'Rs'] });
  const proxy = makeMedia({ channelCount: 3, channelLayout: ['L', 'C', 'R'] });
  const item = checkChannels(original, proxy);
  assert.equal(item.status, '오류');
  assert.equal(item.code, '채널_순서_불일치');
});

test('타임코드: 같으면 통과, 다르면 불일치 오류다', () => {
  const same = checkTimecode(
    makeMedia({ startTimecode: '00:00:00:00' }),
    makeMedia({ startTimecode: '00:00:00:00' }),
  );
  assert.equal(same.status, '통과');
  assert.equal(same.code, '타임코드_일치');

  const diff = checkTimecode(
    makeMedia({ startTimecode: '00:00:00:00' }),
    makeMedia({ startTimecode: '00:00:01:00' }),
  );
  assert.equal(diff.status, '오류');
  assert.equal(diff.code, '타임코드_불일치');
  assert.equal(diff.details.diffMs, 1000);
  assert.equal(diff.details.diffFrames, 30);
});

test('타임코드: 해석 불가능한 값은 형식 오류를 반환한다', () => {
  const item = checkTimecode(
    makeMedia({ startTimecode: '00:00:00:00' }),
    makeMedia({ startTimecode: '00:00:00:99' }),
  );
  assert.equal(item.status, '오류');
  assert.equal(item.code, '타임코드_형식_오류');
});

test('프레임 경계 정렬: 오프셋이 허용치 이내면 통과한다', () => {
  const pass = checkFrameAlignment(makeMedia({ durationMs: 10000, frameRate: 30 }), policy({ maxOffsetMs: 5 }));
  assert.equal(pass.status, '통과');
  assert.equal(pass.code, '프레임_경계_정렬');
  assert.equal(pass.details.alignmentOffsetMs, 0);

  const boundary = checkFrameAlignment(
    makeMedia({ durationMs: 10005, frameRate: 25 }),
    policy({ maxOffsetMs: 5 }),
  );
  assert.equal(boundary.status, '통과');
  assert.equal(boundary.details.alignmentOffsetMs, 5);
});

test('프레임 경계 정렬: 오프셋이 허용치를 초과하면 오류다', () => {
  const item = checkFrameAlignment(
    makeMedia({ durationMs: 10005.1, frameRate: 25 }),
    policy({ maxOffsetMs: 5 }),
  );
  assert.equal(item.status, '오류');
  assert.equal(item.code, '프레임_경계_비정렬');
  assert.ok(item.details.alignmentOffsetMs > 5);
});

test('무음 패딩: 짧지 않으면 불필요하고, 길면 트림 여유를 기록한다', () => {
  const same = checkPadding(makeMedia({ durationMs: 10000 }), makeMedia({ durationMs: 10000 }), policy());
  assert.equal(same.status, '통과');
  assert.equal(same.code, '패딩_불필요');
  assert.equal(same.details.paddingNeededMs, 0);
  assert.equal(same.details.paddingNeededSamples, 0);

  const longer = checkPadding(makeMedia({ durationMs: 10000 }), makeMedia({ durationMs: 10100 }), policy());
  assert.equal(longer.status, '통과');
  assert.equal(longer.details.paddingNeededMs, 0);
  assert.equal(longer.details.trimNeededMs, 100);
});

test('무음 패딩: 부족분이 임계값을 넘으면 경고와 필요 샘플 수를 계산한다', () => {
  const item = checkPadding(
    makeMedia({ durationMs: 10000, audioSampleRate: 48000 }),
    makeMedia({ durationMs: 9960, audioSampleRate: 48000 }),
    policy({ silencePaddingThresholdMs: 0.5 }),
  );
  assert.equal(item.status, '경고');
  assert.equal(item.code, '무음_패딩_필요');
  assert.equal(item.details.paddingNeededMs, 40);
  assert.equal(item.details.paddingNeededSamples, 1920);
});

test('무음 패딩: 샘플 수는 올림 계산하고 임계값 경계는 통과한다', () => {
  const ceilCase = checkPadding(
    makeMedia({ durationMs: 1000, audioSampleRate: 48000 }),
    makeMedia({ durationMs: 999.1, audioSampleRate: 48000 }),
    policy({ silencePaddingThresholdMs: 0 }),
  );
  assert.equal(ceilCase.status, '경고');
  assert.equal(ceilCase.details.paddingNeededMs, 0.9);
  assert.equal(ceilCase.details.paddingNeededSamples, 44);

  const boundary = checkPadding(
    makeMedia({ durationMs: 1000 }),
    makeMedia({ durationMs: 999.5 }),
    policy({ silencePaddingThresholdMs: 0.5 }),
  );
  assert.equal(boundary.status, '통과');
  assert.equal(boundary.details.paddingNeededMs, 0.5);
});

test('무음 패딩: 부동소수점 미세 차이는 0으로 처리한다', () => {
  const item = checkPadding(
    makeMedia({ durationMs: 1000 }),
    makeMedia({ durationMs: 999.9999999999999 }),
    policy({ silencePaddingThresholdMs: 0 }),
  );
  assert.equal(item.status, '통과');
  assert.equal(item.details.paddingNeededMs, 0);
  assert.equal(item.details.paddingNeededSamples, 0);
  assert.equal(item.details.trimNeededMs, 0);
});

test('프레임 경계 정렬: 30fps에서도 허용치 경계 5ms는 통과한다', () => {
  const item = checkFrameAlignment(
    makeMedia({ durationMs: 10005, frameRate: 30 }),
    policy({ maxOffsetMs: 5 }),
  );
  assert.equal(item.status, '통과');
  assert.equal(item.code, '프레임_경계_정렬');
  assert.equal(item.details.alignmentOffsetMs, 5);
});

test('샘플레이트: 동일 레이트에서 원본·프록시 모두 기대 샘플 수와 어긋나면 오류다', () => {
  const original = makeMedia({ durationMs: 1000, audioSampleRate: 48000, sampleCount: 48010 });
  const proxy = makeMedia({ durationMs: 1000, audioSampleRate: 48000, sampleCount: 47990 });
  const item = checkSampleRate(original, proxy, policy({ maxSampleRoundingSamples: 1 }));
  assert.equal(item.status, '오류');
  assert.equal(item.code, '샘플_수_불일치');
  assert.equal(item.details.diffSamples, 10);
});
