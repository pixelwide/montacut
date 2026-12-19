import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ATTRIBUTE_CATEGORIES,
  BUNDLE_VERSION,
  PasteAttributesError,
  applyPasteBatch,
  applyPasteToClip,
  createAttributeBundle,
  createBundleFromClip,
  createPastePlan,
  createSnapshot,
  deserializeBundle,
  deserializePlan,
  restoreSnapshot,
  serializeBundle,
  serializePlan,
  setCategoryIncluded,
} from '../src/modules/paste-attributes-ui.mjs';

const assertCode = (fn, code) => {
  assert.throws(fn, (err) => err instanceof PasteAttributesError && err.code === code);
};

const makeSourceClip = () => ({
  id: 'clip-a',
  attributes: {
    transform: {
      x: 10,
      y: 20,
      scale: 1.5,
      keyframes: [{ t: 0, x: 0 }, { t: 1, x: 10 }],
    },
    crop: { x: 0, y: 0, w: 100, h: 100 },
    color: { exposure: 0.2, contrast: 1.1 },
    effects: [{ id: 'blur', amount: 2 }, { id: 'glow', amount: 1 }],
    audio: { gain: 0.8 },
    speed: 1.5,
    unknownAttr: { keep: 'ignored' },
  },
});

const makeBundle = (included = { speed: false }) =>
  createBundleFromClip(makeSourceClip(), { included, copiedAt: '2025-01-02T03:04:05.000Z' });

const makeTargetClip = (id, overrides = {}) => ({
  id,
  attributes: {
    transform: { x: 1, y: 2, scale: 1, keyframes: [{ t: 0, x: 99 }] },
    crop: { x: 5, y: 5, w: 50, h: 50 },
    color: { exposure: 0 },
    effects: [{ id: 'blur', amount: 9 }],
    audio: { gain: 0.5 },
    speed: 1,
    ...overrides,
  },
});

test('ATTRIBUTE_CATEGORIES: 6개 범주 id·표시 이름 제공', () => {
  assert.deepEqual(
    ATTRIBUTE_CATEGORIES.map((c) => c.id),
    ['transform', 'crop', 'color', 'effects', 'audio', 'speed'],
  );
  assert.ok(ATTRIBUTE_CATEGORIES.every((c) => typeof c.label === 'string' && c.label.length > 0));
});

test('createAttributeBundle: 필드·라벨·기본 포함 여부·복사 시각 정규화', () => {
  const bundle = createAttributeBundle({
    sourceClipId: 'clip-a',
    copiedAt: '2025-01-02T03:04:05.000Z',
    categories: [
      { id: 'transform', value: { x: 1 } },
      { id: 'speed', value: 2, included: false },
    ],
  });
  assert.equal(bundle.version, BUNDLE_VERSION);
  assert.equal(bundle.sourceClipId, 'clip-a');
  assert.equal(bundle.copiedAt, '2025-01-02T03:04:05.000Z');
  assert.deepEqual(bundle.categories, [
    { id: 'transform', label: '변형', value: { x: 1 }, included: true },
    { id: 'speed', label: '속도', value: 2, included: false },
  ]);
});

test('createAttributeBundle: 원본 없음·중복 범주·알 수 없는 범주 거부', () => {
  assertCode(() => createAttributeBundle({ categories: [] }), 'MISSING_SOURCE');
  assertCode(() => createAttributeBundle({ sourceClipId: '  ', categories: [] }), 'MISSING_SOURCE');
  assertCode(
    () =>
      createAttributeBundle({
        sourceClipId: 'clip-a',
        categories: [
          { id: 'speed', value: 1 },
          { id: 'speed', value: 2 },
        ],
      }),
    'DUPLICATE_CATEGORY',
  );
  assertCode(
    () =>
      createAttributeBundle({
        sourceClipId: 'clip-a',
        categories: [{ id: 'nope', value: 1 }],
      }),
    'UNKNOWN_CATEGORY',
  );
  assertCode(
    () =>
      createAttributeBundle({
        sourceClipId: 'clip-a',
        categories: [{ id: 'speed', value: 1, included: 'yes' }],
      }),
    'INVALID_CATEGORY',
  );
});

