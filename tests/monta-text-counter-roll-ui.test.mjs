import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CounterError,
  DEFAULT_CONFIG,
  EASINGS,
  counterText,
  createCounter,
  deserializeConfig,
  evaluateCounter,
  formatNumber,
  normalizeConfig,
  sampleFrames,
  serializeConfig,
} from '../src/modules/monta-text-counter-roll-ui.mjs';

const throwsCode = (fn, code) => {
  assert.throws(fn, (error) => error instanceof CounterError && error.code === code);
};

test('formatNumber: grouping, padding, decimals, sign', () => {
  assert.equal(formatNumber(1234567), '1,234,567');
  assert.equal(formatNumber(1234.5, { decimals: 2 }), '1,234.50');
  assert.equal(formatNumber(42, { digits: 5 }), '00,042');
  assert.equal(formatNumber(42, { digits: 4, separator: false }), '0042');
  assert.equal(formatNumber(1234, { separator: ' ' }), '1 234');
  assert.equal(formatNumber(-1234.567, { decimals: 2 }), '-1,234.57');
  assert.equal(formatNumber(-0.004, { decimals: 2 }), '0.00');
  assert.equal(formatNumber(-0.006, { decimals: 2 }), '-0.01');
  assert.equal(formatNumber(0, { digits: 3 }), '000');
});

test('evaluateCounter: endpoints and linear midpoint', () => {
  const cfg = { from: 0, to: 1000 };
  const start = evaluateCounter(cfg, 0);
  const mid = evaluateCounter(cfg, 0.5);
  const end = evaluateCounter(cfg, 1);
  assert.equal(start.text, '0');
  assert.equal(mid.value, 500);
  assert.equal(mid.text, '500');
  assert.equal(end.text, '1,000');
  assert.equal(start.eased, 0);
  assert.equal(end.eased, 1);
});

test('evaluateCounter: easing, prefix/suffix, padding', () => {
  const cfg = { from: 0, to: 100, digits: 4, prefix: '$', suffix: ' USD', easing: 'easeOutCubic' };
  const frame = evaluateCounter(cfg, 0.5);
  assert.equal(frame.eased, 0.875);
  assert.equal(frame.value, 87.5);
  assert.equal(frame.text, '$0,088 USD');
  assert.equal(counterText({ ...cfg, decimals: 1 }, 1), '$0,100.0 USD');
  assert.equal(evaluateCounter({ from: 10, to: 0, easing: 'easeInQuad' }, 0.5).text, '8');
});

test('evaluateCounter: progress clamped, endpoints exact', () => {
  const cfg = { from: 5, to: 15 };
  assert.equal(evaluateCounter(cfg, -1).text, '5');
  assert.equal(evaluateCounter(cfg, 2).text, '15');
  assert.equal(evaluateCounter(cfg, -1).progress, 0);
  assert.equal(evaluateCounter(cfg, 2).progress, 1);
});

test('custom easing function is supported and checked', () => {
  const cfg = { from: 0, to: 10, easing: (t) => t * t };
  assert.equal(evaluateCounter(cfg, 0.5).value, 2.5);
  throwsCode(() => evaluateCounter({ ...cfg, easing: () => Number.NaN }, 0.5), 'INVALID_EASING_RESULT');
});

test('normalizeConfig: defaults, immutability, unknown keys', () => {
  const input = { from: 1, to: 9, separator: true };
  const cfg = normalizeConfig(input);
  assert.deepEqual(cfg, { ...DEFAULT_CONFIG, from: 1, to: 9, separator: ',' });
  assert.deepEqual(input, { from: 1, to: 9, separator: true });
  assert.deepEqual(normalizeConfig(), DEFAULT_CONFIG);
  throwsCode(() => normalizeConfig({ from: 0, extra: 1 }), 'UNKNOWN_KEY');
  throwsCode(() => normalizeConfig(null), 'INVALID_CONFIG');
  throwsCode(() => normalizeConfig([]), 'INVALID_CONFIG');
});

