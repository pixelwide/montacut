import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MULTI_MOUSE_SETTINGS_KEY,
  MULTI_MOUSE_DEFAULTS,
  normalizeMultiMouseSettings,
  loadMultiMouseSettings,
  saveMultiMouseSettings,
  shouldShowMultiMouse,
  buildMultiMouseApiOption,
  classifyMultiMouseActions,
  expandMultiMouseActions,
  actionsFromApplied,
  normalizeMultiMouseResponse,
  buildMultiMousePlan,
  cursorStateAt,
  resolveMultiMouseRunWindow,
  summarizeMultiMousePlan,
  SYNTHETIC_SAMPLE,
} from '../src/modules/multi-mouse-edit.mjs';

const memoryStorage = () => {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
};

test('설정은 on/off·속도·커서 수를 정규화하고 저장소에 왕복 저장된다', () => {
  const store = memoryStorage();
  const saved = saveMultiMouseSettings(
    { enabled: false, ai: true, batch: false, speed: 9, cursorCount: 99, showTrail: false },
    store
  );
  assert.equal(saved.enabled, false);
  assert.equal(saved.ai, true);
  assert.equal(saved.batch, false);
  assert.equal(saved.speed, 4);
  assert.equal(saved.cursorCount, 6);
  assert.equal(saved.showTrail, false);
  const raw = JSON.parse(store.getItem(MULTI_MOUSE_SETTINGS_KEY));
  assert.equal(raw.speed, 4);
  assert.deepEqual(loadMultiMouseSettings(store), saved);

  const fallback = normalizeMultiMouseSettings({ speed: 0.01, cursorCount: -2 });
  assert.equal(fallback.speed, 0.25);
  assert.equal(fallback.cursorCount, 1);
  assert.equal(normalizeMultiMouseSettings(null).enabled, MULTI_MOUSE_DEFAULTS.enabled);
});

test('카테고리별 표시 여부와 API 옵션을 만든다', () => {
  const settings = normalizeMultiMouseSettings({ enabled: true, ai: true, batch: false, single: true, speed: 2 });
  assert.equal(shouldShowMultiMouse(settings, 'ai'), true);
  assert.equal(shouldShowMultiMouse(settings, 'batch'), false);
  assert.equal(shouldShowMultiMouse(settings, 'single'), true);
  assert.equal(shouldShowMultiMouse({ ...settings, enabled: false }, 'ai'), false);
  assert.deepEqual(buildMultiMouseApiOption(settings, 'ai'), {
    enabled: true,
    speed: 2,
    cursor_count: 4,
    show_trail: true,
  });
  assert.equal(buildMultiMouseApiOption(settings, 'batch').enabled, false);
});

test('일괄 이동 명령은 클립별 다중 커서 동작으로 분류된다', () => {
  const actions = classifyMultiMouseActions(
    {
      MoveClips: {
        moves: [
          { clip_id: 'c1', new_start: { num: 30, timebase: 30, rate_den: 1 }, target_track_id: null },
          { clip_id: 'c2', new_start: { num: 60, timebase: 30, rate_den: 1 }, target_track_id: null },
          { clip_id: 'c3', new_start: { num: 90, timebase: 30, rate_den: 1 }, target_track_id: null },
        ],
      },
    },
    5
  );
  assert.equal(actions.length, 3);
  assert.deepEqual(actions.map((a) => a.clipId), ['c1', 'c2', 'c3']);
  assert.ok(actions.every((a) => a.kind === 'move' && a.category === 'batch'));
  assert.equal(new Set(actions.map((a) => a.id)).size, 3);
});

test('전체 효과 적용은 scope:all로 분류되고 프로젝트 클립별로 펼쳐진다', () => {
  const actions = classifyMultiMouseActions(
    { ApplyClipEffects: { source_clip_id: 'c1', target_clip_ids: [], mode: 'append' } },
    1
  );
  assert.equal(actions.length, 1);
  assert.equal(actions[0].scope, 'all');
  assert.equal(actions[0].kind, 'effect');
  assert.equal(actions[0].category, 'batch');
  const expanded = expandMultiMouseActions(actions, ['c1', 'c2', 'c3', 'c4']);
  assert.equal(expanded.length, 4);
  assert.deepEqual(expanded.map((a) => a.clipId), ['c1', 'c2', 'c3', 'c4']);
  assert.ok(expanded.every((a) => a.scope === 'clip' && a.expandedFrom === actions[0].id));
});