test('createAttributeBundle: 입력 값과 분리된 깊은 복사본 유지', () => {
  const value = { x: 1, nested: { y: 2 } };
  const bundle = createAttributeBundle({
    sourceClipId: 'clip-a',
    categories: [{ id: 'transform', value }],
  });
  value.nested.y = 99;
  assert.equal(bundle.categories[0].value.nested.y, 2);
  bundle.categories[0].value.nested.y = 7;
  assert.equal(value.nested.y, 99);
});

test('createBundleFromClip: 알려진 범주만 추출하고 included 지정 반영', () => {
  const bundle = createBundleFromClip(makeSourceClip(), {
    included: { speed: false, crop: true },
    copiedAt: '2025-01-02T03:04:05.000Z',
  });
  assert.deepEqual(
    bundle.categories.map((c) => c.id),
    ['transform', 'crop', 'color', 'effects', 'audio', 'speed'],
  );
  assert.equal(bundle.categories.find((c) => c.id === 'speed').included, false);
  assert.equal(bundle.categories.find((c) => c.id === 'crop').included, true);
  assert.equal(bundle.categories.find((c) => c.id === 'transform').included, true);

  const onlyTransform = createBundleFromClip(makeSourceClip(), { included: ['transform'] });
  assert.deepEqual(
    onlyTransform.categories.filter((c) => c.included).map((c) => c.id),
    ['transform'],
  );

  assertCode(() => createBundleFromClip(makeSourceClip(), { included: ['transform', 'transform'] }), 'DUPLICATE_CATEGORY');
  assertCode(() => createBundleFromClip(makeSourceClip(), { included: ['nope'] }), 'UNKNOWN_CATEGORY');
  assertCode(() => createBundleFromClip({ id: 'x', attributes: {} }, { included: 'transform' }), 'INVALID_SELECTION');
});

test('setCategoryIncluded: 불변 토글과 오류 처리', () => {
  const bundle = makeBundle();
  const next = setCategoryIncluded(bundle, 'speed', true);
  assert.equal(next.categories.find((c) => c.id === 'speed').included, true);
  assert.equal(bundle.categories.find((c) => c.id === 'speed').included, false);
  assertCode(() => setCategoryIncluded(bundle, 'nope', true), 'UNKNOWN_CATEGORY');
  assertCode(() => setCategoryIncluded(bundle, 'speed', 'yes'), 'INVALID_ARGUMENT');

  const partial = createAttributeBundle({
    sourceClipId: 'clip-a',
    categories: [{ id: 'speed', value: 1 }],
  });
  assertCode(() => setCategoryIncluded(partial, 'crop', true), 'CATEGORY_NOT_IN_BUNDLE');
});

test('createPastePlan: 기본 선택은 묶음 포함 여부, 선택 배열/객체로 덮어쓰기', () => {
  const bundle = makeBundle();
  const targets = [{ id: 'clip-b' }, { id: 'clip-c' }];
  const defaultPlan = createPastePlan({ bundle, targets });
  assert.deepEqual(defaultPlan.selectedCategoryIds, ['transform', 'crop', 'color', 'effects', 'audio']);
  assert.equal(defaultPlan.targets.length, 2);
  assert.equal(defaultPlan.targets[0].applicable, true);

  const arrayPlan = createPastePlan({ bundle, targets, selection: ['speed', 'transform'] });
  assert.deepEqual(arrayPlan.selectedCategoryIds, ['transform', 'speed']);
  const transformCat = arrayPlan.targets[0].categories.find((c) => c.categoryId === 'transform');
  const cropCat = arrayPlan.targets[0].categories.find((c) => c.categoryId === 'crop');
  assert.equal(transformCat.selected, true);
  assert.equal(transformCat.applicable, true);
  assert.equal(cropCat.selected, false);
  assert.equal(cropCat.applicable, false);

  const objectPlan = createPastePlan({
    bundle,
    targets,
    selection: { speed: true, audio: false },
  });
  assert.ok(objectPlan.selectedCategoryIds.includes('speed'));
  assert.ok(!objectPlan.selectedCategoryIds.includes('audio'));
  assert.ok(objectPlan.selectedCategoryIds.includes('transform'));
});

