import { describe, expect, it } from 'vitest';
import { decodeSnapshot, encodeSnapshot, getRuntimeState, parseRoute } from './reference';

describe('versioned local snapshot', () => {
  it('round trips a valid saved note', () => {
    const raw = encodeSnapshot({ note: 'workbench', savedAt: '2026-10-24T00:00:00.000Z' });
    expect(decodeSnapshot(raw)).toEqual({
      status: 'valid',
      value: { note: 'workbench', savedAt: '2026-10-24T00:00:00.000Z' },
    });
  });

  it('reports malformed or unsupported data without changing its source text', () => {
    const corrupt = '{"version":99,"note":"keep me"';
    expect(decodeSnapshot(corrupt)).toEqual({ status: 'corrupt', raw: corrupt });
  });
});

describe('URL route parsing', () => {
  it('normalizes known routes and sends unknown paths to home', () => {
    expect(parseRoute('/settings')).toBe('settings');
    expect(parseRoute('/missing')).toBe('home');
  });
});

describe('app lifecycle status', () => {
  it('reports foreground/background and offline status without touching the draft', () => {
    expect(getRuntimeState(true, true)).toEqual({ activity: 'active', connectivity: 'online' });
    expect(getRuntimeState(false, false)).toEqual({ activity: 'paused', connectivity: 'offline' });
  });
});
