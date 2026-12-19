import test from 'node:test';
import assert from 'node:assert/strict';

import { findGaps } from '../src/modules/monta-timeline-gap-find-nav-ui-prep.mjs';
import { evaluatePreflight } from '../src/modules/monta-export-preflight-missing-media-ui-prep.mjs';
import {
  TIMELINE_HEALTH_WARNING_VERSION,
  TIMELINE_HEALTH_WARNING_KIND,
  TIMELINE_HEALTH_WARNING_VIEW_KIND,
  TIMELINE_HEALTH_WARNING_OPERATION_ID,
  TIMELINE_HEALTH_WARNING_TYPES,
  TIMELINE_HEALTH_WARNING_SEVERITIES,
  TIMELINE_HEALTH_DEFAULT_SEVERITY,
  TIMELINE_HEALTH_SEVERITY_RANK,
  TIMELINE_HEALTH_WARNING_ICONS,
  TIMELINE_HEALTH_SEVERITY_ICONS,
  TIMELINE_HEALTH_STATUS_ICONS,
  TIMELINE_HEALTH_EXPORT_STATUS_ICONS,
  TIMELINE_HEALTH_WARNING_OPERATION,
  TimelineHealthWarningError,
  classifyWarning,
  normalizeWarningFilter,
  buildTimelineHealthWarnings,
  createTimelineHealthWarningState,
  setWarningFilter,
  resetWarningFilter,
  toggleWarningFilterType,
  toggleWarningFilterSeverity,
  getVisibleWarnings,
  countWarnings,
  summarizeTimelineHealthWarnings,
  evaluateTimelineHealthExport,
  setWarningMark,
  ignoreWarning,
  resolveWarning,
  unignoreWarning,
  unresolveWarning,
  clearWarningMark,
  toggleIgnoreWarning,
  toggleResolveWarning,
  selectWarning,
  requestPlayheadMove,
  clearPlayheadRequest,
  recheckTimelineHealthWarnings,
  buildTimelineHealthWarningView,
  queryTimelineHealthWarnings,
  serializeTimelineHealthWarningState,
  deserializeTimelineHealthWarningState,
  getTimelineHealthWarningOperation,
  executeTimelineHealthCommand,
  runTimelineHealthRecipe,
  runTimelineHealthOperation,
} from '../src/modules/timeline-health-warning-ui.mjs';

const makeWarnings = () => [
  {
    type: 'gap',
    trackId: 'v1',
    start: 1000,
    end: 1600,
    clipId: 'c-gap',
    message: 'gap after clip',
  },
  {
    type: 'black-frame',
    trackId: 'v1',
    start: 3000,
    end: 4200,
    clipId: 'c-black',
  },
  {
    type: 'long-silence',
    trackId: 'a1',
    start: 5000,
    end: 9000,
    level: 2,
  },
  {
    type: 'clip-overlap',
    trackId: 'v2',
    start: 2000,
    end: 2500,
    clipIds: ['c1', 'c2'],
  },
  {
    type: 'offline-media',
    trackId: 'v2',
    start: 7000,
    end: 8000,
    clipId: 'c-offline',
    sourcePath: 'media/a.mov',
  },
  {
    type: 'subtitle-overlap',
    trackId: 's1',
    start: 6500,
    end: 6900,
    subtitleIds: ['sub1', 'sub2'],
  },
];

function baseState(extra = {}) {
  return createTimelineHealthWarningState({ warnings: makeWarnings(), ...extra });
}

test('constants and classification defaults cover all six warning types and three severities', () => {
  assert.equal(TIMELINE_HEALTH_WARNING_VERSION, 1);
  assert.equal(TIMELINE_HEALTH_WARNING_KIND, 'timeline-health-warning');
  assert.equal(TIMELINE_HEALTH_WARNING_VIEW_KIND, 'timeline-health-warning-view');
  assert.equal(TIMELINE_HEALTH_WARNING_OPERATION_ID, 'montacut.timeline.healthWarnings');
  assert.deepEqual([...TIMELINE_HEALTH_WARNING_TYPES], [
    'gap', 'black-frame', 'long-silence', 'clip-overlap', 'offline-media', 'subtitle-overlap',
  ]);
  assert.deepEqual([...TIMELINE_HEALTH_WARNING_SEVERITIES], ['blocking', 'warning', 'info']);
  assert.deepEqual({ ...TIMELINE_HEALTH_DEFAULT_SEVERITY }, {
    gap: 'warning',
    'black-frame': 'warning',
    'long-silence': 'info',
    'clip-overlap': 'warning',
    'offline-media': 'blocking',
    'subtitle-overlap': 'warning',
  });
  assert.ok(TIMELINE_HEALTH_SEVERITY_RANK.blocking > TIMELINE_HEALTH_SEVERITY_RANK.warning);
  assert.ok(TIMELINE_HEALTH_SEVERITY_RANK.warning > TIMELINE_HEALTH_SEVERITY_RANK.info);
  for (const type of TIMELINE_HEALTH_WARNING_TYPES) {
    assert.ok(TIMELINE_HEALTH_WARNING_ICONS[type]);
  }
  for (const severity of TIMELINE_HEALTH_WARNING_SEVERITIES) {
    assert.ok(TIMELINE_HEALTH_SEVERITY_ICONS[severity]);
  }
  assert.ok(TIMELINE_HEALTH_STATUS_ICONS.active);
  assert.ok(TIMELINE_HEALTH_STATUS_ICONS.ignored);
  assert.ok(TIMELINE_HEALTH_STATUS_ICONS.resolved);
  assert.ok(TIMELINE_HEALTH_EXPORT_STATUS_ICONS.blocked);
  assert.ok(TIMELINE_HEALTH_EXPORT_STATUS_ICONS.warning);
  assert.ok(TIMELINE_HEALTH_EXPORT_STATUS_ICONS.ok);
});