test('createPastePlan: 빈 선택은 오류 없이 적용 불가 계획 생성', () => {
  const plan = createPastePlan({ bundle: makeBundle(), targets: [{ id: 'clip-b' }], selection: [] });
  assert.deepEqual(plan.selectedCategoryIds, []);
  assert.equal(plan.targets[0].applicable, false);
  assert.ok(plan.targets[0].reasons.some((r) => r.code === 'empty-selection'));
});

test('createPastePlan: 중복 대상·중복 선택 범주·알 수 없는 선택 거부', () => {
  const bundle = makeBundle();
  assertCode(
    () => createPastePlan({ bundle, targets: [{ id: 'clip-b' }, { id: 'clip-b' }] }),
    'DUPLICATE_TARGET',
  );
  assertCode(
    () => createPastePlan({ bundle, targets: [{ id: 'clip-b' }], selection: ['transform', 'transform'] }),
    'DUPLICATE_CATEGORY',
  );
  assertCode(
    () => createPastePlan({ bundle, targets: [{ id: 'clip-b' }], selection: ['nope'] }),
    'UNKNOWN_CATEGORY',
  );
  const partialBundle = createAttributeBundle({
    sourceClipId: 'clip-a',
    categories: [{ id: 'speed', value: 1 }],
  });
  assertCode(
    () => createPastePlan({ bundle: partialBundle, targets: [{ id: 'clip-b' }], selection: ['crop'] }),
    'CATEGORY_NOT_IN_BUNDLE',
  );
});

test('createPastePlan: 자기 자신·잠긴 클립 제외와 사유', () => {
  const bundle = makeBundle();
  const plan = createPastePlan({
    bundle,
    targets: [{ id: 'clip-a' }, { id: 'clip-b', locked: true }, { id: 'clip-c' }],
  });
  const self = plan.targets.find((t) => t.targetId === 'clip-a');
  assert.equal(self.applicable, false);
  assert.equal(self.reasons[0].code, 'self-target');
  assert.ok(self.categories.filter((c) => c.selected).every((c) => c.reason.code === 'self-target'));

  const locked = plan.targets.find((t) => t.targetId === 'clip-b');
  assert.equal(locked.applicable, false);
  assert.equal(locked.reasons[0].code, 'locked-clip');
  assert.ok(locked.categories.filter((c) => c.selected).every((c) => c.reason.code === 'locked-clip'));

  assert.equal(plan.targets.find((t) => t.targetId === 'clip-c').applicable, true);
});

test('createPastePlan: 지원하지 않는 범주 제외', () => {
  const plan = createPastePlan({
    bundle: makeBundle(),
    targets: [{ id: 'clip-b', supportedCategories: ['transform', 'speed'] }],
    selection: ['transform', 'crop', 'speed'],
  });
  const target = plan.targets[0];
  assert.equal(target.applicable, true);
  const crop = target.categories.find((c) => c.categoryId === 'crop');
  assert.equal(crop.applicable, false);
  assert.equal(crop.reason.code, 'unsupported-category');
  assert.ok(target.reasons.some((r) => r.code === 'unsupported-category' && r.categoryId === 'crop'));
  assert.equal(target.categories.find((c) => c.categoryId === 'transform').applicable, true);
});

