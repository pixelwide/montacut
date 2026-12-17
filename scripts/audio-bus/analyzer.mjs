// 멀티트랙 오디오 버스·라우팅 행렬 정합 검사기 핵심 로직.

import {
  EPSILON,
  FULL_SCALE,
  applyPan,
  channelCompatibility,
  convertChannels,
  dbToLinear,
  headroomDb,
  isClipping,
  peakOf,
  round,
} from './audio.mjs';
import { detectCycles, findReachableTargets } from './graph.mjs';

export const SCHEMA_VERSION = '1.0';

export const REASON_CODES = {
  INVALID_INPUT: { label: '입력 형식 오류', severity: 'error' },
  DUPLICATE_ID: { label: '중복 ID', severity: 'error' },
  INVALID_CHANNELS: { label: '잘못된 채널 수', severity: 'error' },
  INVALID_GAIN: { label: '잘못된 게인 값', severity: 'error' },
  INVALID_PAN: { label: '잘못된 팬 값', severity: 'error' },
  INVALID_BUS_TYPE: { label: '잘못된 버스 유형', severity: 'error' },
  NO_MASTER: { label: '마스터 버스 없음', severity: 'error' },
  UNKNOWN_ROUTE_NODE: { label: '알 수 없는 라우팅 노드', severity: 'error' },
  INVALID_ROUTE: { label: '잘못된 라우팅', severity: 'error' },
  CYCLE_ROUTING: { label: '순환 라우팅', severity: 'error' },
  NO_CYCLE: { label: '순환 라우팅 없음', severity: 'pass' },
  MASTER_UNREACHABLE: { label: '마스터 미도달', severity: 'error' },
  MASTER_REACHABLE: { label: '마스터 도달 가능', severity: 'pass' },
  BUS_UNREACHABLE: { label: '버스 마스터 미연결', severity: 'warning' },
  EMPTY_ROUTING: { label: '빈 라우팅', severity: 'warning' },
  CHANNEL_MISMATCH: { label: '채널 수 불일치', severity: 'error' },
  CHANNEL_UP_MIX: { label: '모노→스테레오 업믹스', severity: 'warning' },
  CHANNEL_MATCH: { label: '채널 수 일치', severity: 'pass' },
  SOLO_PRIORITY: { label: '솔로 우선 적용', severity: 'pass' },
  PRE_FADER_INDEPENDENT: { label: '프리페이더 뮤트 독립', severity: 'pass' },
  CLIPPING_RISK: { label: '클리핑 위험', severity: 'warning' },
  NO_CLIPPING: { label: '클리핑 없음', severity: 'pass' },
};

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isValidChannelCount(value) {
  return Number.isInteger(value) && (value === 1 || value === 2);
}

function makeFinding(severity, code, message, refs = []) {
  const meta = REASON_CODES[code];
  return {
    severity,
    code,
    label: meta ? meta.label : code,
    message,
    refs: Array.isArray(refs) ? refs : [],
  };
}

function emptyResult(input) {
  return {
    schemaVersion: SCHEMA_VERSION,
    id: isPlainObject(input) && typeof input.id === 'string' ? input.id : 'unknown',
    name: isPlainObject(input) && typeof input.name === 'string' ? input.name : '',
    status: 'error',
    summary: { errors: 0, warnings: 0, passes: 0 },
    findings: [],
    audibleTracks: [],
    silentTracks: [],
    cycles: [],
    reachability: {},
    masterPeak: {
      max: 0,
      headroomDb: null,
      clippingRisk: false,
      ceiling: FULL_SCALE,
      perMaster: {},
    },
    stats: { trackCount: 0, busCount: 0, routeCount: 0, audibleCount: 0, silentCount: 0 },
  };
}

function finalize(result, findings) {
  const errors = findings.filter((f) => f.severity === 'error').length;
  const warnings = findings.filter((f) => f.severity === 'warning').length;
  const passes = findings.filter((f) => f.severity === 'pass').length;
  result.findings = findings;
  result.summary = { errors, warnings, passes };
  result.status = errors > 0 ? 'error' : warnings > 0 ? 'warning' : 'pass';
  return result;
}

