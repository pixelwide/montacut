// Schema DSL, wire rules, canonical JSON and SHA-256 for IR 0.2.1.
// The same rules are implemented in engine/crates/montacut-ir/src/{wire,canon}.rs.
//
// Numbers   : integers only. i64 members are `bigint` in memory. On the wire an i64 is a JSON
//             number when |n| <= 2^53-1 and a decimal string otherwise. Floats are errors.
// Null/omit : every member is written. An absent optional member is read as null.
//             `rate_den` is the only member with a default (1).
// Unknown   : an unknown member is an error.
// Canonical : UTF-8 text, no whitespace, object keys sorted by code point (= UTF-8 byte order),
//             set arrays sorted by their id, ordered arrays untouched.

export const MAX_SAFE = 9007199254740991n;
const I64_MIN = -(2n ** 63n);
const I64_MAX = 2n ** 63n - 1n;
const U32_MAX = 4294967295;

export class SchemaError extends Error {
  readonly path: string;
  constructor(path: string, message: string) {
    super(`${path === '' ? '/' : path}: ${message}`);
    this.name = 'SchemaError';
    this.path = path;
  }
}

export interface Schema<T> {
  decode(v: unknown, path: string): T;
  encode(v: T): unknown;
  /** Value used when the member is absent; undefined means the member is required. */
  absent?: () => T;
}

export type Infer<S> = S extends Schema<infer T> ? T : never;

type Fields = Record<string, Schema<any>>; // eslint-disable-line @typescript-eslint/no-explicit-any

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Strict decimal i64 text: optional '-', no '+', no leading zeros, no '-0'. */
export function parseI64Text(v: string): bigint | null {
  if (!/^(0|-?[1-9][0-9]*)$/.test(v)) return null;
  const n = BigInt(v);
  return n < I64_MIN || n > I64_MAX ? null : n;
}

export function encodeI64(n: bigint): number | string {
  if (n < I64_MIN || n > I64_MAX) throw new SchemaError('', `value ${n} is outside i64`);
  return n >= -MAX_SAFE && n <= MAX_SAFE ? Number(n) : n.toString();
}

const str: Schema<string> = {
  decode(v, path) {
    if (typeof v !== 'string') throw new SchemaError(path, 'expected a string');
    return v;
  },
  encode: (v) => v
};

const bool: Schema<boolean> = {
  decode(v, path) {
    if (typeof v !== 'boolean') throw new SchemaError(path, 'expected a boolean');
    return v;
  },
  encode: (v) => v
};

const u32: Schema<number> = {
  decode(v, path) {
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > U32_MAX || Object.is(v, -0))
      throw new SchemaError(path, 'expected an unsigned 32-bit integer');
    return v;
  },
  encode: (v) => v
};

const i64: Schema<bigint> = {
  decode(v, path) {
    if (typeof v === 'number') {
      if (!Number.isSafeInteger(v) || Object.is(v, -0))
        throw new SchemaError(path, 'integer outside the safe range must be a decimal string');
      return BigInt(v);
    }
    if (typeof v === 'string') {
      const n = parseI64Text(v);
      if (n === null) throw new SchemaError(path, `invalid i64 text ${JSON.stringify(v)}`);
      return n;
    }
    throw new SchemaError(path, 'expected an integer or a decimal integer string');
  },
  encode: (v) => encodeI64(v)
};

function enumOf<const V extends readonly string[]>(values: V): Schema<V[number]> {
  return {
    decode(v, path) {
      if (typeof v !== 'string' || !values.includes(v))
        throw new SchemaError(path, `expected one of ${values.join('|')}`);
      return v as V[number];
    },
    encode: (v) => v
  };
}

function opt<T>(s: Schema<T>): Schema<T | null> {
  return {
    decode: (v, path) => (v === null || v === undefined ? null : s.decode(v, path)),
    encode: (v) => (v === null ? null : s.encode(v)),
    absent: () => null
  };
}

/** Optional member that is omitted from encoded output when null (matches Rust skip_serializing_if). */
function optOmit<T>(s: Schema<T>): Schema<T | null> {
  return {
    decode: (v, path) => (v === null || v === undefined ? null : s.decode(v, path)),
    encode: (v) => (v === null ? undefined : s.encode(v)),
    absent: () => null
  };
}

function withDefault<T>(s: Schema<T>, value: T): Schema<T> {
  return { decode: (v, path) => s.decode(v, path), encode: (v) => s.encode(v), absent: () => value };
}

function arr<T>(s: Schema<T>): Schema<T[]> {
  return {
    decode(v, path) {
      if (!Array.isArray(v)) throw new SchemaError(path, 'expected an array');
      return v.map((x, i) => s.decode(x, `${path}/${i}`));
    },
    encode: (v) => v.map((x) => s.encode(x))
  };
}

export interface ObjSchema<F extends Fields> extends Schema<{ [K in keyof F]: Infer<F[K]> }> {
  readonly fields: F;
}