test('createPastePlan: 호환 불가 효과 필터링 및 전부 불가 시 제외', () => {
  const bundle = makeBundle();
  const plan = createPastePlan({
    bundle,
    targets: [
      { id: 'clip-b', unsupportedEffects: ['glow'] },
      { id: 'clip-c', supportedEffects: ['glow'] },
      { id: 'clip-d', supportedEffects: ['none'] },
    ],
    selection: ['effects'],
  });

  const b = plan.targets.find((t) => t.targetId === 'clip-b');
  assert.equal(b.applicable, true);
  const bEffects = b.categories.find((c) => c.categoryId === 'effects');
  assert.equal(bEffects.applicable, true);
  assert.deepEqual(bEffects.value, [{ id: 'blur', amount: 2 }]);
  assert.deepEqual(bEffects.excludedEffectIds, ['glow']);
  assert.equal(bEffects.note.code, 'incompatible-effects-excluded');

  const c = plan.targets.find((t) => t.targetId === 'clip-c');
  assert.deepEqual(c.categories.find((c2) => c2.categoryId === 'effects').value, [
    { id: 'glow', amount: 1 },
  ]);

  const d = plan.targets.find((t) => t.targetId === 'clip-d');
  assert.equal(d.applicable, false);
  const dEffects = d.categories.find((c2) => c2.categoryId === 'effects');
  assert.equal(dEffects.applicable, false);
  assert.equal(dEffects.reason.code, 'incompatible-effects');
  assert.deepEqual(dEffects.reason.excludedEffectIds, ['blur', 'glow']);
});

test('createPastePlan: 객체 형태 효과 목록도 필터링', () => {
  const bundle = createAttributeBundle({
    sourceClipId: 'clip-a',
    categories: [
      { id: 'effects', value: { items: [{ effectId: 'blur' }, { effectId: 'glow' }] } },
    ],
  });
  const plan = createPastePlan({
    bundle,
    targets: [{ id: 'clip-b', unsupportedEffects: ['glow'] }],
    selection: ['effects'],
  });
  const effects = plan.targets[0].categories.find((c) => c.categoryId === 'effects');
  assert.deepEqual(effects.value, { items: [{ effectId: 'blur' }] });
  assert.deepEqual(effects.excludedEffectIds, ['glow']);
});

test('applyPasteToClip: 선택 범주만 덮어쓰기, 불변 반환, 차이 요약', () => {
  const plan = createPastePlan({
    bundle: makeBundle(),
    targets: [{ id: 'clip-b' }],
    selection: ['transform', 'speed'],
  });
  const clip = makeTargetClip('clip-b');
  const result = applyPasteToClip({ clip, plan });

  assert.equal(result.changed, true);
  assert.notEqual(result.clip, clip);
  assert.equal(clip.attributes.transform.x, 1); // 입력 불변
  assert.equal(result.clip.attributes.transform.x, 10);
  assert.equal(result.clip.attributes.transform.y, 20);
  assert.equal(result.clip.attributes.speed, 1.5);
  assert.deepEqual(result.clip.attributes.crop, { x: 5, y: 5, w: 50, h: 50 });
  assert.deepEqual(result.clip.attributes.color, { exposure: 0 });
  assert.deepEqual(result.diff.changedCategories, ['transform', 'speed']);
  assert.equal(result.diff.changed, true);
  assert.deepEqual(result.diff.before.transform, { x: 1, y: 2, scale: 1, keyframes: [{ t: 0, x: 99 }] });
  assert.deepEqual(result.diff.after.speed, 1.5);
  assert.ok(!Object.prototype.hasOwnProperty.call(result.diff.before, 'crop'));
});

test('applyPasteToClip: 변경 없음이면 같은 객체 반환', () => {
  const plan = createPastePlan({
    bundle: makeBundle(),
    targets: [{ id: 'clip-b' }],
    selection: ['speed'],
  });
  const clip = makeTargetClip('clip-b', { speed: 1.5 });
  const result = applyPasteToClip({ clip, plan });
  assert.equal(result.clip, clip);
  assert.equal(result.changed, false);
  assert.deepEqual(result.diff, { changed: false, changedCategories: [], before: {}, after: {} });
});

test('applyPasteToClip: 키프레임 보존 기본값과 해제 옵션', () => {
  const plan = createPastePlan({
    bundle: makeBundle(),
    targets: [{ id: 'clip-b' }],
    selection: ['transform'],
  });
  const clip = makeTargetClip('clip-b');

  const preserved = applyPasteToClip({ clip, plan });
  assert.equal(preserved.clip.attributes.transform.x, 10);
  assert.deepEqual(preserved.clip.attributes.transform.keyframes, [{ t: 0, x: 99 }]);

  const replaced = applyPasteToClip({ clip, plan, options: { preserveKeyframes: false } });
  assert.deepEqual(replaced.clip.attributes.transform.keyframes, [{ t: 0, x: 0 }, { t: 1, x: 10 }]);

  const noTargetKf = makeTargetClip('clip-b', { transform: { x: 1, y: 2, scale: 1 } });
  const keptDefault = applyPasteToClip({ clip: noTargetKf, plan });
  assert.deepEqual(keptDefault.clip.attributes.transform.keyframes, [{ t: 0, x: 0 }, { t: 1, x: 10 }]);
});