test('classifyWarning resolves aliases, overrides severity, and rejects unknown values', () => {
  assert.deepEqual(classifyWarning('offline'), {
    type: 'offline-media',
    severity: 'blocking',
    blocking: true,
    severityRank: 3,
    typeLabel: '오프라인 미디어',
    severityLabel: '차단',
    typeIcon: TIMELINE_HEALTH_WARNING_ICONS['offline-media'],
    severityIcon: TIMELINE_HEALTH_SEVERITY_ICONS.blocking,
  });
  assert.equal(classifyWarning('빈 구간').severity, 'warning');
  assert.equal(classifyWarning('long-silence').severity, 'info');
  assert.equal(classifyWarning('long-silence', 'block').severity, 'blocking');
  assert.equal(classifyWarning('gap', '참고').severity, 'info');
  assert.equal(classifyWarning('자막 겹침', 'error').severity, 'blocking');
  assert.throws(() => classifyWarning('unknown-type'), (error) => error instanceof TimelineHealthWarningError && error.code === 'invalid-input');
  assert.throws(() => classifyWarning('gap', 'fatal'), (error) => error.code === 'invalid-input');
});

test('buildTimelineHealthWarnings normalizes explicit results without mutating input', () => {
  const input = { warnings: makeWarnings() };
  const snapshot = JSON.stringify(input);
  const warnings = buildTimelineHealthWarnings(input);
  assert.equal(warnings.length, 6);
  assert.equal(JSON.stringify(input), snapshot);
  const gap = warnings.find((warning) => warning.type === 'gap');
  assert.equal(gap.severity, 'warning');
  assert.equal(gap.trackId, 'v1');
  assert.equal(gap.start, 1000);
  assert.equal(gap.end, 1600);
  assert.equal(gap.duration, 600);
  assert.equal(gap.position, 1000);
  assert.equal(gap.title, '빈 구간');
  assert.equal(gap.ignored, false);
  assert.equal(gap.resolved, false);
  assert.equal(gap.status, 'active');
  assert.equal(gap.metadata.clipId, 'c-gap');
  assert.equal(warnings.find((warning) => warning.type === 'offline-media').severity, 'blocking');
  assert.equal(warnings.find((warning) => warning.type === 'long-silence').severity, 'info');
  assert.equal(warnings.find((warning) => warning.type === 'clip-overlap').metadata.clipIds.join(','), 'c1,c2');
});

test('duration fallback, range validation, duplicate ids, and key generation are deterministic', () => {
  const warnings = buildTimelineHealthWarnings([
    { type: 'gap', trackId: 'v1', start: 10, duration: 90 },
    { type: 'gap', trackId: 'v1', start: 10, duration: 90 },
    { type: 'black-frame', trackId: 'v1', start: 20, end: 40, id: 'explicit-id' },
  ]);
  assert.equal(warnings[0].end, 100);
  assert.equal(warnings[0].key, 'gap|v1|10|100');
  assert.equal(warnings[1].key, 'gap|v1|10|100#2');
  assert.equal(warnings[2].id, 'explicit-id');
  assert.throws(() => buildTimelineHealthWarnings([{ type: 'gap', start: 50, end: 10 }]), (error) => error.code === 'invalid-input');
  assert.throws(() => buildTimelineHealthWarnings([
    { type: 'gap', start: 0, end: 10, id: 'dup' },
    { type: 'gap', start: 20, end: 30, id: 'dup' },
  ]), (error) => error.code === 'invalid-input');
  assert.throws(() => buildTimelineHealthWarnings([{ type: 'gap', start: -1, end: 5 }]), (error) => error.code === 'invalid-input');
});

test('reuses existing findGaps for timeline gaps and applies minGapMs', () => {
  const timeline = {
    tracks: [
      { id: 'v1', clips: [{ start: 0, end: 1000 }, { start: 1500, end: 2000 }, { start: 2000, end: 2500 }] },
      { id: 'a1', clips: [{ start: 0, end: 300 }, { start: 900, end: 1200 }] },
    ],
  };
  const expectedGaps = findGaps(timeline, { minGapMs: 100 });
  const state = createTimelineHealthWarningState({ timeline, minGapMs: 100 });
  const gapWarnings = state.warnings.filter((warning) => warning.type === 'gap');
  assert.equal(gapWarnings.length, expectedGaps.length);
  assert.deepEqual(
    gapWarnings.map((warning) => [warning.trackId, warning.start, warning.end]),
    expectedGaps.map((gap) => [gap.trackId, gap.start, gap.end]),
  );
  assert.equal(gapWarnings.every((warning) => warning.severity === 'warning'), true);
  assert.equal(createTimelineHealthWarningState({ timeline, minGapMs: 600 }).warnings.length, 1);
});

test('reuses existing evaluatePreflight for offline/missing media blocking warnings', () => {
  const preflightInput = {
    clips: [
      {
        clipId: 'c1', mediaId: 'm1', sourcePath: 'media/a.mov', availability: 'offline',
        durationSec: 5, trimStartSec: 0, trimEndSec: 5,
        trackId: 'v1', start: 200, end: 800,
      },
      {
        clipId: 'c2', mediaId: 'm2', sourcePath: 'media/b.mov', availability: 'missing',
        durationSec: 3, trimStartSec: 0, trimEndSec: 3,
        trackId: 'v2', start: 1000, end: 1300,
      },
      {
        clipId: 'c3', mediaId: 'm3', sourcePath: 'media/c.mov', availability: 'online',
        durationSec: 4, trimStartSec: 0, trimEndSec: 4,
        trackId: 'v3', start: 1500, end: 1900,
      },
    ],
  };
  const preflightResult = evaluatePreflight(preflightInput);
  assert.equal(preflightResult.verdict, 'blocked');
  const state = createTimelineHealthWarningState({ preflight: preflightInput });
  assert.equal(state.warnings.length, 2);
  assert.equal(state.warnings.every((warning) => warning.type === 'offline-media'), true);
  assert.equal(state.warnings.every((warning) => warning.severity === 'blocking'), true);
  assert.deepEqual(state.warnings.map((warning) => warning.trackId), ['v1', 'v2']);
  assert.deepEqual(state.warnings.map((warning) => warning.start), [200, 1000]);
  assert.equal(state.warnings[0].metadata.sourcePath, 'media/a.mov');
  assert.equal(state.warnings[0].metadata.preflightKind, 'offline-original');
  assert.equal(evaluateTimelineHealthExport(state).canExport, false);
});

