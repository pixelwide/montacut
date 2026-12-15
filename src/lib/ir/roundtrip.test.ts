/// <reference types="node" />
// IR 0.2.1 TypeScript side: wire rules, canonical JSON, hashes, and the Rust -> TS -> Rust loop.
// The loop runs `ir_tool` of the Rust crate (cargo, offline) and writes only below the external
// runtime cache (MONTACUT_RUNTIME_CACHE, default /Volumes/HDD1/AI-Software-Factory/.build-cache/...).

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { hashesFor, frameMapHash, stateHash } from './hashes';
import {
  SchemaError,
  canonicalNormalized,
  canonicalText,
  compareCodePoints,
  encodeI64,
  hashValue,
  parseI64Text,
  parseJson,
  sha256Hex,
  type Json
} from './schema';
import { ConflictDiagnostic, DocumentSchemas, Project, RationalTime, SCHEMA_VERSION } from './types';
import type { DocumentKind } from './types';

const ROOT = process.cwd();
const ENGINE = path.join(ROOT, 'engine');
const GOLDEN = path.join(ROOT, 'fixtures', 'synthetic', 'exchange');
const BUILD_CACHE = '/Volumes/HDD1/AI-Software-Factory/.build-cache';
const RUNTIME = path.join(
  process.env.MONTACUT_RUNTIME_CACHE ?? path.join(BUILD_CACHE, 'montacut-runtime-cache'),
  'u02',
  'ts-roundtrip'
);

interface ManifestDoc {
  file: string;
  hashes: Record<string, string>;
  kind: string;
  name: string;
}
interface Manifest {
  schema_version: string;
  documents: ManifestDoc[];
}

const readText = (p: string): string => readFileSync(p, 'utf8');
const readManifest = (dir: string): Manifest => JSON.parse(readText(path.join(dir, 'manifest.json')));

function decodeProject(text: string): Project {
  return DocumentSchemas.project.decode(parseJson(text), '') as Project;
}

/** Decode, re-encode and canonicalize one document exactly as the Rust writer does. */
function reserialize(kind: string, text: string): string {
  const schema = DocumentSchemas[kind as DocumentKind] as {
    decode(v: unknown, p: string): unknown;
    encode(v: never): unknown;
  };
  const doc = schema.decode(parseJson(text), '');
  return `${canonicalNormalized(schema.encode(doc as never) as Json)}\n`;
}

