// Pure loop-playback range logic for MontaCut timeline UI (no DOM dependency).
// Range is half-open: [inFrame, outFrame). Playback window includes preroll/postroll.

const SETTING_KEYS = ['prerollFrames', 'postrollFrames', 'maxLoops'];
const clamp = (v, min, max) => Math.min(Math.max(v, min), max);
const assertInt = (v, name) => {
  if (!Number.isInteger(v)) throw new RangeError(`${name} must be an integer`);
};
const assertNonNegativeInt = (v, name) => {
  assertInt(v, name);
  if (v < 0) throw new RangeError(`${name} must be >= 0`);
};
const assertMaxLoops = (v) => {
  if (v === null || v === Infinity) return;
  if (!Number.isInteger(v) || v < 1) throw new RangeError('maxLoops must be null, Infinity, or integer >= 1');
};

export function normalizeRange(inFrame, outFrame, timelineFrames) {
  assertInt(timelineFrames, 'timelineFrames');
  if (timelineFrames < 1) throw new RangeError('timelineFrames must be >= 1');
  assertInt(inFrame, 'inFrame');
  assertInt(outFrame, 'outFrame');
  const inC = clamp(inFrame, 0, timelineFrames);
  const outC = clamp(outFrame, 0, timelineFrames);
  if (inC >= outC) throw new RangeError('invalid range: require inFrame < outFrame');
  return { inFrame: inC, outFrame: outC };
}

export function computePlaybackWindow(range, options) {
  if (!range) return null;
  const { timelineFrames, prerollFrames = 0, postrollFrames = 0 } = options;
  const startFrame = Math.max(0, range.inFrame - prerollFrames);
  const endFrame = Math.min(timelineFrames, range.outFrame + postrollFrames);
  return { startFrame, endFrame, inFrame: range.inFrame, outFrame: range.outFrame };
}

export function decideLoop({ playhead, window, completedLoops = 0, maxLoops = null }) {
  const { startFrame, endFrame } = window;
  if (playhead < endFrame) return { action: 'continue', nextFrame: playhead, completedLoops, finished: false };
  const completed = completedLoops + 1;
  if (maxLoops !== null && maxLoops !== Infinity && completed >= maxLoops) {
    return { action: 'stop', nextFrame: endFrame, completedLoops: completed, finished: true };
  }
  return { action: 'loop', nextFrame: startFrame, completedLoops: completed, finished: false };
}

