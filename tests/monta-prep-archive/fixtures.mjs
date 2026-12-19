import { createHash } from 'node:crypto';

export function sha(label) {
  return createHash('sha256').update(String(label)).digest('hex');
}

export function entry(overrides = {}) {
  const path = overrides.path ?? 'projects/main.montacut.json';
  return {
    path,
    kind: 'project',
    size: 100,
    sha256: sha(path),
    refs: [],
    required: true,
    ...overrides,
  };
}

export function snap(overrides = {}) {
  const path = overrides.path ?? 'projects/main.montacut.json';
  return {
    path,
    size: 100,
    sha256: sha(path),
    ...overrides,
  };
}

export function baseInput(overrides = {}) {
  return {
    manifest: [entry()],
    snapshots: [snap()],
    config: {
      allowMissingCache: true,
      sizeTolerance: 0,
      strictSize: false,
      ignoreOrphanPrefixes: ['cache/'],
    },
    ...overrides,
  };
}
