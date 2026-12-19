import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  DEFAULT_RULES,
  REASON_DEFINITIONS,
  STATUS_LABELS,
  inspectClip,
  inspectClips,
  mergeRules,
  renderMarkdown,
} from '../../src/modules/monta-prep-colorlut/scripts/color/lut-index.mjs';

const sampleClips = JSON.parse(
  readFileSync(new URL('../../src/modules/monta-prep-colorlut/samples/clips.json', import.meta.url), 'utf8'),
);

function baseClip(overrides = {}) {
  return {
    id: 'clip-1',
    inputColorSpace: 'rec709',
    exposureEv: 0,
    colorTempK: 5600,
    lutId: 'lut-soft',
    lutIntensity: 0.4,
    steps: ['colorSpaceConvert', 'whiteBalance', 'exposure', 'lut'],
    skinToneProtect: true,
    ...overrides,
  };
}

function codes(result) {
  return result.reasons.map((r) => r.code);
}

function inspectOne(overrides = {}, rules = {}) {
  return inspectClips([baseClip(overrides)], rules).clips[0];
}

test('기본 규칙은 지원 색공간·상한·필수 단계 순서를 포함한다', () => {
  assert.ok(DEFAULT_RULES.supportedColorSpaces.includes('rec709'));
  assert.ok(DEFAULT_RULES.supportedColorSpaces.includes('slog3'));
  assert.equal(DEFAULT_RULES.maxLutIntensity, 0.85);
  assert.deepEqual(DEFAULT_RULES.requiredStepOrder, [
    'colorSpaceConvert',
    'whiteBalance',
    'exposure',
    'lut',
  ]);
  assert.deepEqual(DEFAULT_RULES.requiredSteps, ['colorSpaceConvert', 'lut']);
});

test('정상 클립은 통과한다', () => {
  const result = inspectOne();
  assert.equal(result.status, 'pass');
  assert.equal(result.statusLabel, '통과');
  assert.equal(result.fixPriority, 3);
  assert.equal(result.fixPriorityLabel, 'P3');
  assert.deepEqual(result.reasons, []);
});

test('색공간 변환 단계 누락은 차단한다', () => {
  const result = inspectOne({ steps: ['whiteBalance', 'exposure', 'lut'] });
  assert.equal(result.status, 'block');
  assert.ok(codes(result).includes('COLORSPACE_CONVERT_MISSING'));
});

test('지원하지 않는 입력 색공간은 차단한다', () => {
  const result = inspectOne({ inputColorSpace: 'cmyk' });
  assert.equal(result.status, 'block');
  assert.ok(codes(result).includes('UNSUPPORTED_COLORSPACE'));
});

test('입력 색공간이 비어 있으면 차단한다', () => {
  const result = inspectOne({ inputColorSpace: '   ' });
  assert.equal(result.status, 'block');
  assert.ok(codes(result).includes('INVALID_COLORSPACE'));
});

test('LUT 강도가 0 미만이면 허용 범위 초과로 차단한다', () => {
  const result = inspectOne({ lutIntensity: -0.1 });
  assert.equal(result.status, 'block');
  assert.ok(codes(result).includes('LUT_INTENSITY_OUT_OF_RANGE'));
});

test('LUT 강도가 1 초과이면 허용 범위 초과로 차단한다', () => {
  const result = inspectOne({ lutIntensity: 1.2 });
  assert.equal(result.status, 'block');
  assert.ok(codes(result).includes('LUT_INTENSITY_OUT_OF_RANGE'));
});

test('LUT 강도가 숫자가 아니면 차단한다', () => {
  const result = inspectOne({ lutIntensity: '0.5' });
  assert.equal(result.status, 'block');
  assert.ok(codes(result).includes('LUT_INTENSITY_INVALID'));
});

