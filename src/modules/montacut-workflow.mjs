// @ts-nocheck
// Montacut W1 workflow core — 생성→검수→편집 통합 상태기계, FCP handoff, API/MCP/recipe 계약.
// DOM·서버 의존 없는 순수 모듈. 모든 연산은 불변(입력 state를 변경하지 않는다).

export const WORKFLOW_KIND = 'montacut.workflow';
export const WORKFLOW_VERSION = 1;
export const WORKFLOW_SCHEMA = 'fcp.handoff.json';

export const WORKFLOW_STAGES = Object.freeze(['brief', 'slate', 'edit', 'deliver']);
export const STAGE_LABELS = Object.freeze({
  brief: 'Brief · 구성',
  slate: 'Slate · 생성·검수',
  edit: 'Edit · 마감',
  deliver: 'Deliver · 출력',
});

export const CUT_STATES = Object.freeze([
  'unborn',
  'generating',
  'review_pending',
  'approved',
  'regenerating',
  'fallback',
]);
export const CUT_STATE_LABELS = Object.freeze({
  unborn: '미생성',
  generating: '생성중',
  review_pending: '검수대기',
  approved: '통과',
  regenerating: '재생성',
  fallback: '폴백',
});

export const DEFECT_CHIPS = Object.freeze([
  Object.freeze({ id: 'face_off', label: '얼굴 이탈' }),
  Object.freeze({ id: 'stiff_expression', label: '표정 경직' }),
  Object.freeze({ id: 'hand_costume_error', label: '손·의상 오류' }),
  Object.freeze({ id: 'framing_margin', label: '구도·여백' }),
  Object.freeze({ id: 'motion_excess', label: '움직임 과다' }),
]);
export const DEFECT_CHIP_IDS = Object.freeze(DEFECT_CHIPS.map((c) => c.id));
export const MAX_REGENERATIONS = 3;

export const WORKFLOW_ERROR_CODES = Object.freeze({
  STAGE_INVALID: 'WORKFLOW_STAGE_INVALID',
  SLOT_INVALID: 'WORKFLOW_SLOT_INVALID',
  SLOT_DUPLICATE: 'WORKFLOW_SLOT_DUPLICATE',
  STATE_INVALID: 'WORKFLOW_STATE_INVALID',
  TRANSITION_INVALID: 'WORKFLOW_TRANSITION_INVALID',
  ACTION_INVALID: 'WORKFLOW_ACTION_INVALID',
  DEFECT_INVALID: 'WORKFLOW_DEFECT_INVALID',
  REVISION_EMPTY: 'WORKFLOW_REVISION_EMPTY',
  REGEN_LIMIT: 'WORKFLOW_REGENERATION_LIMIT_REACHED',
  FALLBACK_NOT_EXHAUSTED: 'WORKFLOW_FALLBACK_NOT_EXHAUSTED',
  HUMAN_APPROVAL_REQUIRED: 'WORKFLOW_HUMAN_APPROVAL_REQUIRED',
  HUMAN_FINALIZE_REQUIRED: 'WORKFLOW_HUMAN_FINALIZE_REQUIRED',
  HUMAN_DELIVERY_REQUIRED: 'WORKFLOW_HUMAN_DELIVERY_REQUIRED',
  FINALIZE_REQUIRED: 'WORKFLOW_FINALIZE_REQUIRED',
  CUT_NOT_APPROVED: 'WORKFLOW_CUT_NOT_APPROVED',
  UNVERIFIED_CUTS: 'WORKFLOW_UNVERIFIED_CUTS',
  QUEUE_NOT_EMPTY: 'WORKFLOW_QUEUE_NOT_EMPTY',
  NO_CUTS: 'WORKFLOW_NO_CUTS',
  TRANSPORT_UNSUPPORTED: 'WORKFLOW_TRANSPORT_UNSUPPORTED',
  TRANSPORT_CALL_FAILED: 'WORKFLOW_TRANSPORT_CALL_FAILED',
  RESULT_INVALID: 'WORKFLOW_RESULT_INVALID',
});

