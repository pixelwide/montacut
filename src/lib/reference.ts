export const SNAPSHOT_KEY = 'montacut.snapshot';
export const SNAPSHOT_VERSION = 1;

export type Snapshot = { note: string; savedAt: string };
export type SnapshotRead =
  | { status: 'empty' }
  | { status: 'valid'; value: Snapshot }
  | { status: 'corrupt'; raw: string };

export function encodeSnapshot(value: Snapshot): string {
  return JSON.stringify({ version: SNAPSHOT_VERSION, ...value });
}

export function decodeSnapshot(raw: string | null): SnapshotRead {
  if (raw === null) return { status: 'empty' };
  try {
    const value: unknown = JSON.parse(raw);
    if (
      typeof value !== 'object' || value === null ||
      !('version' in value) || value.version !== SNAPSHOT_VERSION ||
      !('note' in value) || typeof value.note !== 'string' ||
      !('savedAt' in value) || typeof value.savedAt !== 'string' ||
      Number.isNaN(Date.parse(value.savedAt))
    ) return { status: 'corrupt', raw };
    return { status: 'valid', value: { note: value.note, savedAt: value.savedAt } };
  } catch {
    return { status: 'corrupt', raw };
  }
}

export type Route = 'home' | 'settings' | 'error';

export function getRuntimeState(isVisible: boolean, isOnline: boolean) {
  return {
    activity: isVisible ? 'active' as const : 'paused' as const,
    connectivity: isOnline ? 'online' as const : 'offline' as const,
  };
}

export function parseRoute(pathname: string): Route {
  if (pathname === '/settings') return 'settings';
  if (pathname === '/error') return 'error';
  return 'home';
}
