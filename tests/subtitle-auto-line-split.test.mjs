import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUTO_LINE_SPLIT_SCHEMA_VERSION,
  AUTO_LINE_SPLIT_DEFAULT_CONFIG,
  AUTO_LINE_SPLIT_RECIPES,
  normalizeAutoLineSplitConfig,
  measureSubtitleWeight,
  wrapSubtitleText,
  findSubtitleSplitPoint,
  analyzeSubtitleLineSplit,
  allocateSplitTiming,
  normalizeAutoLineSplitCue,
  normalizeAutoLineSplitState,
  createAutoLineSplitState,
  planAutoLineSplit,
  applyAutoLineSplitRecipe,
  planAutoLineSplitRecipe,
  describeAutoLineSplitApi,
  serializeAutoLineSplitState,
  deserializeAutoLineSplitState,
} from '../src/modules/subtitle-auto-line-split.mjs';

function throwsCode(fn, code, ErrorType = RangeError) {
  assert.throws(fn, (err) => err instanceof ErrorType && err.code === code);
}

function assertNoOverlap(cues) {
  for (let i = 1; i < cues.length; i += 1) {
    assert.ok(
      cues[i - 1].endMs <= cues[i].startMs,
      `cue ${cues[i - 1].id} overlaps ${cues[i].id}`,
    );
  }
}

test('default config and normalization validate values', () => {
  const cfg = normalizeAutoLineSplitConfig();
  assert.deepEqual(cfg, AUTO_LINE_SPLIT_DEFAULT_CONFIG);
  assert.equal(cfg.maxCharsPerLine, 32);
  assert.equal(cfg.maxLines, 2);
  assert.equal(cfg.koreanWeight, 2);
  assert.equal(cfg.latinWeight, 1);
  assert.equal(cfg.minDisplayMs, 800);

  assert.equal(normalizeAutoLineSplitConfig({ maxLines: 1 }).maxLines, 1);
  throwsCode(() => normalizeAutoLineSplitConfig({ nope: 1 }), 'CONFIG_UNKNOWN_KEY', TypeError);
  throwsCode(() => normalizeAutoLineSplitConfig({ maxCharsPerLine: 0 }), 'CONFIG_RANGE');
  throwsCode(() => normalizeAutoLineSplitConfig({ maxLines: 1.5 }), 'CONFIG_RANGE');
  throwsCode(() => normalizeAutoLineSplitConfig({ minDisplayMs: -1 }), 'CONFIG_RANGE');
  throwsCode(() => normalizeAutoLineSplitConfig({ durationWeight: 'seconds' }), 'CONFIG_RANGE');
  throwsCode(() => normalizeAutoLineSplitConfig({ allowExtendForMinDuration: 'yes' }), 'CONFIG_TYPE', TypeError);
  throwsCode(() => normalizeAutoLineSplitConfig(null), 'CONFIG_INVALID', TypeError);
});

test('measureSubtitleWeight separates Korean and English weights', () => {
  assert.equal(measureSubtitleWeight('한글'), 4);
  assert.equal(measureSubtitleWeight('ab'), 2);
  assert.equal(measureSubtitleWeight('한글 ab'), 7);
  assert.equal(measureSubtitleWeight('ＡＢ'), 4);
  assert.equal(measureSubtitleWeight('😀'), 2);
  assert.equal(measureSubtitleWeight('e\u0301'), 1);
  assert.equal(measureSubtitleWeight(''), 0);
  assert.equal(
    measureSubtitleWeight('한글', { koreanWeight: 1.5 }),
    3,
  );
  throwsCode(() => measureSubtitleWeight(123), 'TEXT_TYPE', TypeError);
});