test('applyPasteToClip: 건너뛴 대상·빈 선택은 같은 객체, 잘못된 대상은 오류', () => {
  const bundle = makeBundle();
  const emptyPlan = createPastePlan({ bundle, targets: [{ id: 'clip-b' }], selection: [] });
  const clip = makeTargetClip('clip-b');
  assert.equal(applyPasteToClip({ clip, plan: emptyPlan }).clip, clip);

  const lockedPlan = createPastePlan({ bundle, targets: [{ id: 'clip-b', locked: true }] });
  assert.equal(applyPasteToClip({ clip, plan: lockedPlan }).clip, clip);

  const plan = createPastePlan({ bundle, targets: [{ id: 'clip-b' }], selection: ['speed'] });
  assertCode(() => applyPasteToClip({ clip, plan, targetId: 'clip-x' }), 'TARGET_NOT_IN_PLAN');
  assertCode(() => applyPasteToClip({ clip: { id: 'clip-b' }, plan }), 'INVALID_CLIP');
});

test('applyPasteToClip: 적용 결과가 계획 값과 분리됨', () => {
  const plan = createPastePlan({
    bundle: makeBundle(),
    targets: [{ id: 'clip-b' }],
    selection: ['crop'],
  });
  const clip = makeTargetClip('clip-b');
  const result = applyPasteToClip({ clip, plan });
  result.clip.attributes.crop.w = 777;
  const planned = plan.targets[0].categories.find((c) => c.categoryId === 'crop');
  assert.equal(planned.value.w, 100);
});

test('applyPasteBatch: 다중 대상 적용·변경 없음·건너뜀·비대상 유지', () => {
  const bundle = makeBundle();
  const plan = createPastePlan({
    bundle,
    targets: [
      { id: 'clip-b' },
      { id: 'clip-c' },
      { id: 'clip-d', locked: true },
      { id: 'clip-a' },
    ],
    selection: ['speed'],
  });
  const clips = [
    makeTargetClip('clip-b', { speed: 1 }),
    makeTargetClip('clip-c', { speed: 1.5 }),
    makeTargetClip('clip-d', { speed: 1 }),
    makeTargetClip('clip-a', { speed: 1 }),
    makeTargetClip('clip-other', { speed: 1 }),
  ];
  const untouched = clips[4];
  const result = applyPasteBatch({ clips, plan });

  assert.equal(result.failures.length, 0);
  const byId = Object.fromEntries(result.results.map((r) => [r.targetId, r]));
  assert.equal(byId['clip-b'].status, 'applied');
  assert.equal(byId['clip-b'].changed, true);
  assert.equal(byId['clip-c'].status, 'unchanged');
  assert.equal(byId['clip-d'].status, 'skipped');
  assert.equal(byId['clip-d'].reasons[0].code, 'locked-clip');
  assert.equal(byId['clip-a'].status, 'skipped');
  assert.equal(byId['clip-a'].reasons[0].code, 'self-target');

  assert.equal(result.clips.find((c) => c.id === 'clip-b').attributes.speed, 1.5);
  assert.equal(result.clips.find((c) => c.id === 'clip-c'), clips[1]);
  assert.equal(result.clips.find((c) => c.id === 'clip-other'), untouched);
});