function obj<F extends Fields>(fields: F): ObjSchema<F> {
  type T = { [K in keyof F]: Infer<F[K]> };
  return {
    fields,
    decode(v, path) {
      if (!isPlainObject(v)) throw new SchemaError(path, 'expected an object');
      for (const k of Object.keys(v))
        if (!Object.hasOwn(fields, k)) throw new SchemaError(`${path}/${k}`, 'unknown member');
      const out: Record<string, unknown> = {};
      for (const [k, s] of Object.entries(fields)) {
        if (Object.hasOwn(v, k)) out[k] = s.decode(v[k], `${path}/${k}`);
        else if (s.absent) out[k] = s.absent();
        else throw new SchemaError(`${path}/${k}`, 'missing member');
      }
      return out as T;
    },
    encode(v) {
      const out: Record<string, unknown> = {};
      for (const [k, s] of Object.entries(fields)) {
        const encoded = s.encode((v as Record<string, unknown>)[k]);
        if (encoded !== undefined) out[k] = encoded;
      }
      return out;
    }
  };
}

export const S = { str, bool, u32, i64, enum: enumOf, opt, optOmit, withDefault, arr, obj };

// ---------------------------------------------------------------- JSON text

export type Json =
  | null
  | boolean
  | number
  | bigint
  | string
  | Json[]
  | { [k: string]: Json };

/** Parse JSON and refuse every number that is not spelled as a safe integer. */
export function parseJson(text: string): unknown {
  return JSON.parse(text, function (_key: string, value: unknown, context?: { source?: string }) {
    if (typeof value === 'number') {
      const src = context?.source;
      if (src !== undefined && !/^-?(0|[1-9][0-9]*)$/.test(src))
        throw new SchemaError('', `number ${src} is not an integer spelling`);
      if (!Number.isSafeInteger(value))
        throw new SchemaError('', `number ${context?.source ?? value} is not a safe integer`);
    }
    return value;
  });
}

// ---------------------------------------------------------------- canonical form

/** Arrays of objects that are sets, keyed by their unique id member. */
export const SET_KEYS: Readonly<Record<string, string>> = {
  assets: 'asset_id',
  tracks: 'track_id',
  clips: 'clip_id',
  subtitles: 'subtitle_id',
  beats: 'beat_id',
  song_sections: 'section_id',
  vocal_sync_anchors: 'anchor_id',
  dialogue_segments: 'segment_id',
  dialogue_pauses: 'pause_id',
  reversal_points: 'point_id',
  segment_tags: 'tag_id',
  lock_table: 'lock_id',
  entries: 'lock_id',
  bundles: 'bundle_id',
  fonts: 'font_id',
  mix_graph: 'node_id',
  boundaries: 'clip_id',
  tool_versions: 'tool',
  section_role_rules: 'rule_id',
  hypothesis_presets: 'preset_id'
};

/** Arrays of strings that are sets. */
export const STRING_SET_KEYS: readonly string[] = [
  'protected_lock_id_set',
  'track_ids',
  'clip_ids',
  'anchor_ids',
  'target_tracks',
  'respected_locks',
  'selected_bundle_ids',
  'applied_bundle_ids',
  'directly_edited_lock_ids',
  'rule_ids',
  'allowed_audio_roles',
  'allowed_properties',
  'forbidden_conditions'
];

/** Order by Unicode code point, which equals UTF-8 byte order. */
export function compareCodePoints(a: string, b: string): number {
  const x = Array.from(a, (c) => c.codePointAt(0)!);
  const y = Array.from(b, (c) => c.codePointAt(0)!);
  const n = Math.min(x.length, y.length);
  for (let i = 0; i < n; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return x.length - y.length;
}

export function normalizeSets(v: Json): Json {
  if (Array.isArray(v)) return v.map(normalizeSets);
  if (typeof v === 'object' && v !== null) {
    const out: { [k: string]: Json } = {};
    for (const [k, child] of Object.entries(v)) {
      let c = normalizeSets(child);
      if (Array.isArray(c)) {
        const id = SET_KEYS[k];
        if (id !== undefined) {
          const key = (x: Json) =>
            typeof x === 'object' && x !== null && !Array.isArray(x) && typeof x[id] === 'string'
              ? (x[id] as string)
              : '';
          c = [...c].sort((a, b) => compareCodePoints(key(a), key(b)));
        } else if (STRING_SET_KEYS.includes(k)) {
          const key = (x: Json) => (typeof x === 'string' ? x : '');
          c = [...c].sort((a, b) => compareCodePoints(key(a), key(b)));
        }
      }
      out[k] = c;
    }
    return out;
  }
  return v;
}

/** Canonical text of `v` exactly as given (no set sorting). Floats are errors. */
export function canonicalText(v: Json, path = ''): string {
  if (v === null) return 'null';
  switch (typeof v) {
    case 'boolean':
      return v ? 'true' : 'false';
    case 'bigint':
      return v.toString();
    case 'number':
      if (!Number.isSafeInteger(v)) throw new SchemaError(path, 'non-integer number');
      return String(v);
    case 'string':
      return JSON.stringify(v);
  }
  if (Array.isArray(v)) return `[${v.map((x, i) => canonicalText(x, `${path}/${i}`)).join(',')}]`;
  const keys = Object.keys(v).sort(compareCodePoints);
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalText(v[k], `${path}/${k}`)}`).join(',')}}`;
}

export function canonicalNormalized(v: Json): string {
  return canonicalText(normalizeSets(v));
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** `sha256:` + hex of the normalized canonical text. */
export async function hashValue(v: Json): Promise<string> {
  return `sha256:${await sha256Hex(canonicalNormalized(v))}`;
}
