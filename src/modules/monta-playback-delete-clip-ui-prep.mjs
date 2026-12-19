const STATE_KEYS = ['clips', 'playheadMs', 'playing'];
const CLIP_KEYS = ['durationMs', 'id', 'startMs'];
const COMMAND_KEYS = ['clipId', 'ripple', 'type'];
const RECIPE_KEYS = ['commands', 'version'];

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

function assertKeys(value, expected, label) {
  if (!isObject(value)) throw new TypeError(`${label}: object required`);
  const actual = Object.keys(value);
  if (actual.length !== expected.length || actual.some((key) => !expected.includes(key))) {
    throw new TypeError(`${label}: unexpected or missing keys`);
  }
}

function assertNumber(value, label, min, exclusive = false) {
  const valid = typeof value === 'number' && Number.isFinite(value) && (exclusive ? value > min : value >= min);
  if (!valid) throw new TypeError(`${label}: invalid number`);
}

function validateState(state) {
  assertKeys(state, STATE_KEYS, 'state');
  assertNumber(state.playheadMs, 'state.playheadMs', 0);
  if (typeof state.playing !== 'boolean') throw new TypeError('state.playing: boolean required');
  if (!Array.isArray(state.clips)) throw new TypeError('state.clips: array required');
  const ids = new Set();
  let previousEnd = 0;
  for (const clip of state.clips) {
    assertKeys(clip, CLIP_KEYS, 'clip');
    if (typeof clip.id !== 'string' || clip.id.length === 0) throw new TypeError('clip.id: non-empty string required');
    if (ids.has(clip.id)) throw new TypeError(`clip.id: duplicate ${clip.id}`);
    ids.add(clip.id);
    assertNumber(clip.startMs, 'clip.startMs', 0);
    assertNumber(clip.durationMs, 'clip.durationMs', 0, true);
    if (clip.startMs < previousEnd) throw new TypeError('clips: must be sorted and non-overlapping');
    previousEnd = clip.startMs + clip.durationMs;
  }
}

function validateCommand(command) {
  assertKeys(command, COMMAND_KEYS, 'command');
  if (command.type !== 'deleteClip') throw new TypeError('command.type: deleteClip required');
  if (typeof command.clipId !== 'string' || command.clipId.length === 0) {
    throw new TypeError('command.clipId: non-empty string required');
  }
  if (typeof command.ripple !== 'boolean') throw new TypeError('command.ripple: boolean required');
}

function validateRecipe(recipe) {
  assertKeys(recipe, RECIPE_KEYS, 'recipe');
  if (recipe.version !== 1) throw new TypeError('recipe.version: 1 required');
  if (!Array.isArray(recipe.commands)) throw new TypeError('recipe.commands: array required');
  for (const command of recipe.commands) validateCommand(command);
}

function deleteClip(state, command) {
  validateState(state);
  validateCommand(command);
  const index = state.clips.findIndex((clip) => clip.id === command.clipId);
  if (index === -1) throw new RangeError(`unknown clip: ${command.clipId}`);
  const target = state.clips[index];
  const clipStart = target.startMs;
  const clipEnd = clipStart + target.durationMs;
  const playhead = state.playheadMs;
  const deletedPosition = playhead < clipStart ? 'after' : playhead < clipEnd ? 'current' : 'before';

  const remaining = state.clips.filter((_, i) => i !== index);
  const clips = remaining.map((clip) => {
    const shift = command.ripple && clip.startMs >= clipEnd ? target.durationMs : 0;
    return { id: clip.id, startMs: clip.startMs - shift, durationMs: clip.durationMs };
  });

  let playheadMs = playhead;
  let playheadAction = 'held';
  if (deletedPosition === 'current') {
    playheadMs = clipStart;
    playheadAction = 'snappedToClipStart';
  } else if (deletedPosition === 'before' && command.ripple) {
    playheadMs = playhead - target.durationMs;
    playheadAction = 'shifted';
  }

  const trackEndMs = clips.length ? clips[clips.length - 1].startMs + clips[clips.length - 1].durationMs : 0;
  let clamped = false;
  if (playheadMs > trackEndMs) {
    playheadMs = trackEndMs;
    clamped = true;
  }

  let playbackAction = 'idle';
  let nextClipId = null;
  if (state.playing) {
    const containing = clips.find((clip) => playheadMs >= clip.startMs && playheadMs < clip.startMs + clip.durationMs);
    const upcoming = clips.find((clip) => clip.startMs >= playheadMs);
    if (containing) {
      playbackAction = 'continue';
      nextClipId = containing.id;
    } else if (upcoming) {
      playbackAction = 'jumpToNext';
      nextClipId = upcoming.id;
      playheadMs = upcoming.startMs;
    } else {
      playbackAction = 'stop';
      playheadMs = trackEndMs;
    }
  }

  return {
    state: { playheadMs, playing: state.playing && playbackAction !== 'stop', clips },
    outcome: { deletedPosition, playheadAction, clamped, playbackAction, nextClipId, playheadMs },
  };
}

function serializeCommand(command) {
  validateCommand(command);
  return JSON.stringify({ type: command.type, clipId: command.clipId, ripple: command.ripple });
}

function deserializeCommand(text) {
  if (typeof text !== 'string') throw new TypeError('serialized command: string required');
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new TypeError('serialized command: invalid JSON');
  }
  validateCommand(parsed);
  return { type: parsed.type, clipId: parsed.clipId, ripple: parsed.ripple };
}

function applyRecipe(state, recipe) {
  validateState(state);
  validateRecipe(recipe);
  let current = state;
  const outcomes = [];
  for (const command of recipe.commands) {
    const result = deleteClip(current, command);
    current = result.state;
    outcomes.push(result.outcome);
  }
  return { state: current, outcomes };
}

function serializeRecipe(recipe) {
  validateRecipe(recipe);
  return JSON.stringify({ version: 1, commands: recipe.commands.map((command) => JSON.parse(serializeCommand(command))) });
}

function deserializeRecipe(text) {
  if (typeof text !== 'string') throw new TypeError('serialized recipe: string required');
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new TypeError('serialized recipe: invalid JSON');
  }
  validateRecipe(parsed);
  return { version: 1, commands: parsed.commands.map((command) => ({ ...command })) };
}

export { applyRecipe, deleteClip, deserializeCommand, deserializeRecipe, serializeCommand, serializeRecipe };
