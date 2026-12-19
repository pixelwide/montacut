import test from 'node:test';
import assert from 'node:assert/strict';

import * as trackHeaderUi from '../src/modules/track-header-ui.mjs';
import * as trackHeightCollapseUi from '../src/modules/track-height-collapse-ui.mjs';
import * as menu from '../src/modules/timeline-track-header-context-menu-ui.mjs';

const {
  TRACK_HEADER_MENU_VERSION,
  TRACK_HEADER_MENU_KIND,
  TRACK_HEADER_MENU_VIEW_KIND,
  TRACK_HEADER_MENU_OPERATION_ID,
  TRACK_HEADER_MENU_TRACK_KINDS,
  TRACK_HEADER_MENU_DIRECTIONS,
  TRACK_HEADER_MENU_KIND_LABELS,
  TRACK_HEADER_MENU_STAGES,
  TRACK_HEADER_MENU_STAGE_HEIGHTS,
  TRACK_HEADER_MENU_REASONS,
  TRACK_HEADER_MENU_ICONS,
  TRACK_HEADER_MENU_ITEM_IDS,
  TRACK_HEADER_MENU_API,
  TrackHeaderMenuError,
  getTrackHeaderMenuModel,
  queryTrackHeaderMenu,
  openTrackHeaderMenu,
  closeTrackHeaderMenu,
  moveTrackHeaderMenuActive,
  handleTrackHeaderMenuKey,
  buildTrackHeaderMenuAction,
  executeTrackHeaderMenuAction,
  activateTrackHeaderMenuActive,
  selectTrackHeaderMenuItem,
  formatTrackHeaderMenuStatus,
  buildTrackHeaderMenuView,
  serializeTrackHeaderMenuState,
  deserializeTrackHeaderMenuState,
  runTrackHeaderMenuIntent,
} = menu;

const track = (id, kind, extra = {}) => ({
  id,
  kind,
  name: `${kind}-${id}`,
  locked: false,
  muted: false,
  solo: false,
  height: 72,
  clips: [{ id: `clip-${id}` }],
  ...extra,
});

const tracksFor = (kind = 'video', targetExtra = {}) => [
  track('t1', kind),
  track('t2', kind, targetExtra),
  track('t3', kind),
];

const findItem = (items, id) => items.find((item) => item.id === id);
const itemIds = (items) => items.map((item) => item.id);

test('constants and reused stage presets match existing track header modules', () => {
  assert.equal(TRACK_HEADER_MENU_VERSION, 1);
  assert.equal(TRACK_HEADER_MENU_KIND, 'timeline-track-header-context-menu');
  assert.equal(TRACK_HEADER_MENU_VIEW_KIND, 'timeline-track-header-context-menu-view');
  assert.equal(TRACK_HEADER_MENU_OPERATION_ID, 'montacut.timeline.trackHeaderMenu');
  assert.deepEqual([...TRACK_HEADER_MENU_TRACK_KINDS], ['video', 'audio', 'subtitle', 'text']);
  assert.deepEqual([...TRACK_HEADER_MENU_DIRECTIONS], ['up', 'down', 'next', 'prev', 'home', 'end']);
  assert.deepEqual({ ...TRACK_HEADER_MENU_KIND_LABELS }, {
    video: '비디오',
    audio: '오디오',
    subtitle: '자막',
    text: '텍스트',
  });
  assert.deepEqual([...TRACK_HEADER_MENU_STAGES], [...trackHeightCollapseUi.STAGE_ORDER]);
  assert.deepEqual({ ...TRACK_HEADER_MENU_STAGE_HEIGHTS }, { ...trackHeightCollapseUi.DEFAULT_STAGE_HEIGHTS });
});

test('module exports do not collide with reused track header modules', () => {
  const reused = new Set([
    ...Object.keys(trackHeaderUi),
    ...Object.keys(trackHeightCollapseUi),
  ]);
  const collisions = Object.keys(menu).filter((name) => reused.has(name));
  assert.deepEqual(collisions, []);
  assert.deepEqual(Object.keys(menu).sort(), [...new Set(Object.keys(menu))].sort());
});

