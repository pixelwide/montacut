import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeBusMatrix, REASON_CODES, SCHEMA_VERSION } from './analyzer.mjs';
import { getSample } from './samples.mjs';

function codes(result, severity) {
  return result.findings
    .filter((finding) => (severity ? finding.severity === severity : true))
    .map((finding) => finding.code);
}

function makeInput(overrides = {}) {
  return {
    id: 'custom',
    name: '커스텀',
    tracks: [],
    buses: [{ id: 'master', name: '마스터', type: 'master', channels: 2, gainDb: 0, solo: false, mute: false }],
    routes: [],
    ...overrides,
  };
}

function analyzeSample(id) {
  return analyzeBusMatrix(getSample(id));
}

test('정상 샘플: 통과 판정과 통과 항목', () => {
  const result = analyzeSample('normal');
  assert.equal(result.schemaVersion, SCHEMA_VERSION);
  assert.equal(result.status, 'pass');
  assert.equal(result.summary.errors, 0);
  assert.equal(result.summary.warnings, 0);
  assert.deepEqual(codes(result), ['NO_CYCLE', 'MASTER_REACHABLE', 'CHANNEL_MATCH', 'NO_CLIPPING']);
});

test('정상 샘플: 가청 트랙과 마스터 피크', () => {
  const result = analyzeSample('normal');
  assert.deepEqual(result.audibleTracks, ['t_vocal', 't_guitar']);
  assert.deepEqual(result.silentTracks, []);
  assert.ok(Math.abs(result.masterPeak.max - 0.632456) < 1e-6);
  assert.equal(result.masterPeak.clippingRisk, false);
  assert.deepEqual(result.masterPeak.perMaster.master.channels, [0.632456, 0.56921]);
});

test('순환 샘플: CYCLE_ROUTING 오류와 순환 경로 보고', () => {
  const result = analyzeSample('cycle');
  assert.equal(result.status, 'error');
  assert.equal(result.cycles.length, 1);
  assert.deepEqual(result.cycles[0], ['busA', 'busB', 'busA']);
  const cycleFindings = result.findings.filter((f) => f.code === 'CYCLE_ROUTING');
  assert.equal(cycleFindings.length, 1);
  assert.equal(cycleFindings[0].severity, 'error');
  assert.ok(cycleFindings[0].message.includes('busA'));
});

test('순환 샘플: 순환 방어 후에도 마스터 경로 기여는 계산된다', () => {
  const result = analyzeSample('cycle');
  assert.deepEqual(result.audibleTracks, ['t1']);
  assert.ok(Math.abs(result.masterPeak.max - 0.251189) < 1e-6);
});

test('마스터 미도달 샘플: 트랙별 오류와 미연결 버스 경고', () => {
  const result = analyzeSample('master-unreachable');
  assert.equal(result.status, 'error');
  const unreachable = result.findings.filter((f) => f.code === 'MASTER_UNREACHABLE');
  assert.equal(unreachable.length, 2);
  assert.deepEqual(unreachable.map((f) => f.refs[0]), ['t1', 't2']);
  assert.equal(result.findings.filter((f) => f.code === 'BUS_UNREACHABLE').length, 1);
  assert.deepEqual(result.audibleTracks, []);
  assert.equal(result.reachability.t1, null);
  assert.equal(result.reachability.t2, null);
});

test('채널 불일치 샘플: 오류와 업믹스 경고를 함께 분류', () => {
  const result = analyzeSample('channel-mismatch');
  assert.equal(result.status, 'error');
  assert.equal(result.findings.filter((f) => f.code === 'CHANNEL_MISMATCH').length, 1);
  assert.equal(result.findings.filter((f) => f.code === 'CHANNEL_UP_MIX').length, 2);
  assert.equal(result.findings.filter((f) => f.severity === 'warning').length, 2);
});