test('accepts preflight results directly and supports relink clearing offline warnings', () => {
  const result = evaluatePreflight({
    clips: [{
      clipId: 'c1', mediaId: 'm1', sourcePath: 'media/a.mov', availability: 'offline',
      durationSec: 5, trimStartSec: 0, trimEndSec: 5,
    }],
  });
  const fromResult = createTimelineHealthWarningState({ preflightResult: result });
  assert.equal(fromResult.warnings.length, 1);
  assert.equal(fromResult.warnings[0].type, 'offline-media');
  assert.equal(fromResult.warnings[0].metadata.clipId, 'c1');
  const relinked = createTimelineHealthWarningState({
    clips: [{
      clipId: 'c1', mediaId: 'm1', sourcePath: 'media/a.mov', availability: 'offline',
      durationSec: 5, trimStartSec: 0, trimEndSec: 5,
    }],
    relinks: [{ mediaId: 'm1', sourcePath: 'media/a.mov', availability: 'online', durationSec: 5 }],
  });
  assert.equal(relinked.warnings.length, 0);
  const withoutMediaId = createTimelineHealthWarningState({
    clips: [{
      clipId: 'c1', sourcePath: 'media/a.mov', availability: 'missing',
      durationSec: 5, trimStartSec: 0, trimEndSec: 5,
    }],
  });
  assert.equal(withoutMediaId.warnings.length, 1);
  assert.equal(withoutMediaId.warnings[0].type, 'offline-media');
});

test('maps supplied black frames, silences, overlaps, and subtitle overlaps to canonical types', () => {
  const state = createTimelineHealthWarningState({
    blackFrames: [{ trackId: 'v1', start: 0, end: 100 }],
    silences: [{ trackId: 'a1', start: 100, end: 2000, level: 3 }],
    overlaps: [{ trackId: 'v2', start: 300, end: 500, clipIds: ['a', 'b'] }],
    subtitleOverlaps: [{ trackId: 's1', start: 600, end: 700, subtitleIds: ['s1', 's2'] }],
  });
  assert.deepEqual(state.warnings.map((warning) => warning.type), [
    'black-frame', 'long-silence', 'clip-overlap', 'subtitle-overlap',
  ]);
  assert.deepEqual(state.warnings.map((warning) => warning.severity), [
    'warning', 'info', 'warning', 'warning',
  ]);
  assert.equal(state.warnings[1].metadata.level, 3);
  assert.equal(state.warnings[2].metadata.clipIds.join(','), 'a,b');
  assert.equal(state.warnings[3].metadata.subtitleIds.join(','), 's1,s2');
});

test('createTimelineHealthWarningState produces frozen deterministic state and applies initial marks/filter', () => {
  const state = baseState({
    marks: { 'gap|v1|1000|1600|c-gap': { ignored: true } },
    filter: { types: ['gap', 'offline-media'], severities: ['blocking', 'warning'] },
    selectedWarningId: 'gap|v1|1000|1600|c-gap',
  });
  assert.equal(Object.isFrozen(state), true);
  assert.equal(Object.isFrozen(state.warnings[0]), true);
  assert.equal(Object.isFrozen(state.filter.types), true);
  assert.equal(state.warnings.find((warning) => warning.type === 'gap').ignored, true);
  assert.equal(state.warnings.find((warning) => warning.type === 'gap').status, 'ignored');
  assert.deepEqual([...state.filter.types], ['gap', 'offline-media']);
  assert.deepEqual([...state.filter.severities], ['blocking', 'warning']);
  assert.equal(state.selectedWarningId, 'gap|v1|1000|1600|c-gap');
  assert.equal(state.revision, 0);
  assert.equal(state.playheadRequest, null);
});

test('filtering by type and severity limits visible warnings and resets to all', () => {
  let state = baseState();
  assert.equal(getVisibleWarnings(state).length, 6);
  state = setWarningFilter(state, { types: ['gap', 'offline-media'] });
  assert.deepEqual([...state.filter.types], ['gap', 'offline-media']);
  assert.deepEqual([...state.filter.severities], ['blocking', 'warning', 'info']);
  assert.deepEqual(getVisibleWarnings(state).map((warning) => warning.type), ['offline-media', 'gap']);
  state = setWarningFilter(state, { severity: 'blocking' });
  assert.deepEqual(getVisibleWarnings(state).map((warning) => warning.type), ['offline-media']);
  state = setWarningFilter(state, { types: [] });
  assert.equal(getVisibleWarnings(state).length, 0);
  state = resetWarningFilter(state);
  assert.equal(getVisibleWarnings(state).length, 6);
  assert.throws(() => setWarningFilter(state, { types: ['bogus'] }), (error) => error.code === 'invalid-filter');
  assert.throws(() => normalizeWarningFilter({ severity: 'loud' }), (error) => error.code === 'invalid-filter');
});