test('video track menu has mute but no solo, with all edit/order/lock/height items', () => {
  const model = getTrackHeaderMenuModel({ tracks: tracksFor('video'), trackId: 't2' });
  assert.equal(model.trackId, 't2');
  assert.equal(model.trackKind, 'video');
  assert.equal(model.trackIndex, 1);
  assert.equal(model.trackCount, 3);
  assert.equal(model.hasClips, true);
  assert.equal(model.emptyTarget, false);
  assert.deepEqual(itemIds(model.items), [
    'rename', 'duplicate', 'delete', 'moveUp', 'moveDown',
    'toggleLock', 'toggleMute',
    'heightCollapsed', 'heightSmall', 'heightNormal', 'heightLarge',
  ]);
  assert.equal(findItem(model.items, 'toggleSolo'), undefined);
  assert.equal(findItem(model.items, 'toggleMute').enabled, true);
  assert.ok(model.items.every((item) => item.visible === true && item.enabled === true));
  assert.ok(model.items.every((item) => typeof item.icon === 'string' && item.icon.length > 0));
  assert.equal(model.items.every((item) => item.ariaLabel.length > 0), true);
  assert.equal(model.defaultActiveId, 'rename');
});

test('audio track menu includes mute and solo toggles with current flag state', () => {
  const tracks = tracksFor('audio', { muted: true, solo: true });
  const model = getTrackHeaderMenuModel({ tracks, trackId: 't2' });
  assert.deepEqual(itemIds(model.items), [
    'rename', 'duplicate', 'delete', 'moveUp', 'moveDown',
    'toggleLock', 'toggleMute', 'toggleSolo',
    'heightCollapsed', 'heightSmall', 'heightNormal', 'heightLarge',
  ]);
  const mute = findItem(model.items, 'toggleMute');
  const solo = findItem(model.items, 'toggleSolo');
  assert.equal(mute.label, '음소거 해제');
  assert.equal(mute.checked, true);
  assert.equal(mute.from, true);
  assert.equal(mute.to, false);
  assert.equal(mute.icon, TRACK_HEADER_MENU_ICONS.unmute);
  assert.equal(solo.label, '솔로 해제');
  assert.equal(solo.checked, true);
  assert.equal(solo.from, true);
  assert.equal(solo.to, false);
});

test('subtitle and text tracks omit mute/solo items but keep lock and height presets', () => {
  for (const kind of ['subtitle', 'text']) {
    const model = getTrackHeaderMenuModel({ tracks: tracksFor(kind), trackId: 't2' });
    assert.equal(model.trackKind, kind);
    assert.deepEqual(itemIds(model.items), [
      'rename', 'duplicate', 'delete', 'moveUp', 'moveDown',
      'toggleLock',
      'heightCollapsed', 'heightSmall', 'heightNormal', 'heightLarge',
    ]);
    assert.equal(findItem(model.items, 'toggleMute'), undefined);
    assert.equal(findItem(model.items, 'toggleSolo'), undefined);
  }
});

test('height presets expose reused stage heights and mark the nearest current stage', () => {
  const tracks = tracksFor('video', { height: 118 });
  const model = getTrackHeaderMenuModel({ tracks, trackId: 't2' });
  const large = findItem(model.items, 'heightLarge');
  assert.equal(large.stage, 'large');
  assert.equal(large.height, trackHeightCollapseUi.DEFAULT_STAGE_HEIGHTS.large);
  assert.equal(large.checked, true);
  assert.equal(findItem(model.items, 'heightNormal').checked, false);
  assert.equal(model.activeStage, 'large');

  const collapsedModel = getTrackHeaderMenuModel({
    tracks: tracksFor('video', { height: 120, collapsed: true }),
    trackId: 't2',
  });
  assert.equal(collapsedModel.activeStage, 'collapsed');
  assert.equal(findItem(collapsedModel.items, 'heightCollapsed').checked, true);
  assert.equal(findItem(collapsedModel.items, 'heightLarge').checked, false);
});