// 사장님 시각 승인 대기 항목은 확정하지 않고 설정값으로 분리한다.
export const PENDING_VISUAL_APPROVAL = 'PENDING_OWNER_VISUAL_APPROVAL';
export const DEFAULT_SETTINGS = Object.freeze({
  fps: 30,
  safeZone: Object.freeze({
    unit: 'normalized',
    x: 0.08,
    y: 0.08,
    w: 0.84,
    h: 0.84,
    source: PENDING_VISUAL_APPROVAL,
    pendingApproval: true,
  }),
  loudness: Object.freeze({
    targetLufs: -14,
    truePeakDbfs: -1,
    toleranceLufs: 1,
    source: PENDING_VISUAL_APPROVAL,
    pendingApproval: true,
  }),
  blackLeader: Object.freeze({
    frames: 12,
    fps: 30,
    seconds: 0.4,
    source: PENDING_VISUAL_APPROVAL,
    pendingApproval: true,
  }),
  moodLut: Object.freeze({
    id: 'wedding-mood-pending',
    intensity: 0.5,
    source: PENDING_VISUAL_APPROVAL,
    pendingApproval: true,
  }),
});

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const clone = (v) => JSON.parse(JSON.stringify(v));
const fail = (code, message, path = '$') => {
  const e = new RangeError(`${code}: ${message} (${path})`);
  e.code = code;
  e.path = path;
  return e;
};
const reqStr = (v, code, path) => {
  if (typeof v !== 'string' || !v.trim()) throw fail(code, 'non-empty string required', path);
  return v.trim();
};
const reqInt = (v, code, path, min = 0) => {
  if (!Number.isInteger(v) || v < min) throw fail(code, `integer >= ${min} required`, path);
  return v;
};
const pickSettings = (raw) => {
  const src = isObj(raw) ? raw : {};
  const out = clone(DEFAULT_SETTINGS);
  if (Number.isInteger(src.fps) && src.fps > 0) out.fps = src.fps;
  for (const key of ['safeZone', 'loudness', 'blackLeader', 'moodLut']) {
    if (isObj(src[key])) out[key] = { ...out[key], ...clone(src[key]) };
  }
  return out;
};

export function normalizeDefectChips(raw, path = '$.defects') {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw fail(WORKFLOW_ERROR_CODES.DEFECT_INVALID, 'defect chips array required', path);
  const out = [];
  for (const [i, value] of raw.entries()) {
    if (typeof value !== 'string' || !DEFECT_CHIP_IDS.includes(value)) {
      throw fail(WORKFLOW_ERROR_CODES.DEFECT_INVALID, `unknown defect chip: ${String(value)}`, `${path}[${i}]`);
    }
    if (!out.includes(value)) out.push(value);
  }
  return out;
}

export function normalizeCut(input, index = 0) {
  if (!isObj(input)) throw fail(WORKFLOW_ERROR_CODES.SLOT_INVALID, 'cut object required', `$.cuts[${index}]`);
  const rawSlot = input.slotId ?? input.slot_id ?? input.cutId ?? input.cut_id ?? `W${String(index + 1).padStart(2, '0')}`;
  const slotId = reqStr(rawSlot, WORKFLOW_ERROR_CODES.SLOT_INVALID, `$.cuts[${index}].slotId`);
  const state = input.state ?? 'unborn';
  if (!CUT_STATES.includes(state)) {
    throw fail(WORKFLOW_ERROR_CODES.STATE_INVALID, `unknown cut state: ${String(state)}`, `$.cuts[${index}].state`);
  }
  const beatIndex = input.beatIndex ?? input.beat_index ?? index * 4;
  const durationFrames = input.durationFrames ?? input.duration_frames ?? 45;
  const version = input.version ?? (Array.isArray(input.versions) ? input.versions.length : 0);
  const revisionCount = input.revisionCount ?? input.revision_count ?? 0;
  if (!Number.isInteger(beatIndex) || beatIndex < 0) throw fail(WORKFLOW_ERROR_CODES.SLOT_INVALID, 'beatIndex must be integer >= 0', `$.cuts[${index}].beatIndex`);
  if (!Number.isInteger(durationFrames) || durationFrames <= 0) throw fail(WORKFLOW_ERROR_CODES.SLOT_INVALID, 'durationFrames must be integer > 0', `$.cuts[${index}].durationFrames`);
  if (!Number.isInteger(version) || version < 0) throw fail(WORKFLOW_ERROR_CODES.SLOT_INVALID, 'version must be integer >= 0', `$.cuts[${index}].version`);
  if (!Number.isInteger(revisionCount) || revisionCount < 0) throw fail(WORKFLOW_ERROR_CODES.SLOT_INVALID, 'revisionCount must be integer >= 0', `$.cuts[${index}].revisionCount`);
  const defectChips = normalizeDefectChips(input.defectChips ?? input.defect_chips ?? [], `$.cuts[${index}].defectChips`);
  const versions = Array.isArray(input.versions)
    ? input.versions.map((v, vi) => ({
        version: Number.isInteger(v?.version) ? v.version : vi + 1,
        file: typeof v?.file === 'string' ? v.file : null,
        thumbnail: typeof v?.thumbnail === 'string' ? v.thumbnail : null,
        kind: v?.kind === 'revision' ? 'revision' : 'initial',
        defectChips: normalizeDefectChips(v?.defectChips ?? v?.defect_chips ?? [], `$.cuts[${index}].versions[${vi}].defectChips`),
        memo: typeof v?.memo === 'string' ? v.memo : '',
      }))
    : [];
  const lastRevisionRaw = input.lastRevision ?? input.last_revision ?? null;
  const lastRevision = isObj(lastRevisionRaw)
    ? {
        defectChips: normalizeDefectChips(lastRevisionRaw.defectChips ?? lastRevisionRaw.defect_chips ?? [], `$.cuts[${index}].lastRevision.defectChips`),
        memo: typeof lastRevisionRaw.memo === 'string' ? lastRevisionRaw.memo : '',
      }
    : null;
  const fallbackStill =
    typeof (input.fallbackStill ?? input.fallback_still) === 'string' && String(input.fallbackStill ?? input.fallback_still).trim()
      ? String(input.fallbackStill ?? input.fallback_still).trim()
      : `stills/${slotId}_fallback.jpg`;
  const fileRaw = input.file;
  const file = typeof fileRaw === 'string' && fileRaw.trim() ? fileRaw.trim() : null;
  const thumbRaw = input.thumbnail;
  const thumbnail = typeof thumbRaw === 'string' && thumbRaw.trim() ? thumbRaw.trim() : null;
  return {
    slotId,
    cutId: slotId, // 슬롯 ID 1:1 표기 (컷 보드 ↔ 슬롯 도크)
    title: typeof input.title === 'string' && input.title.trim() ? input.title.trim() : `컷 ${slotId}`,
    state,
    beatIndex,
    durationFrames,
    file,
    thumbnail,
    fallbackStill,
    version,
    revisionCount,
    defectChips,
    memo: typeof input.memo === 'string' ? input.memo : '',
    approvedBy: input.approvedBy === 'human' || input.approved_by === 'human' ? 'human' : null,
    fallbackSelected: Boolean(input.fallbackSelected ?? input.fallback_selected ?? state === 'fallback'),
    versions,
    lastRevision,
  };
}

