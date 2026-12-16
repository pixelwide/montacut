/**
 * 타임라인 마커 검사기와 교정안 생성기.
 * 입력은 합성 메타데이터 배열이며 실제 미디어 파일에는 접근하지 않는다.
 */

import {
  TIME_EPSILON,
  codePointLength,
  formatTimestamp,
  trimTitle,
  truncateCodePoints,
} from './format.mjs';

export const DEFAULT_POLICY = Object.freeze({
  minChapterGapSec: 10,
  minChapterCount: 3,
  titleMaxLength: 80,
});

export const ISSUE_SEVERITY = Object.freeze({
  INVALID_MARKER: 'error',
  INVALID_START: 'error',
  NEGATIVE_START: 'error',
  BEYOND_DURATION: 'error',
  DUPLICATE_TIME: 'error',
  EMPTY_TITLE: 'error',
  MISSING_ZERO_START: 'error',
  TOO_FEW_CHAPTERS: 'error',
  OUT_OF_ORDER: 'warning',
  TITLE_TOO_LONG: 'warning',
  GAP_TOO_SMALL: 'warning',
});

/** 정책을 기본값과 병합하고 각 필드를 검증한다. */
export function normalizePolicy(policy = {}) {
  if (policy === null || typeof policy !== 'object' || Array.isArray(policy)) {
    throw new TypeError('policy must be a plain object');
  }

  const merged = {
    minChapterGapSec: policy.minChapterGapSec ?? DEFAULT_POLICY.minChapterGapSec,
    minChapterCount: policy.minChapterCount ?? DEFAULT_POLICY.minChapterCount,
    titleMaxLength: policy.titleMaxLength ?? DEFAULT_POLICY.titleMaxLength,
  };

  if (
    typeof merged.minChapterGapSec !== 'number' ||
    !Number.isFinite(merged.minChapterGapSec) ||
    merged.minChapterGapSec < 0
  ) {
    throw new RangeError('policy.minChapterGapSec must be a finite number >= 0');
  }
  if (
    !Number.isInteger(merged.minChapterCount) ||
    merged.minChapterCount < 0
  ) {
    throw new RangeError('policy.minChapterCount must be an integer >= 0');
  }
  if (
    !Number.isInteger(merged.titleMaxLength) ||
    merged.titleMaxLength < 1
  ) {
    throw new RangeError('policy.titleMaxLength must be an integer >= 1');
  }

  return merged;
}

function makeIssue(code, message, extra = {}) {
  return {
    code,
    severity: ISSUE_SEVERITY[code] ?? 'warning',
    message,
    ...extra,
  };
}

function markerIdOf(marker) {
  return marker && marker.id !== undefined ? marker.id : null;
}

function uniqueSortedIds(entries) {
  return entries.map((entry) => markerIdOf(entry.marker));
}

function groupByTime(sortedEntries) {
  const groups = [];
  for (const entry of sortedEntries) {
    const last = groups[groups.length - 1];
    if (
      !last ||
      entry.marker.startSec - last[0].marker.startSec > TIME_EPSILON
    ) {
      groups.push([entry]);
    } else {
      last.push(entry);
    }
  }
  return groups;
}

function combineTitles(keepTitle, mergeTitle, maxLength) {
  const left = trimTitle(keepTitle);
  const right = trimTitle(mergeTitle);
  let combined;
  if (!left) {
    combined = right;
  } else if (!right || right === left) {
    combined = left;
  } else {
    combined = `${left} / ${right}`;
  }
  return truncateCodePoints(combined, maxLength);
}

function makeUniqueId(base, existingIds) {
  if (!existingIds.has(base)) return base;
  let counter = 2;
  while (existingIds.has(`${base}-${counter}`)) counter += 1;
  return `${base}-${counter}`;
}

