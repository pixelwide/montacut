// The four IR hashes for IR 0.2.1 (TS twin of engine/crates/montacut-ir/src/{canon,framemap}.rs).
// Inputs are decoded, typed documents; outputs are `sha256:<hex>` text equal to the Rust values.

import { SchemaError, compareCodePoints, hashValue, type Json } from './schema';
import {
  CandidateBranch,
  Clip,
  DocumentSchemas,
  EditHistory,
  Project,
  RenderRecipe,
  Subtitle,
  Track,
  TimeRange,
  type DocumentKind,
  type RationalTime
} from './types';

// ---------------------------------------------------------------- exact rationals

export interface Ratio {
  readonly n: bigint;
  readonly d: bigint;
}

function gcd(a: bigint, b: bigint): bigint {
  a = a < 0n ? -a : a;
  b = b < 0n ? -b : b;
  while (b !== 0n) [a, b] = [b, a % b];
  return a;
}

export function ratio(n: bigint, d: bigint): Ratio {
  if (d === 0n) throw new SchemaError('', 'zero denominator');
  if (d < 0n) {
    n = -n;
    d = -d;
  }
  const g = gcd(n, d) || 1n;
  return { n: n / g, d: d / g };
}

const add = (a: Ratio, b: Ratio): Ratio => ratio(a.n * b.d + b.n * a.d, a.d * b.d);
const sub = (a: Ratio, b: Ratio): Ratio => ratio(a.n * b.d - b.n * a.d, a.d * b.d);
const mul = (a: Ratio, b: Ratio): Ratio => ratio(a.n * b.n, a.d * b.d);
const cmp = (a: Ratio, b: Ratio): number => {
  const x = a.n * b.d;
  const y = b.n * a.d;
  return x < y ? -1 : x > y ? 1 : 0;
};
const ratioText = (r: Ratio): string => `${r.n}/${r.d}`;

/** Seconds = num * rate_den / timebase. */
export function seconds(t: RationalTime): Ratio {
  if (t.timebase === 0 || t.rate_den === 0) throw new SchemaError('', 'zero time base');
  return ratio(t.num * BigInt(t.rate_den), BigInt(t.timebase));
}

function exactInteger(r: Ratio, what: string): bigint {
  if (r.d !== 1n) throw new SchemaError('', `${what} is not an exact integer`);
  return r.n;
}

export function frameIndex(t: RationalTime, fpsNum: number, fpsDen: number): bigint {
  return exactInteger(mul(seconds(t), ratio(BigInt(fpsNum), BigInt(fpsDen))), 'frame index');
}

export function samplesExact(t: RationalTime, rate: number): bigint {
  return exactInteger(mul(seconds(t), ratio(BigInt(rate), 1n)), 'sample position');
}

// ---------------------------------------------------------------- frame map

type Obj = { [k: string]: Json };

function clipProps(c: Clip): Obj {
  return {
    speed: `${c.speed.num}/${c.speed.den}`,
    freeze_pad_frames: c.freeze_pad_frames,
    enabled: c.enabled,
    transform: Clip.fields.transform.encode(c.transform) as Json,
    audio_muted: c.audio_link.muted,
    audio_gain_milli_db: c.audio_link.gain_milli_db,
    l_cut_offset: Clip.fields.audio_link.fields.l_cut_offset.encode(c.audio_link.l_cut_offset) as Json,
    audio_tail_range: Clip.fields.audio_link.fields.audio_tail_range.encode(
      c.audio_link.audio_tail_range
    ) as Json,
    transition_in: Clip.fields.transition_in.encode(c.transition_in) as Json,
    transition_out: Clip.fields.transition_out.encode(c.transition_out) as Json,
    speed_ramp: Clip.fields.speed_ramp.encode(c.speed_ramp) as Json
  };
}

interface Run {
  start: bigint;
  end: bigint;
  assetId: string;
  srcStart: Ratio;
  srcNext: Ratio;
  props: Obj;
  srcStartSample: bigint;
}

const isVideo = (k: string): boolean => k === 'video_primary' || k === 'video_overlay';

function trackRuns(p: Project, track: Track): Json[] {
  const seq = p.timeline.sequence;
  const video = isVideo(track.kind);
  const keyed = p.timeline.clips
    .filter((c) => c.track_id === track.track_id)
    .map((c) => ({ at: seconds(c.tl_range.start), c }));
  keyed.sort((a, b) => cmp(a.at, b.at) || compareCodePoints(a.c.clip_id, b.c.clip_id));

  const runs: Run[] = [];
  for (const { c } of keyed) {
    let start: bigint;
    let end: bigint;
    let sample0 = 0n;
    if (video) {
      start = frameIndex(c.tl_range.start, seq.fps.num, seq.fps.den);
      end = frameIndex(c.tl_range.end, seq.fps.num, seq.fps.den);
    } else {
      start = samplesExact(c.tl_range.start, seq.audio_sample_rate);
      end = samplesExact(c.tl_range.end, seq.audio_sample_rate);
      try {
        sample0 = samplesExact(c.src_range.start, seq.audio_sample_rate);
      } catch {
        sample0 = 0n;
      }
    }
    const srcStart = seconds(c.src_range.start);
    const tlLen = sub(seconds(c.tl_range.end), seconds(c.tl_range.start));
    const srcNext = add(srcStart, mul(tlLen, ratio(c.speed.num, BigInt(c.speed.den))));
    const props = clipProps(c);
    const last = runs[runs.length - 1];
    if (
      last !== undefined &&
      last.end === start &&
      last.assetId === c.asset_id &&
      cmp(last.srcNext, srcStart) === 0 &&
      JSON.stringify(canonicalProps(last.props)) === JSON.stringify(canonicalProps(props))
    ) {
      last.end = end;
      last.srcNext = srcNext;
      continue;
    }
    runs.push({ start, end, assetId: c.asset_id, srcStart, srcNext, props, srcStartSample: sample0 });
  }
  return runs.map((r): Json =>
    video
      ? {
          tl_start_frame: r.start,
          tl_end_frame: r.end,
          asset_id: r.assetId,
          src_start_sec: ratioText(r.srcStart),
          props: r.props
        }
      : {
          tl_start_sample: r.start,
          tl_end_sample: r.end,
          asset_id: r.assetId,
          src_start_sample: r.srcStartSample,
          src_start_sec: ratioText(r.srcStart),
          props: r.props
        }
  );
}