test('filter toggles add/remove values and clear selection when selected warning is hidden', () => {
  let state = baseState({ selectedWarningId: 'gap|v1|1000|1600|c-gap' });
  state = toggleWarningFilterType(state, 'gap');
  assert.equal(state.filter.types.includes('gap'), false);
  assert.equal(state.selectedWarningId, null);
  state = toggleWarningFilterType(state, 'gap', true);
  assert.equal(state.filter.types.includes('gap'), true);
  state = toggleWarningFilterSeverity(state, 'info');
  assert.equal(state.filter.severities.includes('info'), false);
  state = toggleWarningFilterSeverity(state, 'info', true);
  assert.equal(state.filter.severities.includes('info'), true);
  assert.throws(() => toggleWarningFilterType(state, 'nope'), (error) => error.code === 'invalid-input');
});

test('sortWarnings through getVisibleWarnings supports severity-first and timeline-first ordering', () => {
  const state = baseState();
  const severitySorted = getVisibleWarnings(state);
  assert.equal(severitySorted[0].severity, 'blocking');
  assert.equal(severitySorted[severitySorted.length - 1].severity, 'info');
  const timelineSorted = getVisibleWarnings(state, { sortBy: 'timeline' });
  assert.deepEqual(timelineSorted.map((warning) => warning.start), [1000, 2000, 3000, 5000, 6500, 7000]);
  assert.throws(() => getVisibleWarnings(state, { sortBy: 'random' }), (error) => error.code === 'invalid-input');
});

test('countWarnings and summarize aggregate by type, severity, status, and visible filter', () => {
  let state = baseState();
  state = ignoreWarning(state, 'gap|v1|1000|1600|c-gap');
  state = resolveWarning(state, 'black-frame|v1|3000|4200|c-black');
  state = setWarningFilter(state, { types: ['gap', 'offline-media'] });
  const counts = countWarnings(state.warnings, state.filter);
  assert.equal(counts.total, 6);
  assert.equal(counts.active, 4);
  assert.equal(counts.ignored, 1);
  assert.equal(counts.resolved, 1);
  assert.equal(counts.activeBlocking, 1);
  assert.equal(counts.activeWarning, 2);
  assert.equal(counts.activeInfo, 1);
  assert.equal(counts.byType.gap, 1);
  assert.equal(counts.byType['offline-media'], 1);
  assert.equal(counts.bySeverity.blocking, 1);
  assert.equal(counts.visibleTotal, 2);
  assert.equal(counts.visibleByType.gap, 1);
  assert.equal(counts.visibleByType['offline-media'], 1);
  const summary = summarizeTimelineHealthWarnings(state);
  assert.equal(summary.canExport, false);
  assert.equal(summary.activeBlockingCount, 1);
  assert.deepEqual([...summary.filter.types], ['gap', 'offline-media']);
});

test('ignore and resolve marks are mutually exclusive and can be toggled or cleared', () => {
  let state = baseState();
  const gapId = 'gap|v1|1000|1600|c-gap';
  state = ignoreWarning(state, gapId);
  let gap = state.warnings.find((warning) => warning.id === gapId);
  assert.equal(gap.ignored, true);
  assert.equal(gap.resolved, false);
  assert.equal(gap.status, 'ignored');
  assert.deepEqual(state.marks[gap.key], { ignored: true, resolved: false });

  state = resolveWarning(state, gapId);
  gap = state.warnings.find((warning) => warning.id === gapId);
  assert.equal(gap.ignored, false);
  assert.equal(gap.resolved, true);
  assert.equal(gap.status, 'resolved');
  assert.deepEqual(state.marks[gap.key], { ignored: false, resolved: true });

  state = toggleResolveWarning(state, gapId);
  assert.equal(state.warnings.find((warning) => warning.id === gapId).status, 'active');
  assert.equal(state.marks[gap.key], undefined);

  state = toggleIgnoreWarning(state, gapId);
  assert.equal(state.warnings.find((warning) => warning.id === gapId).ignored, true);
  state = unignoreWarning(state, gapId);
  assert.equal(state.warnings.find((warning) => warning.id === gapId).ignored, false);
  state = resolveWarning(state, gapId);
  state = unresolveWarning(state, gapId);
  assert.equal(state.warnings.find((warning) => warning.id === gapId).status, 'active');
  state = setWarningMark(state, gapId, { resolved: true });
  state = clearWarningMark(state, gapId);
  assert.equal(state.warnings.find((warning) => warning.id === gapId).status, 'active');

  assert.throws(() => ignoreWarning(state, 'missing'), (error) => error.code === 'warning-not-found');
  assert.throws(() => setWarningMark(state, gapId, { ignored: 'yes' }), (error) => error.code === 'invalid-mark');
  assert.throws(() => setWarningMark(state, gapId, {}), (error) => error.code === 'invalid-mark');
});

test('clicking a warning requests a playhead move with position, track, and sequence', () => {
  let state = baseState();
  const blackId = 'black-frame|v1|3000|4200|c-black';
  state = requestPlayheadMove(state, blackId);
  assert.equal(state.selectedWarningId, blackId);
  assert.deepEqual(state.playheadRequest, {
    warningId: blackId,
    key: 'black-frame|v1|3000|4200|c-black',
    type: 'black-frame',
    severity: 'warning',
    trackId: 'v1',
    start: 3000,
    end: 4200,
    position: 3000,
    seq: 1,
    reason: 'warning-click',
  });
  assert.equal(state.playheadRequestSeq, 1);
  state = requestPlayheadMove(state, 'gap|v1|1000|1600|c-gap', { position: 1200 });
  assert.equal(state.playheadRequest.position, 1200);
  assert.equal(state.playheadRequest.seq, 2);
  assert.equal(state.playheadRequestSeq, 2);
  state = clearPlayheadRequest(state);
  assert.equal(state.playheadRequest, null);
  assert.equal(clearPlayheadRequest(state), state);
  assert.throws(() => requestPlayheadMove(state, 'missing'), (error) => error.code === 'warning-not-found');
});

