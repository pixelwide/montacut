/**
 * MontaCut playhead / preview playback control.
 *
 * Pure state module: no DOM, no media element, no timers.
 * The host advances time by calling `tick(deltaSeconds)` and renders the
 * deterministic `snapshot()` result. The same commands are available through
 * `execute(command)` so an AI/API caller can drive playback identically.
 */

export const PLAYBACK_STATES = Object.freeze({
  STOPPED: 'stopped',
  PLAYING: 'playing',
  PAUSED: 'paused',
});

export const PLAYBACK_SPEEDS = Object.freeze([0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4]);
export const MIN_SPEED = 0.25;
export const MAX_SPEED = 4;
export const DEFAULT_FPS = 30;
export const DEFAULT_SPEED = 1;

const EPSILON = 1e-9;
const STATE_VALUES = new Set(Object.values(PLAYBACK_STATES));

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function isNonNegativeFinite(value) {
  return isFiniteNumber(value) && value >= 0;
}

function clamp(value, min, max) {
  if (max < min) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function normalizeDuration(duration) {
  return isNonNegativeFinite(duration) ? duration : 0;
}

function normalizeFps(fps) {
  return isFiniteNumber(fps) && fps > 0 ? fps : DEFAULT_FPS;
}

export function isValidSpeed(speed) {
  return isFiniteNumber(speed) && speed >= MIN_SPEED && speed <= MAX_SPEED;
}

function normalizeSpeed(speed) {
  return isValidSpeed(speed) ? speed : DEFAULT_SPEED;
}

/**
 * Normalize a loop range against the timeline duration.
 * Returns { start, end } or null when the range is invalid (reversed, zero-length,
 * non-finite, or entirely outside the timeline).
 */
export function normalizeLoop(loop, duration) {
  if (loop === null || typeof loop !== 'object') return null;
  const { start, end } = loop;
  if (!isFiniteNumber(start) || !isFiniteNumber(end)) return null;
  const max = normalizeDuration(duration);
  const normalizedStart = clamp(start, 0, max);
  const normalizedEnd = clamp(end, 0, max);
  if (normalizedEnd <= normalizedStart + EPSILON) return null;
  return { start: normalizedStart, end: normalizedEnd };
}

export function clampPosition(position, duration) {
  const max = normalizeDuration(duration);
  if (!isFiniteNumber(position)) return 0;
  return clamp(position, 0, max);
}

function normalizeState(state) {
  return STATE_VALUES.has(state) ? state : PLAYBACK_STATES.STOPPED;
}

function normalizeOptions(options = {}) {
  const duration = normalizeDuration(options.duration);
  const fps = normalizeFps(options.fps);
  const speed = normalizeSpeed(options.speed);
  const loop = normalizeLoop(options.loop ?? null, duration);
  const position = clampPosition(options.position ?? 0, duration);
  const state = normalizeState(options.state);
  return { duration, fps, speed, loop, position, state };
}

export class PlayheadPreviewControl {
  #state;
  #position;
  #duration;
  #fps;
  #speed;
  #loop;

  constructor(options = {}) {
    const normalized = normalizeOptions(options);
    this.#state = normalized.state;
    this.#position = normalized.position;
    this.#duration = normalized.duration;
    this.#fps = normalized.fps;
    this.#speed = normalized.speed;
    this.#loop = normalized.loop;
  }

  // ---- transport ---------------------------------------------------------

  play() {
    if (this.#duration <= 0) {
      // Nothing to play; remain stopped at the origin.
      this.#state = PLAYBACK_STATES.STOPPED;
      this.#position = 0;
      return this.snapshot();
    }
    if (
      this.#state === PLAYBACK_STATES.STOPPED &&
      this.#position >= this.#duration - EPSILON
    ) {
      // Replay from the beginning (or loop start) after reaching the end.
      this.#position = this.#loop ? this.#loop.start : 0;
    }
    this.#state = PLAYBACK_STATES.PLAYING;
    return this.snapshot();
  }

  pause() {
    if (this.#state === PLAYBACK_STATES.PLAYING) {
      this.#state = PLAYBACK_STATES.PAUSED;
    }
    return this.snapshot();
  }

  stop() {
    this.#state = PLAYBACK_STATES.STOPPED;
    this.#position = 0;
    return this.snapshot();
  }

  togglePlay() {
    return this.#state === PLAYBACK_STATES.PLAYING ? this.pause() : this.play();
  }

  // ---- seeking / frame stepping -----------------------------------------

  seek(time) {
    if (!isFiniteNumber(time)) return this.snapshot();
    this.#position = clampPosition(time, this.#duration);
    return this.snapshot();
  }

  stepFrames(frames = 1) {
    if (!isFiniteNumber(frames)) return this.snapshot();
    if (this.#state === PLAYBACK_STATES.PLAYING) {
      this.#state = PLAYBACK_STATES.PAUSED;
    }
    const delta = frames / this.#fps;
    this.#position = clampPosition(this.#position + delta, this.#duration);
    return this.snapshot();
  }

  // ---- loop --------------------------------------------------------------

  setLoop(startOrRange, end) {
    const input =
      typeof startOrRange === 'object' && startOrRange !== null
        ? startOrRange
        : { start: startOrRange, end };
    const normalized = normalizeLoop(input, this.#duration);
    // Invalid (reversed / zero-length / non-finite) ranges keep the old loop.
    if (normalized) this.#loop = normalized;
    return this.snapshot();
  }

  clearLoop() {
    this.#loop = null;
    return this.snapshot();
  }

  // ---- speed -------------------------------------------------------------

  setSpeed(speed) {
    if (isValidSpeed(speed)) this.#speed = speed;
    return this.snapshot();
  }

  stepSpeed(direction = 1) {
    if (direction === 0) return this.snapshot();
    const dir = direction > 0 ? 1 : -1;
    const currentIndex = PLAYBACK_SPEEDS.indexOf(this.#speed);
    let nextIndex;
    if (currentIndex === -1) {
      // Snap arbitrary in-range speeds to the closest step before moving.
      nextIndex = PLAYBACK_SPEEDS.findIndex((step) => step >= this.#speed);
      if (nextIndex === -1) nextIndex = PLAYBACK_SPEEDS.length - 1;
      if (dir < 0 && PLAYBACK_SPEEDS[nextIndex] > this.#speed) nextIndex -= 1;
    } else {
      nextIndex = currentIndex + dir;
    }
    nextIndex = clamp(nextIndex, 0, PLAYBACK_SPEEDS.length - 1);
    this.#speed = PLAYBACK_SPEEDS[nextIndex];
    return this.snapshot();
  }

  speedUp() {
    return this.stepSpeed(1);
  }

  speedDown() {
    return this.stepSpeed(-1);
  }

  // ---- timeline / time progression --------------------------------------

  setDuration(duration) {
    if (!isNonNegativeFinite(duration)) return this.snapshot();
    this.#duration = duration;
    this.#position = clampPosition(this.#position, this.#duration);
    if (this.#loop) {
      this.#loop = normalizeLoop(this.#loop, this.#duration);
    }
    return this.snapshot();
  }

  tick(deltaSeconds) {
    if (!isFiniteNumber(deltaSeconds) || deltaSeconds <= 0) return this.snapshot();
    if (this.#state !== PLAYBACK_STATES.PLAYING) return this.snapshot();

    const next = this.#position + deltaSeconds * this.#speed;

    if (this.#loop) {
      const { start, end } = this.#loop;
      if (next >= end - EPSILON) {
        const length = end - start;
        const overflow = (next - start) % length;
        this.#position = clampPosition(start + overflow, this.#duration);
      } else {
        this.#position = clampPosition(next, this.#duration);
      }
      return this.snapshot();
    }

    if (next >= this.#duration - EPSILON) {
      this.#position = this.#duration;
      this.#state = PLAYBACK_STATES.STOPPED;
    } else {
      this.#position = clampPosition(next, this.#duration);
    }
    return this.snapshot();
  }

  // ---- snapshots / command API ------------------------------------------

  snapshot() {
    const atEnd = this.#duration > 0 && this.#position >= this.#duration - EPSILON;
    return {
      state: this.#state,
      position: this.#position,
      frame: Math.round(this.#position * this.#fps),
      duration: this.#duration,
      fps: this.#fps,
      speed: this.#speed,
      loop: this.#loop ? { start: this.#loop.start, end: this.#loop.end } : null,
      isPlaying: this.#state === PLAYBACK_STATES.PLAYING,
      isPaused: this.#state === PLAYBACK_STATES.PAUSED,
      isStopped: this.#state === PLAYBACK_STATES.STOPPED,
      atEnd,
      progress: this.#duration > 0 ? this.#position / this.#duration : 0,
    };
  }

  /**
   * Command dispatcher for API/AI callers.
   * Accepts { type, ...args } and returns the resulting snapshot.
   * Unknown commands are ignored (state unchanged).
   */
  execute(command) {
    if (!command || typeof command !== 'object') return this.snapshot();
    const { type } = command;
    switch (type) {
      case 'play':
        return this.play();
      case 'pause':
        return this.pause();
      case 'stop':
        return this.stop();
      case 'togglePlay':
      case 'toggle':
        return this.togglePlay();
      case 'seek':
        return this.seek(command.time ?? command.position);
      case 'stepFrames':
      case 'step':
        return this.stepFrames(command.frames ?? command.count ?? 1);
      case 'setLoop':
        return this.setLoop(command.start, command.end);
      case 'clearLoop':
        return this.clearLoop();
      case 'setSpeed':
        return this.setSpeed(command.speed ?? command.value);
      case 'speedUp':
      case 'stepSpeedUp':
        return this.speedUp();
      case 'speedDown':
      case 'stepSpeedDown':
        return this.speedDown();
      case 'stepSpeed':
        return this.stepSpeed(command.direction ?? 1);
      case 'setDuration':
        return this.setDuration(command.duration);
      case 'tick':
      case 'advance':
        return this.tick(command.deltaSeconds ?? command.seconds ?? command.delta);
      case 'snapshot':
      case 'getState':
        return this.snapshot();
      default:
        return this.snapshot();
    }
  }
}

export function createPlayheadPreviewControl(options = {}) {
  return new PlayheadPreviewControl(options);
}

export function executeCommand(control, command) {
  if (!control || typeof control.execute !== 'function') {
    throw new TypeError('executeCommand requires a PlayheadPreviewControl instance');
  }
  return control.execute(command);
}

export default createPlayheadPreviewControl;