/** Key-order independent comparison form (bigint printed as text). */
function canonicalProps(v: Json): unknown {
  if (typeof v === 'bigint') return v.toString();
  if (Array.isArray(v)) return v.map(canonicalProps);
  if (typeof v === 'object' && v !== null) {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v).sort(compareCodePoints)) out[k] = canonicalProps(v[k]);
    return out;
  }
  return v;
}

export function frameMap(p: Project): Json {
  const seq = p.timeline.sequence;
  const tracks: Json[] = [];
  for (const t of p.timeline.tracks) {
    let runs: Json[];
    if (t.kind === 'subtitle') {
      const subs: Subtitle[] = p.timeline.subtitles
        .filter((s) => s.track_id === t.track_id)
        .sort((a, b) => compareCodePoints(a.subtitle_id, b.subtitle_id));
      runs = subs.map((s) => ({
        tl_start_frame: frameIndex(s.tl_range.start, seq.fps.num, seq.fps.den),
        tl_end_frame: frameIndex(s.tl_range.end, seq.fps.num, seq.fps.den),
        text: s.text,
        language: s.language,
        font_sha256: s.font_sha256
      }));
    } else {
      runs = trackRuns(p, t);
    }
    tracks.push({
      track_id: t.track_id,
      kind: t.kind,
      export_enabled: t.export_enabled,
      muted: t.muted,
      solo: t.solo,
      runs
    });
  }
  return { tracks };
}

export const frameMapHash = (p: Project): Promise<string> => hashValue(frameMap(p));

// ---------------------------------------------------------------- the other hashes

export function stateHash(p: Project): Promise<string> {
  return hashValue({
    timeline_state: Project.fields.timeline.encode(p.timeline) as Json,
    lock_table: Project.fields.lock_table.encode(p.lock_table) as Json,
    cumulative_protected_set: Project.fields.cumulative_protected_set.encode(
      p.cumulative_protected_set
    ) as Json,
    active_branch_pointer: { active_branch_id: p.active_branch_id }
  });
}

export function payloadHash(
  branch: CandidateBranch,
  selectedBundleIds: readonly string[],
  flashRanges: readonly TimeRange[]
): Promise<string> {
  const chosen = branch.bundles
    .filter((b) => selectedBundleIds.includes(b.bundle_id))
    .sort((a, b) => compareCodePoints(a.bundle_id, b.bundle_id));
  const bundles = CandidateBranch.fields.bundles.encode(chosen) as Json;
  return hashValue({
    branch_id: branch.branch_id,
    intent_id: branch.intent_id,
    parent_rev: branch.parent_rev,
    selected_bundles: bundles,
    explicit_flash_confirm_ranges: flashRanges.map((r) => TimeRange.encode(r) as Json)
  });
}

export function recipeHash(r: RenderRecipe): Promise<string> {
  const v = RenderRecipe.encode(r) as Obj;
  const { recipe_hash: _own, ...rest } = v;
  void _own;
  return hashValue(rest);
}

// ---------------------------------------------------------------- per-document hashes

export const DOCUMENT_KINDS = Object.keys(DocumentSchemas) as DocumentKind[];

/** Decode with the schema of `kind`, re-encode, and compute every hash that applies. */
export async function hashesFor(kind: string, raw: unknown): Promise<Record<string, string>> {
  if (!(kind in DocumentSchemas)) throw new SchemaError('', `unknown document kind ${kind}`);
  const schema = DocumentSchemas[kind as DocumentKind] as {
    decode(v: unknown, path: string): unknown;
    encode(v: never): unknown;
  };
  const doc = schema.decode(raw, '');
  const out: Record<string, string> = {
    semantic_sha256: await hashValue(schema.encode(doc as never) as Json)
  };
  switch (kind as DocumentKind) {
    case 'project': {
      const p = doc as Project;
      out.state_hash = await stateHash(p);
      out.frame_map_hash = await frameMapHash(p);
      break;
    }
    case 'edit_history': {
      const h = doc as EditHistory;
      const ph = await payloadHash(
        h.candidate_branch,
        h.apply_request.selected_bundle_ids,
        h.apply_request.explicit_flash_confirm_ranges
      );
      if (ph !== h.apply_request.payload_hash)
        throw new SchemaError('/apply_request/payload_hash', 'does not match its bundles');
      out.payload_hash = ph;
      break;
    }
    case 'recipe': {
      const r = doc as RenderRecipe;
      const rh = await recipeHash(r);
      if (rh !== r.recipe_hash) throw new SchemaError('/recipe_hash', 'does not match content');
      out.recipe_hash = rh;
      break;
    }
    case 'diagnostics':
    case 'ruleset':
      break;
  }
  return out;
}