test('LUT 강도가 규칙 상한을 초과하면 차단한다', () => {
  const result = inspectOne({ lutIntensity: 0.9 });
  assert.equal(result.status, 'block');
  assert.ok(codes(result).includes('LUT_INTENSITY_EXCEEDS_MAX'));
  assert.ok(!codes(result).includes('LUT_INTENSITY_OUT_OF_RANGE'));
});

test('LUT 강도가 규칙 상한과 같으면 통과한다', () => {
  const result = inspectOne({ lutIntensity: 0.85 });
  assert.equal(result.status, 'pass');
});

test('LUT 강도 0과 1은 허용 범위 경계로 통과한다', () => {
  assert.equal(inspectOne({ lutIntensity: 0 }).status, 'pass');
  assert.equal(inspectOne({ lutIntensity: 1 }, { maxLutIntensity: 1 }).status, 'pass');
});

test('LUT 후 노출 보정(순서 역전)은 기본적으로 차단한다', () => {
  const result = inspectOne({
    steps: ['colorSpaceConvert', 'whiteBalance', 'lut', 'exposure'],
  });
  assert.equal(result.status, 'block');
  const reason = result.reasons.find((r) => r.code === 'STEP_ORDER_INVERTED');
  assert.ok(reason);
  assert.equal(reason.severity, 'block');
  assert.equal(reason.meta.pairs.length, 1);
});

test('순서 역전 판정은 warning으로 바꿀 수 있다', () => {
  const result = inspectOne(
    { steps: ['colorSpaceConvert', 'whiteBalance', 'lut', 'exposure'] },
    { orderViolationSeverity: 'warning' },
  );
  assert.equal(result.status, 'warning');
  const reason = result.reasons.find((r) => r.code === 'STEP_ORDER_INVERTED');
  assert.equal(reason.severity, 'warning');
  assert.equal(reason.priority, 2);
});

test('노출 후 화이트밸런스(순서 역전)도 검출한다', () => {
  const result = inspectOne({
    steps: ['colorSpaceConvert', 'exposure', 'whiteBalance', 'lut'],
  });
  assert.equal(result.status, 'block');
  assert.ok(codes(result).includes('STEP_ORDER_INVERTED'));
});

test('중복 단계는 차단한다', () => {
  const result = inspectOne({
    steps: ['colorSpaceConvert', 'whiteBalance', 'exposure', 'exposure', 'lut'],
  });
  assert.equal(result.status, 'block');
  const reason = result.reasons.find((r) => r.code === 'DUPLICATE_STEP');
  assert.ok(reason);
  assert.deepEqual(reason.meta.duplicates, ['exposure']);
});

test('LUT 적용 단계 누락은 차단한다', () => {
  const result = inspectOne({
    steps: ['colorSpaceConvert', 'whiteBalance', 'exposure'],
  });
  assert.equal(result.status, 'block');
  assert.ok(codes(result).includes('LUT_STEP_MISSING'));
});

test('LUT 식별자 누락은 차단한다', () => {
  const result = inspectOne({ lutId: '' });
  assert.equal(result.status, 'block');
  assert.ok(codes(result).includes('LUT_ID_MISSING'));
});

test('낮은 색온도 극단값은 경고한다', () => {
  const result = inspectOne({ colorTempK: 1800 });
  assert.equal(result.status, 'warning');
  assert.ok(codes(result).includes('COLOR_TEMP_EXTREME'));
  assert.equal(result.fixPriority, 2);
});

test('높은 색온도 극단값은 경고한다', () => {
  const result = inspectOne({ colorTempK: 12000 });
  assert.equal(result.status, 'warning');
  assert.ok(codes(result).includes('COLOR_TEMP_EXTREME'));
});

test('색온도 경계값은 경고하지 않는다', () => {
  assert.equal(inspectOne({ colorTempK: 2500 }).status, 'pass');
  assert.equal(inspectOne({ colorTempK: 9000 }).status, 'pass');
});

