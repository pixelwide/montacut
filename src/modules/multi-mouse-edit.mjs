// @ts-nocheck
// 몬타컷 다중 마우스 편집 효과 코어 (의존성 없는 순수 ESM 모듈)
//
// 실제 편집 명령(ManualCommand/PointerIntent/KeyboardIntent/레시피 응답)을
// 다중 마우스 커서의 이동 경로·클릭 지점·완료 시각으로 변환한다.
// UI는 이 계획을 실제 작업과 같은 시점에 재생하고, 작업이 끝나면 즉시 종료한다.
// 실제 OS 마우스/파일/네트워크/환경 변수에는 접근하지 않는다.

export const MULTI_MOUSE_SETTINGS_KEY = 'montacut-multi-mouse-settings';
export const MULTI_MOUSE_API_OPTION = 'multi_mouse';

export const MULTI_MOUSE_DEFAULTS = Object.freeze({
  enabled: true,
  ai: true,
  batch: true,
  single: false,
  speed: 1,
  cursorCount: 4,
  showTrail: true,
});

export const MULTI_MOUSE_LIMITS = Object.freeze({
  minSpeed: 0.25,
  maxSpeed: 4,
  minCursors: 1,
  maxCursors: 6,
  minDurationMs: 140,
  maxDurationMs: 900,
});

export const MULTI_MOUSE_PALETTE = Object.freeze([
  '#4f8cff',
  '#ff6b6b',
  '#2ecc71',
  '#f5a623',
  '#9b59b6',
  '#1abc9c',
]);

export const MULTI_MOUSE_KIND_STYLES = Object.freeze({
  move: { label: '클립 이동', color: '#34d399' },
  cut: { label: '자르기', color: '#facc15' },
  trim: { label: '트림', color: '#fbbf24' },
  effect: { label: '효과 적용', color: '#fb7185' },
  select: { label: '클립 선택', color: '#38bdf8' },
  delete: { label: '클립 삭제', color: '#f87171' },
  duplicate: { label: '클립 복제', color: '#a78bfa' },
  transition: { label: '전환', color: '#c084fc' },
  subtitle: { label: '자막', color: '#4ade80' },
  audio: { label: '오디오', color: '#22d3ee' },
  preview: { label: '미리보기', color: '#f8fafc' },
});

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isPlainObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const round3 = (v) => {
  const r = Math.round(v * 1000) / 1000;
  return Object.is(r, -0) ? 0 : r;
};
const round2 = (v) => Math.round(v * 100) / 100;

function boolOr(value, fallback) {
  return typeof value === 'boolean' ? value : fallback;
}

function normalizeSpeed(value, fallback = MULTI_MOUSE_DEFAULTS.speed) {
  if (!isNum(value)) return fallback;
  return round2(clamp(value, MULTI_MOUSE_LIMITS.minSpeed, MULTI_MOUSE_LIMITS.maxSpeed));
}

function normalizeCursorCount(value, fallback = MULTI_MOUSE_DEFAULTS.cursorCount) {
  if (!isNum(value)) return fallback;
  return Math.round(clamp(value, MULTI_MOUSE_LIMITS.minCursors, MULTI_MOUSE_LIMITS.maxCursors));
}

export function normalizeMultiMouseSettings(raw) {
  const src = isPlainObject(raw) ? raw : {};
  return {
    enabled: boolOr(src.enabled, MULTI_MOUSE_DEFAULTS.enabled),
    ai: boolOr(src.ai, boolOr(src.aiEnabled, MULTI_MOUSE_DEFAULTS.ai)),
    batch: boolOr(src.batch, boolOr(src.batchEnabled, MULTI_MOUSE_DEFAULTS.batch)),
    single: boolOr(src.single, boolOr(src.singleEnabled, MULTI_MOUSE_DEFAULTS.single)),
    speed: normalizeSpeed(src.speed, MULTI_MOUSE_DEFAULTS.speed),
    cursorCount: normalizeCursorCount(
      src.cursorCount ?? src.cursor_count ?? src.cursors,
      MULTI_MOUSE_DEFAULTS.cursorCount
    ),
    showTrail: boolOr(src.showTrail, MULTI_MOUSE_DEFAULTS.showTrail),
  };
}