function defaultQueueFromCuts(cuts) {
  const queue = [];
  for (const cut of cuts) {
    if (cut.state === 'generating') {
      queue.push({ id: `q_${cut.slotId}_v${cut.version + 1}`, slotId: cut.slotId, version: cut.version + 1, kind: 'initial', defectChips: [], memo: '' });
    } else if (cut.state === 'regenerating') {
      queue.push({
        id: `q_${cut.slotId}_v${cut.version + 1}_r${cut.revisionCount}`,
        slotId: cut.slotId,
        version: cut.version + 1,
        kind: 'revision',
        defectChips: clone(cut.lastRevision?.defectChips ?? cut.defectChips ?? []),
        memo: cut.lastRevision?.memo ?? cut.memo ?? '',
      });
    }
  }
  return queue;
}

export function createWorkflowState(seed = {}) {
  const src = isObj(seed) ? seed : {};
  const cuts = Array.isArray(src.cuts) ? src.cuts.map((c, i) => normalizeCut(c, i)) : [];
  const seen = new Set();
  for (const cut of cuts) {
    if (seen.has(cut.slotId)) throw fail(WORKFLOW_ERROR_CODES.SLOT_DUPLICATE, `duplicate slotId: ${cut.slotId}`, '$.cuts');
    seen.add(cut.slotId);
  }
  const stage = src.stage ?? 'brief';
  if (!WORKFLOW_STAGES.includes(stage)) throw fail(WORKFLOW_ERROR_CODES.STAGE_INVALID, `unknown stage: ${String(stage)}`, '$.stage');
  return {
    version: WORKFLOW_VERSION,
    kind: WORKFLOW_KIND,
    projectId: typeof src.projectId === 'string' ? src.projectId : null,
    stage,
    maxRegenerations: Number.isInteger(src.maxRegenerations) && src.maxRegenerations > 0 ? src.maxRegenerations : MAX_REGENERATIONS,
    settings: pickSettings(src.settings),
    cuts,
    queue: Array.isArray(src.queue) ? clone(src.queue) : defaultQueueFromCuts(cuts),
    finalize: isObj(src.finalize)
      ? { done: Boolean(src.finalize.done), by: src.finalize.by === 'human' ? 'human' : null }
      : { done: false, by: null },
    deliver: isObj(src.deliver)
      ? {
          done: Boolean(src.deliver.done),
          by: src.deliver.by === 'human' ? 'human' : null,
          manifest: isObj(src.deliver.manifest) ? clone(src.deliver.manifest) : null,
        }
      : { done: false, by: null, manifest: null },
  };
}

export function normalizeWorkflowState(raw) {
  if (!isObj(raw) || raw.kind !== WORKFLOW_KIND) return createWorkflowState();
  return createWorkflowState(raw);
}

export function isCutPassed(cut) {
  return cut?.state === 'approved' || cut?.state === 'fallback';
}
export function isCutUnapproved(cut) {
  return !isCutPassed(cut);
}
export function canRegenerate(cut, maxRegenerations = MAX_REGENERATIONS) {
  return Boolean(cut) && cut.state === 'review_pending' && cut.revisionCount < maxRegenerations;
}
export function fallbackBarVisible(cut, maxRegenerations = MAX_REGENERATIONS) {
  return Boolean(cut) && !isCutPassed(cut) && cut.revisionCount >= maxRegenerations;
}