test('색온도가 양의 숫자가 아니면 차단한다', () => {
  const result = inspectOne({ colorTempK: 0 });
  assert.equal(result.status, 'block');
  assert.ok(codes(result).includes('INVALID_COLOR_TEMP'));
});

test('피부톤 보호 없는 고강도 LUT는 경고한다', () => {
  const result = inspectOne({ lutIntensity: 0.78, skinToneProtect: false });
  assert.equal(result.status, 'warning');
  assert.ok(codes(result).includes('SKIN_PROTECT_MISSING'));
});

test('고강도 LUT라도 피부톤 보호가 있으면 통과한다', () => {
  const result = inspectOne({ lutIntensity: 0.78, skinToneProtect: true });
  assert.equal(result.status, 'pass');
});

test('고강도 기준 미만이면 피부톤 보호가 없어도 통과한다', () => {
  const result = inspectOne({ lutIntensity: 0.69, skinToneProtect: false });
  assert.equal(result.status, 'pass');
});

test('고강도 기준과 같은 강도에서 보호가 없으면 경고한다', () => {
  const result = inspectOne({ lutIntensity: 0.7, skinToneProtect: false });
  assert.equal(result.status, 'warning');
  assert.ok(codes(result).includes('SKIN_PROTECT_MISSING'));
});

test('중복 클립 식별자는 해당 클립 모두를 차단한다', () => {
  const report = inspectClips([
    baseClip({ id: 'same' }),
    baseClip({ id: 'same', exposureEv: 0.2 }),
  ]);
  assert.equal(report.clips.length, 2);
  for (const clip of report.clips) {
    assert.equal(clip.status, 'block');
    assert.ok(codes(clip).includes('DUPLICATE_CLIP_ID'));
  }
});

test('중복 클립 식별자 차단은 규칙으로 완화할 수 없다(항상 차단)', () => {
  const report = inspectClips(
    [baseClip({ id: 'same' }), baseClip({ id: 'same' })],
    { orderViolationSeverity: 'warning' },
  );
  assert.ok(report.clips.every((c) => c.status === 'block'));
});

test('서로 다른 클립 식별자는 중복으로 보지 않는다', () => {
  const report = inspectClips([baseClip({ id: 'a' }), baseClip({ id: 'b' })]);
  assert.ok(report.clips.every((c) => c.status === 'pass'));
});

test('클립 식별자가 비어 있으면 차단한다', () => {
  const result = inspectOne({ id: '  ' });
  assert.equal(result.status, 'block');
  assert.equal(result.clipId, null);
  assert.ok(codes(result).includes('INVALID_CLIP_ID'));
});

test('알 수 없는 단계는 경고한다', () => {
  const result = inspectOne({
    steps: ['colorSpaceConvert', 'whiteBalance', 'exposure', 'lut', 'sharpen'],
  });
  assert.equal(result.status, 'warning');
  assert.ok(codes(result).includes('UNKNOWN_STEP'));
});

test('단계 목록이 배열이 아니면 차단한다', () => {
  const result = inspectOne({ steps: 'colorSpaceConvert,lut' });
  assert.equal(result.status, 'block');
  assert.ok(codes(result).includes('INVALID_STEPS'));
});

test('단계 목록에 비문자열 항목이 있으면 차단한다', () => {
  const result = inspectOne({
    steps: ['colorSpaceConvert', 3, 'lut'],
  });
  assert.equal(result.status, 'block');
  assert.ok(codes(result).includes('INVALID_STEPS'));
});

test('노출 EV가 숫자가 아니면 차단한다', () => {
  const result = inspectOne({ exposureEv: null });
  assert.equal(result.status, 'block');
  assert.ok(codes(result).includes('INVALID_EXPOSURE'));
});

test('노출 EV 극단값은 경고한다', () => {
  const result = inspectOne({ exposureEv: 8 });
  assert.equal(result.status, 'warning');
  assert.ok(codes(result).includes('EXPOSURE_EXTREME'));
});