test('wrapSubtitleText keeps words intact and balances two lines', () => {
  const res = wrapSubtitleText('aaaa bbbb cc', { maxCharsPerLine: 10 });
  assert.deepEqual(res.lines, ['aaaa', 'bbbb cc']);
  assert.equal(res.wrappedText, 'aaaa\nbbbb cc');
  assert.equal(res.splitSuggested, false);
  assert.equal(res.overflow, false);
  assert.equal(res.warnings.length, 0);

  const en = wrapSubtitleText('hello wonderful world', { maxCharsPerLine: 16 });
  assert.ok(en.lines.length <= 2);
  for (const line of en.lines) {
    assert.ok(measureSubtitleWeight(line) <= 16);
    for (const word of line.split(' ')) {
      assert.ok(['hello', 'wonderful', 'world'].includes(word));
    }
  }
  assert.equal(en.lines.join(' '), 'hello wonderful world');
});

test('wrapSubtitleText handles Korean and mixed Korean/English widths', () => {
  const ko = wrapSubtitleText('오늘은 정말 좋은 날이에요', { maxCharsPerLine: 14 });
  assert.equal(ko.lines.length, 2);
  assert.deepEqual(ko.lines, ['오늘은 정말', '좋은 날이에요']);
  assert.equal(ko.wrappedText, '오늘은 정말\n좋은 날이에요');

  const mixed = wrapSubtitleText('한글 test', { maxCharsPerLine: 10 });
  assert.deepEqual(mixed.lines, ['한글 test']);

  const mixed2 = wrapSubtitleText('한글 testing', { maxCharsPerLine: 10 });
  assert.deepEqual(mixed2.lines, ['한글', 'testing']);
});

test('a single overlong word is hard-split only as a fallback with warning', () => {
  const res = wrapSubtitleText('supercalifragilistic', {
    maxCharsPerLine: 12,
    maxLines: 2,
  });
  assert.equal(res.lines.length, 2);
  assert.equal(res.lines.join(''), 'supercalifragilistic');
  assert.ok(res.warnings.some((w) => w.code === 'WORD_TOO_LONG'));
  assert.equal(res.splitSuggested, false);
});

test('more than two wrapped lines proposes a word-boundary split', () => {
  const text = 'one two three four five six seven eight nine ten';
  const analysis = analyzeSubtitleLineSplit(text, { maxCharsPerLine: 18 });
  assert.equal(analysis.action, 'split');
  assert.ok(analysis.split);
  assert.equal(analysis.split.wordCut, false);
  assert.equal(analysis.split.fitsTwoCues, true);
  assert.equal(`${analysis.split.before} ${analysis.split.after}`, text);
  assert.ok(analysis.split.beforeLines.length <= 2);
  assert.ok(analysis.split.afterLines.length <= 2);
  assert.ok(analysis.split.beforeLines.every((line) => measureSubtitleWeight(line) <= 18));
  assert.ok(analysis.split.afterLines.every((line) => measureSubtitleWeight(line) <= 18));
  assert.ok(analysis.split.balanceScore > 0);
});

test('Korean long subtitle split proposal stays within two lines per part', () => {
  const text =
    '오늘은 정말 좋은 날이었어요 그래서 친구들과 함께 공원에 갔고 즐거운 시간을 보냈습니다';
  const analysis = analyzeSubtitleLineSplit(text, { maxCharsPerLine: 32 });
  assert.equal(analysis.action, 'split');
  assert.ok(analysis.split);
  assert.equal(analysis.split.wordCut, false);
  assert.equal(analysis.split.fitsTwoCues, true);
  assert.ok(analysis.split.beforeLines.length <= 2);
  assert.ok(analysis.split.afterLines.length <= 2);
  assert.ok(analysis.split.beforeLines.every((line) => measureSubtitleWeight(line) <= 32));
  assert.ok(analysis.split.afterLines.every((line) => measureSubtitleWeight(line) <= 32));
});

test('split point search returns null for empty and handles unbreakable text', () => {
  assert.equal(findSubtitleSplitPoint('   '), null);
  const fallback = findSubtitleSplitPoint('abcdefghijklmnopqrstuvwxyz', {
    maxCharsPerLine: 6,
  });
  assert.ok(fallback);
  assert.equal(fallback.wordCut, true);
  assert.equal(fallback.before + fallback.after, 'abcdefghijklmnopqrstuvwxyz');
});