function cutIndex(state, slotId) {
  const id = reqStr(slotId, WORKFLOW_ERROR_CODES.SLOT_INVALID, '$.slotId');
  const idx = state.cuts.findIndex((c) => c.slotId === id);
  if (idx < 0) throw fail(WORKFLOW_ERROR_CODES.SLOT_INVALID, `unknown slotId: ${id}`, '$.slotId');
  return idx;
}
function withCut(state, idx, nextCut) {
  const cuts = state.cuts.map((c, i) => (i === idx ? nextCut : c));
  return { ...state, cuts };
}
function removeQueueFor(state, slotId) {
  return state.queue.filter((q) => q.slotId !== slotId);
}

export function setStage(state, stage) {
  if (!WORKFLOW_STAGES.includes(stage)) throw fail(WORKFLOW_ERROR_CODES.STAGE_INVALID, `unknown stage: ${String(stage)}`, '$.stage');
  if (state.stage === stage) return clone(state);
  return { ...clone(state), stage };
}

export function addCut(state, input) {
  const cut = normalizeCut(input, state.cuts.length);
  if (state.cuts.some((c) => c.slotId === cut.slotId)) {
    throw fail(WORKFLOW_ERROR_CODES.SLOT_DUPLICATE, `duplicate slotId: ${cut.slotId}`, '$.slotId');
  }
  return { ...clone(state), cuts: [...clone(state.cuts), cut] };
}

export function requestGeneration(state, slotId) {
  const idx = cutIndex(state, slotId);
  const cut = state.cuts[idx];
  if (cut.state !== 'unborn') {
    throw fail(WORKFLOW_ERROR_CODES.TRANSITION_INVALID, `${cut.state} -> generating`, `$.cuts[${idx}].state`);
  }
  const next = {
    ...clone(cut),
    state: 'generating',
    approvedBy: null,
    fallbackSelected: false,
  };
  const out = withCut(clone(state), idx, next);
  out.queue = [
    ...out.queue.filter((q) => q.slotId !== slotId),
    { id: `q_${slotId}_v${next.version + 1}`, slotId, version: next.version + 1, kind: 'initial', defectChips: [], memo: '' },
  ];
  return out;
}

export function completeGeneration(state, slotId, payload = {}) {
  const idx = cutIndex(state, slotId);
  const cut = state.cuts[idx];
  if (cut.state !== 'generating' && cut.state !== 'regenerating') {
    throw fail(WORKFLOW_ERROR_CODES.TRANSITION_INVALID, `${cut.state} -> review_pending`, `$.cuts[${idx}].state`);
  }
  const nextVersion = cut.version + 1;
  const wasRevision = cut.state === 'regenerating';
  const file = typeof payload.file === 'string' && payload.file.trim() ? payload.file.trim() : cut.file ?? `generated/${slotId}_v${nextVersion}.mp4`;
  const thumbnail =
    typeof payload.thumbnail === 'string' && payload.thumbnail.trim()
      ? payload.thumbnail.trim()
      : cut.thumbnail ?? null;
  const fallbackStill =
    typeof payload.fallbackStill === 'string' && payload.fallbackStill.trim()
      ? payload.fallbackStill.trim()
      : cut.fallbackStill;
  const durationFrames =
    Number.isInteger(payload.durationFrames) && payload.durationFrames > 0 ? payload.durationFrames : cut.durationFrames;
  const beatIndex = Number.isInteger(payload.beatIndex) && payload.beatIndex >= 0 ? payload.beatIndex : cut.beatIndex;
  const defectChips = wasRevision ? clone(cut.lastRevision?.defectChips ?? cut.defectChips ?? []) : [];
  const memo = wasRevision ? cut.lastRevision?.memo ?? cut.memo ?? '' : '';
  const versionEntry = {
    version: nextVersion,
    file,
    thumbnail,
    kind: wasRevision ? 'revision' : 'initial',
    defectChips,
    memo,
  };
  const next = {
    ...clone(cut),
    state: 'review_pending',
    file,
    thumbnail,
    fallbackStill,
    durationFrames,
    beatIndex,
    version: nextVersion,
    defectChips,
    memo,
    approvedBy: null,
    fallbackSelected: false,
    versions: [...clone(cut.versions), versionEntry],
  };
  const out = withCut(clone(state), idx, next);
  out.queue = removeQueueFor(out, slotId);
  return out;
}