export class LoopPlayback {
  constructor(options = {}) {
    const { timelineFrames = 300, fps = 30, prerollFrames = 0, postrollFrames = 0, maxLoops = null } = options;
    assertInt(timelineFrames, 'timelineFrames');
    if (timelineFrames < 1) throw new RangeError('timelineFrames must be >= 1');
    if (typeof fps !== 'number' || !(fps > 0)) throw new RangeError('fps must be > 0');
    assertNonNegativeInt(prerollFrames, 'prerollFrames');
    assertNonNegativeInt(postrollFrames, 'postrollFrames');
    assertMaxLoops(maxLoops);
    Object.assign(this, { timelineFrames, fps, prerollFrames, postrollFrames, maxLoops });
    this.range = null;
    this.playhead = 0;
    this.completedLoops = 0;
    this.finished = false;
    this._defaults = { prerollFrames, postrollFrames, maxLoops };
    this._undoStack = [];
  }
  get playback() {
    return computePlaybackWindow(this.range, this);
  }
  _snapshot() {
    return {
      range: this.range ? { ...this.range } : null,
      playhead: this.playhead,
      completedLoops: this.completedLoops,
      finished: this.finished,
      prerollFrames: this.prerollFrames,
      postrollFrames: this.postrollFrames,
      maxLoops: this.maxLoops,
    };
  }
  _commitRange(next, previous) {
    this.range = next;
    this.completedLoops = 0;
    this.finished = false;
    this.playhead = this.playback.startFrame;
    const undo = { op: 'setRange', previous: previous ? { ...previous } : null };
    this._undoStack.push(undo);
    return { range: { ...next }, playback: this.playback, undo };
  }
  setRange(inFrame, outFrame) {
    const previous = this.range;
    return this._commitRange(normalizeRange(inFrame, outFrame, this.timelineFrames), previous);
  }
  clearRange() {
    const previous = this.range;
    this.range = null;
    this.completedLoops = 0;
    this.finished = false;
    const undo = { op: 'setRange', previous: previous ? { ...previous } : null };
    this._undoStack.push(undo);
    return { range: null, playback: null, undo };
  }
  nudgeIn(delta) {
    if (!this.range) throw new Error('no range set');
    assertInt(delta, 'delta');
    const p = this.range;
    return this._commitRange({ inFrame: clamp(p.inFrame + delta, 0, p.outFrame - 1), outFrame: p.outFrame }, p);
  }
  nudgeOut(delta) {
    if (!this.range) throw new Error('no range set');
    assertInt(delta, 'delta');
    const p = this.range;
    return this._commitRange({ inFrame: p.inFrame, outFrame: clamp(p.outFrame + delta, p.inFrame + 1, this.timelineFrames) }, p);
  }
  _setOption(key, value) {
    const previous = this[key];
    this[key] = value;
    this.completedLoops = 0;
    this.finished = false;
    const undo = { op: 'setOption', key, previous };
    this._undoStack.push(undo);
    return { playback: this.playback, undo };
  }
  setPreroll(frames) { assertNonNegativeInt(frames, 'frames'); return this._setOption('prerollFrames', frames); }
  setPostroll(frames) { assertNonNegativeInt(frames, 'frames'); return this._setOption('postrollFrames', frames); }
  setMaxLoops(count) { assertMaxLoops(count); return this._setOption('maxLoops', count); }
  seek(frame) {
    assertInt(frame, 'frame');
    this.playhead = clamp(frame, 0, this.timelineFrames);
    this.finished = false;
    return this.playhead;
  }
  onPlayhead(frame) {
    assertInt(frame, 'frame');
    if (!this.range) {
      this.playhead = clamp(frame, 0, this.timelineFrames);
      return { action: 'none', nextFrame: this.playhead, completedLoops: this.completedLoops, finished: this.finished };
    }
    const window = this.playback;
    const decision = this.finished
      ? { action: 'stop', nextFrame: window.endFrame, completedLoops: this.completedLoops, finished: true }
      : decideLoop({ playhead: frame, window, completedLoops: this.completedLoops, maxLoops: this.maxLoops });
    this.completedLoops = decision.completedLoops;
    this.finished = decision.finished;
    this.playhead = decision.nextFrame;
    return decision;
  }
  reset() {
    const previous = this._snapshot();
    this.range = null;
    this.playhead = 0;
    this.completedLoops = 0;
    this.finished = false;
    Object.assign(this, this._defaults);
    const undo = { op: 'restore', previous };
    this._undoStack.push(undo);
    return { range: null, playback: null, undo };
  }
  applyUndo(token) {
    if (!token || typeof token.op !== 'string') throw new TypeError('invalid undo token');
    if (token.op === 'setRange') {
      const prev = token.previous;
      this.range = prev ? normalizeRange(prev.inFrame, prev.outFrame, this.timelineFrames) : null;
      this.completedLoops = 0;
      this.finished = false;
      this.playhead = this.range ? this.playback.startFrame : 0;
      return this.range ? { ...this.range } : null;
    }
    if (token.op === 'setOption') {
      if (!SETTING_KEYS.includes(token.key)) throw new TypeError('invalid undo key');
      this[token.key] = token.previous;
      this.completedLoops = 0;
      this.finished = false;
      return this.playback;
    }
    if (token.op === 'restore') {
      const s = token.previous;
      this.range = s.range ? normalizeRange(s.range.inFrame, s.range.outFrame, this.timelineFrames) : null;
      Object.assign(this, {
        playhead: s.playhead, completedLoops: s.completedLoops, finished: s.finished,
        prerollFrames: s.prerollFrames, postrollFrames: s.postrollFrames, maxLoops: s.maxLoops,
      });
      return this.playback;
    }
    throw new TypeError(`unknown undo op: ${token.op}`);
  }
  undo() {
    const token = this._undoStack.pop();
    return token ? this.applyUndo(token) : null;
  }
  toJSON() {
    return {
      version: 1,
      timelineFrames: this.timelineFrames,
      fps: this.fps,
      range: this.range ? { ...this.range } : null,
      prerollFrames: this.prerollFrames,
      postrollFrames: this.postrollFrames,
      maxLoops: this.maxLoops === Infinity ? 'Infinity' : this.maxLoops,
      playhead: this.playhead,
      completedLoops: this.completedLoops,
      finished: this.finished,
    };
  }
  static fromJSON(json) {
    if (!json || json.version !== 1) throw new TypeError('unsupported snapshot');
    const inst = new LoopPlayback({
      timelineFrames: json.timelineFrames,
      fps: json.fps,
      prerollFrames: json.prerollFrames,
      postrollFrames: json.postrollFrames,
      maxLoops: json.maxLoops === 'Infinity' ? Infinity : json.maxLoops,
    });
    if (json.range) inst.range = normalizeRange(json.range.inFrame, json.range.outFrame, inst.timelineFrames);
    assertInt(json.playhead, 'playhead');
    assertNonNegativeInt(json.completedLoops, 'completedLoops');
    inst.playhead = clamp(json.playhead, 0, inst.timelineFrames);
    inst.completedLoops = json.completedLoops;
    inst.finished = Boolean(json.finished);
    return inst;
  }
  runRecipe(steps) {
    if (!Array.isArray(steps)) throw new TypeError('recipe must be an array');
    return steps.map((step) => {
      if (!step || typeof step.type !== 'string') throw new TypeError('invalid recipe step');
      switch (step.type) {
        case 'setRange': return this.setRange(step.inFrame, step.outFrame);
        case 'clearRange': return this.clearRange();
        case 'nudgeIn': return this.nudgeIn(step.delta);
        case 'nudgeOut': return this.nudgeOut(step.delta);
        case 'setPreroll': return this.setPreroll(step.frames);
        case 'setPostroll': return this.setPostroll(step.frames);
        case 'setMaxLoops': return this.setMaxLoops(step.count);
        case 'seek': return this.seek(step.frame);
        case 'onPlayhead': return this.onPlayhead(step.frame);
        case 'reset': return this.reset();
        case 'undo': return this.undo();
        default: throw new TypeError(`unknown recipe step: ${step.type}`);
      }
    });
  }
}

export const createLoopPlayback = (options) => new LoopPlayback(options);