test('selectWarning sets and clears selection without changing marks', () => {
  let state = baseState();
  const gapId = 'gap|v1|1000|1600|c-gap';
  state = selectWarning(state, gapId);
  assert.equal(state.selectedWarningId, gapId);
  const same = selectWarning(state, gapId);
  assert.notEqual(same, state);
  assert.equal(same.selectedWarningId, gapId);
  state = selectWarning(state, null);
  assert.equal(state.selectedWarningId, null);
  assert.equal(selectWarning(state, null), state);
  assert.throws(() => selectWarning(state, 'missing'), (error) => error.code === 'warning-not-found');
});

test('recheck retains ignore/resolve marks by key, drops absent warnings, and clears stale selection/playhead', () => {
  let state = baseState();
  const gapKey = 'gap|v1|1000|1600|c-gap';
  state = ignoreWarning(state, gapKey);
  state = resolveWarning(state, 'black-frame|v1|3000|4200|c-black');
  state = requestPlayheadMove(state, 'black-frame|v1|3000|4200|c-black');
  const revisionBefore = state.revision;
  state = recheckTimelineHealthWarnings(state, {
    warnings: [
      { type: 'gap', trackId: 'v1', start: 1000, end: 1600, clipId: 'c-gap' },
      { type: 'gap', trackId: 'v1', start: 9000, end: 9500 },
    ],
  });
  assert.equal(state.revision, revisionBefore + 1);
  assert.equal(state.warnings.length, 2);
  const gap = state.warnings.find((warning) => warning.key === gapKey);
  assert.equal(gap.ignored, true);
  assert.equal(gap.status, 'ignored');
  const newGap = state.warnings.find((warning) => warning.start === 9000);
  assert.equal(newGap.ignored, false);
  assert.equal(newGap.resolved, false);
  assert.equal(state.selectedWarningId, null);
  assert.equal(state.playheadRequest, null);
  // Durable mark survives a warning disappearing and reappearing on a later recheck.
  state = recheckTimelineHealthWarnings(state, {
    warnings: [{ type: 'gap', trackId: 'v1', start: 1000, end: 1600, clipId: 'c-gap' }],
  });
  assert.equal(state.warnings[0].ignored, true);
});

test('recheck keeps playhead request when its warning still exists and explicit keys keep marks', () => {
  let state = createTimelineHealthWarningState({
    warnings: [{ type: 'black-frame', key: 'black-custom', trackId: 'v1', start: 100, end: 200 }],
  });
  state = resolveWarning(state, 'black-custom');
  state = requestPlayheadMove(state, 'black-custom');
  state = recheckTimelineHealthWarnings(state, {
    warnings: [{ type: 'black-frame', key: 'black-custom', trackId: 'v1', start: 100, end: 220 }],
  });
  assert.equal(state.warnings[0].resolved, true);
  assert.equal(state.playheadRequest.warningId, 'black-custom');
  assert.equal(state.playheadRequest.position, 100);
});

test('export readiness blocks only on active blocking warnings and allows ignored/resolved ones', () => {
  let state = createTimelineHealthWarningState({ warnings: [] });
  let readiness = evaluateTimelineHealthExport(state);
  assert.equal(readiness.canExport, true);
  assert.equal(readiness.status, 'ok');
  assert.equal(readiness.verdict, 'ok');
  assert.equal(readiness.icon, 'circle-check');

  state = createTimelineHealthWarningState({
    warnings: [{ type: 'gap', trackId: 'v1', start: 0, end: 100 }],
  });
  readiness = evaluateTimelineHealthExport(state);
  assert.equal(readiness.canExport, true);
  assert.equal(readiness.status, 'warning');
  assert.equal(readiness.warningCount, 1);

  state = createTimelineHealthWarningState({
    warnings: [
      { type: 'offline-media', trackId: 'v1', start: 0, end: 100, clipId: 'c1' },
      { type: 'offline-media', trackId: 'v1', start: 200, end: 300, clipId: 'c2' },
    ],
  });
  readiness = evaluateTimelineHealthExport(state);
  assert.equal(readiness.canExport, false);
  assert.equal(readiness.status, 'blocked');
  assert.equal(readiness.blockingCount, 2);
  assert.deepEqual(readiness.blockingWarningIds.length, 2);

  const firstId = state.warnings[0].id;
  state = ignoreWarning(state, firstId);
  readiness = evaluateTimelineHealthExport(state);
  assert.equal(readiness.canExport, false);
  assert.equal(readiness.ignoredBlockingCount, 1);
  state = resolveWarning(state, state.warnings[1].id);
  readiness = evaluateTimelineHealthExport(state);
  assert.equal(readiness.canExport, true);
  assert.equal(readiness.status, 'ok');
  assert.equal(readiness.resolvedBlockingCount, 1);
  assert.equal(readiness.ignoredBlockingCount, 1);
});

test('buildTimelineHealthWarningView exposes icon-centric filters, rows, counts, and export state', () => {
  let state = baseState({ selectedWarningId: 'gap|v1|1000|1600|c-gap' });
  state = ignoreWarning(state, 'gap|v1|1000|1600|c-gap');
  const view = buildTimelineHealthWarningView(state);
  assert.equal(view.kind, 'timeline-health-warning-view');
  assert.equal(view.typeFilters.length, 6);
  assert.equal(view.severityFilters.length, 3);
  assert.equal(view.typeFilters.find((item) => item.type === 'gap').icon, 'square-dashed');
  assert.equal(view.typeFilters.find((item) => item.type === 'gap').activeCount, 0);
  assert.equal(view.typeFilters.find((item) => item.type === 'gap').count, 1);
  assert.equal(view.severityFilters.find((item) => item.severity === 'blocking').enabled, true);
  assert.equal(view.export.canExport, false);
  assert.equal(view.export.icon, 'octagon-x');
  assert.equal(view.rows.length, 6);
  const gapRow = view.rows.find((row) => row.id === 'gap|v1|1000|1600|c-gap');
  assert.equal(gapRow.typeIcon, 'square-dashed');
  assert.equal(gapRow.severityIcon, 'triangle-alert');
  assert.equal(gapRow.statusIcon, 'eye-off');
  assert.equal(gapRow.startLabel, '00:01.000');
  assert.equal(gapRow.endLabel, '00:01.600');
  assert.equal(gapRow.durationLabel, '00:00.600');
  assert.equal(gapRow.selected, true);
  assert.equal(gapRow.playheadTarget, 1000);
  assert.equal(view.empty, false);
  const emptyView = buildTimelineHealthWarningView(setWarningFilter(state, { types: [] }));
  assert.equal(emptyView.empty, true);
  assert.equal(emptyView.rows.length, 0);
});

