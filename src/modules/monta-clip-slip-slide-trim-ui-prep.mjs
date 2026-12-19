// Pure, DOM-free clip slip/slide trim operations. Times are seconds; math is frame-snapped.
export const RECIPE_VERSION = 1;

const fail = (reason) => ({ ok: false, reason });
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const roundFrames = (v, fps) => Math.round(v * fps);

function checkFps(fps) {
  return isNum(fps) && fps > 0 ? null : 'invalid fps';
}

function checkMinFrames(minFrames) {
  return Number.isInteger(minFrames) && minFrames >= 1 ? null : 'invalid minFrames';
}

function validateClip(clip, label = 'clip') {
  if (!clip || typeof clip !== 'object') return `invalid ${label}`;
  if (typeof clip.id !== 'string' || clip.id.length === 0) return `invalid ${label}.id`;
  for (const key of ['start', 'duration', 'sourceIn', 'sourceOut', 'sourceDuration']) {
    if (!isNum(clip[key])) return `invalid ${label}.${key}`;
  }
  if (clip.start < 0 || clip.duration <= 0 || clip.sourceDuration <= 0) return `invalid ${label} range`;
  if (clip.sourceIn < 0 || clip.sourceOut <= clip.sourceIn) return `invalid ${label} source range`;
  if (clip.sourceOut > clip.sourceDuration + 1e-6) return `${label} source out exceeds source duration`;
  if (Math.abs(clip.sourceOut - clip.sourceIn - clip.duration) > 1e-6) return `${label} source span must equal duration`;
  return null;
}

export function slipClip(clip, delta, options = {}) {
  const { fps = 30, minFrames = 1 } = options;
  const fpsErr = checkFps(fps);
  if (fpsErr) return fail(fpsErr);
  const minErr = checkMinFrames(minFrames);
  if (minErr) return fail(minErr);
  const clipErr = validateClip(clip);
  if (clipErr) return fail(clipErr);
  if (!isNum(delta)) return fail('invalid delta');
  const sourceIn = roundFrames(clip.sourceIn, fps);
  const sourceOut = roundFrames(clip.sourceOut, fps);
  const sourceDuration = roundFrames(clip.sourceDuration, fps);
  const wanted = Math.round(delta * fps);
  const minShift = -sourceIn;
  const maxShift = sourceDuration - sourceOut;
  if (minShift > maxShift) return fail('no feasible slip range');
  const shift = Math.min(Math.max(wanted, minShift), maxShift);
  return {
    ok: true,
    clip: { ...clip, sourceIn: (sourceIn + shift) / fps, sourceOut: (sourceOut + shift) / fps },
    deltaFrames: shift,
    clamped: shift !== wanted,
  };
}

export function slideClip(clips, index, edge, delta, options = {}) {
  const { fps = 30, minFrames = 1 } = options;
  const fpsErr = checkFps(fps);
  if (fpsErr) return fail(fpsErr);
  const minErr = checkMinFrames(minFrames);
  if (minErr) return fail(minErr);
  if (!Array.isArray(clips)) return fail('invalid clips');
  if (!Number.isInteger(index) || index < 0 || index >= clips.length) return fail('invalid index');
  if (edge !== 'start' && edge !== 'end') return fail('invalid edge');
  if (!isNum(delta)) return fail('invalid delta');
  const leftIndex = edge === 'end' ? index : index - 1;
  const rightIndex = edge === 'end' ? index + 1 : index;
  if (leftIndex < 0) return fail('no previous clip to slide');
  if (rightIndex >= clips.length) return fail('no next clip to slide');
  const left = clips[leftIndex];
  const right = clips[rightIndex];
  const leftErr = validateClip(left, 'left clip');
  if (leftErr) return fail(leftErr);
  const rightErr = validateClip(right, 'right clip');
  if (rightErr) return fail(rightErr);
  if (left.id === right.id) return fail('duplicate clip id');
  const leftStart = roundFrames(left.start, fps);
  const leftDur = roundFrames(left.duration, fps);
  const rightStart = roundFrames(right.start, fps);
  const rightDur = roundFrames(right.duration, fps);
  if (leftStart + leftDur !== rightStart) return fail('clips are not adjacent');
  const leftOut = roundFrames(left.sourceOut, fps);
  const leftSrcDur = roundFrames(left.sourceDuration, fps);
  const rightIn = roundFrames(right.sourceIn, fps);
  const wanted = Math.round(delta * fps);
  const lo = Math.max(minFrames - leftDur, -rightIn);
  const hi = Math.min(rightDur - minFrames, leftSrcDur - leftOut);
  if (lo > hi) return fail('no feasible slide range');
  const shift = Math.min(Math.max(wanted, lo), hi);
  const nextLeft = { ...left, duration: (leftDur + shift) / fps, sourceOut: (leftOut + shift) / fps };
  const nextRight = {
    ...right,
    start: (rightStart + shift) / fps,
    duration: (rightDur - shift) / fps,
    sourceIn: (rightIn + shift) / fps,
  };
  const nextClips = clips.map((c, i) => (i === leftIndex ? nextLeft : i === rightIndex ? nextRight : { ...c }));
  return { ok: true, clips: nextClips, deltaFrames: shift, clamped: shift !== wanted };
}

function validateRecipe(recipe) {
  if (!recipe || typeof recipe !== 'object') return 'invalid recipe';
  if (recipe.version !== RECIPE_VERSION) return 'unsupported recipe version';
  if (!Array.isArray(recipe.ops) || recipe.ops.length === 0) return 'recipe ops must be a non-empty array';
  for (const op of recipe.ops) {
    if (!op || typeof op !== 'object') return 'invalid op';
    if (typeof op.clipId !== 'string' || op.clipId.length === 0) return 'invalid op.clipId';
    if (!Number.isInteger(op.deltaFrames)) return 'invalid op.deltaFrames';
    if (op.type === 'slip') continue;
    if (op.type === 'slide') {
      if (op.edge !== 'start' && op.edge !== 'end') return 'invalid op.edge';
      continue;
    }
    return 'invalid op.type';
  }
  return null;
}

export function serializeRecipe(recipe) {
  const err = validateRecipe(recipe);
  if (err) return fail(err);
  return { ok: true, json: JSON.stringify(recipe) };
}

export function deserializeRecipe(json) {
  if (typeof json !== 'string') return fail('invalid recipe json');
  let recipe;
  try {
    recipe = JSON.parse(json);
  } catch {
    return fail('invalid recipe json');
  }
  const err = validateRecipe(recipe);
  if (err) return fail(err);
  return { ok: true, recipe };
}

export function applyRecipe(clips, recipe, options = {}) {
  const err = validateRecipe(recipe);
  if (err) return fail(err);
  const { fps = 30 } = options;
  const fpsErr = checkFps(fps);
  if (fpsErr) return fail(fpsErr);
  if (!Array.isArray(clips)) return fail('invalid clips');
  let current = clips.map((c) => ({ ...c }));
  for (let i = 0; i < recipe.ops.length; i += 1) {
    const op = recipe.ops[i];
    const index = current.findIndex((c) => c && c.id === op.clipId);
    if (index < 0) return fail(`op[${i}]: clip not found: ${op.clipId}`);
    const result = op.type === 'slip'
      ? slipClip(current[index], op.deltaFrames / fps, options)
      : slideClip(current, index, op.edge, op.deltaFrames / fps, options);
    if (!result.ok) return fail(`op[${i}]: ${result.reason}`);
    current = op.type === 'slip'
      ? current.map((c, j) => (j === index ? result.clip : c))
      : result.clips;
  }
  return { ok: true, clips: current };
}