test('자르기·트림·삭제·레시피 applied 변환을 지원한다', () => {
  const cut = classifyMultiMouseActions({ SplitAtPlayhead: { clip_id: 'c9' } }, 2);
  assert.equal(cut[0].kind, 'cut');
  const trim = classifyMultiMouseActions({ DragEdge: { clip_id: 'c9', edge: 'End' } }, 3);
  assert.equal(trim[0].kind, 'trim');
  const del = classifyMultiMouseActions({ RangeDelete: { clip_ids: ['c1', 'c2'], ripple: true } }, 4);
  assert.equal(del.length, 2);
  assert.ok(del.every((a) => a.kind === 'delete' && a.category === 'batch'));

  const applied = actionsFromApplied(
    [
      'split:c1@30',
      'speed:c1=2',
      'volume:c1=-600',
      'effect:c1:필름',
      'move:c2',
      'duplicate:c3_copy',
      'apply_markers:added=10:removed=0',
      'apply_cuts:splits=2',
      'move_total:2clips',
      'plan:cuts=2:energy=0.60',
    ],
    { seq: 7, newClipIds: ['c1__r30', 'c2__r60'], category: 'ai' }
  );
  assert.ok(applied.some((a) => a.kind === 'cut' && a.clipId === 'c1'));
  assert.ok(applied.some((a) => a.kind === 'effect' && a.label === '속도 적용'));
  assert.ok(applied.some((a) => a.kind === 'audio' && a.label === '볼륨 적용'));
  assert.ok(applied.some((a) => a.kind === 'effect' && a.label === '효과 적용'));
  assert.ok(applied.some((a) => a.kind === 'move' && a.clipId === 'c2'));
  assert.ok(applied.some((a) => a.kind === 'duplicate' && a.clipId === 'c3_copy'));
  assert.equal(applied.filter((a) => a.label === '비트 컷 적용').length, 2);
  assert.ok(applied.every((a) => a.category === 'ai'));
});

test('API 응답의 multi_mouse 옵션을 동작 목록으로 정규화한다', () => {
  const parsed = normalizeMultiMouseResponse({
    enabled: true,
    speed: 1.5,
    cursor_count: 3,
    actions: [
      { id: 's1', kind: 'move', label: '클립 이동', clip_id: 'c1' },
      { id: 's2', kind: 'effect', clip_ids: ['c2', 'c3'], scope: 'multi' },
    ],
  });
  assert.equal(parsed.enabled, true);
  assert.equal(parsed.speed, 1.5);
  assert.equal(parsed.cursorCount, 3);
  assert.equal(parsed.actions.length, 2);
  assert.equal(parsed.actions[0].clipId, 'c1');
  assert.deepEqual(parsed.actions[1].clipIds, ['c2', 'c3']);
  assert.equal(parsed.actions[1].category, 'ai');
  assert.equal(normalizeMultiMouseResponse(null), null);
});

test('다중 커서 계획은 첫 동작을 동시에 출발시키고 경로/시각이 결정적이다', () => {
  const input = {
    viewport: SYNTHETIC_SAMPLE.viewport,
    cursorCount: 4,
    speed: 1,
    actions: SYNTHETIC_SAMPLE.actions.map((a, i) => ({ ...a, seq: i + 1, command: 'test' })),
  };
  const plan = buildMultiMousePlan(input);
  assert.equal(plan.ok, true);
  assert.equal(plan.cursorCount, 4);
  assert.equal(plan.actions.length, 4);
  assert.equal(plan.cursors.length, 4);
  // 첫 배치 4개 동작은 모두 0ms에 동시에 출발한다.
  assert.deepEqual(plan.timeline.map((m) => m.startMs), [0, 0, 0, 0]);
  assert.ok(plan.timeline.every((m) => m.endMs > 0));
  assert.ok(plan.timeline.every((m) => m.path[0].atMs === m.startMs));
  assert.ok(plan.timeline.every((m) => m.path.at(-1).atMs === m.endMs));
  assert.deepEqual(plan, buildMultiMousePlan(input));

  // 속도를 올리면 같은 계획이 더 빨리 끝난다.
  const fast = buildMultiMousePlan({ ...input, speed: 2 });
  assert.ok(fast.durationMs < plan.durationMs);
  assert.equal(fast.cursorCount, 4);
});

test('동시 진행 상태는 실제 완료 시점에 모든 커서가 목표점에서 끝난다', () => {
  const plan = buildMultiMousePlan({
    viewport: { width: 1200, height: 800 },
    cursorCount: 3,
    speed: 1,
    actions: SYNTHETIC_SAMPLE.actions.slice(0, 3).map((a, i) => ({ ...a, seq: i + 1 })),
  });
  const start = cursorStateAt(plan, 0);
  assert.equal(start.cursors.length, 3);
  assert.ok(start.cursors.every((c) => c.phase === 'moving' || c.phase === 'waiting'));
  const mid = cursorStateAt(plan, plan.durationMs / 2);
  assert.ok(mid.cursors.some((c) => c.progress > 0 && c.progress < 1));
  const end = cursorStateAt(plan, plan.durationMs);
  assert.equal(end.finished, true);
  for (let i = 0; i < plan.cursors.length; i += 1) {
    const cursor = plan.cursors[i];
    const last = cursor.moves.at(-1);
    assert.equal(end.cursors[i].x, last.to.x);
    assert.equal(end.cursors[i].y, last.to.y);
    assert.equal(end.cursors[i].phase, 'done');
  }
  const summary = summarizeMultiMousePlan(plan);
  assert.equal(summary.actionCount, 3);
  assert.equal(summary.cursorCount, 3);
  assert.equal(summary.durationMs, plan.durationMs);
});

