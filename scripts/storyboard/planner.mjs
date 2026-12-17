// 몬타컷 스토리보드 썸네일 그리드 계획기 (순수 함수)
// 합성 데이터 전용. 외부 의존성 없음. 입력을 변경하지 않는다.

export const DEFAULT_OPTIONS = Object.freeze({
  fps: 30,
  cols: 4,
  rows: 3,
  thumbsPerClip: 3,
  minClipSec: 1,
  minGapSec: 0.5,
  maxPages: 0, // 0 = 무제한
});

/** "HH:MM:SS:FF" -> 프레임 번호. 형식/범위 오류면 null. */
export function parseTimecode(timecode, fps = DEFAULT_OPTIONS.fps) {
  if (typeof timecode !== 'string' || !Number.isFinite(fps) || fps <= 0) return null;
  const m = /^(\d{2,}):(\d{2}):(\d{2}):(\d{2})$/.exec(timecode.trim());
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  const ss = Number(m[3]);
  const ff = Number(m[4]);
  if (!Number.isFinite(hh) || mm >= 60 || ss >= 60 || ff >= fps) return null;
  const frames = ((hh * 3600 + mm * 60 + ss) * fps) + ff;
  return Number.isFinite(frames) ? frames : null;
}

/** 프레임 번호 -> "HH:MM:SS:FF" */
export function formatTimecode(frames, fps = DEFAULT_OPTIONS.fps) {
  if (!Number.isInteger(frames) || frames < 0 || !Number.isFinite(fps) || fps <= 0) return null;
  const f = Math.floor(frames % fps);
  const totalSec = Math.floor(frames / fps);
  const s = totalSec % 60;
  const m = Math.floor(totalSec / 60) % 60;
  const h = Math.floor(totalSec / 3600);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(h)}:${p(m)}:${p(s)}:${p(f)}`;
}

function issue(severity, code, message, extra = {}) {
  return { severity, code, message, ...extra };
}

function normalizeOptions(raw) {
  const overrides = raw && typeof raw === 'object' ? raw : {};
  const opts = { ...DEFAULT_OPTIONS, ...overrides };
  const errors = [];
  const isPosNum = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0;
  const isPosInt = (v) => Number.isInteger(v) && v > 0;
  const isNonNegNum = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
  if (!isPosNum(opts.fps)) errors.push('fps must be a positive number');
  if (!isPosInt(opts.cols)) errors.push('cols must be a positive integer');
  if (!isPosInt(opts.rows)) errors.push('rows must be a positive integer');
  if (isPosInt(opts.cols) && isPosInt(opts.rows) && !Number.isFinite(opts.cols * opts.rows)) {
    errors.push('cols * rows must be finite');
  }
  if (!isPosInt(opts.thumbsPerClip)) errors.push('thumbsPerClip must be a positive integer');
  if (!isNonNegNum(opts.minClipSec)) errors.push('minClipSec must be a non-negative number');
  if (!isNonNegNum(opts.minGapSec)) errors.push('minGapSec must be a non-negative number');
  if (!Number.isInteger(opts.maxPages) || opts.maxPages < 0) errors.push('maxPages must be a non-negative integer');
  return { opts, errors };
}

/**
 * 클립 목록에서 썸네일 추출 시점과 그리드 배치를 계획한다.
 * @param {{clips: Array, options?: object}} input
 * @returns {object} plan
 */
export function planStoryboard(input = {}) {
  const source = input && typeof input === 'object' ? input : {};
  const { opts, errors: optionErrors } = normalizeOptions(source.options);
  const issues = [];

  if (optionErrors.length > 0) {
    for (const msg of optionErrors) {
      issues.push(issue('error', 'ERR_INVALID_OPTION', msg));
    }
    return finalizePlan(opts, [], [], [], issues);
  }

  const fps = opts.fps;
  const capacity = opts.cols * opts.rows;
  const minGapFrames = Math.round(opts.minGapSec * fps);
  const clipsIn = Array.isArray(source.clips) ? source.clips : [];
  if (clipsIn.length === 0) {
    issues.push(issue('error', 'ERR_NO_CLIPS', 'clip list is empty'));
    return finalizePlan(opts, [], [], [], issues);
  }

  const seenIds = new Set();
  const plannedClips = [];
  const thumbnails = [];

  for (let index = 0; index < clipsIn.length; index += 1) {
    const clip = clipsIn[index];
    const clipId = String(clip?.id ?? `clip-${index + 1}`);
    if (seenIds.has(clipId)) {
      issues.push(issue('error', 'ERR_DUPLICATE_CLIP_ID', `duplicate clip id: ${clipId}`, { clipId }));
      continue;
    }
    seenIds.add(clipId);

    const durationSec = clip?.durationSec;
    if (typeof durationSec !== 'number' || !Number.isFinite(durationSec) || durationSec <= 0) {
      issues.push(issue('error', 'ERR_INVALID_DURATION', `invalid duration for ${clipId}`, { clipId }));
      continue;
    }
    const durationFramesRaw = durationSec * fps;
    if (!Number.isFinite(durationFramesRaw)) {
      issues.push(issue('error', 'ERR_INVALID_DURATION', `duration overflows frame range for ${clipId}`, { clipId }));
      continue;
    }
    const durationFrames = Math.max(1, Math.round(durationFramesRaw));

    let startFrames = 0;
    if (clip.startTimecode != null) {
      const parsed = parseTimecode(clip.startTimecode, fps);
      if (parsed === null) {
        issues.push(issue('error', 'ERR_INVALID_TIMECODE', `invalid startTimecode for ${clipId}: ${clip.startTimecode}`, { clipId }));
        continue;
      }
      startFrames = parsed;
    } else if (clip.startSec != null) {
      if (typeof clip.startSec !== 'number' || !Number.isFinite(clip.startSec) || clip.startSec < 0) {
        issues.push(issue('error', 'ERR_INVALID_TIMECODE', `invalid startSec for ${clipId}`, { clipId }));
        continue;
      }
      const startFramesRaw = clip.startSec * fps;
      if (!Number.isFinite(startFramesRaw)) {
        issues.push(issue('error', 'ERR_INVALID_TIMECODE', `startSec overflows frame range for ${clipId}`, { clipId }));
        continue;
      }
      startFrames = Math.round(startFramesRaw);
    }

    if (!Number.isFinite(startFrames + durationFrames)) {
      issues.push(issue('error', 'ERR_INVALID_DURATION', `clip ${clipId} end frame overflows timeline`, { clipId }));
      continue;
    }

    let sceneTag = typeof clip.sceneTag === 'string' ? clip.sceneTag.trim() : '';
    if (!sceneTag) {
      sceneTag = 'untagged';
      issues.push(issue('warning', 'WARN_MISSING_SCENE_TAG', `missing sceneTag for ${clipId}`, { clipId }));
    }

    const clipRecord = {
      clipId,
      sceneTag,
      startFrames,
      durationFrames,
      durationSec,
      status: 'ok',
      thumbCount: 0,
    };
    plannedClips.push(clipRecord);

    if (durationSec < opts.minClipSec) {
      clipRecord.status = 'too_short';
      issues.push(issue('error', 'ERR_CLIP_TOO_SHORT',
        `clip ${clipId} is ${durationSec}s < minClipSec ${opts.minClipSec}s`,
        { clipId, durationSec, minClipSec: opts.minClipSec }));
      continue;
    }

    // 추출 개수 결정: 등간격 (i+1)/(n+1), 간격이 minGapFrames 미만이면 개수 축소
    const requested = opts.thumbsPerClip;
    let count = requested;
    while (count > 1 && durationFrames / (count + 1) < minGapFrames) count -= 1;
    if (count < requested) {
      issues.push(issue('warning', 'WARN_THUMBS_REDUCED',
        `clip ${clipId}: thumbnails reduced ${requested} -> ${count} to respect minGapSec`,
        { clipId, requested, planned: count, minGapSec: opts.minGapSec }));
    }

    const relFramesList = [];
    if (count === 1) {
      relFramesList.push(Math.min(durationFrames - 1, Math.round(durationFrames / 2)));
    } else {
      for (let i = 0; i < count; i += 1) {
        const rel = Math.round((durationFrames * (i + 1)) / (count + 1));
        relFramesList.push(Math.min(durationFrames - 1, Math.max(0, rel)));
      }
    }

    // 클립 내 중복 시점 제거 (프레임 반올림으로 같아진 경우)
    const uniqueRel = [];
    for (const rel of relFramesList) {
      if (uniqueRel.includes(rel)) {
        issues.push(issue('warning', 'WARN_DUPLICATE_TIMESTAMP',
          `clip ${clipId}: duplicate extraction frame ${rel} removed`,
          { clipId, relFrame: rel }));
      } else {
        uniqueRel.push(rel);
      }
    }

    for (let i = 0; i < uniqueRel.length; i += 1) {
      const relFrames = uniqueRel[i];
      const absFrames = startFrames + relFrames;
      const globalIndex = thumbnails.length;
      const thumb = {
        clipId,
        sceneTag,
        thumbIndex: i,
        cellIndex: globalIndex,
        cellInPage: globalIndex % capacity,
        page: Math.floor(globalIndex / capacity),
        row: Math.floor((globalIndex % capacity) / opts.cols),
        col: (globalIndex % capacity) % opts.cols,
        relFrames,
        relSec: relFrames / fps,
        absFrames,
        atSec: absFrames / fps,
        timecode: formatTimecode(absFrames, fps),
      };
      thumbnails.push(thumb);
      clipRecord.thumbCount += 1;
    }
  }

  // 타임라인 상 중복/근접 시점 경고 (서로 다른 클립 포함)
  for (let i = 1; i < thumbnails.length; i += 1) {
    const cur = thumbnails[i];
    const gapFrames = Math.max(1, minGapFrames);
    for (let j = i - 1; j >= 0; j -= 1) {
      const prev = thumbnails[j];
      const diff = Math.abs(cur.absFrames - prev.absFrames);
      if (diff < gapFrames) {
        issues.push(issue('warning', 'WARN_DUPLICATE_TIMESTAMP',
          `thumbnails at ${prev.timecode} (${prev.clipId}) and ${cur.timecode} (${cur.clipId}) are ${diff} frame(s) apart`,
          { clipId: cur.clipId, otherClipId: prev.clipId, frameDiff: diff, timecode: cur.timecode }));
        break;
      }
    }
  }

  // 그리드/페이지 배치
  const pageCount = Math.ceil(thumbnails.length / capacity);
  const pages = Array.from({ length: pageCount }, (_, p) => {
    const cells = thumbnails.slice(p * capacity, (p + 1) * capacity);
    return {
      page: p,
      rows: opts.rows,
      cols: opts.cols,
      capacity,
      usedCells: cells.length,
      emptyCells: capacity - cells.length,
      isPartial: cells.length < capacity,
      cells,
    };
  });

  if (opts.maxPages > 0 && pageCount > opts.maxPages) {
    issues.push(issue('warning', 'WARN_PAGE_LIMIT_EXCEEDED',
      `plan needs ${pageCount} page(s), maxPages is ${opts.maxPages}`,
      { pageCount, maxPages: opts.maxPages }));
  }

  // 클립이 페이지 경계를 넘는 경우 알림
  for (const clip of plannedClips) {
    if (clip.thumbCount < 2) continue;
    const own = thumbnails.filter((t) => t.clipId === clip.clipId);
    const firstPage = own[0].page;
    const lastPage = own[own.length - 1].page;
    if (firstPage !== lastPage) {
      issues.push(issue('warning', 'WARN_CLIP_SPLIT_PAGE',
        `clip ${clip.clipId} thumbnails span pages ${firstPage}..${lastPage}`,
        { clipId: clip.clipId, firstPage, lastPage }));
    }
  }

  return finalizePlan(opts, plannedClips, thumbnails, pages, issues);
}

function finalizePlan(options, clips, thumbnails, pages, issues) {
  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const warningCount = issues.filter((i) => i.severity === 'warning').length;
  return {
    options: { ...options },
    clips,
    thumbnails,
    pages,
    issues,
    stats: {
      clipCount: clips.length,
      thumbnailCount: thumbnails.length,
      pageCount: pages.length,
      errorCount,
      warningCount,
    },
  };
}

/**
 * 생성된 계획의 구조적 불변식을 독립적으로 재검사한다.
 * - 페이지 경계 누락/빈 페이지/셀 불일치
 * - 썸네일 중복 시점
 * - 클립 범위 밖 썸네일 및 relFrames/absFrames 불일치
 * @returns {{ok: boolean, issues: Array, errorCount: number, warningCount: number}}
 */
export function validatePlan(plan) {
  const issues = [];
  const rawOpts = plan?.options;
  const opts = rawOpts && typeof rawOpts === 'object'
    ? { ...DEFAULT_OPTIONS, ...rawOpts }
    : { ...DEFAULT_OPTIONS };
  const fps = opts.fps;
  const capacity = opts.cols * opts.rows;
  const thumbs = Array.isArray(plan?.thumbnails) ? plan.thumbnails : [];
  const pages = Array.isArray(plan?.pages) ? plan.pages : [];
  const clips = Array.isArray(plan?.clips) ? plan.clips : [];
  const minGapFrames = Math.round((opts.minGapSec || 0) * fps);

  const clipById = new Map();
  for (const c of clips) {
    if (c && typeof c === 'object' && c.clipId != null) {
      clipById.set(c.clipId, c);
    }
  }

  // 셀 배치 및 클립 범위
  thumbs.forEach((t, idx) => {
    if (!t || typeof t !== 'object') {
      issues.push(issue('error', 'ERR_CELL_MISMATCH',
        `thumbnail ${idx} is not an object`, { index: idx }));
      return;
    }
    const expectedPage = Math.floor(idx / capacity);
    const expectedInPage = idx % capacity;
    const expectedRow = Math.floor(expectedInPage / opts.cols);
    const expectedCol = expectedInPage % opts.cols;
    if (t.cellIndex !== idx || t.page !== expectedPage || t.cellInPage !== expectedInPage
      || t.row !== expectedRow || t.col !== expectedCol) {
      issues.push(issue('error', 'ERR_CELL_MISMATCH',
        `thumbnail ${idx} has inconsistent grid coordinates`,
        { cellIndex: t.cellIndex, expectedPage, expectedRow, expectedCol }));
    }
    const clip = clipById.get(t.clipId);
    if (!clip) {
      issues.push(issue('error', 'ERR_UNKNOWN_CLIP', `thumbnail ${idx} references unknown clip ${t.clipId}`, { clipId: t.clipId }));
      return;
    }
    const rel = t.relFrames;
    const relConsistent = Number.isInteger(rel)
      && rel >= 0
      && t.absFrames === clip.startFrames + rel;
    if (!Number.isFinite(t.absFrames) || !Number.isFinite(clip.startFrames)
      || !Number.isFinite(clip.durationFrames)
      || t.absFrames < clip.startFrames
      || t.absFrames >= clip.startFrames + clip.durationFrames
      || !relConsistent) {
      issues.push(issue('error', 'ERR_THUMB_OUT_OF_RANGE',
        `thumbnail ${idx} (${t.timecode}) is outside clip ${clip.clipId} range or has inconsistent relFrames`,
        { clipId: clip.clipId, absFrames: t.absFrames }));
    }
    if (clip.status === 'too_short' && clip.thumbCount > 0) {
      issues.push(issue('error', 'ERR_CLIP_TOO_SHORT',
        `too_short clip ${clip.clipId} unexpectedly has ${clip.thumbCount} thumbnail(s)`,
        { clipId: clip.clipId }));
    }
  });

  // 페이지 구조: 경계 누락, 빈 페이지, 셀 연속성
  const expectedPageCount = thumbs.length === 0 ? 0 : Math.ceil(thumbs.length / capacity);
  if (pages.length !== expectedPageCount) {
    issues.push(issue('error', 'ERR_PAGE_COVERAGE',
      `expected ${expectedPageCount} page(s), found ${pages.length}`,
      { expectedPageCount, actualPageCount: pages.length }));
  }
  let totalCells = 0;
  pages.forEach((p, pIdx) => {
    const cells = Array.isArray(p?.cells) ? p.cells : [];
    totalCells += cells.length;
    if (p?.page !== pIdx) {
      issues.push(issue('error', 'ERR_CELL_MISMATCH', `page at index ${pIdx} has page=${p?.page}`));
    }
    const expectedCount = Math.min(capacity, Math.max(0, thumbs.length - pIdx * capacity));
    if (cells.length === 0 && expectedCount > 0) {
      issues.push(issue('error', 'ERR_PAGE_EMPTY', `page ${pIdx} is empty`, { page: pIdx }));
    } else if (cells.length < expectedCount) {
      issues.push(issue('error', 'ERR_PAGE_BOUNDARY_GAP',
        `page ${pIdx} has ${cells.length} cell(s), expected ${expectedCount}`,
        { page: pIdx, actualCells: cells.length, expectedCells: expectedCount }));
    } else if (cells.length > expectedCount) {
      issues.push(issue('error', 'ERR_PAGE_COVERAGE',
        `page ${pIdx} has ${cells.length} cell(s), expected ${expectedCount}`,
        { page: pIdx }));
    }
    // 페이지 내부 셀 인덱스는 0부터 연속이어야 한다 (경계 누락 검출)
    cells.forEach((c, cIdx) => {
      if (!c || typeof c !== 'object') {
        issues.push(issue('error', 'ERR_CELL_MISMATCH',
          `page ${pIdx} cell ${cIdx} is not an object`,
          { page: pIdx, cell: cIdx }));
        return;
      }
      if (c.cellInPage !== cIdx) {
        issues.push(issue('error', 'ERR_PAGE_BOUNDARY_GAP',
          `page ${pIdx} cell ${cIdx} has cellInPage=${c.cellInPage}`,
          { page: pIdx, cell: cIdx, cellInPage: c.cellInPage }));
      }
      const expectedGlobal = pIdx * capacity + cIdx;
      if (c.cellIndex !== expectedGlobal) {
        issues.push(issue('error', 'ERR_CELL_MISMATCH',
          `page ${pIdx} cell ${cIdx} has cellIndex=${c.cellIndex}, expected ${expectedGlobal}`,
          { page: pIdx, cell: cIdx }));
      }
    });
  });
  if (totalCells !== thumbs.length) {
    issues.push(issue('error', 'ERR_PAGE_COVERAGE',
      `pages contain ${totalCells} cell(s) but plan has ${thumbs.length} thumbnail(s)`,
      { totalCells, thumbnailCount: thumbs.length }));
  }

  // 중복 시점 (같은/근접 절대 프레임)
  const gap = Math.max(1, minGapFrames);
  for (let i = 1; i < thumbs.length; i += 1) {
    const cur = thumbs[i];
    if (!cur || typeof cur !== 'object') continue;
    for (let j = i - 1; j >= 0; j -= 1) {
      const prev = thumbs[j];
      if (!prev || typeof prev !== 'object') continue;
      const diff = Math.abs(cur.absFrames - prev.absFrames);
      if (diff < gap) {
        issues.push(issue('warning', 'WARN_DUPLICATE_TIMESTAMP',
          `thumbnails ${j} (${prev.timecode}) and ${i} (${cur.timecode}) are ${diff} frame(s) apart`,
          { frameDiff: diff }));
        break;
      }
    }
  }

  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const warningCount = issues.filter((i) => i.severity === 'warning').length;
  return { ok: errorCount === 0, issues, errorCount, warningCount };
}

/** 이슈 목록을 코드별 개수로 집계 */
export function summarizeIssues(issues = []) {
  const list = Array.isArray(issues) ? issues : [];
  const byCode = {};
  let errors = 0;
  let warnings = 0;
  for (const it of list) {
    if (!it || typeof it !== 'object') continue;
    if (it.code != null) byCode[it.code] = (byCode[it.code] || 0) + 1;
    if (it.severity === 'error') errors += 1;
    else if (it.severity === 'warning') warnings += 1;
  }
  return { errors, warnings, byCode };
}