test('여러 사유는 차단을 경고보다 먼저 정렬한다', () => {
  const result = inspectOne({
    colorTempK: 1500,
    lutIntensity: 0.8,
    skinToneProtect: false,
    steps: ['colorSpaceConvert', 'lut', 'whiteBalance', 'exposure'],
  });
  assert.equal(result.status, 'block');
  assert.equal(result.fixPriority, 1);
  const priorities = result.reasons.map((r) => r.priority);
  assert.deepEqual(priorities, [...priorities].sort((a, b) => a - b));
  assert.equal(priorities[0], 1);
  assert.equal(priorities[priorities.length - 1], 2);
  assert.ok(codes(result).includes('STEP_ORDER_INVERTED'));
  assert.ok(codes(result).includes('COLOR_TEMP_EXTREME'));
  assert.ok(codes(result).includes('SKIN_PROTECT_MISSING'));
});

test('경고만 있는 클립의 수정 우선순위는 2다', () => {
  const result = inspectOne({ colorTempK: 12000 });
  assert.equal(result.fixPriority, 2);
  assert.equal(result.fixPriorityLabel, 'P2');
});

test('클립이 객체가 아니면 차단한다', () => {
  const report = inspectClips([null]);
  assert.equal(report.clips[0].status, 'block');
  assert.ok(codes(report.clips[0]).includes('INVALID_CLIP_DATA'));
});

test('모든 사유에는 한국어 라벨·메시지와 우선순위가 있다', () => {
  const report = inspectClips(sampleClips);
  const seen = new Set();
  for (const clip of report.clips) {
    for (const reason of clip.reasons) {
      assert.ok(REASON_DEFINITIONS[reason.code]);
      assert.ok(reason.label.length > 0);
      assert.ok(/[가-힣]/.test(reason.label));
      assert.ok(/[가-힣]/.test(reason.message));
      assert.ok(reason.priority === 1 || reason.priority === 2);
      assert.equal(reason.severity === 'block' ? 1 : 2, reason.priority);
      seen.add(reason.code);
    }
  }
  assert.ok(seen.size >= 10);
});

test('합성 샘플은 12건 이상이고 통과·경고·차단을 모두 포함한다', () => {
  assert.ok(sampleClips.length >= 12);
  const report = inspectClips(sampleClips);
  assert.equal(report.summary.total, sampleClips.length);
  assert.ok(report.summary.passed >= 1);
  assert.ok(report.summary.warnings >= 1);
  assert.ok(report.summary.blocked >= 1);
  assert.equal(
    report.summary.passed + report.summary.warnings + report.summary.blocked,
    report.summary.total,
  );
});

test('합성 샘플의 주요 클립 판정이 기대와 일치한다', () => {
  const report = inspectClips(sampleClips);
  const byId = new Map(report.clips.map((c) => [c.displayId, c]));
  assert.equal(byId.get('syn-001').status, 'pass');
  assert.equal(byId.get('syn-002').status, 'block');
  assert.ok(codes(byId.get('syn-002')).includes('COLORSPACE_CONVERT_MISSING'));
  assert.ok(codes(byId.get('syn-004')).includes('LUT_INTENSITY_OUT_OF_RANGE'));
  assert.ok(codes(byId.get('syn-005')).includes('LUT_INTENSITY_EXCEEDS_MAX'));
  assert.ok(codes(byId.get('syn-006')).includes('STEP_ORDER_INVERTED'));
  assert.ok(codes(byId.get('syn-007')).includes('COLOR_TEMP_EXTREME'));
  assert.ok(codes(byId.get('syn-009')).includes('SKIN_PROTECT_MISSING'));
  assert.ok(codes(byId.get('syn-010')).includes('DUPLICATE_STEP'));
  assert.equal(byId.get('syn-017').status, 'pass');
  assert.equal(byId.get('syn-018').status, 'pass');
});