test('locked track disables edit, order, and height items but keeps unlock and flags enabled', () => {
  const tracks = tracksFor('audio', { locked: true });
  const model = getTrackHeaderMenuModel({ tracks, trackId: 't2' });
  for (const id of ['rename', 'duplicate', 'delete', 'moveUp', 'moveDown',
    'heightCollapsed', 'heightSmall', 'heightNormal', 'heightLarge']) {
    const item = findItem(model.items, id);
    assert.equal(item.enabled, false, id);
    assert.equal(item.reason, TRACK_HEADER_MENU_REASONS.TRACK_LOCKED, id);
    assert.equal(item.reasonText, '잠긴 트랙입니다');
  }
  const lock = findItem(model.items, 'toggleLock');
  assert.equal(lock.enabled, true);
  assert.equal(lock.label, '잠금 해제');
  assert.equal(lock.icon, TRACK_HEADER_MENU_ICONS.unlock);
  assert.equal(lock.checked, true);
  assert.equal(findItem(model.items, 'toggleMute').enabled, true);
  assert.equal(findItem(model.items, 'toggleSolo').enabled, true);
  assert.equal(model.defaultActiveId, 'toggleLock');
});

test('last and first track boundaries disable move and last remaining delete', () => {
  const tracks = tracksFor('video');
  const first = getTrackHeaderMenuModel({ tracks, trackId: 't1' });
  assert.equal(findItem(first.items, 'moveUp').enabled, false);
  assert.equal(findItem(first.items, 'moveUp').reason, TRACK_HEADER_MENU_REASONS.FIRST_TRACK);
  assert.equal(findItem(first.items, 'moveDown').enabled, true);
  assert.equal(findItem(first.items, 'delete').enabled, true);

  const last = getTrackHeaderMenuModel({ tracks, trackId: 't3' });
  assert.equal(findItem(last.items, 'moveDown').enabled, false);
  assert.equal(findItem(last.items, 'moveDown').reason, TRACK_HEADER_MENU_REASONS.LAST_TRACK);
  assert.equal(findItem(last.items, 'moveUp').enabled, true);

  const only = getTrackHeaderMenuModel({ tracks: [track('only', 'video')], trackId: 'only' });
  assert.equal(findItem(only.items, 'delete').enabled, false);
  assert.equal(findItem(only.items, 'delete').reason, TRACK_HEADER_MENU_REASONS.LAST_TRACK);
  assert.equal(findItem(only.items, 'delete').reasonText, '마지막 트랙은 삭제할 수 없습니다');
  assert.equal(findItem(only.items, 'moveUp').enabled, false);
  assert.equal(findItem(only.items, 'moveDown').enabled, false);
});

test('empty clip track disables duplicate only and keeps delete usable', () => {
  const tracks = tracksFor('video', { clips: [] });
  const model = getTrackHeaderMenuModel({ tracks, trackId: 't2' });
  const duplicate = findItem(model.items, 'duplicate');
  assert.equal(duplicate.enabled, false);
  assert.equal(duplicate.reason, TRACK_HEADER_MENU_REASONS.EMPTY_TRACK);
  assert.equal(duplicate.reasonText, '빈 트랙은 복제할 내용이 없습니다');
  assert.equal(findItem(model.items, 'delete').enabled, true);
  assert.equal(findItem(model.items, 'delete').requiresConfirmation, false);
  assert.equal(findItem(model.items, 'rename').enabled, true);
  assert.equal(findItem(model.items, 'toggleLock').enabled, true);
  assert.equal(model.hasClips, false);
});

test('empty track target disables every item and has no default active item', () => {
  const model = getTrackHeaderMenuModel({ tracks: [], trackId: null });
  assert.equal(model.emptyTarget, true);
  assert.equal(model.trackId, null);
  assert.equal(model.trackKind, null);
  assert.equal(model.defaultActiveId, null);
  assert.ok(model.items.length > 0);
  assert.ok(model.items.every((item) => item.enabled === false && item.reason === 'empty-track'));
  assert.deepEqual([...model.enabledIds], []);
  assert.equal(model.disabledIds.length, model.items.length);
});