test('applyPasteBatch: 부분 실패 시 성공분 유지·실패 목록 반환', () => {
  const bundle = makeBundle();
  const plan = createPastePlan({
    bundle,
    targets: [{ id: 'clip-b' }, { id: 'missing' }, { id: 'bad' }],
    selection: ['speed'],
  });
  const clips = [
    makeTargetClip('clip-b', { speed: 1 }),
    { id: 'bad', attributes: null },
    makeTargetClip('clip-other', { speed: 1 }),
  ];
  const result = applyPasteBatch({ clips, plan });

  assert.equal(result.failures.length, 2);
  assert.deepEqual(result.failures.map((f) => f.targetId), ['missing', 'bad']);
  assert.equal(result.failures[0].error.code, 'CLIP_NOT_FOUND');
  assert.equal(result.failures[1].error.code, 'INVALID_CLIP');
  assert.equal(result.results.find((r) => r.targetId === 'clip-b').status, 'applied');
  assert.equal(result.clips.find((c) => c.id === 'clip-b').attributes.speed, 1.5);
  assert.equal(result.clips.find((c) => c.id === 'clip-other'), clips[2]);
});

test('applyPasteBatch: 스냅샷 생성과 전체 취소(복원) 독립성', () => {
  const plan = createPastePlan({
    bundle: makeBundle(),
    targets: [{ id: 'clip-b' }],
    selection: ['speed', 'crop'],
  });
  const clips = [makeTargetClip('clip-b')];
  const result = applyPasteBatch({ clips, plan });

  assert.equal(result.snapshot.clips[0].attributes.speed, 1);
  result.clips[0].attributes.speed = 999;
  result.clips[0].attributes.crop.w = 1;
  assert.equal(result.snapshot.clips[0].attributes.speed, 1);
  assert.equal(result.snapshot.clips[0].attributes.crop.w, 50);

  const restored = restoreSnapshot(result.snapshot);
  assert.deepEqual(restored, clips);
  assert.notEqual(restored, result.snapshot.clips);
  restored[0].attributes.crop.w = 123;
  assert.equal(result.snapshot.clips[0].attributes.crop.w, 50);
  assert.equal(clips[0].attributes.crop.w, 50);

  const directSnapshot = createSnapshot(clips);
  assert.deepEqual(directSnapshot.clips, clips);
  assertCode(() => restoreSnapshot({}), 'INVALID_SNAPSHOT');
});

test('직렬화/역직렬화: 속성 묶음 왕복과 포함 여부 보존', () => {
  const bundle = makeBundle();
  const json = serializeBundle(bundle);
  assert.equal(typeof json, 'string');
  const restored = deserializeBundle(json);
  assert.deepEqual(restored, bundle);
  assert.equal(restored.categories.find((c) => c.id === 'speed').included, false);

  restored.categories[0].value.x = 999;
  assert.equal(bundle.categories[0].value.x, 10);
});

test('직렬화/역직렬화: 오류 처리와 계획 왕복', () => {
  assertCode(() => deserializeBundle('{bad'), 'SERIALIZATION_ERROR');
  assertCode(() => deserializeBundle(123), 'INVALID_BUNDLE');

  const duplicateJson = JSON.stringify({
    version: BUNDLE_VERSION,
    sourceClipId: 'clip-a',
    copiedAt: '2025-01-02T03:04:05.000Z',
    categories: [
      { id: 'speed', value: 1, included: true },
      { id: 'speed', value: 2, included: true },
    ],
  });
  assertCode(() => deserializeBundle(duplicateJson), 'DUPLICATE_CATEGORY');

  const wrongVersion = JSON.stringify({ ...makeBundle(), version: 99 });
  assertCode(() => deserializeBundle(wrongVersion), 'UNSUPPORTED_BUNDLE_VERSION');

  const noVersion = JSON.stringify({ sourceClipId: 'clip-a', categories: [] });
  assertCode(() => deserializeBundle(noVersion), 'INVALID_BUNDLE');

  const plan = createPastePlan({
    bundle: makeBundle(),
    targets: [{ id: 'clip-b', unsupportedEffects: ['glow'] }],
    selection: ['transform', 'effects'],
  });
  const planJson = serializePlan(plan);
  assert.deepEqual(deserializePlan(planJson), plan);
  assertCode(() => deserializePlan('{bad'), 'SERIALIZATION_ERROR');
  assertCode(() => deserializePlan('{"targets":1}'), 'INVALID_PLAN');
  assertCode(() => deserializePlan('{"foo":1}'), 'INVALID_PLAN');
});