export function requestRevision(state, slotId, payload = {}) {
  const idx = cutIndex(state, slotId);
  const cut = state.cuts[idx];
  if (cut.state !== 'review_pending') {
    throw fail(WORKFLOW_ERROR_CODES.TRANSITION_INVALID, `${cut.state} -> regenerating`, `$.cuts[${idx}].state`);
  }
  if (cut.revisionCount >= state.maxRegenerations) {
    throw fail(WORKFLOW_ERROR_CODES.REGEN_LIMIT, `revision limit ${state.maxRegenerations} reached`, `$.cuts[${idx}].revisionCount`);
  }
  const defectChips = normalizeDefectChips(payload.defects ?? payload.defectChips ?? payload.defect_chips ?? [], '$.defects');
  const memo = typeof payload.memo === 'string' ? payload.memo.trim() : '';
  if (defectChips.length === 0 && !memo) {
    throw fail(WORKFLOW_ERROR_CODES.REVISION_EMPTY, 'defect chip or memo required', '$.defects');
  }
  const nextCount = cut.revisionCount + 1;
  const next = {
    ...clone(cut),
    state: 'regenerating',
    revisionCount: nextCount,
    defectChips,
    memo,
    lastRevision: { defectChips, memo },
    approvedBy: null,
    fallbackSelected: false,
  };
  const out = withCut(clone(state), idx, next);
  out.queue = [
    ...out.queue.filter((q) => q.slotId !== slotId),
    {
      id: `q_${slotId}_v${cut.version + 1}_r${nextCount}`,
      slotId,
      version: cut.version + 1,
      kind: 'revision',
      defectChips: clone(defectChips),
      memo,
    },
  ];
  return out;
}

export function approveCut(state, slotId, payload = {}) {
  const actor = payload.actor ?? 'human';
  if (actor !== 'human') throw fail(WORKFLOW_ERROR_CODES.HUMAN_APPROVAL_REQUIRED, 'human approval required', '$.actor');
  const idx = cutIndex(state, slotId);
  const cut = state.cuts[idx];
  if (cut.state !== 'review_pending') {
    throw fail(WORKFLOW_ERROR_CODES.TRANSITION_INVALID, `${cut.state} -> approved`, `$.cuts[${idx}].state`);
  }
  const next = { ...clone(cut), state: 'approved', approvedBy: 'human', fallbackSelected: false };
  const out = withCut(clone(state), idx, next);
  out.queue = removeQueueFor(out, slotId);
  return out;
}

export function chooseFallback(state, slotId, payload = {}) {
  const actor = payload.actor ?? 'human';
  if (actor !== 'human') throw fail(WORKFLOW_ERROR_CODES.HUMAN_APPROVAL_REQUIRED, 'human fallback approval required', '$.actor');
  const idx = cutIndex(state, slotId);
  const cut = state.cuts[idx];
  if (cut.state !== 'review_pending' && cut.state !== 'regenerating') {
    throw fail(WORKFLOW_ERROR_CODES.TRANSITION_INVALID, `${cut.state} -> fallback`, `$.cuts[${idx}].state`);
  }
  if (cut.revisionCount < state.maxRegenerations) {
    throw fail(WORKFLOW_ERROR_CODES.FALLBACK_NOT_EXHAUSTED, `revision limit not exhausted (${cut.revisionCount}/${state.maxRegenerations})`, `$.cuts[${idx}].revisionCount`);
  }
  const fallbackStill =
    typeof payload.fallbackStill === 'string' && payload.fallbackStill.trim()
      ? payload.fallbackStill.trim()
      : cut.fallbackStill;
  const next = {
    ...clone(cut),
    state: 'fallback',
    file: fallbackStill,
    thumbnail: fallbackStill,
    fallbackStill,
    approvedBy: 'human',
    fallbackSelected: true,
  };
  const out = withCut(clone(state), idx, next);
  out.queue = removeQueueFor(out, slotId);
  return out;
}

export function placeCut(state, slotId) {
  if (slotId !== undefined && slotId !== null) {
    const idx = cutIndex(state, slotId);
    const cut = state.cuts[idx];
    if (!isCutPassed(cut)) {
      throw fail(WORKFLOW_ERROR_CODES.CUT_NOT_APPROVED, `unapproved cut cannot be inserted: ${cut.slotId}`, `$.cuts[${idx}].state`);
    }
  }
  return clone(state);
}

export function insertCutToTimeline(state, slotId) {
  const idx = cutIndex(state, slotId);
  const cut = state.cuts[idx];
  if (!isCutPassed(cut)) {
    throw fail(WORKFLOW_ERROR_CODES.CUT_NOT_APPROVED, `unapproved cut cannot be inserted: ${cut.slotId}`, `$.cuts[${idx}].state`);
  }
  const slot = buildTimelineSlots(state).find((s) => s.slotId === cut.slotId);
  return { state: clone(state), placement: slot };
}

export function finalizeWorkflow(state, payload = {}) {
  const actor = payload.actor ?? 'human';
  if (actor !== 'human') throw fail(WORKFLOW_ERROR_CODES.HUMAN_FINALIZE_REQUIRED, 'human finalize required', '$.actor');
  if (state.cuts.length === 0) throw fail(WORKFLOW_ERROR_CODES.NO_CUTS, 'no cuts to finalize', '$.cuts');
  const unverified = state.cuts.filter((c) => !isCutPassed(c)).map((c) => c.slotId);
  if (unverified.length > 0) {
    throw fail(WORKFLOW_ERROR_CODES.UNVERIFIED_CUTS, `unverified cuts: ${unverified.join(',')}`, '$.cuts');
  }
  if (state.queue.length > 0) {
    throw fail(WORKFLOW_ERROR_CODES.QUEUE_NOT_EMPTY, 'generation queue not empty', '$.queue');
  }
  const out = clone(state);
  out.finalize = { done: true, by: 'human' };
  out.stage = 'deliver';
  return out;
}