test('합성 샘플의 중복 식별자 두 건이 모두 차단된다', () => {
  const report = inspectClips(sampleClips);
  const dups = report.clips.filter((c) => c.displayId === 'syn-dup');
  assert.equal(dups.length, 2);
  for (const clip of dups) {
    assert.equal(clip.status, 'block');
    assert.ok(codes(clip).includes('DUPLICATE_CLIP_ID'));
  }
});

test('마크다운 요약에는 헤더·집계·클립 판정·한국어 상태가 포함된다', () => {
  const report = inspectClips(sampleClips);
  const md = report.markdown;
  assert.ok(md.includes('# 몬타컷 컬러 보정·LUT 적용 계획 검사 요약'));
  assert.ok(md.includes('| 우선순위 | 클립 | 판정 | 사유 코드 | 사유 |'));
  assert.ok(md.includes(`- 전체 클립: ${report.summary.total}`));
  assert.ok(md.includes('`syn-001`'));
  assert.ok(md.includes('`syn-006`'));
  assert.ok(md.includes('차단'));
  assert.ok(md.includes('경고'));
  assert.ok(md.includes('통과'));
  assert.ok(md.includes('## 수정 우선순위'));
  assert.ok(md.includes('이 결과는 제안이며 검수 후 반영됩니다.'));
});

test('마크다운 렌더링은 결정적이며 반복 호출 결과가 같다', () => {
  const a = inspectClips(sampleClips);
  const b = inspectClips(sampleClips);
  assert.equal(a.markdown, b.markdown);
  assert.equal(renderMarkdown(a), a.markdown);
});

test('마크다운 표는 셀의 파이프 문자를 이스케이프한다', () => {
  const report = inspectClips([
    baseClip({ id: 'pipe|clip', lutId: 'lut|x', lutIntensity: 1.5 }),
  ]);
  assert.ok(report.markdown.includes('`pipe\\|clip`'));
  assert.ok(report.markdown.includes('1.5'));
});

test('renderMarkdown은 잘못된 보고서에 TypeError를 던진다', () => {
  assert.throws(() => renderMarkdown(null), TypeError);
  assert.throws(() => renderMarkdown({ summary: {} }), TypeError);
});

test('inspectClips는 clips가 배열이 아니면 TypeError를 던진다', () => {
  assert.throws(() => inspectClips(null), TypeError);
  assert.throws(() => inspectClips({}), TypeError);
});

test('mergeRules는 부분 덮어쓰기에서 기본값을 보존한다', () => {
  const rules = mergeRules({
    maxLutIntensity: 0.6,
    colorTempRangeK: { max: 7000 },
    requiredSteps: ['colorSpaceConvert'],
  });
  assert.equal(rules.maxLutIntensity, 0.6);
  assert.equal(rules.highIntensityThreshold, DEFAULT_RULES.highIntensityThreshold);
  assert.deepEqual(rules.colorTempRangeK, { min: 2500, max: 7000 });
  assert.deepEqual(rules.requiredSteps, ['colorSpaceConvert']);
  assert.deepEqual(rules.requiredStepOrder, [...DEFAULT_RULES.requiredStepOrder]);
});

test('mergeRules는 잘못된 규칙 입력을 거부한다', () => {
  assert.throws(() => mergeRules(null), TypeError);
  assert.throws(() => mergeRules({ requiredSteps: 'lut' }), TypeError);
  assert.throws(() => mergeRules({ colorTempRangeK: { min: 9000, max: 2500 } }), RangeError);
  assert.throws(() => mergeRules({ orderViolationSeverity: 'ignore' }), RangeError);
});

test('규칙 덮어쓰기로 상한과 경고 기준을 조정할 수 있다', () => {
  const report = inspectClips(
    [baseClip({ lutIntensity: 0.5, skinToneProtect: false })],
    { maxLutIntensity: 0.4, highIntensityThreshold: 0.45 },
  );
  const clip = report.clips[0];
  assert.equal(clip.status, 'block');
  assert.ok(codes(clip).includes('LUT_INTENSITY_EXCEEDS_MAX'));
  assert.ok(codes(clip).includes('SKIN_PROTECT_MISSING'));
});