test('analyzeSubtitleLineSplit reports keep, wrap and empty actions', () => {
  assert.equal(analyzeSubtitleLineSplit('짧은 자막').action, 'keep');
  const wrap = analyzeSubtitleLineSplit('aaaa bbbb cc', { maxCharsPerLine: 10 });
  assert.equal(wrap.action, 'wrap');
  assert.equal(wrap.split, null);
  assert.equal(wrap.wrappedText, 'aaaa\nbbbb cc');
  const empty = analyzeSubtitleLineSplit('   ');
  assert.equal(empty.action, 'empty');
  assert.equal(empty.warnings[0].code, 'EMPTY_TEXT');
});

test('allocateSplitTiming splits duration proportionally by character count', () => {
  const timing = allocateSplitTiming(
    { startMs: 1000, endMs: 4000 },
    ['가나다라', '가나'],
    { config: { minDisplayMs: 0 } },
  );
  assert.equal(timing.parts.length, 2);
  assert.equal(timing.parts[0].startMs, 1000);
  assert.equal(timing.parts[0].endMs, 3000);
  assert.equal(timing.parts[1].startMs, 3000);
  assert.equal(timing.parts[1].endMs, 4000);
  assert.equal(timing.parts[0].durationMs, 2000);
  assert.equal(timing.parts[1].durationMs, 1000);
  assert.equal(timing.warnings.length, 0);
});

test('allocateSplitTiming supports weighted width proportion mode', () => {
  const timing = allocateSplitTiming(
    { startMs: 0, endMs: 3000 },
    ['한글', 'ab'],
    { config: { minDisplayMs: 0, durationWeight: 'width' } },
  );
  assert.equal(timing.parts[0].durationMs, 2000);
  assert.equal(timing.parts[1].durationMs, 1000);
});

test('allocateSplitTiming enforces minDisplayMs by clamping within original range', () => {
  const timing = allocateSplitTiming(
    { startMs: 0, endMs: 2000 },
    ['가나다라마바사아다', '가'],
    { config: { minDisplayMs: 800 } },
  );
  assert.equal(timing.parts[0].durationMs, 1200);
  assert.equal(timing.parts[1].durationMs, 800);
  assert.equal(timing.startMs, 0);
  assert.equal(timing.endMs, 2000);
  assert.ok(timing.parts.every((part) => part.durationMs >= 800));
});

test('allocateSplitTiming extends into free neighbor gaps to meet minDisplayMs', () => {
  const timing = allocateSplitTiming(
    { startMs: 1000, endMs: 1500 },
    ['가나', '다라'],
    {
      config: { minDisplayMs: 400 },
      prevEndMs: 500,
      nextStartMs: 2500,
    },
  );
  assert.equal(timing.parts[0].durationMs, 400);
  assert.equal(timing.parts[1].durationMs, 400);
  assert.ok(timing.startMs >= 500);
  assert.ok(timing.endMs <= 2500);
  assert.ok(timing.startMs < 1000);
  assert.ok(timing.endMs > 1500);
  assert.ok(timing.warnings.some((w) => w.code === 'TIMING_EXTENDED'));
});

test('allocateSplitTiming never overlaps adjacent cues when extending', () => {
  const timing = allocateSplitTiming(
    { startMs: 1000, endMs: 1400 },
    ['가나', '다라'],
    {
      config: { minDisplayMs: 400 },
      prevEndMs: 1000,
      nextStartMs: 2000,
    },
  );
  assert.equal(timing.startMs, 1000);
  assert.equal(timing.endMs, 1800);
  assert.ok(timing.endMs <= 2000);
  assert.ok(timing.parts.every((part) => part.durationMs >= 400));
});