test('채널 불일치 샘플: 미지원 구간은 레벨 추정에서 제외된다', () => {
  const result = analyzeSample('channel-mismatch');
  assert.deepEqual(result.audibleTracks, ['t_mono']);
  assert.deepEqual(result.silentTracks, ['t_stereo']);
  assert.ok(Math.abs(result.masterPeak.max - 0.251189) < 1e-6);
});

test('솔로 우선 샘플: 솔로 트랙만 가청, 솔로+뮤트는 솔로가 우선', () => {
  const result = analyzeSample('solo-priority');
  assert.equal(result.status, 'pass');
  assert.deepEqual(result.audibleTracks, ['t_lead', 't_bg']);
  assert.deepEqual(result.silentTracks, ['t_pad']);
  assert.ok(codes(result, 'pass').includes('SOLO_PRIORITY'));
  assert.ok(Math.abs(result.masterPeak.max - 0.502377) < 1e-6);
});

test('뮤트+프리페이더 샘플: 프리페이더는 뮤트와 무관, 포스트는 차단', () => {
  const result = analyzeSample('mute-prefader');
  assert.equal(result.status, 'pass');
  assert.deepEqual(result.audibleTracks, ['t_drum', 't_keys']);
  assert.deepEqual(result.silentTracks, ['t_bass']);
  const prePass = result.findings.find((f) => f.code === 'PRE_FADER_INDEPENDENT');
  assert.ok(prePass);
  assert.deepEqual(prePass.refs, ['t_drum']);
  assert.ok(Math.abs(result.masterPeak.max - 0.752376) < 1e-6);
});

test('프리페이더는 트랙 페이더 게인도 우회한다', () => {
  const input = makeInput({
    tracks: [{ id: 't1', channels: 2, gainDb: -60, pan: 0, solo: false, mute: true }],
    routes: [{ from: 't1', to: 'master', mode: 'pre', gainDb: 0 }],
  });
  const result = analyzeBusMatrix(input);
  assert.deepEqual(result.audibleTracks, ['t1']);
  assert.ok(Math.abs(result.masterPeak.max - 1) < 1e-9);
});

test('뮤트된 트랙의 포스트페이더 센드는 차단된다', () => {
  const input = makeInput({
    tracks: [{ id: 't1', channels: 2, gainDb: 0, pan: 0, solo: false, mute: true }],
    routes: [{ from: 't1', to: 'master', mode: 'post', gainDb: 0 }],
  });
  const result = analyzeBusMatrix(input);
  assert.deepEqual(result.audibleTracks, []);
  assert.deepEqual(result.silentTracks, ['t1']);
  assert.equal(result.masterPeak.max, 0);
});

test('클리핑 위험 샘플: 경고 판정과 피크/헤드룸', () => {
  const result = analyzeSample('clipping-risk');
  assert.equal(result.status, 'warning');
  assert.ok(codes(result, 'warning').includes('CLIPPING_RISK'));
  assert.equal(result.masterPeak.max, 3);
  assert.equal(result.masterPeak.clippingRisk, true);
  assert.equal(result.masterPeak.headroomDb, -9.54);
  assert.deepEqual(result.audibleTracks, ['t1', 't2', 't3']);
});

test('빈 라우팅 샘플: 빈 라우팅 경고와 트랙별 미도달 오류', () => {
  const result = analyzeSample('empty-routing');
  assert.equal(result.status, 'error');
  assert.ok(codes(result, 'warning').includes('EMPTY_ROUTING'));
  assert.equal(result.findings.filter((f) => f.code === 'MASTER_UNREACHABLE').length, 2);
  assert.equal(result.masterPeak.max, 0);
  assert.equal(result.masterPeak.headroomDb, null);
  assert.deepEqual(result.audibleTracks, []);
});

test('입력이 객체가 아니면 INVALID_INPUT 오류', () => {
  const result = analyzeBusMatrix(null);
  assert.equal(result.status, 'error');
  assert.deepEqual(codes(result), ['INVALID_INPUT']);
});