test('open/close transitions maintain immutable state and active item', () => {
  const input = { tracks: tracksFor('video'), trackId: 't2', x: 120, y: 64 };
  const opened = openTrackHeaderMenu(input);
  assert.equal(opened.open, true);
  assert.equal(opened.x, 120);
  assert.equal(opened.y, 64);
  assert.equal(opened.activeIndex, 0);
  assert.equal(opened.items[opened.activeIndex].id, 'rename');
  assert.equal(opened.revision, 0);
  assert.equal(Object.isFrozen(opened), true);

  const closed = closeTrackHeaderMenu(opened);
  assert.notEqual(closed, opened);
  assert.equal(closed.open, false);
  assert.equal(closed.activeIndex, -1);
  assert.equal(closed.revision, 1);
  assert.equal(closeTrackHeaderMenu(closed), closed);
  assert.equal(opened.open, true);
});

test('opening on a locked track starts at the first enabled item', () => {
  const state = openTrackHeaderMenu({
    tracks: tracksFor('audio', { locked: true }),
    trackId: 't2',
  });
  assert.equal(state.items[state.activeIndex].id, 'toggleLock');
});

test('keyboard up/down skips disabled items, wraps, and Enter executes active item', () => {
  const opened = openTrackHeaderMenu({
    tracks: tracksFor('video'),
    trackId: 't1',
  });
  assert.equal(opened.items[opened.activeIndex].id, 'rename');
  // moveUp is disabled on first track, so ArrowUp wraps to last enabled item.
  const up = handleTrackHeaderMenuKey(opened, 'ArrowUp');
  assert.equal(up.handled, true);
  assert.equal(up.state.items[up.state.activeIndex].id, 'heightLarge');

  const down = handleTrackHeaderMenuKey(up.state, 'ArrowDown');
  assert.equal(down.handled, true);
  assert.equal(down.state.items[down.state.activeIndex].id, 'rename');

  const enter = handleTrackHeaderMenuKey(down.state, 'Enter');
  assert.equal(enter.handled, true);
  assert.equal(enter.state.open, false);
  assert.equal(enter.state.activeIndex, -1);
  assert.equal(enter.action.type, 'track.rename');
  assert.equal(enter.action.itemId, 'rename');
  assert.equal(enter.action.trackId, 't1');
  assert.equal(enter.action.trackKind, 'video');
  assert.equal(enter.action.seq, 1);
  assert.deepEqual({ ...enter.action.payload }, { field: 'name', currentName: 'video-t1' });
  assert.deepEqual(enter.state.lastAction, enter.action);
});

test('Escape closes the menu and unknown or closed keys are unhandled', () => {
  const opened = openTrackHeaderMenu({ tracks: tracksFor('video'), trackId: 't2' });
  const esc = handleTrackHeaderMenuKey(opened, 'Esc');
  assert.equal(esc.handled, true);
  assert.equal(esc.action, null);
  assert.equal(esc.state.open, false);
  assert.equal(esc.state.activeIndex, -1);

  const unknown = handleTrackHeaderMenuKey(opened, 'Tab');
  assert.equal(unknown.handled, false);
  assert.equal(unknown.state, opened);

  const closedArrow = handleTrackHeaderMenuKey(esc.state, 'ArrowDown');
  assert.equal(closedArrow.handled, false);
  assert.equal(closedArrow.state, esc.state);
});

test('moveTrackHeaderMenuActive validates direction and menu open state', () => {
  const opened = openTrackHeaderMenu({ tracks: tracksFor('video'), trackId: 't2' });
  const next = moveTrackHeaderMenuActive(opened, 'down');
  assert.equal(next.items[next.activeIndex].id, 'duplicate');
  const prev = moveTrackHeaderMenuActive(next, 'up');
  assert.equal(prev.items[prev.activeIndex].id, 'rename');
  const end = moveTrackHeaderMenuActive(opened, 'end');
  assert.equal(end.items[end.activeIndex].id, 'heightLarge');
  const home = moveTrackHeaderMenuActive(end, 'home');
  assert.equal(home.items[home.activeIndex].id, 'rename');
  const same = moveTrackHeaderMenuActive(home, 'home');
  assert.equal(same, home);

  assert.throws(
    () => moveTrackHeaderMenuActive(opened, 'left'),
    (error) => error instanceof TrackHeaderMenuError && error.code === 'INVALID_DIRECTION',
  );
  assert.throws(
    () => moveTrackHeaderMenuActive(closeTrackHeaderMenu(opened), 'down'),
    (error) => error instanceof TrackHeaderMenuError && error.code === 'MENU_CLOSED',
  );
});