test('inspectClip 단일 호출도 전체 보고서와 같은 판정을 낸다', () => {
  const single = inspectClip(baseClip({ colorTempK: 1500 }), DEFAULT_RULES, new Set());
  const report = inspectClips([baseClip({ colorTempK: 1500 })]);
  assert.deepEqual(single.reasons.map((r) => r.code), report.clips[0].reasons.map((r) => r.code));
  assert.equal(single.status, 'warning');
  assert.equal(STATUS_LABELS[single.status], '경고');
});

test('보고서 규칙 스냅샷은 적용된 규칙을 반영한다', () => {
  const report = inspectClips([baseClip()], { maxLutIntensity: 0.7, orderViolationSeverity: 'warning' });
  assert.equal(report.rules.maxLutIntensity, 0.7);
  assert.equal(report.rules.orderViolationSeverity, 'warning');
  assert.deepEqual(report.rules.requiredSteps, ['colorSpaceConvert', 'lut']);
});

test('빈 클립 목록은 0건 요약과 마크다운을 만든다', () => {
  const report = inspectClips([]);
  assert.deepEqual(report.summary, { total: 0, passed: 0, warnings: 0, blocked: 0 });
  assert.ok(report.markdown.includes('- 전체 클립: 0'));
  assert.ok(report.markdown.includes('없음'));
});

// --- 통합 준비 중 보강한 경계·오류 케이스 ---

test('희소 clips 배열의 빈 슬롯도 클립으로 검사해 집계가 어긋나지 않는다', () => {
  const sparse = [];
  sparse[1] = baseClip({ id: 'sparse-b' });
  const report = inspectClips(sparse);
  assert.equal(report.clips.length, 2);
  assert.equal(report.summary.total, 2);
  assert.equal(report.summary.passed, 1);
  assert.equal(report.summary.blocked, 1);
  assert.equal(
    report.summary.passed + report.summary.warnings + report.summary.blocked,
    report.summary.total,
  );
  assert.equal(report.clips[0].index, 0);
  assert.equal(report.clips[0].status, 'block');
  assert.ok(codes(report.clips[0]).includes('INVALID_CLIP_DATA'));
  assert.ok(report.markdown.includes('`(식별자 없음)`'));
});

test('보고서 규칙 스냅샷에 lutIntensityRange 기본값과 덮어쓰기가 반영된다', () => {
  const defaults = inspectClips([]);
  assert.deepEqual(defaults.rules.lutIntensityRange, { min: 0, max: 1 });
  const overridden = inspectClips([baseClip({ lutIntensity: 0.05 })], {
    lutIntensityRange: { min: 0.1, max: 0.9 },
  });
  assert.deepEqual(overridden.rules.lutIntensityRange, { min: 0.1, max: 0.9 });
  assert.ok(codes(overridden.clips[0]).includes('LUT_INTENSITY_OUT_OF_RANGE'));
});

test('프로토타입 키와 같은 단계 이름도 함수 문자열 없이 처리한다', () => {
  const unknown = inspectOne({
    steps: ['colorSpaceConvert', 'lut', 'constructor', 'toString'],
  });
  assert.equal(unknown.status, 'warning');
  const unknownReason = unknown.reasons.find((r) => r.code === 'UNKNOWN_STEP');
  assert.ok(unknownReason);
  assert.ok(unknownReason.message.includes('constructor'));
  assert.ok(unknownReason.message.includes('toString'));
  assert.ok(!unknownReason.message.includes('native code'));

  const duplicated = inspectOne({
    steps: ['colorSpaceConvert', 'lut', 'constructor', 'constructor'],
  });
  const duplicateReason = duplicated.reasons.find((r) => r.code === 'DUPLICATE_STEP');
  assert.ok(duplicateReason);
  assert.ok(duplicateReason.message.includes('constructor'));
  assert.ok(!duplicateReason.message.includes('native code'));
});