export function deliverWorkflow(state, payload = {}) {
  const actor = payload.actor ?? 'human';
  if (actor !== 'human') throw fail(WORKFLOW_ERROR_CODES.HUMAN_DELIVERY_REQUIRED, 'human delivery required', '$.actor');
  if (!state.finalize?.done || state.finalize.by !== 'human') {
    throw fail(WORKFLOW_ERROR_CODES.FINALIZE_REQUIRED, 'human finalize required before delivery', '$.finalize');
  }
  const unverified = state.cuts.filter((c) => !isCutPassed(c)).map((c) => c.slotId);
  if (unverified.length > 0) {
    throw fail(WORKFLOW_ERROR_CODES.UNVERIFIED_CUTS, `unverified cuts block delivery: ${unverified.join(',')}`, '$.cuts');
  }
  const out = clone(state);
  out.stage = 'deliver';
  out.deliver = {
    done: true,
    by: 'human',
    manifest: isObj(payload.manifest) ? clone(payload.manifest) : buildHandoffManifest(state, { generatedAt: payload.generatedAt ?? null }),
  };
  return out;
}

export function canFinalize(state) {
  return (
    state.cuts.length > 0 &&
    state.cuts.every((c) => isCutPassed(c)) &&
    state.queue.length === 0 &&
    !state.finalize?.done
  );
}
export function canDeliver(state) {
  return (
    Boolean(state.finalize?.done) &&
    state.finalize?.by === 'human' &&
    state.cuts.length > 0 &&
    state.cuts.every((c) => isCutPassed(c)) &&
    !state.deliver?.done
  );
}
export function canInsertCut(state, slotId) {
  const cut = state.cuts.find((c) => c.slotId === slotId);
  return Boolean(cut && isCutPassed(cut));
}

export function buildTimelineSlots(state) {
  let cursor = 0;
  const maxReg = state.maxRegenerations ?? MAX_REGENERATIONS;
  return state.cuts.map((cut) => {
    const passed = isCutPassed(cut);
    const startFrame = cursor;
    const endFrame = cursor + cut.durationFrames;
    cursor = endFrame;
    const previewable = cut.state === 'review_pending' || passed;
    const latestVersion = cut.versions?.at(-1);
    return {
      slotId: cut.slotId,
      cutId: cut.cutId,
      title: cut.title,
      state: cut.state,
      stateLabel: CUT_STATE_LABELS[cut.state] ?? cut.state,
      approved: passed,
      placed: passed,
      hatch: !passed,
      thumbnail: passed ? cut.thumbnail : null,
      file: passed ? cut.file : null,
      previewThumbnail: previewable ? (cut.thumbnail ?? latestVersion?.thumbnail ?? null) : null,
      previewFile: previewable ? (cut.file ?? latestVersion?.file ?? null) : null,
      fallbackStill: cut.fallbackStill,
      beatIndex: cut.beatIndex,
      durationFrames: cut.durationFrames,
      startFrame,
      endFrame,
      version: cut.version,
      revisionCount: cut.revisionCount,
      canRegenerate: canRegenerate(cut, maxReg),
      fallbackBar: fallbackBarVisible(cut, maxReg),
    };
  });
}

export function resolveSlotAtFrame(state, frame) {
  if (!Number.isFinite(frame)) return null;
  const slots = buildTimelineSlots(state);
  return slots.find((s) => frame >= s.startFrame && frame < s.endFrame) ?? null;
}

export function buildHandoffManifest(state, options = {}) {
  const fps = state.settings?.fps ?? DEFAULT_SETTINGS.fps;
  const slots = buildTimelineSlots(state);
  const cuts = state.cuts.map((cut) => {
    const slot = slots.find((s) => s.slotId === cut.slotId);
    return {
      cutId: cut.cutId,
      slotId: cut.slotId,
      title: cut.title,
      file: cut.file ?? cut.fallbackStill,
      beatIndex: cut.beatIndex,
      durationFrames: cut.durationFrames,
      length: {
        frames: cut.durationFrames,
        seconds: Math.round((cut.durationFrames / fps) * 1000) / 1000,
      },
      reviewStatus: cut.state,
      approved: isCutPassed(cut),
      fallbackStill: cut.fallbackStill,
      safeZone: clone(state.settings.safeZone),
      loudness: clone(state.settings.loudness),
      blackLeader: clone(state.settings.blackLeader),
      moodLut: clone(state.settings.moodLut),
      version: cut.version,
      revisionCount: cut.revisionCount,
      timeline: slot
        ? { startFrame: slot.startFrame, endFrame: slot.endFrame, hatch: slot.hatch, placed: slot.placed }
        : null,
    };
  });
  return {
    schema: WORKFLOW_SCHEMA,
    kind: WORKFLOW_KIND,
    version: WORKFLOW_VERSION,
    fcpCompatible: true,
    projectId: state.projectId ?? null,
    stage: state.stage,
    fps,
    generatedAt: options.generatedAt ?? null,
    settings: clone(state.settings),
    cuts,
    // Keep preview-only review assets out of the handoff timeline contract.
    timeline: slots.map(({ previewThumbnail, previewFile, ...slot }) => slot),
    approvedSlotIds: slots.filter((s) => s.approved).map((s) => s.slotId),
    hatchSlotIds: slots.filter((s) => s.hatch).map((s) => s.slotId),
    finalize: clone(state.finalize),
    deliver: { done: Boolean(state.deliver?.done), by: state.deliver?.by ?? null },
  };
}

