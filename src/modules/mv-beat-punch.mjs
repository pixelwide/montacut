// @ts-nocheck
/** Deterministic, non-destructive MV beat punch planning. */
export const MV_BEAT_PUNCH_VERSION = '1.0.0';

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const finite = (n, fallback) => Number.isFinite(Number(n)) ? Number(n) : fallback;
const round6 = (n) => Math.round(n * 1e6) / 1e6;

/** Resolve plans from the clips and controls currently selected by the caller. */
/** @param {{ clips?: Array<{clip: any, clipStartFrame: number, clipEndFrame: number}>, beats?: Array<any>,
 * energyCurve?: Array<any>, fps?: number, intensity?: number, frequency?: number,
 * energyAdaptive?: boolean }} [options] */
export function planMvBeatPunchSelection({ clips = [], beats = [], energyCurve = [], fps = 30,
  intensity = 0.55, frequency = 0.5, energyAdaptive = false } = {}) {
  return clips.map(({ clip, clipStartFrame, clipEndFrame }) => ({
    clip,
    plan: planMvBeatPunch({ beats, energyCurve, fps, clipStartFrame, clipEndFrame,
      intensity, frequency, energyAdaptive }),
  }));
}

/** Resolve at apply time so an earlier preview cannot target stale clips or controls. */
export function applyCurrentMvBeatPunchPlan(resolveCurrent, onCommand) {
  const resolved = resolveCurrent();
  for (const { clip, plan } of resolved) {
    const effects = (clip.effects ?? []).filter((layer) => layer.type !== 'mvBeatPunch');
    if (plan.events.length) effects.push(createMvBeatPunchLayer(plan, { id: `mv-beat-punch-${clip.clip_id}` }));
    onCommand({ SetClipEffects: { clip_id: clip.clip_id, effects } });
  }
  return resolved;
}

/**
 * Build a stable scale envelope from analyzed beat markers. Frames and ranges
 * are timeline frames; emitted event frames are clip local.
 * @param {{ beats?: Array<any>, energyCurve?: Array<any>, fps?: number, clipStartFrame?: number,
 * clipEndFrame?: number, startFrame?: number, endFrame?: number, intensity?: number,
 * frequency?: number, energyAdaptive?: boolean, protectedRanges?: Array<any> }} [options]
 */
export function planMvBeatPunch({ beats = [], energyCurve = [], fps = 30, clipStartFrame = 0,
  clipEndFrame, startFrame = clipStartFrame, endFrame = clipEndFrame, intensity = 0.55,
  frequency = 0.5, energyAdaptive = false, protectedRanges = [] } = {}) {
  const rate = Math.max(1, finite(fps, 30));
  const clipStart = Math.max(0, Math.round(finite(clipStartFrame, 0)));
  const clipEnd = Math.max(clipStart, Math.round(finite(clipEndFrame, clipStart)));
  const scopeStart = clamp(Math.round(finite(startFrame, clipStart)), clipStart, clipEnd);
  const scopeEnd = clamp(Math.round(finite(endFrame, clipEnd)), scopeStart, clipEnd);
  const strength = clamp(finite(intensity, 0.55), 0, 1);
  const density = clamp(finite(frequency, 0.5), 0, 1);
  const protections = (Array.isArray(protectedRanges) ? protectedRanges : [])
    .filter((r) => Number.isFinite(r?.startFrame) && Number.isFinite(r?.endFrame))
    .map((r) => ({ startFrame: Math.round(r.startFrame), endFrame: Math.round(r.endFrame) }));
  const curve = [...(Array.isArray(energyCurve) ? energyCurve : [])]
    .filter((p) => Number.isFinite(p?.frame) && Number.isFinite(p?.energy))
    .sort((a, b) => a.frame - b.frame);
  const energyAt = (frame, fallback) => {
    if (!curve.length) return clamp(finite(fallback, 0.5), 0, 1);
    let right = curve.findIndex((p) => p.frame >= frame);
    if (right < 0) return clamp(curve[curve.length - 1].energy, 0, 1);
    if (right === 0) return clamp(curve[0].energy, 0, 1);
    const a = curve[right - 1], b = curve[right];
    const t = b.frame === a.frame ? 0 : (frame - a.frame) / (b.frame - a.frame);
    return clamp(a.energy + (b.energy - a.energy) * t, 0, 1);
  };
  const gap = Math.round((1.75 - density * 1.25) * rate);
  const sorted = [...(Array.isArray(beats) ? beats : [])]
    .filter((b) => Number.isFinite(b?.frame))
    .map((b, index) => ({ ...b, frame: Math.round(b.frame), id: String(b.beat_id ?? b.id ?? `beat-${index + 1}`) }))
    .sort((a, b) => a.frame - b.frame || a.id.localeCompare(b.id));
  const events = [];
  let last = -Infinity;
  for (const beat of sorted) {
    if (beat.frame < scopeStart || beat.frame >= scopeEnd || beat.frame - last < gap) continue;
    if (protections.some((r) => beat.frame >= r.startFrame && beat.frame < r.endFrame)) continue;
    const energy = energyAt(beat.frame, beat.energy);
    if (energy < 0.35 && !beat.is_downbeat) continue;
    const energyFactor = energyAdaptive ? 0.35 + energy * 0.65 : 1;
    const peakScale = round6(1 + 0.055 * strength * energyFactor);
    const attack = Math.max(1, Math.round(rate * 0.045));
    const release = Math.max(attack + 1, Math.round(rate * 0.19));
    events.push({ beatId: beat.id, timelineFrame: beat.frame, frame: beat.frame - clipStart,
      energy: round6(energy), peakScale, attackFrames: attack, releaseFrames: release });
    last = beat.frame;
  }
  return Object.freeze({ schemaVersion: 1, skillId: 'mv.beat-punch', skillVersion: MV_BEAT_PUNCH_VERSION,
    fps: rate, clipStartFrame: clipStart, clipEndFrame: clipEnd, scope: { startFrame: scopeStart, endFrame: scopeEnd },
    intensity: strength, frequency: density, energyAdaptive: Boolean(energyAdaptive), events: Object.freeze(events) });
}

/** Sample the punch envelope at a clip-local frame for preview and rendering. */
export function sampleMvBeatPunch(plan, frame) {
  const f = finite(frame, 0);
  let scale = 1;
  for (const event of plan?.events ?? []) {
    const from = event.frame - event.attackFrames;
    const peak = event.frame;
    const to = event.frame + event.releaseFrames;
    if (f < from || f > to) continue;
    const t = f <= peak ? (f - from) / Math.max(1, peak - from) : (to - f) / Math.max(1, to - peak);
    const eased = clamp(t, 0, 1);
    scale = Math.max(scale, 1 + (event.peakScale - 1) * eased);
  }
  return round6(scale);
}

/** Recipe entry used by UI/API callers; identical input yields identical JSON. */
export function createMvBeatPunchLayer(plan, { id = 'mv-beat-punch' } = {}) {
  if (!plan || plan.skillId !== 'mv.beat-punch' || !Array.isArray(plan.events)) throw new TypeError('A resolved MV beat punch plan is required');
  return { id, kind: 'video', type: 'mvBeatPunch', enabled: true, bypass: false,
    params: { schemaVersion: plan.schemaVersion, skillVersion: plan.skillVersion, fps: plan.fps,
      clipStartFrame: plan.clipStartFrame, scope: plan.scope, events: plan.events.map((event) => ({ ...event })) } };
}