function buildPlan({
  markers,
  finiteEntries,
  sortedFinite,
  durationSec,
  policy,
  missingZero,
  outOfOrder,
}) {
  const actions = [];
  const titleActions = [];

  if (outOfOrder) {
    actions.push({
      type: 'sort',
      message: '마커를 시작 시각 오름차순으로 안정 정렬합니다.',
      beforeIds: uniqueSortedIds(finiteEntries),
      afterIds: uniqueSortedIds(sortedFinite),
    });
  }

  const working = sortedFinite.map((entry) => {
    const { marker, index } = entry;
    const rawTitle = typeof marker.title === 'string' ? marker.title : '';
    const trimmed = rawTitle.trim();
    let normalizedTitle = trimmed;
    let truncated = false;
    if (codePointLength(normalizedTitle) > policy.titleMaxLength) {
      normalizedTitle = truncateCodePoints(normalizedTitle, policy.titleMaxLength);
      truncated = true;
    }
    if (normalizedTitle !== rawTitle) {
      const reasons = [];
      if (trimmed !== rawTitle) reasons.push('trim');
      if (truncated) reasons.push('truncate');
      titleActions.push({
        type: 'normalizeTitle',
        message: `마커 ${String(markerIdOf(marker))}의 제목을 정규화합니다.`,
        markerId: markerIdOf(marker),
        index,
        from: rawTitle,
        to: normalizedTitle,
        reason: reasons.join('+'),
      });
    }
    return {
      ...marker,
      title: normalizedTitle,
    };
  });

  if (missingZero) {
    const existingIds = new Set(
      markers
        .filter((marker) => marker && typeof marker === 'object' && marker.id !== undefined)
        .map((marker) => String(marker.id)),
    );
    const zeroMarker = {
      id: makeUniqueId('auto-zero', existingIds),
      startSec: 0,
      title: '인트로',
      color: '#808080',
      kind: 'chapter',
      synthetic: true,
    };
    working.push(zeroMarker);
    working.sort((a, b) => a.startSec - b.startSec);
    actions.push({
      type: 'insertZero',
      message: '첫 챕터 00:00이 없어 0초에 자동 챕터를 삽입합니다.',
      marker: { ...zeroMarker },
    });
  }

  actions.push(...titleActions);

  // 병합 제안은 범위 안의 유효 마커만 대상으로 한다.
  const inRange = working.filter(
    (marker) => marker.startSec >= 0 && marker.startSec <= durationSec,
  );
  const removed = new Set();
  let anchor = null;

  for (const marker of inRange) {
    if (anchor === null) {
      anchor = marker;
      continue;
    }
    const gapSec = marker.startSec - anchor.startSec;
    const isDuplicate = gapSec <= TIME_EPSILON;
    const isTooClose = gapSec + TIME_EPSILON < policy.minChapterGapSec;

    if (isDuplicate || isTooClose) {
      const reason = isDuplicate ? 'duplicate' : 'gap';
      const suggestedTitle = combineTitles(
        anchor.title,
        marker.title,
        policy.titleMaxLength,
      );
      actions.push({
        type: 'merge',
        message:
          reason === 'duplicate'
            ? `같은 시각의 마커 ${String(markerIdOf(marker))}을(를) ${String(markerIdOf(anchor))}에 병합 제안합니다.`
            : `최소 간격(${policy.minChapterGapSec}초)보다 가까운 마커 ${String(markerIdOf(marker))}을(를) ${String(markerIdOf(anchor))}에 병합 제안합니다.`,
        keepId: markerIdOf(anchor),
        mergeId: markerIdOf(marker),
        atSec: marker.startSec,
        keepAtSec: anchor.startSec,
        gapSec: Number(gapSec.toFixed(6)),
        reason,
        suggestedTitle,
      });
      anchor.title = suggestedTitle;
      removed.add(marker);
    } else {
      anchor = marker;
    }
  }

  const proposedMarkers = working
    .filter((marker) => !removed.has(marker))
    .map((marker) => ({ ...marker }));

  return {
    needsChanges: actions.length > 0,
    actions,
    proposedMarkers,
  };
}

/**
 * 타임라인 마커를 검사하고 교정안을 만든다.
 *
 * @param {{
 *   markers: Array<{id?: string|number, startSec: number, title: string, color?: string, kind?: string}>,
 *   durationSec: number,
 *   policy?: {minChapterGapSec?: number, minChapterCount?: number, titleMaxLength?: number}
 * }} input
 */