export function listGenerationQueue(state) {
  return clone(state.queue);
}

export function workflowCounts(state) {
  const counts = Object.fromEntries(CUT_STATES.map((s) => [s, 0]));
  for (const cut of state.cuts) counts[cut.state] += 1;
  return {
    total: state.cuts.length,
    byState: counts,
    approved: counts.approved + counts.fallback,
    pendingReview: counts.review_pending,
    queued: state.queue.length,
    hatch: state.cuts.length - counts.approved - counts.fallback,
  };
}

function makeThumbnail(slotId, hue) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90"><rect width="160" height="90" fill="hsl(${hue} 42% 28%)"/><rect x="8" y="8" width="144" height="74" fill="none" stroke="rgba(255,255,255,.55)" stroke-width="2"/><text x="12" y="78" font-family="sans-serif" font-size="14" fill="#fff">${slotId}</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function syntheticCuts() {
  const base = (n, overrides = {}) => ({
    slotId: `W0${n}`,
    title: `합성 컷 ${n}`,
    beatIndex: (n - 1) * 4,
    durationFrames: 30 + n * 15,
    fallbackStill: `stills/W0${n}_fallback.jpg`,
    thumbnail: makeThumbnail(`W0${n}`, n * 48),
    ...overrides,
  });
  const w1 = normalizeCut(base(1, { state: 'unborn' }), 0);
  const w2 = normalizeCut(base(2, { state: 'generating' }), 1);
  const w3 = normalizeCut(
    base(3, {
      state: 'review_pending',
      version: 1,
      file: 'generated/W03_v1.mp4',
      versions: [{ version: 1, file: 'generated/W03_v1.mp4', thumbnail: makeThumbnail('W03', 144), kind: 'initial' }],
    }),
    2
  );
  const w4 = normalizeCut(
    base(4, {
      state: 'approved',
      version: 2,
      revisionCount: 1,
      approvedBy: 'human',
      file: 'generated/W04_v2.mp4',
      versions: [
        { version: 1, file: 'generated/W04_v1.mp4', thumbnail: makeThumbnail('W04', 192), kind: 'initial' },
        { version: 2, file: 'generated/W04_v2.mp4', thumbnail: makeThumbnail('W04', 192), kind: 'revision', defectChips: ['framing_margin'], memo: '여백 보정' },
      ],
    }),
    3
  );
  const w5 = normalizeCut(
    base(5, {
      state: 'regenerating',
      version: 1,
      revisionCount: 1,
      file: 'generated/W05_v1.mp4',
      defectChips: ['face_off', 'motion_excess'],
      memo: '얼굴 중앙 유지, 움직임 완화',
      lastRevision: { defectChips: ['face_off', 'motion_excess'], memo: '얼굴 중앙 유지, 움직임 완화' },
      versions: [{ version: 1, file: 'generated/W05_v1.mp4', thumbnail: makeThumbnail('W05', 240), kind: 'initial' }],
    }),
    4
  );
  const w6 = normalizeCut(
    base(6, {
      state: 'fallback',
      version: 3,
      revisionCount: 3,
      approvedBy: 'human',
      fallbackSelected: true,
      file: 'stills/W06_fallback.jpg',
      thumbnail: 'stills/W06_fallback.jpg',
      versions: [
        { version: 1, file: 'generated/W06_v1.mp4', thumbnail: makeThumbnail('W06', 288), kind: 'initial' },
        { version: 2, file: 'generated/W06_v2.mp4', thumbnail: makeThumbnail('W06', 288), kind: 'revision', defectChips: ['stiff_expression'], memo: '표정' },
        { version: 3, file: 'generated/W06_v3.mp4', thumbnail: makeThumbnail('W06', 288), kind: 'revision', defectChips: ['hand_costume_error'], memo: '손' },
      ],
    }),
    5
  );
  return [w1, w2, w3, w4, w5, w6];
}

export function seedSyntheticWorkflow(state) {
  const cuts = syntheticCuts();
  const out = clone(state);
  out.stage = 'slate';
  out.cuts = cuts;
  out.queue = defaultQueueFromCuts(cuts);
  out.finalize = { done: false, by: null };
  out.deliver = { done: false, by: null, manifest: null };
  return out;
}