test('invalid config fields are rejected', () => {
  throwsCode(() => normalizeConfig({ from: Number.NaN }), 'INVALID_FROM');
  throwsCode(() => normalizeConfig({ to: Infinity }), 'INVALID_TO');
  throwsCode(() => normalizeConfig({ from: '1' }), 'INVALID_FROM');
  throwsCode(() => normalizeConfig({ digits: -1 }), 'INVALID_DIGITS');
  throwsCode(() => normalizeConfig({ digits: 1.5 }), 'INVALID_DIGITS');
  throwsCode(() => normalizeConfig({ decimals: 7 }), 'INVALID_DECIMALS');
  throwsCode(() => normalizeConfig({ separator: '1' }), 'INVALID_SEPARATOR');
  throwsCode(() => normalizeConfig({ separator: 5 }), 'INVALID_SEPARATOR');
  throwsCode(() => normalizeConfig({ prefix: 1 }), 'INVALID_AFFIX');
  throwsCode(() => normalizeConfig({ suffix: 'x'.repeat(33) }), 'INVALID_AFFIX');
  throwsCode(() => normalizeConfig({ easing: 'bounce' }), 'INVALID_EASING');
  throwsCode(() => normalizeConfig({ easing: 3 }), 'INVALID_EASING');
});

test('invalid progress and formatting inputs are rejected', () => {
  throwsCode(() => evaluateCounter({}, Number.NaN), 'INVALID_PROGRESS');
  throwsCode(() => evaluateCounter({}, Infinity), 'INVALID_PROGRESS');
  throwsCode(() => evaluateCounter({}, '0.5'), 'INVALID_PROGRESS');
  throwsCode(() => formatNumber(Number.NaN), 'INVALID_VALUE');
  throwsCode(() => formatNumber(1, { digits: 99 }), 'INVALID_DIGITS');
  throwsCode(() => formatNumber(1, { decimals: -1 }), 'INVALID_DECIMALS');
});

test('serializeConfig / deserializeConfig round-trip', () => {
  const cfg = {
    from: -50,
    to: 1250,
    digits: 5,
    separator: ' ',
    decimals: 1,
    prefix: '₩',
    suffix: '원',
    easing: 'easeInOutCubic',
  };
  const json = serializeConfig(cfg);
  assert.equal(typeof json, 'string');
  assert.deepEqual(deserializeConfig(json), normalizeConfig(cfg));
  assert.equal(serializeConfig(deserializeConfig(json)), json);
  assert.deepEqual(deserializeConfig(serializeConfig({ easing: 'easeOutQuad' })), normalizeConfig({ easing: 'easeOutQuad' }));
  assert.equal(serializeConfig({ easing: EASINGS.easeOutCubic }), serializeConfig({ easing: 'easeOutCubic' }));
  throwsCode(() => serializeConfig({ easing: (t) => t }), 'UNSERIALIZABLE_EASING');
  throwsCode(() => deserializeConfig('{bad json'), 'INVALID_JSON');
  throwsCode(() => deserializeConfig(123), 'INVALID_JSON');
  throwsCode(() => deserializeConfig('{"easing":"bounce"}'), 'INVALID_EASING');
});

test('createCounter recipe API', () => {
  const counter = createCounter({ from: 0, to: 1200, prefix: '₩', easing: 'easeOutCubic' });
  assert.equal(counter.text(0), '₩0');
  assert.equal(counter.text(1), '₩1,200');
  assert.equal(counter.at(0.5).value, 1050);
  assert.equal(counter.text(0.5), '₩1,050');
  assert.deepEqual(deserializeConfig(counter.serialize()), counter.config);
  assert.ok(Object.isFrozen(counter.config));
  assert.ok(Object.isFrozen(counter));
  assert.equal(createCounter().text(0.5), '50');
});

test('sampleFrames produces ordered progress frames', () => {
  const frames = sampleFrames({ from: 0, to: 4 }, 4);
  assert.equal(frames.length, 5);
  assert.deepEqual(frames.map((f) => f.value), [0, 1, 2, 3, 4]);
  assert.equal(frames[0].progress, 0);
  assert.equal(frames[4].progress, 1);
  throwsCode(() => sampleFrames({}, 0), 'INVALID_STEPS');
  throwsCode(() => sampleFrames({}, 1001), 'INVALID_STEPS');
});