export function validateTimeline(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError('input must be a plain object');
  }
  const { markers, durationSec } = input;
  if (!Array.isArray(markers)) {
    throw new TypeError('markers must be an array');
  }
  if (
    typeof durationSec !== 'number' ||
    !Number.isFinite(durationSec) ||
    durationSec <= 0
  ) {
    throw new RangeError('durationSec must be a finite number > 0');
  }
  const policy = normalizePolicy(input.policy ?? {});

  const issues = [];
  const entries = markers.map((marker, index) => ({ marker, index }));

  for (const entry of entries) {
    const { marker, index } = entry;
    if (marker === null || typeof marker !== 'object' || Array.isArray(marker)) {
      issues.push(
        makeIssue('INVALID_MARKER', `마커 #${index + 1}가 객체가 아닙니다.`, {
          index,
        }),
      );
      continue;
    }

    const markerId = markerIdOf(marker);
    const hasFiniteStart =
      typeof marker.startSec === 'number' && Number.isFinite(marker.startSec);

    if (!hasFiniteStart) {
      issues.push(
        makeIssue(
          'INVALID_START',
          `마커 ${String(markerId)}의 시작 시각이 유한한 숫자가 아닙니다.`,
          { index, markerId },
        ),
      );
    } else if (marker.startSec < 0) {
      issues.push(
        makeIssue(
          'NEGATIVE_START',
          `마커 ${String(markerId)}의 시작 시각(${marker.startSec}초)이 음수입니다.`,
          { index, markerId, atSec: marker.startSec },
        ),
      );
    } else if (marker.startSec > durationSec) {
      issues.push(
        makeIssue(
          'BEYOND_DURATION',
          `마커 ${String(markerId)}의 시작 시각(${marker.startSec}초)이 타임라인 길이(${durationSec}초)를 넘습니다.`,
          { index, markerId, atSec: marker.startSec, durationSec },
        ),
      );
    }

    const trimmedTitle = trimTitle(marker.title);
    if (trimmedTitle === '') {
      issues.push(
        makeIssue('EMPTY_TITLE', `마커 ${String(markerId)}의 제목이 비어 있습니다.`, {
          index,
          markerId,
        }),
      );
    } else {
      const length = codePointLength(trimmedTitle);
      if (length > policy.titleMaxLength) {
        issues.push(
          makeIssue(
            'TITLE_TOO_LONG',
            `마커 ${String(markerId)}의 제목이 ${length}자로 최대 ${policy.titleMaxLength}자를 넘습니다.`,
            { index, markerId, length, limit: policy.titleMaxLength },
          ),
        );
      }
    }
  }

  const finiteEntries = entries.filter(
    (entry) =>
      entry.marker !== null &&
      typeof entry.marker === 'object' &&
      !Array.isArray(entry.marker) &&
      typeof entry.marker.startSec === 'number' &&
      Number.isFinite(entry.marker.startSec),
  );
  const sortedFinite = [...finiteEntries].sort(
    (a, b) => a.marker.startSec - b.marker.startSec || a.index - b.index,
  );

  let outOfOrder = false;
  for (let i = 1; i < finiteEntries.length; i += 1) {
    const previous = finiteEntries[i - 1];
    const current = finiteEntries[i];
    if (current.marker.startSec < previous.marker.startSec - TIME_EPSILON) {
      outOfOrder = true;
      issues.push(
        makeIssue(
          'OUT_OF_ORDER',
          `마커 ${String(markerIdOf(current.marker))}(${current.marker.startSec}초)가 앞선 마커 ${String(markerIdOf(previous.marker))}(${previous.marker.startSec}초)보다 빠릅니다.`,
          {
            index: current.index,
            markerId: markerIdOf(current.marker),
            previousMarkerId: markerIdOf(previous.marker),
            atSec: current.marker.startSec,
          },
        ),
      );
    }
  }

  const timeGroups = groupByTime(sortedFinite);
  for (const group of timeGroups) {
    if (group.length > 1) {
      const markerIds = group.map((entry) => markerIdOf(entry.marker));
      issues.push(
        makeIssue(
          'DUPLICATE_TIME',
          `같은 시각(${group[0].marker.startSec}초)에 마커 ${group.length}개가 겹칩니다.`,
          {
            markerIds,
            atSec: group[0].marker.startSec,
            count: group.length,
          },
        ),
      );
    }
  }

  const hasZero = finiteEntries.some(
    (entry) => Math.abs(entry.marker.startSec) <= TIME_EPSILON,
  );
  if (!hasZero) {
    issues.push(
      makeIssue('MISSING_ZERO_START', '첫 챕터가 00:00에 없습니다.', {
        expectedStartSec: 0,
      }),
    );
  }

  const inRangeEntries = finiteEntries.filter(
    (entry) =>
      entry.marker.startSec >= 0 && entry.marker.startSec <= durationSec,
  );
  const inRangeSorted = sortedFinite.filter(
    (entry) =>
      entry.marker.startSec >= 0 && entry.marker.startSec <= durationSec,
  );
  const chapterGroups = groupByTime(inRangeSorted);
  const chapterCount = chapterGroups.length;

  if (chapterCount < policy.minChapterCount) {
    issues.push(
      makeIssue(
        'TOO_FEW_CHAPTERS',
        `고유 챕터가 ${chapterCount}개로 최소 ${policy.minChapterCount}개에 못 미칩니다.`,
        { actual: chapterCount, required: policy.minChapterCount },
      ),
    );
  }

  for (let i = 1; i < chapterGroups.length; i += 1) {
    const previous = chapterGroups[i - 1][0];
    const current = chapterGroups[i][0];
    const gapSec = current.marker.startSec - previous.marker.startSec;
    if (gapSec + TIME_EPSILON < policy.minChapterGapSec) {
      issues.push(
        makeIssue(
          'GAP_TOO_SMALL',
          `마커 ${String(markerIdOf(previous.marker))}와 ${String(markerIdOf(current.marker))}의 간격(${Number(gapSec.toFixed(6))}초)이 최소 ${policy.minChapterGapSec}초보다 좁습니다.`,
          {
            markerId: markerIdOf(current.marker),
            previousMarkerId: markerIdOf(previous.marker),
            index: current.index,
            gapSec: Number(gapSec.toFixed(6)),
            minGapSec: policy.minChapterGapSec,
          },
        ),
      );
    }
  }

  const errorCount = issues.filter((issue) => issue.severity === 'error').length;
  const warningCount = issues.filter((issue) => issue.severity === 'warning').length;
  const status = errorCount > 0 ? 'error' : warningCount > 0 ? 'warning' : 'ok';

  const plan = buildPlan({
    markers,
    finiteEntries,
    sortedFinite,
    durationSec,
    policy,
    missingZero: !hasZero,
    outOfOrder,
  });

  return {
    ok: errorCount === 0,
    status,
    input: { durationSec, policy },
    summary: {
      markerCount: markers.length,
      validMarkerCount: inRangeEntries.length,
      chapterCount,
      errorCount,
      warningCount,
      status,
    },
    issues,
    plan,
  };
}