test('serialization round-trips full state including marks, filter, selection, and playhead request', () => {
  let state = baseState({ filter: { types: ['gap', 'offline-media'], severities: ['blocking', 'warning'] } });
  state = ignoreWarning(state, 'gap|v1|1000|1600|c-gap');
  state = resolveWarning(state, 'offline-media|v2|7000|8000|c-offline');
  state = selectWarning(state, 'gap|v1|1000|1600|c-gap');
  state = requestPlayheadMove(state, 'gap|v1|1000|1600|c-gap');
  const serialized = serializeTimelineHealthWarningState(state);
  const restored = deserializeTimelineHealthWarningState(serialized);
  assert.deepEqual(restored, state);
  assert.equal(Object.isFrozen(restored), true);
  assert.equal(restored.playheadRequest.position, 1000);
  assert.equal(restored.warnings.find((warning) => warning.id === 'gap|v1|1000|1600|c-gap').ignored, true);
  assert.deepEqual(deserializeTimelineHealthWarningState(JSON.parse(serialized)), state);
});

test('deserialization rejects malformed, version-mismatched, and inconsistent state', () => {
  const state = baseState();
  const obj = JSON.parse(serializeTimelineHealthWarningState(state));
  assert.equal(deserializeTimelineHealthWarningState('not-json'), null);
  assert.equal(deserializeTimelineHealthWarningState({ ...obj, version: 2 }), null);
  assert.equal(deserializeTimelineHealthWarningState({ ...obj, kind: 'other' }), null);
  assert.equal(deserializeTimelineHealthWarningState({ ...obj, warnings: 'nope' }), null);
  assert.equal(deserializeTimelineHealthWarningState({ ...obj, playheadRequestSeq: -1 }), null);
  assert.equal(deserializeTimelineHealthWarningState({ ...obj, selectedWarningId: 'missing' }), null);
  const duplicate = {
    ...obj,
    warnings: [obj.warnings[0], { ...obj.warnings[0], id: 'other-id' }],
  };
  assert.equal(deserializeTimelineHealthWarningState(duplicate), null);
  const badPlayhead = {
    ...obj,
    playheadRequestSeq: 1,
    playheadRequest: { warningId: obj.warnings[0].id, position: 0, seq: 1 },
  };
  assert.notEqual(deserializeTimelineHealthWarningState(badPlayhead), null);
  assert.equal(deserializeTimelineHealthWarningState({
    ...badPlayhead,
    playheadRequest: { warningId: 'missing', position: 0, seq: 1 },
  }), null);
  assert.equal(deserializeTimelineHealthWarningState({
    ...badPlayhead,
    playheadRequest: { warningId: obj.warnings[0].id, position: -1, seq: 1 },
  }), null);
});