test('작업 완료 시점에 맞춘 실행 창과 건너뛰기용 최소 표시 시간을 계산한다', () => {
  const done = resolveMultiMouseRunWindow({ plannedDurationMs: 600, actualDurationMs: 120, speed: 1 });
  assert.equal(done.endsWithWork, true);
  assert.ok(done.durationMs >= 120);
  const fast = resolveMultiMouseRunWindow({ plannedDurationMs: 600, actualDurationMs: 40, speed: 4 });
  assert.ok(fast.durationMs < 120);
  assert.equal(fast.endsWithWork, true);
  const planned = resolveMultiMouseRunWindow({ plannedDurationMs: 400, speed: 1 });
  assert.equal(planned.endsWithWork, false);
  assert.ok(planned.durationMs >= 400);
});

test('좌표 없는 동작도 캔버스 안의 결정적 목표로 배치된다', () => {
  const plan = buildMultiMousePlan({
    viewport: { width: 640, height: 480 },
    cursorCount: 2,
    actions: [
      { id: 'x1', kind: 'cut', label: '자르기' },
      { id: 'x2', kind: 'effect', label: '효과 적용' },
    ],
  });
  assert.equal(plan.ok, true);
  assert.equal(plan.actions.length, 2);
  for (const move of plan.timeline) {
    assert.ok(move.to.x >= 0 && move.to.x <= 640);
    assert.ok(move.to.y >= 0 && move.to.y <= 480);
    for (const p of move.path) {
      assert.ok(p.x >= 0 && p.x <= 640);
      assert.ok(p.y >= 0 && p.y <= 480);
    }
  }
});

test('편집기 UI·설정·스킵·레시피 옵션 배선이 존재한다', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const shell = fs.readFileSync(path.join(root, 'src/components/editor/EditorShell.svelte'), 'utf8');
  const overlay = fs.readFileSync(path.join(root, 'src/components/editor/MultiMouseOverlay.svelte'), 'utf8');
  const inspector = fs.readFileSync(path.join(root, 'src/components/editor/InspectorPanel.svelte'), 'utf8');
  const server = fs.readFileSync(path.join(root, 'desktop/src/server.rs'), 'utf8');
  const multiMouseRs = fs.readFileSync(path.join(root, 'desktop/src/multi_mouse.rs'), 'utf8');

  for (const id of [
    'multi-mouse-settings',
    'multi-mouse-enabled-toggle',
    'multi-mouse-ai-toggle',
    'multi-mouse-batch-toggle',
    'multi-mouse-speed',
    'multi-mouse-cursor-count',
    'multi-mouse-settings-summary',
  ]) {
    assert.ok(shell.includes(`data-testid="${id}"`), `missing shell testid ${id}`);
  }
  assert.match(shell, /<MultiMouseOverlay[\s\S]*?onSkip=\{skipMultiMouse\}/);
  assert.match(shell, /buildMultiMouseApiOption\(multiMouseSettings, 'ai'\)/);
  assert.match(shell, /buildMultiMouseApiOption\(multiMouseSettings, 'batch'\)/);
  assert.match(shell, /function startMultiMouseEffect/);
  assert.match(shell, /function completeMultiMouseEffect/);
  assert.match(shell, /function skipMultiMouse/);
  assert.match(shell, /classifyMultiMouseActions\(cmd, nextMultiMouseSeq\(\)/);

  assert.match(overlay, /data-testid="multi-mouse-overlay"/);
  assert.match(overlay, /data-testid="multi-mouse-badge"/);
  assert.match(overlay, /data-testid="multi-mouse-skip-btn"/);
  assert.match(overlay, /data-testid={`multi-mouse-cursor-\$\{cursor\.index\}`}/);
  assert.match(overlay, /data-testid={`multi-mouse-action-\$\{action\.actionId\}`}/);
  assert.ok(overlay.includes('건너뛰기'));

  assert.match(inspector, /multiMouseOption/);
  assert.match(inspector, /multi_mouse: multiMouseOption/);

  for (const route of ['/api/range/edit', '/api/selection/edit', '/api/beat/edit']) {
    assert.ok(server.includes(route));
  }
  assert.ok(server.includes('actions_from_manual_command'));
  assert.ok(server.includes('actions_from_applied'));
  assert.ok(multiMouseRs.includes('pub struct MultiMousePlan'));
  assert.ok(multiMouseRs.includes('pub fn build_plan'));
  // 선택 응답이 늦게 도착해도 다중 마우스 단계의 효과 탭이 클립 탭으로 되돌아가지 않도록
  // 선택 상태를 요청 전에 즉시 반영하고 오래된 응답은 무시한다.
  assert.match(shell, /const seq = \+\+selectionClipSeq;/);
  assert.match(shell, /selected_clip_ids: ids[\s\S]*?await sendViewIntent/);
});