test('action requests cover delete confirmation, moves, toggles, and height presets', () => {
  const opened = openTrackHeaderMenu({ tracks: tracksFor('audio'), trackId: 't2' });
  const deleted = executeTrackHeaderMenuAction(opened, 'delete');
  assert.equal(deleted.action.type, 'track.deleteRequest');
  assert.equal(deleted.action.itemId, 'delete');
  assert.deepEqual({ ...deleted.action.payload }, { requiresConfirmation: true });
  assert.equal(deleted.state.open, false);
  assert.equal(deleted.state.actionSeq, 1);

  const moved = selectTrackHeaderMenuItem(opened, 'moveDown');
  assert.equal(moved.action.type, 'track.moveDown');
  assert.deepEqual({ ...moved.action.payload }, { direction: 'down', fromIndex: 1, toIndex: 2 });

  const muted = executeTrackHeaderMenuAction(opened, 'toggleMute');
  assert.equal(muted.action.type, 'track.toggleMute');
  assert.deepEqual({ ...muted.action.payload }, { flag: 'muted', from: false, to: true });

  const soloed = executeTrackHeaderMenuAction(opened, 'toggleSolo');
  assert.equal(soloed.action.type, 'track.toggleSolo');
  assert.deepEqual({ ...soloed.action.payload }, { flag: 'solo', from: false, to: true });

  const locked = executeTrackHeaderMenuAction(opened, 'toggleLock');
  assert.equal(locked.action.type, 'track.toggleLock');
  assert.deepEqual({ ...locked.action.payload }, { flag: 'locked', from: false, to: true });

  const resized = executeTrackHeaderMenuAction(opened, 'heightLarge');
  assert.equal(resized.action.type, 'track.setHeight');
  assert.deepEqual({ ...resized.action.payload }, {
    stage: 'large',
    height: trackHeightCollapseUi.DEFAULT_STAGE_HEIGHTS.large,
  });

  const duplicate = executeTrackHeaderMenuAction(opened, 'duplicate');
  assert.equal(duplicate.action.type, 'track.duplicate');
  assert.deepEqual({ ...duplicate.action.payload }, { position: 'below' });
});

test('disabled and unknown items are rejected without mutating state', () => {
  const opened = openTrackHeaderMenu({ tracks: tracksFor('video'), trackId: 't1' });
  assert.throws(
    () => executeTrackHeaderMenuAction(opened, 'moveUp'),
    (error) => error instanceof TrackHeaderMenuError &&
      error.code === 'ITEM_DISABLED' &&
      error.detail.itemId === 'moveUp' &&
      error.detail.reason === 'first-track',
  );
  assert.throws(
    () => executeTrackHeaderMenuAction(opened, 'nope'),
    (error) => error instanceof TrackHeaderMenuError && error.code === 'UNKNOWN_ITEM',
  );
  assert.throws(
    () => executeTrackHeaderMenuAction(closeTrackHeaderMenu(opened), 'rename'),
    (error) => error instanceof TrackHeaderMenuError && error.code === 'MENU_CLOSED',
  );
  assert.equal(opened.open, true);
});

test('activateActive and selectTrackHeaderMenuItem aliases work', () => {
  const opened = openTrackHeaderMenu({ tracks: tracksFor('video'), trackId: 't2' });
  const result = activateTrackHeaderMenuActive(moveTrackHeaderMenuActive(opened, 'down'));
  assert.equal(result.action.itemId, 'duplicate');
  const direct = selectTrackHeaderMenuItem(opened, 'rename');
  assert.equal(direct.action.itemId, 'rename');
});