export function normalizeWorkflowAction(action) {
  if (!isObj(action)) throw fail(WORKFLOW_ERROR_CODES.ACTION_INVALID, 'action object required', '$');
  const name = reqStr(action.action, WORKFLOW_ERROR_CODES.ACTION_INVALID, '$.action');
  const out = clone(action);
  out.action = name;
  return out;
}

export function applyWorkflowAction(state, rawAction) {
  const action = normalizeWorkflowAction(rawAction);
  const slotId = action.slotId ?? action.slot_id;
  switch (action.action) {
    case 'set_stage':
      return setStage(state, action.stage);
    case 'add_cut':
      return addCut(state, action.cut ?? action);
    case 'seed_synthetic':
      return seedSyntheticWorkflow(state);
    case 'request_generation':
      return requestGeneration(state, slotId);
    case 'complete_generation':
      return completeGeneration(state, slotId, action);
    case 'request_revision':
      return requestRevision(state, slotId, action);
    case 'approve_cut':
      return approveCut(state, slotId, action);
    case 'choose_fallback':
      return chooseFallback(state, slotId, action);
    case 'place':
      return placeCut(state, slotId);
    case 'finalize':
      return finalizeWorkflow(state, action);
    case 'deliver':
      return deliverWorkflow(state, action);
    default:
      throw fail(WORKFLOW_ERROR_CODES.ACTION_INVALID, `unknown action: ${action.action}`, '$.action');
  }
}

export const WORKFLOW_TRANSPORTS = Object.freeze(['api', 'mcp', 'recipe']);

export function buildWorkflowCall(transport, action) {
  if (!WORKFLOW_TRANSPORTS.includes(transport)) {
    throw fail(WORKFLOW_ERROR_CODES.TRANSPORT_UNSUPPORTED, `unsupported transport: ${String(transport)}`, '$.transport');
  }
  const payload = normalizeWorkflowAction(action);
  if (transport === 'api') {
    return Object.freeze({ transport, method: 'POST', path: '/api/workflow/action', payload });
  }
  if (transport === 'mcp') {
    return Object.freeze({ transport, method: 'tools/call', tool: 'montacut.workflow', payload });
  }
  return Object.freeze({ transport, method: 'apply', kind: WORKFLOW_KIND, payload });
}

export function validateWorkflowResult(result) {
  if (!isObj(result)) throw fail(WORKFLOW_ERROR_CODES.RESULT_INVALID, 'result object required', '$');
  if (result.ok !== true) {
    throw fail(result.code ?? WORKFLOW_ERROR_CODES.RESULT_INVALID, result.message ?? 'workflow action failed', result.path ?? '$');
  }
  if (!isObj(result.state)) throw fail(WORKFLOW_ERROR_CODES.RESULT_INVALID, 'state object required', '$.state');
  if (!WORKFLOW_STAGES.includes(result.state.stage)) {
    throw fail(WORKFLOW_ERROR_CODES.RESULT_INVALID, 'invalid state.stage', '$.state.stage');
  }
  if (!Array.isArray(result.state.cuts)) throw fail(WORKFLOW_ERROR_CODES.RESULT_INVALID, 'state.cuts array required', '$.state.cuts');
  return result;
}

export async function invokeWorkflowCall(transport, action, adapter) {
  const call = buildWorkflowCall(transport, action);
  if (typeof adapter !== 'function') {
    throw fail(WORKFLOW_ERROR_CODES.TRANSPORT_CALL_FAILED, 'adapter function required', '$.adapter');
  }
  let response;
  try {
    response = await adapter(call);
  } catch (e) {
    if (e && typeof e.code === 'string' && e.code.startsWith('WORKFLOW_')) throw e;
    const err = new Error(`${WORKFLOW_ERROR_CODES.TRANSPORT_CALL_FAILED}: ${e instanceof Error ? e.message : String(e)}`);
    err.code = WORKFLOW_ERROR_CODES.TRANSPORT_CALL_FAILED;
    err.transport = transport;
    throw err;
  }
  const validated = validateWorkflowResult(response);
  return Object.freeze({ transport, call, response: validated });
}

export function runWorkflowRecipe(action, adapter) {
  return invokeWorkflowCall('recipe', action, adapter);
}

export function applyWorkflowRecipe(state, action) {
  const next = applyWorkflowAction(state, action);
  return { state: next, handoff: buildHandoffManifest(next) };
}

const PREVIEW_RETRY_MS = 10_000;

export function createPreviewFailures(failed, schedule = setTimeout) {
  const timers = new Map();
  return {
    has: url => failed.has(url),
    add(url) {
      if (failed.has(url)) return;
      failed.add(url);
      timers.set(url, schedule(() => {
        timers.delete(url);
        failed.delete(url);
      }, PREVIEW_RETRY_MS));
    },
    destroy() {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    },
  };
}