function runIrTool(args: string[]): { status: number | null; out: string } {
  const r = spawnSync('cargo', ['run', '--quiet', '--locked', '--example', 'ir_tool', '-p', 'montacut-ir', '--', ...args], {
    cwd: ENGINE,
    encoding: 'utf8',
    env: {
      ...process.env,
      CARGO_TARGET_DIR: process.env.CARGO_TARGET_DIR ?? path.join(BUILD_CACHE, 'montacut-cargo-target'),
      CARGO_NET_OFFLINE: 'true'
    }
  });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

function expectSchemaError(fn: () => unknown, pathPart: string): void {
  let err: unknown;
  try {
    fn();
  } catch (e) {
    err = e;
  }
  expect(err).toBeInstanceOf(SchemaError);
  expect((err as SchemaError).message).toContain(pathPart);
}

describe('wire rules', () => {
  it('i64 text and number boundaries', () => {
    expect(parseI64Text('9223372036854775807')).toBe(2n ** 63n - 1n);
    expect(parseI64Text('-9223372036854775808')).toBe(-(2n ** 63n));
    expect(parseI64Text('9223372036854775808')).toBeNull();
    for (const bad of ['01', '-0', '+1', '1.0', '', ' 1', '1e3']) expect(parseI64Text(bad)).toBeNull();
    expect(encodeI64(9007199254740991n)).toBe(9007199254740991);
    expect(encodeI64(9007199254740992n)).toBe('9007199254740992');
    expect(encodeI64(-(2n ** 63n))).toBe('-9223372036854775808');
    expect(() => encodeI64(2n ** 63n)).toThrow(SchemaError);
  });

  it('RationalTime: rate_den defaults to 1, i64 accepts number or text, rejects the rest', () => {
    const t = RationalTime.decode({ num: 5, timebase: 30 }, '');
    expect(t).toEqual({ num: 5n, timebase: 30, rate_den: 1 });
    expect(RationalTime.encode(t)).toEqual({ num: 5, timebase: 30, rate_den: 1 });
    const big = RationalTime.decode({ num: '9223372036854775807', timebase: 30, rate_den: 1 }, '');
    expect(big.num).toBe(2n ** 63n - 1n);
    expect(RationalTime.encode(big)).toEqual({ num: '9223372036854775807', timebase: 30, rate_den: 1 });
    expectSchemaError(() => RationalTime.decode({ num: 1.5, timebase: 30 }, ''), '/num');
    expectSchemaError(() => RationalTime.decode({ num: 2 ** 60, timebase: 30 }, ''), '/num');
    expectSchemaError(() => RationalTime.decode({ num: '9223372036854775808', timebase: 30 }, ''), '/num');
    expectSchemaError(() => RationalTime.decode({ num: 1, timebase: 30.5 }, ''), '/timebase');
    expectSchemaError(() => RationalTime.decode({ num: 1, timebase: -1 }, ''), '/timebase');
    expectSchemaError(() => RationalTime.decode({ num: 1, timebase: 30, extra: 1 }, ''), '/extra');
    expectSchemaError(() => RationalTime.decode({ num: 1 }, ''), '/timebase');
    expectSchemaError(() => RationalTime.decode({ num: 1, timebase: 30, toString: 1 }, ''), '/toString');
  });

  it('JSON text: floats, exponents and unsafe integers are refused', () => {
    expect(parseJson('{"a":1,"b":-2}')).toEqual({ a: 1, b: -2 });
    expectSchemaError(() => parseJson('{"a":1.0}'), 'not an integer spelling');
    expectSchemaError(() => parseJson('{"a":1e3}'), 'not an integer spelling');
    expectSchemaError(() => parseJson('{"a":1.5}'), 'not an integer spelling');
    expectSchemaError(() => parseJson('{"a":9007199254740993}'), 'safe integer');
  });

  it('the fixed vocal diagnostic is one exact form with a bigint drift', () => {
    const text =
      '{"primary_code":"CONFLICT_LOCK_VIOLATION","secondary_codes":["CONFLICT_SYNC_DRIFT"],"signed_drift_frames":-1}';
    const d = ConflictDiagnostic.decode(parseJson(text), '');
    expect(d.signed_drift_frames).toBe(-1n);
    expect(canonicalText(ConflictDiagnostic.encode(d) as Json)).toBe(text);
    const omitted = ConflictDiagnostic.decode({ primary_code: 'CONFLICT_STALE_REVISION', secondary_codes: [] }, '');
    expect(omitted.signed_drift_frames).toBeNull();
    expectSchemaError(
      () => ConflictDiagnostic.decode({ primary_code: 'CONFLICT_NOPE', secondary_codes: [] }, ''),
      '/primary_code'
    );
  });
});

describe('canonical JSON and hashes', () => {
  it('canonical text rules equal the Rust vectors', async () => {
    expect(canonicalText({ b: 1, a: null, c: [2, { z: 1, y: 2 }] })).toBe('{"a":null,"b":1,"c":[2,{"y":2,"z":1}]}');
    expect(canonicalText('한글 "q" \n')).toBe('"한글 \\"q\\" \\n"');
    expect(canonicalText({ '\u{1F600}': 1, '\uFF5E': 2 })).toBe('{"\uFF5E":2,"\u{1F600}":1}');
    expect(compareCodePoints('\u{1F600}', '\uFF5E')).toBeGreaterThan(0);
    expectSchemaError(() => canonicalText({ a: 1.5 }), '/a');
    expect(canonicalNormalized({ clips: [{ clip_id: 'b' }, { clip_id: 'a' }], effect_order: ['z', 'a'] })).toBe(
      '{"clips":[{"clip_id":"a"},{"clip_id":"b"}],"effect_order":["z","a"]}'
    );
    expect(await sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(await hashValue({ a: 1 })).toBe(`sha256:${await sha256Hex('{"a":1}')}`);
  });

  it('state_hash and frame_map_hash react as specified', async () => {
    const text = readText(path.join(GOLDEN, 'mv_v1.project.json'));
    const base = decodeProject(text);
    const s0 = await stateHash(base);
    const f0 = await frameMapHash(base);

    const audit = structuredClone(base);
    audit.audit_seq += 1n;
    audit.current_rev += 1n;
    expect(await stateHash(audit)).toBe(s0);

    const reordered = structuredClone(base);
    reordered.timeline.clips.reverse();
    reordered.timeline.tracks.reverse();
    reordered.lock_table.reverse();
    expect(await stateHash(reordered)).toBe(s0);
    expect(await frameMapHash(reordered)).toBe(f0);

    const moved = structuredClone(base);
    moved.timeline.clips[0].freeze_pad_frames += 1;
    expect(await stateHash(moved)).not.toBe(s0);
    expect(await frameMapHash(moved)).not.toBe(f0);

    const branch = structuredClone(base);
    branch.active_branch_id = branch.active_branch_id === null ? 'branch-x' : `${branch.active_branch_id}-x`;
    expect(await stateHash(branch)).not.toBe(s0);

    const lock = structuredClone(base);
    expect(lock.lock_table.length).toBeGreaterThan(0);
    lock.lock_table.pop();
    expect(await stateHash(lock)).not.toBe(s0);
  });
});

describe('golden exchange documents (no Rust run needed)', () => {
  it('TS recomputes every hash of the tracked manifest and re-serializes byte-equal', async () => {
    const manifest = readManifest(GOLDEN);
    expect(manifest.schema_version).toBe(SCHEMA_VERSION);
    expect(manifest.documents.length).toBe(8);
    let hashChecks = 0;
    for (const d of manifest.documents) {
      const text = readText(path.join(GOLDEN, d.file));
      expect(reserialize(d.kind, text)).toBe(text);
      const hashes = await hashesFor(d.kind, parseJson(text));
      expect(hashes).toEqual(d.hashes);
      hashChecks += Object.keys(hashes).length;
    }
    console.log(`TS_GOLDEN_DOCS=${manifest.documents.length} TS_GOLDEN_HASHES=${hashChecks}`);
  });

  it('a payload or recipe hash that does not match its content is refused', async () => {
    const hist = readText(path.join(GOLDEN, 'mv_history.json'));
    const h = parseJson(hist) as { apply_request: { payload_hash: string } };
    h.apply_request.payload_hash = `sha256:${'0'.repeat(64)}`;
    await expect(hashesFor('edit_history', h)).rejects.toThrow(/payload_hash/);

    const rec = parseJson(readText(path.join(GOLDEN, 'mv_v2.recipe.json'))) as { color_transform: string };
    rec.color_transform = `${rec.color_transform}!`;
    await expect(hashesFor('recipe', rec)).rejects.toThrow(/recipe_hash/);
  });
});

describe('Rust -> TS -> Rust round trip', () => {
  it(
    'Rust exports, TS re-serializes and hashes, Rust verifies; tampering is detected',
    async () => {
      const rustDir = path.join(RUNTIME, 'rust');
      const tsDir = path.join(RUNTIME, 'ts');
      const tamperDir = path.join(RUNTIME, 'tampered');
      for (const d of [rustDir, tsDir, tamperDir]) mkdirSync(d, { recursive: true });

      const exported = runIrTool(['export', rustDir]);
      expect(exported.status, exported.out).toBe(0);
      const manifest = readManifest(rustDir);
      expect(manifest.documents.length).toBe(8);

      const outDocs: ManifestDoc[] = [];
      for (const d of manifest.documents) {
        const rustText = readText(path.join(rustDir, d.file));
        const out = reserialize(d.kind, rustText);
        expect(out).toBe(rustText);
        writeFileSync(path.join(tsDir, d.file), out);
        outDocs.push({ ...d, hashes: await hashesFor(d.kind, parseJson(out)) });
      }
      const tsManifest = { schema_version: manifest.schema_version, documents: outDocs };
      writeFileSync(path.join(tsDir, 'manifest.json'), `${canonicalNormalized(tsManifest as unknown as Json)}\n`);

      const verified = runIrTool(['verify', rustDir, tsDir]);
      expect(verified.status, verified.out).toBe(0);
      console.log(`ROUNDTRIP_VERIFY_EXIT=${verified.status} DOCS=${outDocs.length} ${verified.out.trim()}`);

      // Negative 1: a changed document value.
      for (const d of manifest.documents) {
        const text = readText(path.join(tsDir, d.file));
        writeFileSync(path.join(tamperDir, d.file), text);
      }
      writeFileSync(path.join(tamperDir, 'manifest.json'), readText(path.join(tsDir, 'manifest.json')));
      const target = path.join(tamperDir, 'mv_v1.project.json');
      const original = readText(target);
      expect(original).toContain('"freeze_pad_frames":0');
      writeFileSync(target, original.replace('"freeze_pad_frames":0', '"freeze_pad_frames":1'));
      const tamperedDoc = runIrTool(['verify', rustDir, tamperDir]);
      expect(tamperedDoc.status).not.toBe(0);
      expect(tamperedDoc.out).toContain('mv_v1.project.json');

      // Negative 2: a changed hash in the TS manifest.
      writeFileSync(target, original);
      const m = readText(path.join(tamperDir, 'manifest.json'));
      const stateHashText = outDocs[0].hashes.state_hash;
      expect(m).toContain(stateHashText);
      const flipped = `${stateHashText.slice(0, -1)}${stateHashText.endsWith('0') ? '1' : '0'}`;
      writeFileSync(path.join(tamperDir, 'manifest.json'), m.replace(stateHashText, flipped));
      const tamperedHash = runIrTool(['verify', rustDir, tamperDir]);
      expect(tamperedHash.status).not.toBe(0);
      expect(tamperedHash.out).toContain('hashes');
      console.log(`TAMPER_DOC_EXIT=${tamperedDoc.status} TAMPER_HASH_EXIT=${tamperedHash.status}`);
      expect(existsSync(path.join(tsDir, 'manifest.json'))).toBe(true);
    },
    300_000
  );
});