test('allocateSplitTiming reports MIN_DISPLAY_UNMET when no gaps exist', () => {
  const timing = allocateSplitTiming(
    { startMs: 1000, endMs: 1400 },
    ['가나', '다라'],
    {
      config: { minDisplayMs: 400 },
      prevEndMs: 1000,
      nextStartMs: 1400,
    },
  );
  assert.equal(timing.startMs, 1000);
  assert.equal(timing.endMs, 1400);
  assert.equal(timing.parts[0].durationMs + timing.parts[1].durationMs, 400);
  assert.ok(timing.warnings.some((w) => w.code === 'MIN_DISPLAY_UNMET'));
});

test('allocateSplitTiming trims original cue when it already overlaps neighbors', () => {
  const timing = allocateSplitTiming(
    { startMs: 500, endMs: 1000 },
    ['가나', '다라'],
    {
      config: { minDisplayMs: 0 },
      prevEndMs: 700,
      nextStartMs: 900,
    },
  );
  assert.equal(timing.startMs, 700);
  assert.equal(timing.endMs, 900);
  assert.ok(timing.warnings.some((w) => w.code === 'NEIGHBOR_OVERLAP_TRIMMED'));
});

test('allocateSplitTiming validates range and part texts', () => {
  throwsCode(
    () => allocateSplitTiming({ startMs: 10, endMs: 10 }, ['a', 'b']),
    'RANGE_INVALID',
  );
  throwsCode(
    () => allocateSplitTiming({ startMs: 0, endMs: 10 }, ['a']),
    'PART_TEXTS_INVALID',
    TypeError,
  );
  throwsCode(
    () => allocateSplitTiming({ startMs: 0, endMs: 10 }, ['a', 'b'], { nextStartMs: 'x' }),
    'TIMING_INVALID',
  );
});

test('planAutoLineSplit wraps cues without changing timing and keeps short cues', () => {
  const state = createAutoLineSplitState(
    [
      { id: 'a', text: '짧은 자막', startMs: 0, endMs: 1000 },
      { id: 'b', text: 'aaaa bbbb cc', startMs: 1000, endMs: 3000 },
    ],
    { maxCharsPerLine: 10 },
  );
  const plan = planAutoLineSplit(state);
  assert.equal(plan.summary.keep, 1);
  assert.equal(plan.summary.wrap, 1);
  assert.equal(plan.summary.split, 0);
  assert.equal(plan.cues.length, 2);
  assert.equal(plan.cues[0].text, '짧은 자막');
  assert.equal(plan.cues[0].startMs, 0);
  assert.equal(plan.cues[1].text, 'aaaa\nbbbb cc');
  assert.equal(plan.cues[1].startMs, 1000);
  assert.equal(plan.cues[1].endMs, 3000);
  assert.equal(plan.actions[1].action, 'wrap');
});

test('planAutoLineSplit splits a long cue into two proportional cues and preserves neighbors', () => {
  const longText = 'one two three four five six seven eight nine ten';
  const state = createAutoLineSplitState(
    [
      { id: 'prev', text: '앞 자막', startMs: 0, endMs: 1000 },
      { id: 'long', text: longText, startMs: 1000, endMs: 4000 },
      { id: 'next', text: '뒤 자막', startMs: 4000, endMs: 5000 },
    ],
    { maxCharsPerLine: 18, minDisplayMs: 500 },
  );
  const plan = planAutoLineSplit(state);
  assert.equal(plan.summary.split, 1);
  assert.equal(plan.cues.length, 4);
  assert.equal(plan.cues[0].id, 'prev');
  assert.equal(plan.cues[3].id, 'next');
  const parts = plan.cues.slice(1, 3);
  assert.deepEqual(parts.map((c) => c.id), ['long-1', 'long-2']);
  assert.equal(parts[0].startMs, 1000);
  assert.equal(parts[1].endMs, 4000);
  assert.equal(parts[0].endMs, parts[1].startMs);
  assert.ok(parts[0].text.split('\n').length <= 2);
  assert.ok(parts[1].text.split('\n').length <= 2);
  assert.ok(parts[0].endMs - parts[0].startMs >= 500);
  assert.ok(parts[1].endMs - parts[1].startMs >= 500);
  assertNoOverlap(plan.cues);
  assert.equal(plan.actions[1].action, 'split');
  assert.equal(plan.actions[1].parts.length, 2);
});