test('tracks/buses/routes 배열 누락을 각각 보고한다', () => {
  const result = analyzeBusMatrix({ id: 'broken' });
  const invalid = result.findings.filter((f) => f.code === 'INVALID_INPUT');
  assert.equal(invalid.length, 3);
  assert.ok(codes(result).includes('NO_MASTER'));
});

test('중복 ID는 DUPLICATE_ID 오류', () => {
  const input = makeInput({
    tracks: [
      { id: 'dup', channels: 2, gainDb: 0, pan: 0 },
      { id: 'dup', channels: 2, gainDb: 0, pan: 0 },
    ],
    routes: [{ from: 'dup', to: 'master', mode: 'post', gainDb: 0 }],
  });
  const result = analyzeBusMatrix(input);
  assert.ok(codes(result, 'error').includes('DUPLICATE_ID'));
  assert.equal(result.stats.trackCount, 1);
});

test('마스터 버스가 없으면 NO_MASTER 오류', () => {
  const input = makeInput({
    tracks: [{ id: 't1', channels: 2, gainDb: 0, pan: 0 }],
    buses: [{ id: 'sub', type: 'submix', channels: 2, gainDb: 0 }],
    routes: [{ from: 't1', to: 'sub', mode: 'post', gainDb: 0 }],
  });
  const result = analyzeBusMatrix(input);
  assert.equal(result.status, 'error');
  assert.ok(codes(result, 'error').includes('NO_MASTER'));
  assert.equal(result.findings.filter((f) => f.code === 'MASTER_UNREACHABLE').length, 0);
});

test('알 수 없는 라우팅 노드는 UNKNOWN_ROUTE_NODE 오류', () => {
  const input = makeInput({
    tracks: [{ id: 't1', channels: 2, gainDb: 0, pan: 0 }],
    routes: [{ from: 'ghost', to: 'master', mode: 'post', gainDb: 0 }],
  });
  const result = analyzeBusMatrix(input);
  assert.ok(codes(result, 'error').includes('UNKNOWN_ROUTE_NODE'));
  assert.equal(result.stats.routeCount, 0);
});

test('라우팅 도착지가 트랙이면 INVALID_ROUTE 오류', () => {
  const input = makeInput({
    tracks: [
      { id: 't1', channels: 2, gainDb: 0, pan: 0 },
      { id: 't2', channels: 2, gainDb: 0, pan: 0 },
    ],
    routes: [{ from: 't1', to: 't2', mode: 'post', gainDb: 0 }],
  });
  const result = analyzeBusMatrix(input);
  assert.ok(codes(result, 'error').includes('INVALID_ROUTE'));
});

test('잘못된 버스 유형은 INVALID_BUS_TYPE 오류', () => {
  const input = makeInput({
    buses: [{ id: 'master', type: 'aux', channels: 2, gainDb: 0 }],
  });
  const result = analyzeBusMatrix(input);
  assert.ok(codes(result, 'error').includes('INVALID_BUS_TYPE'));
  assert.ok(codes(result, 'error').includes('NO_MASTER'));
});

test('채널 수/게인/팬 필드 오류를 각각 보고한다', () => {
  const input = makeInput({
    tracks: [{ id: 't1', channels: 3, gainDb: 'loud', pan: 2 }],
    routes: [],
  });
  const result = analyzeBusMatrix(input);
  const errorCodes = codes(result, 'error');
  assert.ok(errorCodes.includes('INVALID_CHANNELS'));
  assert.ok(errorCodes.includes('INVALID_GAIN'));
  assert.ok(errorCodes.includes('INVALID_PAN'));
});

test('라우팅 mode가 pre/post가 아니면 INVALID_ROUTE 오류', () => {
  const input = makeInput({
    tracks: [{ id: 't1', channels: 2, gainDb: 0, pan: 0 }],
    routes: [{ from: 't1', to: 'master', mode: 'sidechain', gainDb: 0 }],
  });
  const result = analyzeBusMatrix(input);
  assert.ok(codes(result, 'error').includes('INVALID_ROUTE'));
});

