// clip-poster-frame-pick.mjs — 몬타컷 클립 대표 썸네일 프레임 지정 순수 모듈
// DOM·I/O·플랫폼 의존 없음. 클립 트림 구간은 원본 프레임 기준 반열림 [trimStart, trimEnd).
export const POSTER_FRAME_PICK_VERSION = 1;
export const POSTER_FRAME_PICK_SURFACES = Object.freeze(['media-pool', 'timeline', 'export-cover']);
export const POSTER_FRAME_PICK_TRIM_POLICIES = Object.freeze(['clamp', 'reset']);
export const POSTER_FRAME_PICK_DEFAULT_TRIM_POLICY = 'clamp';
export const POSTER_FRAME_PICK_RECIPE_TYPES = Object.freeze([
  'pick-poster-frame',
  'reset-poster-frame',
  'reconcile-poster-frame-trim',
]);

const PICK_KINDS = Object.freeze(['default', 'picked']);

export class PosterFramePickError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'PosterFramePickError';
    this.code = code;
  }
}

const fail = (code, message) => {
  throw new PosterFramePickError(code, message);
};

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

export function validatePosterPickClip(input) {
  if (!isPlainObject(input)) fail('INVALID_CLIP', '클립 객체가 필요합니다');
  const { id, trimStart, trimEnd } = input;
  if (typeof id !== 'string' || id.trim().length === 0) {
    fail('INVALID_CLIP_ID', '클립 id가 필요합니다');
  }
  if (!Number.isInteger(trimStart) || trimStart < 0) {
    fail('INVALID_TRIM_RANGE', 'trimStart는 0 이상 정수 프레임이어야 합니다');
  }
  if (!Number.isInteger(trimEnd) || trimEnd <= trimStart) {
    fail('INVALID_TRIM_RANGE', 'trimEnd는 trimStart보다 큰 정수 프레임이어야 합니다');
  }
  return { id: id.trim(), trimStart, trimEnd };
}

export function validatePosterPickFrame(clipInput, frame) {
  const clip = validatePosterPickClip(clipInput);
  if (typeof frame !== 'number' || !Number.isFinite(frame) || !Number.isInteger(frame)) {
    fail('INVALID_FRAME', '대표 프레임은 정수여야 합니다');
  }
  if (frame < clip.trimStart || frame >= clip.trimEnd) {
    fail('OUT_OF_TRIM_RANGE', `프레임 ${frame}이(가) 트림 구간 [${clip.trimStart}, ${clip.trimEnd}) 밖입니다`);
  }
  return frame;
}

function validatePickShape(pick) {
  if (!isPlainObject(pick)) fail('INVALID_PICK', '대표 프레임 지정 객체가 필요합니다');
  if (typeof pick.clipId !== 'string' || pick.clipId.trim().length === 0) {
    fail('INVALID_PICK', 'pick.clipId가 필요합니다');
  }
  if (!Number.isInteger(pick.frame) || pick.frame < 0) {
    fail('INVALID_PICK_FRAME', 'pick.frame은 0 이상 정수여야 합니다');
  }
  if (!PICK_KINDS.includes(pick.kind)) {
    fail('INVALID_PICK_KIND', 'pick.kind는 default 또는 picked여야 합니다');
  }
  return { clipId: pick.clipId.trim(), frame: pick.frame, kind: pick.kind };
}

function resolveTrimPolicy(options) {
  if (options === undefined || options === null) return POSTER_FRAME_PICK_DEFAULT_TRIM_POLICY;
  if (!isPlainObject(options)) fail('INVALID_OPTIONS', '옵션은 객체여야 합니다');
  const policy = options.onOutOfRange ?? POSTER_FRAME_PICK_DEFAULT_TRIM_POLICY;
  if (!POSTER_FRAME_PICK_TRIM_POLICIES.includes(policy)) {
    fail('INVALID_TRIM_POLICY', 'onOutOfRange는 clamp 또는 reset이어야 합니다');
  }
  return policy;
}