test('planAutoLineSplit avoids overlapping neighbors when min duration extends split range', () => {
  const longText = 'one two three four five six seven eight nine ten';
  const state = createAutoLineSplitState(
    [
      { id: 'prev', text: '앞', startMs: 0, endMs: 500 },
      { id: 'long', text: longText, startMs: 1000, endMs: 1600 },
      { id: 'next', text: '뒤', startMs: 2600, endMs: 3000 },
    ],
    { maxCharsPerLine: 18, minDisplayMs: 500 },
  );
  const plan = planAutoLineSplit(state);
  const parts = plan.cues.filter((cue) => cue.id.startsWith('long-'));
  assert.equal(parts.length, 2);
  assert.ok(parts[0].startMs >= 500);
  assert.ok(parts[1].endMs <= 2600);
  assert.ok(parts.every((part) => part.endMs - part.startMs >= 500));
  assertNoOverlap(plan.cues);
  assert.ok(plan.warnings.some((w) => w.code === 'TIMING_EXTENDED'));
});

test('planAutoLineSplit does not overlap with previously extended split cue', () => {
  const longText = 'one two three four five six seven eight nine ten';
  const state = createAutoLineSplitState(
    [
      { id: 'a', text: longText, startMs: 500, endMs: 800 },
      { id: 'b', text: longText, startMs: 800, endMs: 1100 },
    ],
    { maxCharsPerLine: 18, minDisplayMs: 400 },
  );
  const plan = planAutoLineSplit(state);
  assert.equal(plan.cues.length, 4);
  assertNoOverlap(plan.cues);
  assert.ok(plan.cues.every((cue) => cue.endMs - cue.startMs >= 400));
});

test('planAutoLineSplit keeps empty cues and reports warning', () => {
  const state = createAutoLineSplitState([
    { id: 'empty', text: '   ', startMs: 0, endMs: 500 },
  ]);
  const plan = planAutoLineSplit(state);
  assert.equal(plan.summary.empty, 1);
  assert.equal(plan.cues.length, 1);
  assert.equal(plan.cues[0].text, '   ');
  assert.equal(plan.warnings[0].code, 'EMPTY_TEXT');
});

test('planAutoLineSplit is pure and accepts cue arrays with config overrides', () => {
  const cues = [
    { id: 'a', text: 'aaaa bbbb cc', startMs: 0, endMs: 1000 },
  ];
  const snapshot = structuredClone(cues);
  const plan = planAutoLineSplit(cues, { maxCharsPerLine: 10 });
  assert.deepEqual(cues, snapshot);
  assert.equal(plan.cues[0].text, 'aaaa\nbbbb cc');
  assert.equal(plan.config.maxCharsPerLine, 10);
});

