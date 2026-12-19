import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RULE_VERSION, SmartCollectionError, normalizeTag, normalizeCondition, normalizeRule,
  normalizeAsset, matchesCondition, evaluateAsset, normalizePool, evaluateRule,
  normalizeCollection, evaluateCollections, serializeRule, deserializeRule, runCollectionRecipe,
} from '../src/modules/monta-media-pool-smart-collection-ui-prep.mjs';
const throwsCode = (fn, code) => assert.throws(fn, (err) => err instanceof SmartCollectionError && err.code === code);
const ids = (items) => items.map((a) => a.id);
const rule = (...conditions) => ({ conditions });
const assets = [
  { id: 'v1', type: 'video', duration: 30, width: 1920, height: 1080, used: true, tags: ['Action', 'Hero'] },
  { id: 'v2', type: 'video', duration: 5, width: 1280, height: 720, used: false, tags: ['b-roll'] },
  { id: 'a1', type: 'audio', duration: 120, used: false, tags: ['music'] },
  { id: 'i1', type: 'image', width: 3840, height: 2160, used: true },
];
test('normalizeTag/condition: normalization and validation', () => {
  assert.equal(normalizeTag('  Sci   Fi '), 'sci fi');
  throwsCode(() => normalizeTag('   '), 'EMPTY_TAG');
  throwsCode(() => normalizeTag(1), 'INVALID_TAG');
  assert.deepEqual(normalizeCondition({ field: 'tag', value: ' Action ' }), { field: 'tag', value: 'action' });
  assert.deepEqual(normalizeCondition({ field: 'duration', min: 0, max: 10 }), { field: 'duration', min: 0, max: 10 });
  assert.deepEqual(normalizeCondition({ field: 'used', value: false }), { field: 'used', value: false });
  throwsCode(() => normalizeCondition({ field: 'nope', value: 1 }), 'INVALID_CONDITION');
  throwsCode(() => normalizeCondition({ field: 'type', value: 'pdf' }), 'INVALID_CONDITION');
  throwsCode(() => normalizeCondition({ field: 'used', value: 'yes' }), 'INVALID_CONDITION');
  throwsCode(() => normalizeCondition({ field: 'duration' }), 'INVALID_CONDITION');
  throwsCode(() => normalizeCondition({ field: 'width', min: -1 }), 'INVALID_CONDITION');
  throwsCode(() => normalizeCondition({ field: 'height', min: 10, max: 5 }), 'INVALID_CONDITION');
  throwsCode(() => normalizeCondition({ field: 'width', min: 1, extra: 2 }), 'INVALID_CONDITION');
  throwsCode(() => normalizeCondition({ field: 'type', value: 'video', min: 1 }), 'INVALID_CONDITION');
  throwsCode(() => normalizeCondition('video'), 'INVALID_CONDITION');
});
test('normalizeRule: defaults, canonical version, reject empty and bad rules', () => {
  assert.deepEqual(normalizeRule(rule({ field: 'type', value: 'video' })), { version: RULE_VERSION, match: 'and', conditions: [{ field: 'type', value: 'video' }] });
  assert.equal(normalizeRule({ match: 'or', conditions: [{ field: 'used', value: false }] }).match, 'or');
  throwsCode(() => normalizeRule(rule()), 'EMPTY_RULE');
  throwsCode(() => normalizeRule({}), 'INVALID_RULE');
  throwsCode(() => normalizeRule({ match: 'xor', conditions: [{ field: 'type', value: 'video' }] }), 'INVALID_RULE');
  throwsCode(() => normalizeRule({ version: 2, conditions: [{ field: 'type', value: 'video' }] }), 'UNSUPPORTED_VERSION');
  throwsCode(() => normalizeRule({ ...rule({ field: 'type', value: 'video' }), name: 'x' }), 'INVALID_RULE');
  throwsCode(() => normalizeRule(null), 'INVALID_RULE');
});
test('normalizeAsset: missing metadata preserved, invalid values rejected', () => {
  assert.deepEqual(normalizeAsset({ id: ' a ', tags: ['B', 'a', 'b'] }), { id: 'a', tags: ['a', 'b'] });
  assert.deepEqual(normalizeAsset({ id: 'b' }), { id: 'b' });
  throwsCode(() => normalizeAsset({ id: '  ' }), 'INVALID_ASSET');
  throwsCode(() => normalizeAsset({ id: 'x', type: 'pdf' }), 'INVALID_ASSET');
  throwsCode(() => normalizeAsset({ id: 'x', used: 1 }), 'INVALID_ASSET');
  throwsCode(() => normalizeAsset({ id: 'x', duration: -1 }), 'INVALID_ASSET');
  throwsCode(() => normalizeAsset({ id: 'x', width: Infinity }), 'INVALID_ASSET');
  throwsCode(() => normalizeAsset({ id: 'x', tags: 'a' }), 'INVALID_ASSET');
  throwsCode(() => normalizeAsset([]), 'INVALID_ASSET');
});
test('matchesCondition/evaluateAsset: fields and AND/OR modes', () => {
  const v1 = assets[0];
  assert.equal(matchesCondition(v1, { field: 'type', value: 'video' }), true);
  assert.equal(matchesCondition(v1, { field: 'used', value: true }), true);
  assert.equal(matchesCondition(v1, { field: 'tag', value: 'ACTION' }), true);
  assert.equal(matchesCondition(v1, { field: 'duration', min: 10, max: 60 }), true);
  assert.equal(matchesCondition(v1, { field: 'width', min: 1921 }), false);
  assert.equal(evaluateAsset(v1, rule({ field: 'type', value: 'video' }, { field: 'used', value: true }, { field: 'tag', value: 'hero' })), true);
  assert.equal(evaluateAsset(v1, rule({ field: 'type', value: 'video' }, { field: 'used', value: false })), false);
  assert.equal(evaluateAsset(v1, { match: 'or', conditions: [{ field: 'type', value: 'audio' }, { field: 'used', value: true }] }), true);
});
test('missing metadata never satisfies a condition (false)', () => {
  const m = { id: 'm' };
  assert.equal(evaluateAsset(m, rule({ field: 'type', value: 'video' })), false);
  assert.equal(evaluateAsset(m, rule({ field: 'used', value: false })), false);
  assert.equal(evaluateAsset(m, rule({ field: 'tag', value: 'x' })), false);
  assert.equal(evaluateAsset(m, rule({ field: 'duration', max: 100 })), false);
  assert.equal(evaluateAsset(m, rule({ field: 'width', max: 100 })), false);
  assert.equal(evaluateAsset(m, { match: 'or', conditions: [{ field: 'duration', max: 100 }, { field: 'used', value: false }] }), false);
  assert.equal(evaluateAsset({ id: 'm', used: false }, { match: 'or', conditions: [{ field: 'duration', max: 100 }, { field: 'used', value: false }] }), true);
});
test('evaluateRule: pool filtering, ranges, unused, tags', () => {
  assert.deepEqual(ids(evaluateRule(assets, rule({ field: 'type', value: 'video' }))), ['v1', 'v2']);
  assert.deepEqual(ids(evaluateRule(assets, rule({ field: 'duration', max: 60 }))), ['v1', 'v2']);
  assert.deepEqual(ids(evaluateRule(assets, rule({ field: 'used', value: false }))), ['v2', 'a1']);
  assert.deepEqual(ids(evaluateRule(assets, rule({ field: 'tag', value: 'HERO' }))), ['v1']);
  assert.deepEqual(ids(evaluateRule(assets, rule({ field: 'width', min: 1920 }))), ['v1', 'i1']);
  assert.deepEqual(evaluateRule([], rule({ field: 'type', value: 'video' })), []);
  throwsCode(() => normalizePool([{ id: 'x' }, { id: 'x ' }]), 'DUPLICATE_ID');
  throwsCode(() => normalizePool('nope'), 'INVALID_POOL');
  throwsCode(() => evaluateRule(assets, rule()), 'EMPTY_RULE');
});
test('evaluateCollections: assets may belong to multiple collections', () => {
  const collections = [
    { id: 'videos', name: 'Videos', rule: rule({ field: 'type', value: 'video' }) },
    { id: 'used', rule: rule({ field: 'used', value: true }) },
    { id: 'small', rule: { match: 'or', conditions: [{ field: 'duration', max: 10 }, { field: 'tag', value: 'music' }] } },
  ];
  const result = evaluateCollections(assets, collections);
  assert.deepEqual(result, [{ id: 'videos', name: 'Videos', assetIds: ['v1', 'v2'] }, { id: 'used', name: 'used', assetIds: ['v1', 'i1'] }, { id: 'small', name: 'small', assetIds: ['v2', 'a1'] }]);
  assert.deepEqual(result[0].assetIds.filter((id) => result[1].assetIds.includes(id)), ['v1']);
  assert.deepEqual(evaluateCollections(assets, []), []);
  throwsCode(() => evaluateCollections(assets, [{ id: 'dup', rule: rule({ field: 'used', value: true }) }, { id: ' dup ', rule: rule({ field: 'used', value: false }) }]), 'DUPLICATE_COLLECTION');
  throwsCode(() => normalizeCollection({ id: '', rule: rule({ field: 'used', value: true }) }), 'INVALID_COLLECTION');
  throwsCode(() => normalizeCollection({ id: 'c', name: '  ', rule: rule({ field: 'used', value: true }) }), 'INVALID_COLLECTION');
  throwsCode(() => normalizeCollection({ id: 'c' }), 'INVALID_RULE');
  throwsCode(() => evaluateCollections(assets, 'nope'), 'INVALID_COLLECTION');
});
test('serializeRule/deserializeRule: canonical round-trip and bad input rejection', () => {
  const input = {
    match: 'or',
    conditions: [{ field: 'type', value: 'video' }, { field: 'duration', min: 1.5, max: 60 }, { field: 'tag', value: ' Action ' }],
  };
  const normalized = normalizeRule(input);
  const json = serializeRule(input);
  assert.deepEqual(deserializeRule(json), normalized);
  assert.equal(serializeRule(deserializeRule(json)), json);
  throwsCode(() => deserializeRule('{bad json'), 'INVALID_JSON');
  throwsCode(() => deserializeRule(42), 'INVALID_JSON');
  throwsCode(() => deserializeRule(JSON.stringify({ conditions: [] })), 'EMPTY_RULE');
  throwsCode(() => deserializeRule(JSON.stringify(rule({ field: 'type', value: 'pdf' }))), 'INVALID_CONDITION');
  throwsCode(() => serializeRule(rule({ field: 'width', min: 9, max: 1 })), 'INVALID_CONDITION');
});
test('runCollectionRecipe: same rule/collection contract for AI API and recipes', () => {
  const unusedVideo = rule({ field: 'used', value: false }, { field: 'type', value: 'video' });
  assert.deepEqual(runCollectionRecipe(assets, { op: 'evaluateRule', rule: unusedVideo }), { op: 'evaluateRule', matches: ['v2'] });
  const collections = [
    { id: 'unused', rule: unusedVideo },
    { id: 'audio', rule: rule({ field: 'type', value: 'audio' }) },
  ];
  assert.deepEqual(runCollectionRecipe(assets, { op: 'evaluateCollections', collections }), { op: 'evaluateCollections', collections: [{ id: 'unused', name: 'unused', assetIds: ['v2'] }, { id: 'audio', name: 'audio', assetIds: ['a1'] }] });
  throwsCode(() => runCollectionRecipe(assets, { op: 'deleteAll' }), 'INVALID_RECIPE');
  throwsCode(() => runCollectionRecipe(assets, null), 'INVALID_RECIPE');
  throwsCode(() => runCollectionRecipe(assets, { op: 'evaluateRule', rule: rule() }), 'EMPTY_RULE');
});