// 기본값은 항상 클립 트림의 첫 프레임이다. 명시 지정과 구분하기 위해 kind를 둔다.
export function createDefaultPosterPick(clipInput) {
  const clip = validatePosterPickClip(clipInput);
  return { clipId: clip.id, frame: clip.trimStart, kind: 'default' };
}

export function pickPosterFrame(clipInput, frame) {
  const clip = validatePosterPickClip(clipInput);
  const validFrame = validatePosterPickFrame(clip, frame);
  return { clipId: clip.id, frame: validFrame, kind: 'picked' };
}

export function resetPosterPick(clipInput) {
  return createDefaultPosterPick(clipInput);
}

export function isDefaultPosterPick(pick) {
  if (pick === null || pick === undefined) return true;
  return validatePickShape(pick).kind === 'default';
}

// 트림 변경 시 대표 프레임 유지·보정 판정.
// 기본값은 새 첫 프레임으로 따라가고, 명시 지정은 구간 안이면 유지,
// 구간 밖이면 정책(clamp: 가장 가까운 경계, reset: 기본값)에 따라 보정한다.
export function applyPosterPickForTrim(currentPick, newClipInput, options) {
  const clip = validatePosterPickClip(newClipInput);
  const policy = resolveTrimPolicy(options);

  if (currentPick === null || currentPick === undefined) {
    const pick = createDefaultPosterPick(clip);
    return {
      clipId: clip.id,
      pick,
      action: 'default',
      changed: true,
      outOfRange: false,
      policy,
      previousFrame: null,
      previousKind: null,
    };
  }

  const previous = validatePickShape(currentPick);
  if (previous.clipId !== clip.id) {
    fail('PICK_CLIP_MISMATCH', `pick.clipId(${previous.clipId})가 클립 id(${clip.id})와 다릅니다`);
  }
  const inRange = previous.frame >= clip.trimStart && previous.frame < clip.trimEnd;

  if (previous.kind === 'default') {
    const pick = createDefaultPosterPick(clip);
    return {
      clipId: clip.id,
      pick,
      action: 'default',
      changed: previous.frame !== pick.frame || previous.clipId !== pick.clipId,
      outOfRange: false,
      policy,
      previousFrame: previous.frame,
      previousKind: previous.kind,
    };
  }

  if (inRange) {
    return {
      clipId: clip.id,
      pick: { clipId: clip.id, frame: previous.frame, kind: 'picked' },
      action: 'keep',
      changed: false,
      outOfRange: false,
      policy,
      previousFrame: previous.frame,
      previousKind: previous.kind,
    };
  }

  if (policy === 'clamp') {
    const boundary = previous.frame < clip.trimStart ? clip.trimStart : clip.trimEnd - 1;
    return {
      clipId: clip.id,
      pick: { clipId: clip.id, frame: boundary, kind: 'picked' },
      action: 'clamp',
      changed: boundary !== previous.frame,
      outOfRange: true,
      policy,
      previousFrame: previous.frame,
      previousKind: previous.kind,
    };
  }

  return {
    clipId: clip.id,
    pick: createDefaultPosterPick(clip),
    action: 'reset',
    changed: true,
    outOfRange: true,
    policy,
    previousFrame: previous.frame,
    previousKind: previous.kind,
  };
}

// 미디어 풀·타임라인·내보내기 표지가 모두 호출하는 단일 소스 판정.
export function resolvePosterFrame(clipInput, currentPick, options) {
  const clip = validatePosterPickClip(clipInput);
  const policy = resolveTrimPolicy(options);
  const trim = applyPosterPickForTrim(currentPick ?? null, clip, { onOutOfRange: policy });
  const { pick } = trim;
  return {
    clipId: clip.id,
    frame: pick.frame,
    kind: pick.kind,
    isDefault: pick.kind === 'default',
    action: trim.action,
    outOfRange: trim.outOfRange,
    policy,
    pick,
  };
}

