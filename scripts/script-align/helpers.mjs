import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const HERE = dirname(fileURLToPath(import.meta.url));
import { DEFAULT_POLICY } from './index.mjs';

export function makeSentence(id, durationSec, tags = [], extra = {}) {
  return {
    id,
    startSec: 0,
    durationSec,
    tags,
    speaker: 'narrator',
    ...extra,
  };
}

export function makeClip(id, durationSec, tags = [], extra = {}) {
  return {
    id,
    durationSec,
    tags,
    quality: 0.8,
    locked: false,
    ...extra,
  };
}

export function baseInput(overrides = {}) {
  return {
    id: 'test-input',
    title: '테스트 입력',
    sentences: [makeSentence('s1', 4, ['a'])],
    clips: [makeClip('c1', 4, ['a'])],
    policy: { ...DEFAULT_POLICY },
    ...overrides,
  };
}

export function loadSample(name) {
  const path = join(HERE, 'samples', name);
  return JSON.parse(readFileSync(path, 'utf8'));
}

export function mapToObject(map) {
  const out = {};
  for (const [key, value] of map) out[key] = [...value];
  return out;
}