test('commands run state transitions and return blocked results while preserving original state', () => {
  const initial = baseState();
  const gapId = 'gap|v1|1000|1600|c-gap';

  let outcome = executeTimelineHealthCommand(initial, { type: 'setFilter', types: ['gap'] });
  assert.equal(outcome.ok, true);
  assert.deepEqual([...outcome.state.filter.types], ['gap']);
  assert.equal(outcome.result.warnings.length, 1);

  outcome = executeTimelineHealthCommand(outcome.state, { type: 'resetFilter' });
  assert.equal(outcome.state.filter.types.length, 6);

  outcome = executeTimelineHealthCommand(outcome.state, { type: 'toggleFilterType', warningType: 'gap', enabled: false });
  assert.equal(outcome.state.filter.types.includes('gap'), false);
  outcome = executeTimelineHealthCommand(outcome.state, { type: 'toggleFilterType', warningType: 'gap', enabled: true });
  assert.equal(outcome.state.filter.types.includes('gap'), true);

  outcome = executeTimelineHealthCommand(outcome.state, { type: 'clickWarning', warningId: gapId });
  assert.equal(outcome.ok, true);
  assert.equal(outcome.result.position, 1000);
  assert.equal(outcome.state.playheadRequest.warningId, gapId);

  outcome = executeTimelineHealthCommand(outcome.state, { type: 'clearPlayhead' });
  assert.equal(outcome.state.playheadRequest, null);

  outcome = executeTimelineHealthCommand(outcome.state, { type: 'ignoreWarning', warningId: gapId });
  assert.equal(outcome.result.ignored, true);
  outcome = executeTimelineHealthCommand(outcome.state, { type: 'unignoreWarning', warningId: gapId });
  assert.equal(outcome.result.ignored, false);
  outcome = executeTimelineHealthCommand(outcome.state, { type: 'resolveWarning', warningId: gapId });
  assert.equal(outcome.result.resolved, true);
  outcome = executeTimelineHealthCommand(outcome.state, { type: 'unresolveWarning', warningId: gapId });
  assert.equal(outcome.result.resolved, false);
  outcome = executeTimelineHealthCommand(outcome.state, { type: 'setMark', warningId: gapId, ignored: true });
  assert.equal(outcome.result.ignored, true);
  outcome = executeTimelineHealthCommand(outcome.state, { type: 'clearWarningMark', warningId: gapId });
  assert.equal(outcome.result.status, 'active');

  outcome = executeTimelineHealthCommand(outcome.state, { type: 'listWarnings', warningType: 'offline-media' });
  assert.equal(outcome.ok, true);
  assert.equal(outcome.result.warnings.length, 1);
  assert.equal(outcome.result.warnings[0].type, 'offline-media');

  outcome = executeTimelineHealthCommand(outcome.state, { type: 'counts' });
  assert.equal(outcome.result.total, 6);
  outcome = executeTimelineHealthCommand(outcome.state, { type: 'evaluateExport' });
  assert.equal(outcome.result.canExport, false);
  outcome = executeTimelineHealthCommand(outcome.state, { type: 'classify', warningType: 'offline-media' });
  assert.equal(outcome.result.blocking, true);
  outcome = executeTimelineHealthCommand(outcome.state, { type: 'view' });
  assert.equal(outcome.result.kind, 'timeline-health-warning-view');

  const serializedOutcome = executeTimelineHealthCommand(outcome.state, { type: 'serialize' });
  assert.equal(typeof serializedOutcome.result, 'string');
  const deserializedOutcome = executeTimelineHealthCommand(initial, {
    type: 'deserialize',
    json: serializedOutcome.result,
  });
  assert.equal(deserializedOutcome.ok, true);
  assert.equal(deserializedOutcome.state.warnings.length, 6);

  const recheckOutcome = executeTimelineHealthCommand(outcome.state, {
    type: 'recheck',
    input: { warnings: [{ type: 'gap', trackId: 'v1', start: 0, end: 100 }] },
  });
  assert.equal(recheckOutcome.state.warnings.length, 1);

  const blockedMissing = executeTimelineHealthCommand(initial, { type: 'ignoreWarning', warningId: 'missing' });
  assert.equal(blockedMissing.ok, false);
  assert.equal(blockedMissing.status, 'blocked');
  assert.equal(blockedMissing.blocked, true);
  assert.equal(blockedMissing.state, initial);
  assert.equal(blockedMissing.reason.code, 'warning-not-found');

  const blockedUnknown = executeTimelineHealthCommand(initial, { type: 'nope' });
  assert.equal(blockedUnknown.ok, false);
  assert.equal(blockedUnknown.reason.code, 'unknown-command');
  const blockedFilter = executeTimelineHealthCommand(initial, { type: 'setFilter', types: ['bogus'] });
  assert.equal(blockedFilter.ok, false);
  assert.equal(blockedFilter.reason.code, 'invalid-filter');
  const blockedCommand = executeTimelineHealthCommand(initial, {});
  assert.equal(blockedCommand.ok, false);
  assert.equal(blockedCommand.reason.code, 'invalid-command');
});

test('commands support select, toggle marks, query variants, and filter severity', () => {
  const initial = baseState();
  const gapId = 'gap|v1|1000|1600|c-gap';
  let outcome = executeTimelineHealthCommand(initial, { type: 'selectWarning', warningId: gapId });
  assert.equal(outcome.state.selectedWarningId, gapId);
  assert.equal(outcome.result.id, gapId);
  outcome = executeTimelineHealthCommand(outcome.state, { type: 'selectWarning', warningId: null });
  assert.equal(outcome.state.selectedWarningId, null);

  outcome = executeTimelineHealthCommand(initial, { type: 'toggleIgnoreWarning', warningId: gapId });
  assert.equal(outcome.result.ignored, true);
  outcome = executeTimelineHealthCommand(outcome.state, { type: 'toggleIgnoreWarning', warningId: gapId });
  assert.equal(outcome.result.ignored, false);
  outcome = executeTimelineHealthCommand(initial, { type: 'toggleResolveWarning', warningId: gapId });
  assert.equal(outcome.result.resolved, true);
  outcome = executeTimelineHealthCommand(outcome.state, { type: 'toggleResolveWarning', warningId: gapId });
  assert.equal(outcome.result.resolved, false);

  outcome = executeTimelineHealthCommand(initial, { type: 'toggleFilterSeverity', severity: 'info', enabled: false });
  assert.equal(outcome.state.filter.severities.includes('info'), false);
  outcome = executeTimelineHealthCommand(initial, { type: 'setFilter', severity: 'blocking' });
  assert.deepEqual([...outcome.state.filter.severities], ['blocking']);

  outcome = executeTimelineHealthCommand(initial, { type: 'visibleWarnings', status: 'active', sortBy: 'timeline' });
  assert.equal(outcome.ok, true);
  assert.equal(outcome.result.warnings.length, 6);
  assert.equal(outcome.result.warnings[0].start, 1000);
});

test('recipe executes steps, skips optional failures, and stops at the first blocking step', () => {
  const initial = baseState();
  const gapId = 'gap|v1|1000|1600|c-gap';
  const success = runTimelineHealthRecipe(initial, [
    { type: 'ignoreWarning', warningId: gapId },
    { type: 'setFilter', types: ['offline-media'] },
    { type: 'evaluateExport' },
  ]);
  assert.equal(success.ok, true);
  assert.equal(success.blocked, false);
  assert.equal(success.state.warnings.find((warning) => warning.id === gapId).ignored, true);
  assert.equal(success.results[2].canExport, false);

  const optional = runTimelineHealthRecipe(initial, {
    steps: [
      { type: 'ignoreWarning', warningId: 'missing', optional: true },
      { type: 'resolveWarning', warningId: gapId },
    ],
  });
  assert.equal(optional.ok, true);
  assert.equal(optional.results[0].skipped, true);
  assert.equal(optional.state.warnings.find((warning) => warning.id === gapId).resolved, true);

  const failure = runTimelineHealthRecipe(initial, [
    { type: 'resolveWarning', warningId: gapId },
    { type: 'ignoreWarning', warningId: 'missing' },
    { type: 'counts' },
  ]);
  assert.equal(failure.ok, false);
  assert.equal(failure.status, 'blocked');
  assert.equal(failure.failedStepIndex, 1);
  assert.equal(failure.results.length, 1);
  assert.equal(failure.state.warnings.find((warning) => warning.id === gapId).resolved, true);

  const fromJson = runTimelineHealthRecipe(initial, JSON.stringify([
    { command: { type: 'setFilter', severity: 'blocking' } },
  ]));
  assert.equal(fromJson.ok, true);
  assert.deepEqual([...fromJson.state.filter.severities], ['blocking']);

  const badJson = runTimelineHealthRecipe(initial, '{nope');
  assert.equal(badJson.ok, false);
  assert.equal(badJson.reason.code, 'invalid-recipe');
  const badRecipe = runTimelineHealthRecipe(initial, { nope: true });
  assert.equal(badRecipe.ok, false);
  assert.equal(badRecipe.reason.code, 'invalid-recipe');
  const badStep = runTimelineHealthRecipe(initial, [null]);
  assert.equal(badStep.ok, false);
  assert.equal(badStep.failedStepIndex, 0);
});