test('뮤트된 버스는 신호를 차단한다', () => {
  const input = makeInput({
    tracks: [{ id: 't1', channels: 2, gainDb: 0, pan: 0 }],
    buses: [
      { id: 'sub', type: 'submix', channels: 2, gainDb: 0, mute: true },
      { id: 'master', type: 'master', channels: 2, gainDb: 0 },
    ],
    routes: [
      { from: 't1', to: 'sub', mode: 'post', gainDb: 0 },
      { from: 'sub', to: 'master', mode: 'post', gainDb: 0 },
    ],
  });
  const result = analyzeBusMatrix(input);
  assert.deepEqual(result.audibleTracks, []);
  assert.equal(result.masterPeak.max, 0);
});

test('라우팅 게인과 버스 게인이 선형 피크에 반영된다', () => {
  const input = makeInput({
    tracks: [{ id: 't1', channels: 2, gainDb: 0, pan: 0 }],
    buses: [
      { id: 'sub', type: 'submix', channels: 2, gainDb: -6 },
      { id: 'master', type: 'master', channels: 2, gainDb: 0 },
    ],
    routes: [
      { from: 't1', to: 'sub', mode: 'post', gainDb: -6 },
      { from: 'sub', to: 'master', mode: 'post', gainDb: 0 },
    ],
  });
  const result = analyzeBusMatrix(input);
  assert.ok(Math.abs(result.masterPeak.max - 0.251189) < 1e-6);
});

test('스테레오 팬 밸런스가 채널별 피크에 반영된다', () => {
  const input = makeInput({
    tracks: [{ id: 't1', channels: 2, gainDb: 0, pan: -1 }],
    routes: [{ from: 't1', to: 'master', mode: 'post', gainDb: 0 }],
  });
  const result = analyzeBusMatrix(input);
  assert.deepEqual(result.masterPeak.perMaster.master.channels, [1, 0]);
});

test('모노→스테레오 업믹스는 L/R 동일 레벨 복제로 계산된다', () => {
  const input = makeInput({
    tracks: [{ id: 't1', channels: 1, gainDb: -6, pan: 0 }],
    routes: [{ from: 't1', to: 'master', mode: 'post', gainDb: 0 }],
  });
  const result = analyzeBusMatrix(input);
  assert.ok(codes(result, 'warning').includes('CHANNEL_UP_MIX'));
  assert.ok(Math.abs(result.masterPeak.perMaster.master.channels[0] - 0.501187) < 1e-6);
  assert.ok(Math.abs(result.masterPeak.perMaster.master.channels[1] - 0.501187) < 1e-6);
});

test('버스 솔로는 해당 버스에 도달하는 트랙을 가청으로 남긴다', () => {
  const input = makeInput({
    tracks: [
      { id: 't1', channels: 2, gainDb: -12, pan: 0 },
      { id: 't2', channels: 2, gainDb: -12, pan: 0 },
    ],
    buses: [
      { id: 'solo_bus', type: 'submix', channels: 2, gainDb: 0, solo: true },
      { id: 'other', type: 'submix', channels: 2, gainDb: 0 },
      { id: 'master', type: 'master', channels: 2, gainDb: 0 },
    ],
    routes: [
      { from: 't1', to: 'solo_bus', mode: 'post', gainDb: 0 },
      { from: 'solo_bus', to: 'master', mode: 'post', gainDb: 0 },
      { from: 't2', to: 'other', mode: 'post', gainDb: 0 },
      { from: 'other', to: 'master', mode: 'post', gainDb: 0 },
    ],
  });
  const result = analyzeBusMatrix(input);
  assert.deepEqual(result.audibleTracks, ['t1']);
  assert.deepEqual(result.silentTracks, ['t2']);
  assert.ok(codes(result, 'pass').includes('SOLO_PRIORITY'));
});