test('단계 순서 역전 메시지는 실제 배치 순서를 설명한다', () => {
  const result = inspectOne({
    steps: ['colorSpaceConvert', 'whiteBalance', 'lut', 'exposure'],
  });
  const reason = result.reasons.find((r) => r.code === 'STEP_ORDER_INVERTED');
  assert.ok(reason);
  assert.ok(reason.message.includes('LUT 적용(lut)가 노출 보정(exposure)보다 먼저'));
});

test('희소 steps 배열의 빈 슬롯은 INVALID_STEPS로 차단한다', () => {
  const steps = ['colorSpaceConvert', , 'lut'];
  const result = inspectOne({ steps });
  assert.equal(result.status, 'block');
  assert.ok(codes(result).includes('INVALID_STEPS'));
});

test('공백뿐인 단계 항목은 INVALID_STEPS로 차단한다', () => {
  const result = inspectOne({
    steps: ['colorSpaceConvert', '   ', 'lut'],
  });
  assert.equal(result.status, 'block');
  assert.ok(codes(result).includes('INVALID_STEPS'));
});

test('유한하지 않은 숫자 값은 각 값 오류로 차단한다', () => {
  assert.ok(codes(inspectOne({ lutIntensity: Number.NaN })).includes('LUT_INTENSITY_INVALID'));
  assert.ok(
    codes(inspectOne({ lutIntensity: Number.POSITIVE_INFINITY })).includes(
      'LUT_INTENSITY_INVALID',
    ),
  );
  assert.ok(codes(inspectOne({ colorTempK: Number.NaN })).includes('INVALID_COLOR_TEMP'));
  assert.ok(
    codes(inspectOne({ colorTempK: Number.POSITIVE_INFINITY })).includes('INVALID_COLOR_TEMP'),
  );
  assert.ok(
    codes(inspectOne({ exposureEv: Number.POSITIVE_INFINITY })).includes('INVALID_EXPOSURE'),
  );
});

test('클립이 배열이면 INVALID_CLIP_DATA로 차단한다', () => {
  const report = inspectClips([[]]);
  assert.equal(report.clips[0].status, 'block');
  assert.ok(codes(report.clips[0]).includes('INVALID_CLIP_DATA'));
});

test('피부톤 보호는 boolean true일 때만 인정한다', () => {
  const result = inspectOne({ lutIntensity: 0.75, skinToneProtect: 'true' });
  assert.equal(result.status, 'warning');
  assert.ok(codes(result).includes('SKIN_PROTECT_MISSING'));
});

test('마크다운 셀은 줄바꿈도 공백으로 이스케이프한다', () => {
  const report = inspectClips([baseClip({ id: 'line\nclip', lutIntensity: 1.5 })]);
  assert.ok(report.markdown.includes('`line clip`'));
});

test('inspectClip에 부분 규칙 덮어쓰기를 직접 넘겨도 병합된다', () => {
  const result = inspectClip(baseClip({ lutIntensity: 0.5 }), { maxLutIntensity: 0.3 });
  assert.equal(result.status, 'block');
  assert.ok(codes(result).includes('LUT_INTENSITY_EXCEEDS_MAX'));
});

test('mergeRules는 추가 범위·배열 오류 입력도 거부한다', () => {
  assert.throws(() => mergeRules({ lutIntensityRange: null }), TypeError);
  assert.throws(() => mergeRules({ lutIntensityRange: { min: 0, max: '1' } }), TypeError);
  assert.throws(() => mergeRules({ exposureRangeEv: { min: 1, max: 0 } }), RangeError);
  assert.throws(() => mergeRules({ supportedColorSpaces: [1] }), TypeError);
  assert.throws(() => mergeRules({ maxLutIntensity: '0.8' }), TypeError);
});