export function analyzeBusMatrix(input) {
  const result = emptyResult(input);
  const findings = [];

  if (!isPlainObject(input)) {
    findings.push(makeFinding('error', 'INVALID_INPUT', '입력이 JSON 객체가 아닙니다.'));
    return finalize(result, findings);
  }

  const rawTracks = Array.isArray(input.tracks) ? input.tracks : null;
  const rawBuses = Array.isArray(input.buses) ? input.buses : null;
  const rawRoutes = Array.isArray(input.routes) ? input.routes : null;

  if (rawTracks === null) {
    findings.push(makeFinding('error', 'INVALID_INPUT', 'tracks 배열이 필요합니다.', ['tracks']));
  }
  if (rawBuses === null) {
    findings.push(makeFinding('error', 'INVALID_INPUT', 'buses 배열이 필요합니다.', ['buses']));
  }
  if (rawRoutes === null) {
    findings.push(makeFinding('error', 'INVALID_INPUT', 'routes 배열이 필요합니다.', ['routes']));
  }

  const tracks = [];
  const buses = [];
  const nodeById = new Map();

  // 트랙 정규화
  for (const [index, raw] of (rawTracks || []).entries()) {
    if (!isPlainObject(raw) || typeof raw.id !== 'string' || raw.id.length === 0) {
      findings.push(makeFinding('error', 'INVALID_INPUT', `트랙 #${index}에 유효한 id가 없습니다.`, [`tracks[${index}]`]));
      continue;
    }
    if (nodeById.has(raw.id)) {
      findings.push(makeFinding('error', 'DUPLICATE_ID', `노드 ID가 중복되었습니다: ${raw.id}`, [raw.id]));
      continue;
    }

    let channels = raw.channels === undefined ? 2 : raw.channels;
    if (!isValidChannelCount(channels)) {
      findings.push(
        makeFinding('error', 'INVALID_CHANNELS', `트랙 ${raw.id}의 채널 수가 1 또는 2가 아닙니다: ${String(channels)}`, [raw.id]),
      );
      channels = 2;
    }

    let gainDb = raw.gainDb === undefined ? 0 : raw.gainDb;
    if (typeof gainDb !== 'number' || !Number.isFinite(gainDb)) {
      findings.push(makeFinding('error', 'INVALID_GAIN', `트랙 ${raw.id}의 gainDb가 유한한 숫자가 아닙니다.`, [raw.id]));
      gainDb = 0;
    }

    let pan = raw.pan === undefined ? 0 : raw.pan;
    if (typeof pan !== 'number' || !Number.isFinite(pan)) {
      findings.push(makeFinding('error', 'INVALID_PAN', `트랙 ${raw.id}의 pan이 유한한 숫자가 아닙니다.`, [raw.id]));
      pan = 0;
    } else if (pan < -1 || pan > 1) {
      findings.push(makeFinding('error', 'INVALID_PAN', `트랙 ${raw.id}의 pan이 [-1, 1] 범위를 벗어났습니다: ${pan}`, [raw.id]));
      pan = Math.max(-1, Math.min(1, pan));
    }

    const node = {
      id: raw.id,
      kind: 'track',
      name: typeof raw.name === 'string' ? raw.name : raw.id,
      channels,
      gainDb,
      pan,
      solo: Boolean(raw.solo),
      mute: Boolean(raw.mute),
    };
    tracks.push(node);
    nodeById.set(node.id, node);
  }

  // 버스 정규화
  for (const [index, raw] of (rawBuses || []).entries()) {
    if (!isPlainObject(raw) || typeof raw.id !== 'string' || raw.id.length === 0) {
      findings.push(makeFinding('error', 'INVALID_INPUT', `버스 #${index}에 유효한 id가 없습니다.`, [`buses[${index}]`]));
      continue;
    }
    if (nodeById.has(raw.id)) {
      findings.push(makeFinding('error', 'DUPLICATE_ID', `노드 ID가 중복되었습니다: ${raw.id}`, [raw.id]));
      continue;
    }

    let channels = raw.channels === undefined ? 2 : raw.channels;
    if (!isValidChannelCount(channels)) {
      findings.push(
        makeFinding('error', 'INVALID_CHANNELS', `버스 ${raw.id}의 채널 수가 1 또는 2가 아닙니다: ${String(channels)}`, [raw.id]),
      );
      channels = 2;
    }

    let gainDb = raw.gainDb === undefined ? 0 : raw.gainDb;
    if (typeof gainDb !== 'number' || !Number.isFinite(gainDb)) {
      findings.push(makeFinding('error', 'INVALID_GAIN', `버스 ${raw.id}의 gainDb가 유한한 숫자가 아닙니다.`, [raw.id]));
      gainDb = 0;
    }

    let type = raw.type === undefined ? 'submix' : raw.type;
    if (type !== 'master' && type !== 'submix') {
      findings.push(
        makeFinding('error', 'INVALID_BUS_TYPE', `버스 ${raw.id}의 type이 master 또는 submix가 아닙니다: ${String(type)}`, [raw.id]),
      );
      type = 'submix';
    }

    const node = {
      id: raw.id,
      kind: 'bus',
      type,
      name: typeof raw.name === 'string' ? raw.name : raw.id,
      channels,
      gainDb,
      solo: Boolean(raw.solo),
      mute: Boolean(raw.mute),
    };
    buses.push(node);
    nodeById.set(node.id, node);
  }

  const masters = buses.filter((bus) => bus.type === 'master');
  const masterIds = masters.map((bus) => bus.id);
  if (masters.length === 0) {
    findings.push(makeFinding('error', 'NO_MASTER', '마스터 버스(type: master)가 하나 이상 필요합니다.', ['buses']));
  }

  // 라우팅 정규화
  const routes = [];
  for (const [index, raw] of (rawRoutes || []).entries()) {
    if (!isPlainObject(raw) || typeof raw.from !== 'string' || typeof raw.to !== 'string') {
      findings.push(makeFinding('error', 'INVALID_ROUTE', `라우팅 #${index}에 from/to 문자열이 필요합니다.`, [`routes[${index}]`]));
      continue;
    }
    const fromNode = nodeById.get(raw.from);
    const toNode = nodeById.get(raw.to);
    if (!fromNode || !toNode) {
      const missing = [];
      if (!fromNode) missing.push(raw.from);
      if (!toNode) missing.push(raw.to);
      findings.push(
        makeFinding('error', 'UNKNOWN_ROUTE_NODE', `라우팅 #${index}가 알 수 없는 노드를 참조합니다: ${missing.join(', ')}`, [raw.from, raw.to]),
      );
      continue;
    }
    if (toNode.kind !== 'bus') {
      findings.push(
        makeFinding('error', 'INVALID_ROUTE', `라우팅 #${index}의 도착지는 버스여야 합니다: ${raw.to}`, [raw.from, raw.to]),
      );
      continue;
    }

    let mode = raw.mode === undefined ? 'post' : raw.mode;
    if (mode !== 'pre' && mode !== 'post') {
      findings.push(
        makeFinding('error', 'INVALID_ROUTE', `라우팅 #${index}의 mode가 pre 또는 post가 아닙니다: ${String(mode)}`, [raw.from, raw.to]),
      );
      mode = 'post';
    }

    let gainDb = raw.gainDb === undefined ? 0 : raw.gainDb;
    if (typeof gainDb !== 'number' || !Number.isFinite(gainDb)) {
      findings.push(
        makeFinding('error', 'INVALID_GAIN', `라우팅 #${index}의 gainDb가 유한한 숫자가 아닙니다.`, [raw.from, raw.to]),
      );
      gainDb = 0;
    }

    routes.push({ index, from: raw.from, to: raw.to, mode, gainDb });
  }

  const edges = routes.map((route) => ({ from: route.from, to: route.to }));
  const outgoing = new Map();
  for (const route of routes) {
    if (!outgoing.has(route.from)) outgoing.set(route.from, []);
    outgoing.get(route.from).push(route);
  }

  if ((rawRoutes || []).length === 0) {
    findings.push(makeFinding('warning', 'EMPTY_ROUTING', '라우팅 엣지가 하나도 없습니다.', ['routes']));
  }

  // 순환 라우팅
  const nodeIds = [...nodeById.keys()];
  const cycles = detectCycles(nodeIds, edges);
  if (cycles.length > 0) {
    for (const cycle of cycles) {
      findings.push(
        makeFinding('error', 'CYCLE_ROUTING', `순환 라우팅이 감지되었습니다: ${cycle.join(' → ')}`, cycle),
      );
    }
  } else {
    findings.push(makeFinding('pass', 'NO_CYCLE', '순환 라우팅이 없습니다.', []));
  }
  result.cycles = cycles;

  // 도달 가능성
  const reachability = {};
  let allTracksReachable = tracks.length > 0 && masters.length > 0;
  if (masters.length > 0) {
    for (const track of tracks) {
      const reach = findReachableTargets(track.id, edges, masterIds);
      reachability[track.id] = reach.reachable ? reach.path : null;
      if (!reach.reachable) {
        allTracksReachable = false;
        findings.push(
          makeFinding('error', 'MASTER_UNREACHABLE', `트랙 ${track.id}에서 마스터 버스로 가는 경로가 없습니다.`, [track.id]),
        );
      }
    }
    for (const bus of buses) {
      if (bus.type === 'master') continue;
      const reach = findReachableTargets(bus.id, edges, masterIds);
      if (!reach.reachable) {
        findings.push(
          makeFinding('warning', 'BUS_UNREACHABLE', `서브믹스 버스 ${bus.id}가 마스터 버스에 연결되지 않았습니다.`, [bus.id]),
        );
      }
    }
    if (allTracksReachable) {
      findings.push(makeFinding('pass', 'MASTER_REACHABLE', '모든 트랙이 마스터 버스에 도달할 수 있습니다.', []));
    }
  }
  result.reachability = reachability;

  // 채널 수 정합성
  let channelIssues = 0;
  let channelMatchCount = 0;
  for (const route of routes) {
    const fromNode = nodeById.get(route.from);
    const toNode = nodeById.get(route.to);
    const compat = channelCompatibility(fromNode.channels, toNode.channels);
    if (compat.kind === 'match') {
      channelMatchCount += 1;
    } else if (compat.kind === 'upmix') {
      channelIssues += 1;
      findings.push(
        makeFinding(
          'warning',
          'CHANNEL_UP_MIX',
          `모노 소스 ${route.from} → 스테레오 버스 ${route.to} 구간에 L/R 복제 업믹스 규칙이 적용됩니다.`,
          [route.from, route.to],
        ),
      );
    } else {
      channelIssues += 1;
      findings.push(
        makeFinding(
          'error',
          'CHANNEL_MISMATCH',
          `라우팅 ${route.from} → ${route.to}의 채널 수가 맞지 않습니다 (${fromNode.channels}ch → ${toNode.channels}ch).`,
          [route.from, route.to],
        ),
      );
    }
  }
  if (routes.length > 0 && channelIssues === 0 && channelMatchCount > 0) {
    findings.push(makeFinding('pass', 'CHANNEL_MATCH', '모든 라우팅의 채널 수가 일치합니다.', []));
  }

  // 신호 흐름 및 가청 트랙 계산
  const soloTracks = tracks.filter((track) => track.solo).map((track) => track.id);
  const soloBuses = buses.filter((bus) => bus.solo).map((bus) => bus.id);
  const soloActive = soloTracks.length > 0 || soloBuses.length > 0;

  const masterAccum = new Map();
  for (const master of masters) {
    masterAccum.set(master.id, new Array(master.channels).fill(0));
  }
  const trackPeaks = new Map();
  const silencedBySolo = [];
  const preFaderAudible = [];

  const addSignal = (accum, masterId, signal) => {
    const acc = accum.get(masterId);
    if (!acc) return;
    for (let i = 0; i < acc.length; i += 1) {
      acc[i] += signal[i] || 0;
    }
  };

  const traverseRoute = (route, sourceSignal, sourceNode, track, visited, accum) => {
    const dest = nodeById.get(route.to);
    if (!dest) return;

    const converted = convertChannels(sourceSignal, sourceNode.channels, dest.channels);
    if (!converted) return; // 채널 불일치 구간은 레벨 추정에서 제외

    let signal = converted;
    if (sourceNode.kind === 'track') {
      signal = applyPan(signal, track.pan);
    }
    signal = signal.map((value) => value * dbToLinear(route.gainDb));

    if (dest.mute) return; // 뮤트된 버스는 출력 차단
    signal = signal.map((value) => value * dbToLinear(dest.gainDb));

    if (dest.type === 'master') {
      addSignal(accum, dest.id, signal);
      return;
    }

    if (visited.has(dest.id)) return; // 순환 방어
    const nextVisited = new Set(visited);
    nextVisited.add(dest.id);
    for (const outRoute of outgoing.get(dest.id) || []) {
      traverseRoute(outRoute, signal, dest, track, nextVisited, accum);
    }
  };

  for (const track of tracks) {
    let soloEligible = true;
    if (soloActive) {
      if (track.solo) {
        soloEligible = true;
      } else if (soloBuses.length > 0) {
        soloEligible = findReachableTargets(track.id, edges, soloBuses).reachable;
      } else {
        soloEligible = false;
      }
    }
    if (!soloEligible) {
      silencedBySolo.push(track.id);
      trackPeaks.set(track.id, 0);
      continue;
    }

    const postAllowed = !track.mute || track.solo;
    const trackRoutes = outgoing.get(track.id) || [];
    let usedPreRoute = false;

    const localAccum = new Map();
    for (const master of masters) localAccum.set(master.id, new Array(master.channels).fill(0));

    for (const route of trackRoutes) {
      if (route.mode === 'post' && !postAllowed) continue;
      if (route.mode === 'pre' && track.mute && !track.solo) usedPreRoute = true;

      // 프리페이더는 트랙 페이더(게인)와 뮤트를 우회한다.
      const sourceGain = route.mode === 'pre' ? 1 : dbToLinear(track.gainDb);
      const sourceSignal = new Array(track.channels).fill(sourceGain);
      const visited = new Set([track.id]);
      traverseRoute(route, sourceSignal, track, track, visited, localAccum);
    }

    let trackPeak = 0;
    for (const [masterId, acc] of localAccum) {
      const peak = peakOf(acc);
      if (peak > trackPeak) trackPeak = peak;
      addSignal(masterAccum, masterId, acc);
    }

    trackPeaks.set(track.id, trackPeak);
    if (trackPeak > EPSILON) {
      if (usedPreRoute && track.mute && !track.solo) preFaderAudible.push(track.id);
    }
  }

  const audibleTracks = [];
  const silentTracks = [];
  for (const track of tracks) {
    const peak = trackPeaks.get(track.id) || 0;
    if (peak > EPSILON) audibleTracks.push(track.id);
    else silentTracks.push(track.id);
  }

  result.audibleTracks = audibleTracks;
  result.silentTracks = silentTracks;

  // 솔로 우선 통과 항목
  if (soloActive && silencedBySolo.length > 0) {
    findings.push(
      makeFinding(
        'pass',
        'SOLO_PRIORITY',
        `솔로 상태가 우선 적용되어 비솔로 트랙이 제외되었습니다: ${silencedBySolo.join(', ')}`,
        silencedBySolo,
      ),
    );
  }

  // 프리페이더 뮤트 독립 통과 항목
  for (const trackId of preFaderAudible) {
    findings.push(
      makeFinding(
        'pass',
        'PRE_FADER_INDEPENDENT',
        `뮤트된 트랙 ${trackId}의 프리페이더 센드가 마스터까지 도달했습니다.`,
        [trackId],
      ),
    );
  }

  // 마스터 피크 및 클리핑 위험
  const perMaster = {};
  let maxPeak = 0;
  for (const master of masters) {
    const acc = masterAccum.get(master.id) || new Array(master.channels).fill(0);
    const channels = acc.map((value) => round(value, 6));
    const peak = peakOf(acc);
    if (peak > maxPeak) maxPeak = peak;
    perMaster[master.id] = {
      channels,
      max: round(peak, 6),
    };
  }

  const clippingRisk = isClipping(maxPeak, FULL_SCALE);
  const hr = headroomDb(maxPeak, FULL_SCALE);
  result.masterPeak = {
    max: round(maxPeak, 6),
    headroomDb: hr === null ? null : round(hr, 2),
    clippingRisk,
    ceiling: FULL_SCALE,
    perMaster,
  };

  if (clippingRisk) {
    findings.push(
      makeFinding(
        'warning',
        'CLIPPING_RISK',
        `선형 합산 마스터 피크 ${round(maxPeak, 4)}가 0 dBFS(1.0)를 초과하여 클리핑 위험이 있습니다.`,
        masterIds,
      ),
    );
  } else {
    findings.push(
      makeFinding(
        'pass',
        'NO_CLIPPING',
        `선형 합산 마스터 피크 ${round(maxPeak, 4)}로 클리핑 위험이 없습니다.`,
        masterIds,
      ),
    );
  }

  result.stats = {
    trackCount: tracks.length,
    busCount: buses.length,
    routeCount: routes.length,
    audibleCount: audibleTracks.length,
    silentCount: silentTracks.length,
  };

  return finalize(result, findings);
}