test('buildTrackHeaderMenuAction can be called directly for AI/tooling', () => {
  const model = getTrackHeaderMenuModel({ tracks: tracksFor('video'), trackId: 't2' });
  const action = buildTrackHeaderMenuAction(findItem(model.items, 'heightNormal'), {
    trackId: 't2',
    trackKind: 'video',
    trackIndex: 1,
    trackCount: 3,
    seq: 7,
  });
  assert.equal(action.type, 'track.setHeight');
  assert.equal(action.seq, 7);
  assert.deepEqual({ ...action.payload }, { stage: 'normal', height: 72 });
  assert.equal(action.source, 'track-header-context-menu');
  assert.throws(
    () => buildTrackHeaderMenuAction({ id: 'unknown' }),
    (error) => error instanceof TrackHeaderMenuError && error.code === 'INVALID_ACTION',
  );
});

test('query model and open state expose the same enabled/disabled decision', () => {
  const input = { tracks: tracksFor('audio', { locked: true }), trackId: 't2' };
  const model = queryTrackHeaderMenu(input);
  const opened = openTrackHeaderMenu(input);
  assert.deepEqual(itemIds(model.items), itemIds(opened.items));
  assert.deepEqual(
    model.items.map((item) => [item.id, item.enabled, item.reason]),
    opened.items.map((item) => [item.id, item.enabled, item.reason]),
  );
  assert.deepEqual([...model.enabledIds], opened.items.filter((i) => i.enabled).map((i) => i.id));
  assert.deepEqual([...model.disabledIds], opened.items.filter((i) => !i.enabled).map((i) => i.id));
  assert.equal(model.defaultActiveId, opened.items[opened.activeIndex].id);
});

test('track kind alias type, bare track input, and index/trackCount fallback are supported', () => {
  const alias = getTrackHeaderMenuModel({ track: { id: 'x', type: 'subtitle', clips: [] } });
  assert.equal(alias.trackKind, 'subtitle');
  assert.equal(alias.trackIndex, 0);
  assert.equal(alias.trackCount, 1);
  assert.equal(findItem(alias.items, 'duplicate').enabled, false);
  assert.equal(findItem(alias.items, 'delete').enabled, false);

  const bare = getTrackHeaderMenuModel({ id: 'mid', kind: 'video', index: 1, trackCount: 3 });
  assert.equal(bare.trackIndex, 1);
  assert.equal(bare.trackCount, 3);
  assert.equal(findItem(bare.items, 'moveUp').enabled, true);
  assert.equal(findItem(bare.items, 'moveDown').enabled, true);
  assert.equal(findItem(bare.items, 'delete').enabled, true);
});

test('invalid input, kind, position, track lookup, and state are rejected', () => {
  assert.throws(
    () => getTrackHeaderMenuModel({ track: { id: 'x', kind: 'image' } }),
    (error) => error instanceof TrackHeaderMenuError && error.code === 'INVALID_TRACK_KIND',
  );
  assert.throws(
    () => getTrackHeaderMenuModel({ tracks: tracksFor('video'), trackId: 'missing' }),
    (error) => error instanceof TrackHeaderMenuError && error.code === 'TRACK_NOT_FOUND',
  );
  assert.throws(
    () => openTrackHeaderMenu({ tracks: tracksFor('video'), trackId: 't2', x: Number.NaN }),
    (error) => error instanceof TrackHeaderMenuError && error.code === 'INVALID_POSITION',
  );
  assert.throws(
    () => openTrackHeaderMenu({ tracks: 'nope' }),
    (error) => error instanceof TrackHeaderMenuError && error.code === 'INVALID_INPUT',
  );
  assert.throws(
    () => closeTrackHeaderMenu({ version: 99 }),
    (error) => error instanceof TrackHeaderMenuError && error.code === 'UNSUPPORTED_VERSION',
  );
});

test('view builder exposes icon-centric groups and status text', () => {
  const opened = openTrackHeaderMenu({ tracks: tracksFor('audio'), trackId: 't2', x: 10, y: 20 });
  const view = buildTrackHeaderMenuView(opened);
  assert.equal(view.kind, TRACK_HEADER_MENU_VIEW_KIND);
  assert.equal(view.iconOnly, true);
  assert.equal(view.open, true);
  assert.equal(view.x, 10);
  assert.equal(view.y, 20);
  assert.equal(view.activeItemId, 'rename');
  assert.deepEqual(view.groups.map((group) => group.id), ['edit', 'order', 'flags', 'height']);
  assert.ok(view.groups.every((group) => group.icon && group.items.length > 0));
  assert.equal(view.trackLabel, 'audio-t2');
  assert.equal(formatTrackHeaderMenuStatus(opened), '메뉴 열림 · 오디오 · 이름 바꾸기');
  const closed = closeTrackHeaderMenu(opened);
  assert.equal(formatTrackHeaderMenuStatus(closed), '메뉴 닫힘 · 오디오');
  const empty = openTrackHeaderMenu({ tracks: [] });
  assert.equal(formatTrackHeaderMenuStatus(empty), '메뉴 열림 · 트랙 없음 · 선택 가능한 항목 없음');
});