function resolveStorage(storage) {
  if (storage !== undefined) return storage;
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function loadMultiMouseSettings(storage) {
  const store = resolveStorage(storage);
  if (!store) return normalizeMultiMouseSettings({});
  try {
    const raw = store.getItem(MULTI_MOUSE_SETTINGS_KEY);
    if (!raw) return normalizeMultiMouseSettings({});
    return normalizeMultiMouseSettings(JSON.parse(raw));
  } catch {
    return normalizeMultiMouseSettings({});
  }
}

export function saveMultiMouseSettings(settings, storage) {
  const normalized = normalizeMultiMouseSettings(settings);
  const store = resolveStorage(storage);
  if (store) {
    try {
      store.setItem(MULTI_MOUSE_SETTINGS_KEY, JSON.stringify(normalized));
    } catch {
      // 저장소를 쓸 수 없어도 현재 세션의 설정은 유지한다.
    }
  }
  return normalized;
}

export function shouldShowMultiMouse(settings, category = 'batch') {
  const s = normalizeMultiMouseSettings(settings);
  if (!s.enabled) return false;
  if (category === 'ai') return s.ai;
  if (category === 'batch') return s.batch;
  return s.single;
}

/** API/레시피 요청에 함께 넣는 다중 마우스 옵션. */
export function buildMultiMouseApiOption(settings, category = 'ai') {
  const s = normalizeMultiMouseSettings(settings);
  return {
    enabled: shouldShowMultiMouse(s, category),
    speed: s.speed,
    cursor_count: s.cursorCount,
    show_trail: s.showTrail,
  };
}

function kindStyle(kind) {
  return MULTI_MOUSE_KIND_STYLES[kind] ?? MULTI_MOUSE_KIND_STYLES.preview;
}

function makeAction(seq, index, partial) {
  const kind = partial.kind ?? 'preview';
  const style = kindStyle(kind);
  const clipIds = Array.isArray(partial.clipIds)
    ? partial.clipIds.filter((id) => typeof id === 'string' && id.length > 0)
    : partial.clipId
      ? [partial.clipId]
      : [];
  return {
    id: partial.id ?? `mm-${seq}-${index}`,
    seq: seq + index,
    command: partial.command ?? '',
    kind,
    label: partial.label ?? style.label,
    actionColor: partial.actionColor ?? style.color,
    clipId: partial.clipId ?? clipIds[0] ?? null,
    clipIds,
    scope: partial.scope ?? (clipIds.length > 1 ? 'multi' : 'clip'),
    category: partial.category ?? 'single',
    ...(partial.target ? { target: partial.target } : {}),
    ...(partial.expandedFrom ? { expandedFrom: partial.expandedFrom } : {}),
  };
}

function idsFrom(value) {
  if (!Array.isArray(value)) return [];
  return value.filter((id) => typeof id === 'string' && id.length > 0);
}

function clipIdsFromMoves(moves) {
  if (!Array.isArray(moves)) return [];
  return moves
    .map((m) => (isPlainObject(m) ? m.clip_id ?? m.clipId : null))
    .filter((id) => typeof id === 'string' && id.length > 0);
}

/**
 * 실제 편집 명령/의도 payload를 다중 마우스 동작 목록으로 변환한다.
 * 배열을 반환하며, 일괄 이동처럼 여러 클립을 동시에 다루면 클립별 동작을 만든다.
 */
export function classifyMultiMouseActions(payload, seq = 1, opts = {}) {
  if (!isPlainObject(payload)) return [];
  const command = Object.keys(payload)[0];
  if (!command) return [];
  const body = isPlainObject(payload[command]) ? payload[command] : {};
  const explicitCategory = opts.category;
  const actions = [];
  const push = (partial) => actions.push(makeAction(seq, actions.length, { command, ...partial }));

  const targetAll = (clipIds) => {
    const ids = idsFrom(clipIds);
    if (ids.length > 0) {
      for (const id of ids) {
        push({
          kind: partialKind,
          label: partialLabel,
          clipId: id,
          clipIds: [id],
          scope: ids.length > 1 ? 'multi' : 'clip',
          category: explicitCategory ?? (ids.length > 1 ? 'batch' : 'single'),
        });
      }
    } else {
      push({
        kind: partialKind,
        label: partialLabel,
        clipId: null,
        clipIds: [],
        scope: 'all',
        category: explicitCategory ?? 'batch',
      });
    }
  };
  let partialKind = 'effect';
  let partialLabel = '효과 적용';

  switch (command) {
    case 'MoveClips': {
      const moves = Array.isArray(body.moves) ? body.moves : [];
      const ids = clipIdsFromMoves(moves);
      const list = ids.length > 0 ? ids : idsFrom(body.clip_ids);
      if (list.length === 0) break;
      for (const id of list) {
        push({
          kind: 'move',
          label: '클립 이동',
          clipId: id,
          clipIds: [id],
          scope: list.length > 1 ? 'multi' : 'clip',
          category: explicitCategory ?? (list.length > 1 ? 'batch' : 'single'),
        });
      }
      break;
    }
    case 'DragMoveClip': {
      const id = typeof body.clip_id === 'string' ? body.clip_id : null;
      if (!id) break;
      push({
        kind: 'move',
        label: '클립 이동',
        clipId: id,
        category: explicitCategory ?? 'single',
      });
      break;
    }
    case 'SplitAtPlayhead':
    case 'SplitClip':
    case 'RazorClick':
    case 'SplitAtTime': {
      const id =
        typeof body.left_clip_id === 'string'
          ? body.left_clip_id
          : typeof body.clip_id === 'string'
            ? body.clip_id
            : null;
      push({
        kind: 'cut',
        label: '자르기',
        clipId: id,
        category: explicitCategory ?? 'single',
      });
      break;
    }
    case 'DragEdge':
    case 'TrimEdge':
    case 'NudgeTrimEdge': {
      const id = typeof body.clip_id === 'string' ? body.clip_id : null;
      if (!id) break;
      push({
        kind: 'trim',
        label: '트림',
        clipId: id,
        category: explicitCategory ?? 'single',
      });
      break;
    }
    case 'DragRoll':
    case 'RollEdit':
    case 'NudgeRoll': {
      const ids = [body.left_clip_id, body.right_clip_id].filter(
        (id) => typeof id === 'string' && id.length > 0
      );
      if (ids.length === 0) break;
      for (const id of ids) {
        push({
          kind: 'trim',
          label: '롤 편집',
          clipId: id,
          clipIds: ids,
          scope: 'multi',
          category: explicitCategory ?? 'batch',
        });
      }
      break;
    }
    case 'RangeDelete':
    case 'DeleteClip':
    case 'ContextDelete': {
      const ids = idsFrom(body.clip_ids ?? (body.clip_id ? [body.clip_id] : []));
      for (const id of ids) {
        push({
          kind: 'delete',
          label: '클립 삭제',
          clipId: id,
          clipIds: ids,
          scope: ids.length > 1 ? 'multi' : 'clip',
          category: explicitCategory ?? (ids.length > 1 ? 'batch' : 'single'),
        });
      }
      break;
    }
    case 'DuplicateClips': {
      const ids = idsFrom(body.clip_ids);
      for (const id of ids) {
        push({
          kind: 'duplicate',
          label: '클립 복제',
          clipId: id,
          clipIds: ids,
          scope: ids.length > 1 ? 'multi' : 'clip',
          category: explicitCategory ?? (ids.length > 1 ? 'batch' : 'single'),
        });
      }
      break;
    }
    case 'SetClipEffects':
    case 'AddClipEffect':
    case 'RemoveClipEffect':
    case 'MoveClipEffect':
    case 'SetClipEffectEnabled':
    case 'SetClipEffectParams': {
      const id = typeof body.clip_id === 'string' ? body.clip_id : null;
      if (!id) break;
      push({
        kind: 'effect',
        label: command === 'AddClipEffect' ? '효과 추가' : '효과 적용',
        clipId: id,
        category: explicitCategory ?? 'single',
      });
      break;
    }
    case 'ApplyClipEffects':
    case 'PasteClipEffects':
    case 'RemoveEffectFromClips':
    case 'ClearClipEffects': {
      const targets = idsFrom(body.target_clip_ids ?? body.clip_ids);
      const all = targets.length === 0;
      const label = command === 'PasteClipEffects'
        ? (all ? '전체 효과 붙여넣기' : '효과 붙여넣기')
        : command === 'RemoveEffectFromClips'
          ? (all ? '전체 효과 제거' : '효과 제거')
          : command === 'ClearClipEffects'
            ? (all ? '전체 효과 비우기' : '효과 비우기')
            : (all ? '전체 효과 적용' : '효과 적용');
      if (all) {
        push({
          kind: 'effect',
          label,
          clipId: null,
          clipIds: [],
          scope: 'all',
          category: explicitCategory ?? 'batch',
        });
      } else {
        for (const id of targets) {
          push({
            kind: 'effect',
            label,
            clipId: id,
            clipIds: targets,
            scope: targets.length > 1 ? 'multi' : 'clip',
            category: explicitCategory ?? (targets.length > 1 ? 'batch' : 'single'),
          });
        }
      }
      break;
    }
    case 'SetClipTransform':
      partialKind = 'effect';
      partialLabel = '변형·투명도 조절';
      if (typeof body.clip_id === 'string') {
        push({
          kind: partialKind,
          label: partialLabel,
          clipId: body.clip_id,
          category: explicitCategory ?? 'single',
        });
      }
      break;
    case 'SetClipAudioMix':
      if (typeof body.clip_id === 'string') {
        push({
          kind: 'audio',
          label: '볼륨 조절',
          clipId: body.clip_id,
          category: explicitCategory ?? 'single',
        });
      }
      break;
    case 'SetClipSpeed':
      if (typeof body.clip_id === 'string') {
        push({
          kind: 'effect',
          label: '속도 변경',
          clipId: body.clip_id,
          category: explicitCategory ?? 'single',
        });
      }
      break;
    case 'SetClipEnabled': {
      const ids = idsFrom(body.clip_ids ?? (body.clip_id ? [body.clip_id] : []));
      for (const id of ids) {
        push({
          kind: 'effect',
          label: body.enabled === false ? '클립 비활성화' : '클립 활성화',
          clipId: id,
          clipIds: ids,
          scope: ids.length > 1 ? 'multi' : 'clip',
          category: explicitCategory ?? (ids.length > 1 ? 'batch' : 'single'),
        });
      }
      break;
    }
    case 'SetClipAttachment':
      if (typeof body.clip_id === 'string') {
        push({
          kind: 'transition',
          label: '전환 적용',
          clipId: body.clip_id,
          category: explicitCategory ?? 'single',
        });
      }
      break;
    case 'UpdateSubtitle':
    case 'AddSubtitle':
    case 'DeleteSubtitle':
      push({
        kind: 'subtitle',
        label: '자막 편집',
        clipId: null,
        category: explicitCategory ?? 'single',
      });
      break;
    case 'SetTrackSolo':
    case 'SetTrackMuted':
    case 'SetTrackExportEnabled':
    case 'SetTrackMagneticMode':
      push({
        kind: 'audio',
        label: '트랙 제어',
        clipId: null,
        category: explicitCategory ?? 'single',
      });
      break;
    case 'SetOverlapMode':
      push({
        kind: 'transition',
        label: '중첩 모드',
        clipId: null,
        category: explicitCategory ?? 'single',
      });
      break;
    case 'InsertClip':
    case 'OverwriteClip':
    case 'DropAssetOverwrite':
    case 'DropAssetInsert':
    case 'DropAssetReplace': {
      const id =
        typeof body.new_clip_id === 'string'
          ? body.new_clip_id
          : typeof body.clip_id === 'string'
            ? body.clip_id
            : null;
      push({
        kind: 'select',
        label: '클립 배치',
        clipId: id,
        category: explicitCategory ?? 'single',
      });
      break;
    }
    default:
      // 알 수 없는 명령은 최소한의 편집 표시를 남긴다.
      push({
        kind: 'preview',
        label: opts.label ?? '편집',
        clipId: typeof body.clip_id === 'string' ? body.clip_id : null,
        category: explicitCategory ?? 'single',
      });
      break;
  }
  return actions;
}

function projectClipIds(projectOrClips) {
  if (Array.isArray(projectOrClips)) {
    return projectOrClips
      .map((c) => (typeof c === 'string' ? c : c?.clip_id))
      .filter((id) => typeof id === 'string' && id.length > 0);
  }
  const clips = projectOrClips?.timeline?.clips;
  return Array.isArray(clips)
    ? clips.map((c) => c?.clip_id).filter((id) => typeof id === 'string' && id.length > 0)
    : [];
}

/** scope:'all' / 빈 대상 동작을 실제 프로젝트 클립별 동작으로 펼친다. */
export function expandMultiMouseActions(actions, projectOrClips) {
  const allIds = projectClipIds(projectOrClips);
  const out = [];
  for (const action of actions ?? []) {
    const needsExpand =
      action.scope === 'all' ||
      ((!action.clipId || action.clipIds.length === 0) &&
        ['effect', 'delete', 'select', 'duplicate', 'move'].includes(action.kind));
    if (needsExpand && allIds.length > 0) {
      for (const id of allIds) {
        out.push({
          ...action,
          id: `${action.id}:${id}`,
          clipId: id,
          clipIds: [id],
          scope: 'clip',
          expandedFrom: action.id,
        });
      }
    } else {
      out.push(action);
    }
  }
  return out;
}

function parseAppliedAction(entry, index, seq, opts) {
  if (typeof entry !== 'string' || entry.length === 0) return null;
  const category = opts.category ?? 'ai';
  const base = { command: 'applied', category, id: `mm-applied-${seq}-${index}` };
  if (entry.startsWith('split:')) {
    const rest = entry.slice('split:'.length);
    const clipId = rest.split('@')[0] || null;
    return makeAction(seq, index, { ...base, kind: 'cut', label: '자르기', clipId });
  }
  if (entry.startsWith('delete:')) {
    const clipId = entry.slice('delete:'.length).split(':')[0] || null;
    return makeAction(seq, index, { ...base, kind: 'delete', label: '클립 삭제', clipId });
  }
  if (entry.startsWith('paste:')) {
    const clipId = entry.slice('paste:'.length).split('@')[0] || null;
    return makeAction(seq, index, { ...base, kind: 'select', label: '클립 붙여넣기', clipId });
  }
  if (entry.startsWith('move:')) {
    const clipId = entry.slice('move:'.length) || null;
    return makeAction(seq, index, { ...base, kind: 'move', label: '클립 이동', clipId });
  }
  if (entry.startsWith('duplicate:')) {
    const clipId = entry.slice('duplicate:'.length) || null;
    return makeAction(seq, index, { ...base, kind: 'duplicate', label: '클립 복제', clipId });
  }
  if (entry.startsWith('speed:')) {
    const clipId = entry.slice('speed:'.length).split('=')[0] || null;
    return makeAction(seq, index, { ...base, kind: 'effect', label: '속도 적용', clipId });
  }
  if (entry.startsWith('volume:')) {
    const clipId = entry.slice('volume:'.length).split('=')[0] || null;
    return makeAction(seq, index, { ...base, kind: 'audio', label: '볼륨 적용', clipId });
  }
  if (entry.startsWith('opacity:')) {
    const clipId = entry.slice('opacity:'.length).split('=')[0] || null;
    return makeAction(seq, index, { ...base, kind: 'effect', label: '투명도 적용', clipId });
  }
  if (entry.startsWith('effect:')) {
    const rest = entry.slice('effect:'.length);
    const clipId = rest.split(':')[0] || null;
    return makeAction(seq, index, { ...base, kind: 'effect', label: '효과 적용', clipId });
  }
  if (entry.startsWith('toggle:')) {
    const clipId = entry.slice('toggle:'.length).split(':')[0] || null;
    return makeAction(seq, index, { ...base, kind: 'effect', label: '클립 활성/비활성', clipId });
  }
  if (entry.startsWith('detach:')) {
    const clipId = entry.slice('detach:'.length) || null;
    return makeAction(seq, index, { ...base, kind: 'audio', label: '오디오 분리', clipId });
  }
  if (entry.startsWith('reattach:')) {
    const clipId = entry.slice('reattach:'.length) || null;
    return makeAction(seq, index, { ...base, kind: 'audio', label: '오디오 연결', clipId });
  }
  if (entry.startsWith('solo:') || entry.startsWith('mute:') || entry.startsWith('export:')) {
    return makeAction(seq, index, {
      ...base,
      kind: 'audio',
      label: '트랙 제어',
      clipId: null,
    });
  }
  if (entry.startsWith('apply_markers:')) {
    return makeAction(seq, index, {
      ...base,
      kind: 'effect',
      label: '비트 마커 배치',
      clipId: null,
    });
  }
  if (entry.startsWith('apply_cuts:')) {
    const newIds = idsFrom(opts.newClipIds);
    if (newIds.length > 0) return null; // 아래에서 새 클립별로 만든다.
    return makeAction(seq, index, {
      ...base,
      kind: 'cut',
      label: '비트 컷 적용',
      clipId: null,
    });
  }
  return null;
}

/** 레시피 응답의 applied 문자열/new_clip_ids를 실제 동작 목록으로 변환한다. */
export function actionsFromApplied(applied, opts = {}) {
  const seq = opts.seq ?? 1;
  const out = [];
  const list = Array.isArray(applied) ? applied : [];
  for (const entry of list) {
    const action = parseAppliedAction(entry, out.length, seq, opts);
    if (action) out.push(action);
  }
  if (list.some((entry) => typeof entry === 'string' && entry.startsWith('apply_cuts:'))) {
    for (const id of idsFrom(opts.newClipIds)) {
      out.push(
        makeAction(seq, out.length, {
          id: `mm-applied-${seq}-${out.length}`,
          command: 'applied',
          kind: 'cut',
          label: '비트 컷 적용',
          clipId: id,
          category: opts.category ?? 'ai',
        })
      );
    }
  }
  return out;
}

/** 서버가 돌려준 multi_mouse 응답을 프론트 계획 입력으로 정규화한다. */
export function normalizeMultiMouseResponse(value) {
  if (!isPlainObject(value)) return null;
  const settings = {
    enabled: value.enabled !== false,
    speed: normalizeSpeed(value.speed),
    cursorCount: normalizeCursorCount(value.cursor_count ?? value.cursorCount),
    showTrail: boolOr(value.show_trail, true),
  };
  const actions = Array.isArray(value.actions)
    ? value.actions
        .filter((a) => isPlainObject(a))
        .map((a, idx) => {
          const kind = typeof a.kind === 'string' ? a.kind : 'preview';
          const style = kindStyle(kind);
          const clipId = typeof a.clip_id === 'string' ? a.clip_id : typeof a.clipId === 'string' ? a.clipId : null;
          const clipIds = Array.isArray(a.clip_ids)
            ? idsFrom(a.clip_ids)
            : Array.isArray(a.clipIds)
              ? idsFrom(a.clipIds)
              : clipId
                ? [clipId]
                : [];
          return {
            id: typeof a.id === 'string' ? a.id : `mm-srv-${idx}`,
            seq: idx + 1,
            command: 'api',
            kind,
            label: typeof a.label === 'string' && a.label ? a.label : style.label,
            actionColor: style.color,
            clipId,
            clipIds,
            scope: typeof a.scope === 'string' ? a.scope : clipIds.length > 1 ? 'multi' : clipId ? 'clip' : 'all',
            category: 'ai',
            atMs: isNum(a.at_ms) ? Math.max(0, a.at_ms) : 0,
          };
        })
    : [];
  return { ...settings, actions };
}

function hash32(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function normalizeTarget(action, index, viewport) {
  const raw = isPlainObject(action.target) ? action.target : null;
  if (raw && isNum(raw.x) && isNum(raw.y)) {
    return {
      x: clamp(raw.x, 0, viewport.width),
      y: clamp(raw.y, 0, viewport.height),
    };
  }
  if (raw && isNum(raw.xPct) && isNum(raw.yPct)) {
    return {
      x: clamp((raw.xPct / 100) * viewport.width, 0, viewport.width),
      y: clamp((raw.yPct / 100) * viewport.height, 0, viewport.height),
    };
  }
  // 좌표가 없으면 타임라인 영역의 결정적 그리드 위치를 쓴다.
  const cols = 4;
  const col = index % cols;
  const row = Math.floor(index / cols) % 3;
  return {
    x: round3(viewport.width * (0.18 + col * 0.2)),
    y: round3(viewport.height * (0.68 + row * 0.08)),
  };
}

function defaultStartPoints(count, viewport, startPoint) {
  if (startPoint && isNum(startPoint.x) && isNum(startPoint.y)) {
    return Array.from({ length: count }, () => ({
      x: clamp(startPoint.x, 0, viewport.width),
      y: clamp(startPoint.y, 0, viewport.height),
    }));
  }
  return Array.from({ length: count }, (_, index) => {
    const t = count <= 1 ? 0.5 : index / (count - 1);
    return {
      x: round3(viewport.width * (0.08 + 0.84 * t)),
      y: round3(viewport.height * 0.92),
    };
  });
}

function buildPath({ from, to, distancePx, durationMs, startMs, endMs, steps, viewport, seed }) {
  const points = [];
  if (distancePx === 0) {
    for (let i = 0; i <= steps; i += 1) {
      const t = i / steps;
      points.push({
        x: round3(from.x),
        y: round3(from.y),
        t: round3(t),
        atMs: i === 0 ? startMs : i === steps ? endMs : round3(startMs + durationMs * t),
      });
    }
    return points;
  }
  const h = hash32(seed);
  const side = (h & 1) === 0 ? 1 : -1;
  const mag = ((h >>> 1) & 0xffff) / 0xffff;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const nx = -dy / distancePx;
  const ny = dx / distancePx;
  const offset = distancePx * 0.14 * (0.35 + 0.65 * mag) * side;
  const cx = clamp((from.x + to.x) / 2 + nx * offset, 0, viewport.width);
  const cy = clamp((from.y + to.y) / 2 + ny * offset, 0, viewport.height);
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    let x;
    let y;
    if (i === 0) {
      x = from.x;
      y = from.y;
    } else if (i === steps) {
      x = to.x;
      y = to.y;
    } else {
      const u = 1 - t;
      x = u * u * from.x + 2 * u * t * cx + t * t * to.x;
      y = u * u * from.y + 2 * u * t * cy + t * t * to.y;
    }
    points.push({
      x: round3(x),
      y: round3(y),
      t: round3(t),
      atMs: i === 0 ? startMs : i === steps ? endMs : round3(startMs + durationMs * t),
    });
  }
  return points;
}

/**
 * 동작 목록을 다중 마우스 계획으로 변환한다.
 * 각 커서는 레인별로 배정되고, 같은 배치의 첫 동작들은 동시에 출발한다.
 */
export function buildMultiMousePlan(input = {}) {
  const viewport = {
    width: isNum(input.viewport?.width) && input.viewport.width > 0 ? input.viewport.width : 1280,
    height: isNum(input.viewport?.height) && input.viewport.height > 0 ? input.viewport.height : 800,
  };
  const speed = normalizeSpeed(input.speed ?? input.settings?.speed);
  const cursorCountRequested = normalizeCursorCount(
    input.cursorCount ?? input.settings?.cursorCount ?? MULTI_MOUSE_DEFAULTS.cursorCount
  );
  const gapMs = Math.max(0, (isNum(input.gapMs) ? input.gapMs : 32) / speed);
  const steps = Math.round(clamp(isNum(input.pathSteps) ? input.pathSteps : 12, 2, 32));
  const baseMinDuration = isNum(input.minDurationMs)
    ? input.minDurationMs
    : MULTI_MOUSE_LIMITS.minDurationMs;
  const baseMaxDuration = isNum(input.maxDurationMs)
    ? input.maxDurationMs
    : MULTI_MOUSE_LIMITS.maxDurationMs;
  const actions = Array.isArray(input.actions) ? input.actions.filter(isPlainObject) : [];
  if (actions.length === 0) {
    return {
      ok: true,
      viewport,
      actions: [],
      cursors: [],
      timeline: [],
      cursorCount: 0,
      durationMs: 0,
      makespanMs: 0,
      speed,
      settings: { speed, cursorCount: cursorCountRequested },
    };
  }

  const cursorCount = Math.min(actions.length, cursorCountRequested);
  const starts = defaultStartPoints(cursorCount, viewport, input.startPoint);
  const lanes = Array.from({ length: cursorCount }, (_, index) => ({
    index,
    position: { ...starts[index] },
    availableMs: 0,
    moves: [],
  }));
  const resolvedActions = [];

  actions.forEach((action, actionIndex) => {
    const lane = lanes[actionIndex % cursorCount];
    const target = normalizeTarget(action, actionIndex, viewport);
    const from = { x: round3(lane.position.x), y: round3(lane.position.y) };
    const dx = target.x - from.x;
    const dy = target.y - from.y;
    const distancePx = Math.hypot(dx, dy);
    const baseDuration = clamp(
      (distancePx / 0.85) * 1,
      baseMinDuration,
      baseMaxDuration
    );
    const durationMs = round3(Math.max(baseMinDuration / speed, baseDuration / speed));
    const atMs = isNum(action.atMs) ? Math.max(0, action.atMs) : 0;
    const startMs = round3(Math.max(lane.availableMs, atMs));
    const endMs = round3(startMs + durationMs);
    const style = kindStyle(action.kind);
    const cursorId = `mm-cursor-${lane.index + 1}`;
    const cursorColor = MULTI_MOUSE_PALETTE[lane.index % MULTI_MOUSE_PALETTE.length];
    const seed = `${cursorId}|${action.id ?? actionIndex}|${from.x},${from.y}|${target.x},${target.y}`;
    const path = buildPath({
      from,
      to: target,
      distancePx,
      durationMs,
      startMs,
      endMs,
      steps,
      viewport,
      seed,
    });
    const move = {
      cursorId,
      cursorIndex: lane.index,
      color: cursorColor,
      actionId: action.id ?? `mm-action-${actionIndex}`,
      actionIndex,
      kind: action.kind ?? 'preview',
      label: action.label ?? style.label,
      actionColor: action.actionColor ?? style.color,
      clipId: action.clipId ?? null,
      clipIds: action.clipIds ?? (action.clipId ? [action.clipId] : []),
      scope: action.scope ?? 'clip',
      category: action.category ?? 'single',
      from,
      to: target,
      target,
      distancePx: round3(distancePx),
      durationMs,
      startMs,
      endMs,
      path,
    };
    lane.moves.push(move);
    lane.position = { x: target.x, y: target.y };
    lane.availableMs = round3(endMs + gapMs);
    resolvedActions.push({ ...action, cursorId, cursorIndex: lane.index, target, startMs, endMs });
  });

  const cursors = lanes.map((lane) => {
    const moves = lane.moves;
    const totalDistancePx = round3(moves.reduce((sum, m) => sum + m.distancePx, 0));
    return {
      id: `mm-cursor-${lane.index + 1}`,
      index: lane.index,
      color: MULTI_MOUSE_PALETTE[lane.index % MULTI_MOUSE_PALETTE.length],
      label: `커서 ${lane.index + 1}`,
      taskIds: moves.map((m) => m.actionId),
      startMs: moves.length > 0 ? moves[0].startMs : 0,
      endMs: moves.length > 0 ? moves[moves.length - 1].endMs : 0,
      totalDistancePx,
      moves,
    };
  });
  const timeline = cursors
    .flatMap((cursor) => cursor.moves)
    .sort(
      (a, b) =>
        a.startMs - b.startMs ||
        a.endMs - b.endMs ||
        a.cursorIndex - b.cursorIndex ||
        String(a.actionId).localeCompare(String(b.actionId))
    );
  const makespanMs = round3(
    timeline.reduce((max, m) => (m.endMs > max ? m.endMs : max), 0)
  );
  return {
    ok: true,
    viewport,
    actions: resolvedActions,
    cursors,
    timeline,
    cursorCount,
    durationMs: makespanMs,
    makespanMs,
    speed,
    settings: { speed, cursorCount: cursorCountRequested },
  };
}

function pathPointAt(move, progress) {
  const p = clamp(progress, 0, 1);
  const path = move.path ?? [];
  if (path.length === 0) return move.to ?? move.from ?? { x: 0, y: 0 };
  if (p <= 0) return { x: path[0].x, y: path[0].y };
  if (p >= 1) return { x: path[path.length - 1].x, y: path[path.length - 1].y };
  const scaled = p * (path.length - 1);
  const lo = Math.floor(scaled);
  const hi = Math.min(path.length - 1, lo + 1);
  const frac = scaled - lo;
  return {
    x: round3(path[lo].x + (path[hi].x - path[lo].x) * frac),
    y: round3(path[lo].y + (path[hi].y - path[lo].y) * frac),
  };
}

/** elapsedMs 시점의 커서 위치/진행률/활성 동작을 계산한다(순수·결정적). */
export function cursorStateAt(plan, elapsedMs) {
  const elapsed = Math.max(0, isNum(elapsedMs) ? elapsedMs : 0);
  const durationMs = plan?.durationMs ?? 0;
  const cursors = (plan?.cursors ?? []).map((cursor) => {
    const moves = cursor.moves ?? [];
    if (moves.length === 0) {
      return {
        id: cursor.id,
        index: cursor.index,
        color: cursor.color,
        label: cursor.label,
        x: 0,
        y: 0,
        progress: 0,
        phase: 'done',
        action: null,
        activeAction: null,
      };
    }
    const first = moves[0];
    const last = moves[moves.length - 1];
    if (elapsed < first.startMs) {
      return {
        id: cursor.id,
        index: cursor.index,
        color: cursor.color,
        label: cursor.label,
        x: first.from.x,
        y: first.from.y,
        progress: 0,
        phase: 'waiting',
        action: null,
        activeAction: null,
      };
    }
    if (elapsed >= last.endMs) {
      return {
        id: cursor.id,
        index: cursor.index,
        color: cursor.color,
        label: cursor.label,
        x: last.to.x,
        y: last.to.y,
        progress: 1,
        phase: 'done',
        action: { ...last, progress: 1, active: false, done: true },
        activeAction: null,
      };
    }
    let current = moves[moves.length - 1];
    for (const move of moves) {
      if (elapsed >= move.startMs && elapsed <= move.endMs) {
        current = move;
        break;
      }
      if (elapsed < move.startMs) {
        const pos = { x: move.from.x, y: move.from.y };
        return {
          id: cursor.id,
          index: cursor.index,
          color: cursor.color,
          label: cursor.label,
          x: pos.x,
          y: pos.y,
          progress: 0,
          phase: 'waiting',
          action: { ...move, progress: 0, active: false, done: false },
          activeAction: null,
        };
      }
    }
    const raw = current.durationMs > 0 ? (elapsed - current.startMs) / current.durationMs : 1;
    const progress = clamp(raw, 0, 1);
    const pos = pathPointAt(current, progress);
    const action = { ...current, progress: round3(progress), active: true, done: false };
    return {
      id: cursor.id,
      index: cursor.index,
      color: cursor.color,
      label: cursor.label,
      x: pos.x,
      y: pos.y,
      progress: round3(progress),
      phase: progress >= 1 ? 'done' : 'moving',
      action,
      activeAction: action,
    };
  });
  const actions = (plan?.timeline ?? []).map((move) => {
    const progress =
      move.durationMs > 0
        ? clamp((elapsed - move.startMs) / move.durationMs, 0, 1)
        : elapsed >= move.startMs
          ? 1
          : 0;
    return {
      ...move,
      progress: round3(progress),
      active: elapsed >= move.startMs && elapsed <= move.endMs,
      done: elapsed >= move.endMs,
    };
  });
  return {
    elapsedMs: elapsed,
    durationMs,
    finished: elapsed >= durationMs,
    progress: durationMs > 0 ? round3(clamp(elapsed / durationMs, 0, 1)) : 1,
    cursors,
    actions,
    activeCount: actions.filter((a) => a.active).length,
  };
}

/** 레시피/API 요청·응답용 요약(테스트/로그/증거에 사용). */
export function summarizeMultiMousePlan(plan) {
  if (!plan) return null;
  return {
    ok: plan.ok,
    cursorCount: plan.cursorCount,
    actionCount: plan.actions.length,
    durationMs: plan.durationMs,
    makespanMs: plan.makespanMs,
    speed: plan.speed,
    actions: plan.actions.map((a) => ({
      id: a.id,
      kind: a.kind,
      label: a.label,
      clipId: a.clipId ?? null,
      cursorId: a.cursorId,
      startMs: a.startMs,
      endMs: a.endMs,
    })),
  };
}

/** 계획을 동작 완료 시점에 맞춰 끝내는 실행 창 계산. */
export function resolveMultiMouseRunWindow({
  plannedDurationMs,
  actualDurationMs = null,
  minVisibleMs = MULTI_MOUSE_LIMITS.minDurationMs,
  speed = 1,
} = {}) {
  const s = normalizeSpeed(speed);
  const minMs = Math.max(60, minVisibleMs / s);
  const planned = Math.max(0, isNum(plannedDurationMs) ? plannedDurationMs : 0);
  if (isNum(actualDurationMs)) {
    return {
      durationMs: round3(Math.max(actualDurationMs, minMs)),
      endsWithWork: true,
      minVisibleMs: round3(minMs),
    };
  }
  return {
    durationMs: round3(Math.max(planned, minMs)),
    endsWithWork: false,
    minVisibleMs: round3(minMs),
  };
}

export const SYNTHETIC_SAMPLE = Object.freeze({
  viewport: { width: 1280, height: 800 },
  actions: [
    { id: 'a1', kind: 'move', label: '클립 이동', clipId: 'c1', target: { x: 280, y: 620 } },
    { id: 'a2', kind: 'move', label: '클립 이동', clipId: 'c2', target: { x: 520, y: 620 } },
    { id: 'a3', kind: 'effect', label: '효과 적용', clipId: 'c3', target: { x: 760, y: 620 } },
    { id: 'a4', kind: 'effect', label: '효과 적용', clipId: 'c4', target: { x: 1000, y: 620 } },
  ],
});