test('state normalization validates cues, sorts by time and rejects duplicates', () => {
  const normalized = normalizeAutoLineSplitState({
    cues: [
      { id: 'b', text: '둘', startMs: 1000, endMs: 2000 },
      { id: 'a', text: '하나', startMs: 0, endMs: 500 },
    ],
  });
  assert.equal(normalized.schemaVersion, AUTO_LINE_SPLIT_SCHEMA_VERSION);
  assert.deepEqual(normalized.cues.map((c) => c.id), ['a', 'b']);

  throwsCode(() => normalizeAutoLineSplitCue({ id: '', text: 'x', startMs: 0, endMs: 1 }), 'CUE_ID', TypeError);
  throwsCode(() => normalizeAutoLineSplitCue({ id: 'x', text: 1, startMs: 0, endMs: 1 }), 'CUE_TEXT', TypeError);
  throwsCode(() => normalizeAutoLineSplitCue({ id: 'x', text: 'x', startMs: 10, endMs: 10 }), 'CUE_RANGE');
  throwsCode(() => normalizeAutoLineSplitCue({ id: 'x', text: 'x', startMs: -1, endMs: 10 }), 'CUE_RANGE');
  throwsCode(
    () =>
      normalizeAutoLineSplitState({
        cues: [
          { id: 'x', text: 'a', startMs: 0, endMs: 10 },
          { id: 'x', text: 'b', startMs: 10, endMs: 20 },
        ],
      }),
    'DUPLICATE_CUE_ID',
  );
  throwsCode(() => normalizeAutoLineSplitState({}), 'STATE_CUES', TypeError);
  throwsCode(() => normalizeAutoLineSplitState(null), 'STATE_INVALID', TypeError);
});

test('state serialization round-trips config and cues', () => {
  const state = createAutoLineSplitState(
    [
      { id: 'a', text: '긴 자막 하나 둘 셋 넷 다섯 여섯 일곱 여덟', startMs: 0, endMs: 3000 },
    ],
    { maxCharsPerLine: 14, minDisplayMs: 600 },
  );
  const json = serializeAutoLineSplitState(state);
  const restored = deserializeAutoLineSplitState(json);
  assert.deepEqual(restored, normalizeAutoLineSplitState(state));
  assert.deepEqual(
    deserializeAutoLineSplitState(serializeAutoLineSplitState(restored)),
    restored,
  );

  throwsCode(() => deserializeAutoLineSplitState(123), 'JSON_TYPE', TypeError);
  throwsCode(() => deserializeAutoLineSplitState('{bad'), 'JSON_INVALID', SyntaxError);
  throwsCode(
    () => deserializeAutoLineSplitState(JSON.stringify({ schemaVersion: 99, state })),
    'SCHEMA_VERSION',
  );
});

test('recipes apply presets and explicit overrides without mutating input', () => {
  const state = createAutoLineSplitState([
    { id: 'a', text: '테스트 자막', startMs: 0, endMs: 1000 },
  ]);
  const snapshot = structuredClone(state);
  const shorts = applyAutoLineSplitRecipe(state, 'shorts');
  assert.equal(shorts.config.maxCharsPerLine, 24);
  assert.equal(shorts.config.minDisplayMs, 600);
  assert.deepEqual(state, snapshot);

  const overridden = applyAutoLineSplitRecipe(state, 'shorts', {
    maxCharsPerLine: 18,
  });
  assert.equal(overridden.config.maxCharsPerLine, 18);
  assert.equal(overridden.config.minDisplayMs, 600);

  const plan = planAutoLineSplitRecipe(state, 'longform');
  assert.equal(plan.config.maxCharsPerLine, 40);
  assert.equal(plan.config.minDisplayMs, 1000);
  throwsCode(() => applyAutoLineSplitRecipe(state, 'unknown'), 'RECIPE_UNKNOWN');
  assert.ok(Object.isFrozen(AUTO_LINE_SPLIT_RECIPES));
});

test('describeAutoLineSplitApi exposes config, recipes, actions and functions', () => {
  const api = describeAutoLineSplitApi();
  assert.equal(api.name, 'subtitle-auto-line-split');
  assert.equal(api.version, AUTO_LINE_SPLIT_SCHEMA_VERSION);
  assert.deepEqual(api.actions, ['keep', 'wrap', 'split', 'empty']);
  assert.equal(api.defaultConfig.maxLines, 2);
  assert.ok(api.recipes.shorts);
  assert.ok(api.functions.includes('planAutoLineSplit'));
  assert.ok(api.functions.includes('serializeAutoLineSplitState'));
  assert.ok(api.functions.includes('deserializeAutoLineSplitState'));
});