test('트랙 솔로는 자기 뮤트를 우선한다', () => {
  const input = makeInput({
    tracks: [{ id: 't1', channels: 2, gainDb: 0, pan: 0, solo: true, mute: true }],
    routes: [{ from: 't1', to: 'master', mode: 'post', gainDb: 0 }],
  });
  const result = analyzeBusMatrix(input);
  assert.deepEqual(result.audibleTracks, ['t1']);
  assert.equal(result.masterPeak.max, 1);
});

test('병렬 센드는 선형 합산되어 클리핑 위험을 만든다', () => {
  const input = makeInput({
    tracks: [{ id: 't1', channels: 2, gainDb: 0, pan: 0 }],
    routes: [
      { from: 't1', to: 'master', mode: 'post', gainDb: 0 },
      { from: 't1', to: 'master', mode: 'post', gainDb: 0 },
    ],
  });
  const result = analyzeBusMatrix(input);
  assert.equal(result.masterPeak.max, 2);
  assert.equal(result.status, 'warning');
  assert.ok(codes(result, 'warning').includes('CLIPPING_RISK'));
});

test('마스터 버스 뮤트는 전체 출력을 차단한다', () => {
  const input = makeInput({
    tracks: [{ id: 't1', channels: 2, gainDb: 0, pan: 0 }],
    buses: [{ id: 'master', type: 'master', channels: 2, gainDb: 0, mute: true }],
    routes: [{ from: 't1', to: 'master', mode: 'post', gainDb: 0 }],
  });
  const result = analyzeBusMatrix(input);
  assert.deepEqual(result.audibleTracks, []);
  assert.equal(result.masterPeak.max, 0);
});

test('오류가 경고보다 우선해 상태가 error가 된다', () => {
  const input = makeInput({
    tracks: [
      { id: 't1', channels: 2, gainDb: 0, pan: 0 },
      { id: 't2', channels: 2, gainDb: 0, pan: 0 },
    ],
    buses: [
      { id: 'a', type: 'submix', channels: 2, gainDb: 0 },
      { id: 'b', type: 'submix', channels: 2, gainDb: 0 },
      { id: 'master', type: 'master', channels: 2, gainDb: 0 },
    ],
    routes: [
      { from: 't1', to: 'a', mode: 'post', gainDb: 0 },
      { from: 't2', to: 'a', mode: 'post', gainDb: 0 },
      { from: 'a', to: 'b', mode: 'post', gainDb: 0 },
      { from: 'b', to: 'a', mode: 'post', gainDb: 0 },
      { from: 'a', to: 'master', mode: 'post', gainDb: 0 },
    ],
  });
  const result = analyzeBusMatrix(input);
  assert.equal(result.status, 'error');
  assert.ok(result.summary.errors >= 1);
  assert.ok(result.summary.warnings >= 1);
});

test('모든 판정 항목은 한국어 label과 message를 가진다', () => {
  for (const id of ['normal', 'cycle', 'channel-mismatch', 'clipping-risk']) {
    const result = analyzeSample(id);
    for (const finding of result.findings) {
      assert.ok(REASON_CODES[finding.code], `미등록 코드: ${finding.code}`);
      assert.match(finding.label, /[가-힣]/);
      assert.match(finding.message, /[가-힣]/);
    }
  }
});

test('결과는 JSON 직렬화 가능하고 입력을 변경하지 않는다', () => {
  const input = getSample('normal');
  const snapshot = JSON.stringify(input);
  const result = analyzeBusMatrix(input);
  assert.equal(JSON.stringify(input), snapshot);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result);
});

test('통계와 도달 경로가 정확히 기록된다', () => {
  const result = analyzeSample('normal');
  assert.deepEqual(result.stats, {
    trackCount: 2,
    busCount: 2,
    routeCount: 3,
    audibleCount: 2,
    silentCount: 0,
  });
  assert.deepEqual(result.reachability.t_vocal, ['t_vocal', 'music', 'master']);
  assert.deepEqual(result.reachability.t_guitar, ['t_guitar', 'music', 'master']);
});