export function resolvePosterFrameForSurface(clipInput, currentPick, surface, options) {
  if (!POSTER_FRAME_PICK_SURFACES.includes(surface)) {
    fail('INVALID_SURFACE', 'surface는 media-pool, timeline, export-cover 중 하나여야 합니다');
  }
  const resolution = resolvePosterFrame(clipInput, currentPick, options);
  return { ...resolution, surface };
}

export function resolvePosterFrameForSurfaces(clipInput, currentPick, options) {
  const surfaces = {};
  for (const surface of POSTER_FRAME_PICK_SURFACES) {
    surfaces[surface] = resolvePosterFrameForSurface(clipInput, currentPick, surface, options);
  }
  const base = surfaces[POSTER_FRAME_PICK_SURFACES[0]];
  return {
    clipId: base.clipId,
    frame: base.frame,
    kind: base.kind,
    isDefault: base.isDefault,
    action: base.action,
    outOfRange: base.outOfRange,
    policy: base.policy,
    pick: base.pick,
    surfaces,
  };
}

export function serializePosterPick(pick) {
  const normalized = validatePickShape(pick);
  return JSON.stringify({
    version: POSTER_FRAME_PICK_VERSION,
    clipId: normalized.clipId,
    frame: normalized.frame,
    kind: normalized.kind,
  });
}

export function deserializePosterPick(json) {
  if (typeof json !== 'string') fail('INVALID_JSON', '직렬화 문자열이 필요합니다');
  let parsed;
  try {
    parsed = JSON.parse(json);
  } catch {
    fail('INVALID_JSON', '대표 프레임 지정 JSON을 해석할 수 없습니다');
  }
  if (!isPlainObject(parsed)) fail('INVALID_PICK', '대표 프레임 지정 객체가 필요합니다');
  if (parsed.version !== POSTER_FRAME_PICK_VERSION) {
    fail('INVALID_VERSION', `지원하지 않는 버전: ${parsed.version}`);
  }
  return validatePickShape(parsed);
}

// AI/API 레시피도 직접 함수와 같은 판정 함수를 호출한다.
export function applyPosterPickRecipe(clipInput, recipe) {
  const clip = validatePosterPickClip(clipInput);
  if (!isPlainObject(recipe)) fail('INVALID_RECIPE', '레시피 객체가 필요합니다');
  if (!POSTER_FRAME_PICK_RECIPE_TYPES.includes(recipe.type)) {
    fail('INVALID_RECIPE', '레시피 type이 올바르지 않습니다');
  }

  if (recipe.type === 'pick-poster-frame') {
    const pick = pickPosterFrame(clip, recipe.frame);
    return {
      type: recipe.type,
      action: 'pick',
      clipId: clip.id,
      pick,
      resolution: resolvePosterFrame(clip, pick),
    };
  }

  if (recipe.type === 'reset-poster-frame') {
    const pick = resetPosterPick(clip);
    return {
      type: recipe.type,
      action: 'reset',
      clipId: clip.id,
      pick,
      resolution: resolvePosterFrame(clip, pick),
    };
  }

  const options = recipe.onOutOfRange === undefined ? undefined : { onOutOfRange: recipe.onOutOfRange };
  const trim = applyPosterPickForTrim(recipe.pick ?? null, clip, options);
  return {
    type: recipe.type,
    action: trim.action,
    clipId: clip.id,
    pick: trim.pick,
    resolution: resolvePosterFrame(clip, trim.pick, options),
    trim,
  };
}

// 아이콘 중심 UI용 요약: 지정 상태는 썸네일 위 아이콘 배지 표시 여부로만 구분한다.
export function summarizePosterPick(clipInput, currentPick, options) {
  const clip = validatePosterPickClip(clipInput);
  const resolution = resolvePosterFrame(clip, currentPick, options);
  return {
    clipId: clip.id,
    frame: resolution.frame,
    isDefault: resolution.isDefault,
    range: { start: clip.trimStart, end: clip.trimEnd },
    action: resolution.action,
    outOfRange: resolution.outOfRange,
    badge: {
      visible: !resolution.isDefault,
      icon: resolution.isDefault ? null : 'poster-frame-picked',
    },
  };
}