test('queryTimelineHealthWarnings filters, sorts, counts, and judges export without mutating state', () => {
  let state = baseState();
  state = ignoreWarning(state, 'gap|v1|1000|1600|c-gap');
  const before = serializeTimelineHealthWarningState(state);
  const query = queryTimelineHealthWarnings(state, {
    types: ['gap', 'offline-media'],
    status: 'active',
    sortBy: 'timeline',
  });
  assert.equal(serializeTimelineHealthWarningState(state), before);
  assert.deepEqual([...query.filter.types], ['gap', 'offline-media']);
  assert.deepEqual(query.warnings.map((warning) => warning.type), ['offline-media']);
  assert.equal(query.export.canExport, false);
  assert.equal(query.counts.total, 6);
  assert.equal(query.counts.visibleTotal, 2);

  const fromSerialized = queryTimelineHealthWarnings(before, { severity: 'info' });
  assert.deepEqual(fromSerialized.warnings.map((warning) => warning.type), ['long-silence']);
  const fromInput = queryTimelineHealthWarnings({ warnings: makeWarnings() }, { warningType: 'gap' });
  assert.equal(fromInput.warnings.length, 1);
  const fromInput2 = queryTimelineHealthWarnings({ warnings: makeWarnings() }, { type: 'gap' });
  assert.equal(fromInput2.warnings.length, 1);
  assert.throws(() => queryTimelineHealthWarnings(state, { status: 'gone' }), (error) => error.code === 'invalid-filter');
});

test('runTimelineHealthOperation supports query, command, recipe, and serialized state boundaries', () => {
  const state = baseState();
  const operation = getTimelineHealthWarningOperation();
  assert.equal(operation.id, TIMELINE_HEALTH_WARNING_OPERATION_ID);
  assert.equal(operation.pure, true);
  assert.equal(operation.deterministic, true);
  assert.equal(operation.platformIndependent, true);
  assert.ok(operation.commands.includes('evaluateExport'));
  assert.equal(TIMELINE_HEALTH_WARNING_OPERATION, operation);

  const fromInput = runTimelineHealthOperation({
    operation: TIMELINE_HEALTH_WARNING_OPERATION_ID,
    input: { warnings: makeWarnings() },
    command: { type: 'evaluateExport' },
  });
  assert.equal(fromInput.ok, true);
  assert.equal(fromInput.result.canExport, false);

  const query = runTimelineHealthOperation({
    operation: TIMELINE_HEALTH_WARNING_OPERATION_ID,
    state,
    query: { severity: 'blocking' },
  });
  assert.equal(query.ok, true);
  assert.equal(query.result.warnings.length, 1);

  const recipe = runTimelineHealthOperation({
    operation: TIMELINE_HEALTH_WARNING_OPERATION_ID,
    state: serializeTimelineHealthWarningState(state),
    recipe: [{ type: 'setFilter', severity: 'info' }],
  });
  assert.equal(recipe.ok, true);
  assert.deepEqual([...recipe.state.filter.severities], ['info']);

  const summary = runTimelineHealthOperation({ state });
  assert.equal(summary.result.counts.total, 6);
  assert.equal(summary.result.export.canExport, false);

  assert.throws(
    () => runTimelineHealthOperation({ operation: 'other.operation', state }),
    (error) => error.code === 'invalid-command',
  );
  assert.throws(
    () => runTimelineHealthOperation({ operation: TIMELINE_HEALTH_WARNING_OPERATION_ID, state: 'bad' }),
    (error) => error.code === 'invalid-state',
  );
});

test('input and prior state are never mutated across transitions', () => {
  const raw = { warnings: makeWarnings() };
  const rawSnapshot = JSON.stringify(raw);
  let state = createTimelineHealthWarningState(raw);
  const snapshots = [serializeTimelineHealthWarningState(state)];
  state = setWarningFilter(state, { types: ['gap'] });
  snapshots.push(serializeTimelineHealthWarningState(state));
  state = resetWarningFilter(state);
  snapshots.push(serializeTimelineHealthWarningState(state));
  state = ignoreWarning(state, 'gap|v1|1000|1600|c-gap');
  snapshots.push(serializeTimelineHealthWarningState(state));
  state = requestPlayheadMove(state, 'gap|v1|1000|1600|c-gap');
  snapshots.push(serializeTimelineHealthWarningState(state));
  state = recheckTimelineHealthWarnings(state, { warnings: makeWarnings() });
  assert.equal(JSON.stringify(raw), rawSnapshot);
  for (let index = 1; index < snapshots.length; index += 1) {
    assert.notEqual(snapshots[index], snapshots[index - 1]);
  }
  assert.equal(Object.isFrozen(state), true);
});
