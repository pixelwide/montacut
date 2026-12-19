export function snap(overrides = {}) {
  return {
    id: 'snap-1',
    createdAt: '2026-12-16T10:00:00Z',
    projectRevision: 1,
    schemaVersion: 2,
    checksumMatches: true,
    sizeBytes: 1000,
    referencedMediaCount: 1,
    missingMediaCount: 0,
    ...overrides,
  };
}

export function at(minutes, baseHour = 9) {
  const total = baseHour * 60 + minutes;
  const hh = String(Math.floor(total / 60)).padStart(2, '0');
  const mm = String(total % 60).padStart(2, '0');
  return `2026-12-16T${hh}:${mm}:00Z`;
}