test('serialize/deserialize round-trips open, closed, and lastAction states', () => {
  const opened = openTrackHeaderMenu({ tracks: tracksFor('video'), trackId: 't2', x: 5, y: 9 });
  const restoredOpen = deserializeTrackHeaderMenuState(serializeTrackHeaderMenuState(opened));
  assert.deepEqual(restoredOpen, opened);

  const executed = executeTrackHeaderMenuAction(opened, 'duplicate');
  const restoredClosed = deserializeTrackHeaderMenuState(serializeTrackHeaderMenuState(executed.state));
  assert.deepEqual(restoredClosed, executed.state);
  assert.equal(restoredClosed.lastAction.type, 'track.duplicate');
  assert.equal(restoredClosed.actionSeq, 1);

  assert.throws(
    () => deserializeTrackHeaderMenuState('{bad json'),
    (error) => error instanceof TrackHeaderMenuError && error.code === 'INVALID_SERIALIZATION',
  );
  assert.throws(
    () => deserializeTrackHeaderMenuState(123),
    (error) => error instanceof TrackHeaderMenuError && error.code === 'INVALID_SERIALIZATION',
  );
});

test('AI/MCP intent boundary exposes build/query/open/key/execute/view/serialize', () => {
  assert.equal(TRACK_HEADER_MENU_API.operationId, TRACK_HEADER_MENU_OPERATION_ID);
  assert.equal(TRACK_HEADER_MENU_API.intents.build.output, 'model');
  const input = { tracks: tracksFor('video'), trackId: 't2', x: 1, y: 2 };

  const built = runTrackHeaderMenuIntent('build', input);
  assert.equal(built.defaultActiveId, 'rename');
  assert.deepEqual(runTrackHeaderMenuIntent('query', input), built);

  const opened = runTrackHeaderMenuIntent('open', input);
  assert.equal(opened.open, true);
  const moved = runTrackHeaderMenuIntent('move', { state: opened, direction: 'down' });
  assert.equal(moved.items[moved.activeIndex].id, 'duplicate');
  const keyed = runTrackHeaderMenuIntent('key', { state: opened, key: 'ArrowDown' });
  assert.equal(keyed.state.items[keyed.state.activeIndex].id, 'duplicate');
  const executed = runTrackHeaderMenuIntent('execute', { state: keyed.state });
  assert.equal(executed.action.itemId, 'duplicate');
  const viewed = runTrackHeaderMenuIntent('view', { state: opened });
  assert.equal(viewed.iconOnly, true);
  const json = runTrackHeaderMenuIntent('serialize', { state: opened });
  assert.deepEqual(runTrackHeaderMenuIntent('deserialize', { text: json }), opened);
  assert.equal(runTrackHeaderMenuIntent('close', { state: opened }).open, false);

  assert.throws(
    () => runTrackHeaderMenuIntent('unknown', {}),
    (error) => error instanceof TrackHeaderMenuError && error.code === 'UNKNOWN_INTENT',
  );
});

test('item ids list is complete and unique', () => {
  assert.equal(new Set(TRACK_HEADER_MENU_ITEM_IDS).size, TRACK_HEADER_MENU_ITEM_IDS.length);
  assert.deepEqual([...TRACK_HEADER_MENU_ITEM_IDS], [
    'rename', 'duplicate', 'delete', 'moveUp', 'moveDown',
    'toggleLock', 'toggleMute', 'toggleSolo',
    'heightCollapsed', 'heightSmall', 'heightNormal', 'heightLarge',
  ]);
});
