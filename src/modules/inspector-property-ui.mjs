// 몬타컷 인스펙터 속성 편집 UI 순수 모듈 (의존성 없는 ESM, DOM 비의존)
//
// 선택 클립의 인스펙터 속성(위치·크기·회전·불투명도·볼륨)에 대해
//  - 속성 정의(이름·단위·범위·기본값·단계)
//  - 입력값 정규화(범위 클램프, NaN·빈 입력 방어, 결정적 소수 반올림)
//  - 슬라이더 위치 <-> 값 변환(선형·로그) 및 숫자 입력 파싱/표시 포맷
//  - 변경 묶음(트랜잭션): 검증 결과, 적용 가능한 패치, 되돌리기용 이전 값 스냅샷
//  - 다중 선택 공통값/혼합값 판정과 일괄 적용 패치
// 를 제공한다. 입력 객체는 절대 변경하지 않으며, 같은 입력은 항상 같은 결과를 낸다.
// DOM/파일/네트워크/환경 변수에 접근하지 않으므로 AI가 API로 직접 호출할 수 있다.

export const PROPERTY_DEFINITIONS = Object.freeze({
  x: Object.freeze({
    key: 'x',
    label: '위치 X',
    unit: 'px',
    min: -10000,
    max: 10000,
    default: 0,
    step: 1,
    decimals: 2,
    scale: 'linear',
  }),
  y: Object.freeze({
    key: 'y',
    label: '위치 Y',
    unit: 'px',
    min: -10000,
    max: 10000,
    default: 0,
    step: 1,
    decimals: 2,
    scale: 'linear',
  }),
  width: Object.freeze({
    key: 'width',
    label: '너비',
    unit: 'px',
    min: 1,
    max: 10000,
    default: 100,
    step: 1,
    decimals: 2,
    scale: 'linear',
  }),
  height: Object.freeze({
    key: 'height',
    label: '높이',
    unit: 'px',
    min: 1,
    max: 10000,
    default: 100,
    step: 1,
    decimals: 2,
    scale: 'linear',
  }),
  rotation: Object.freeze({
    key: 'rotation',
    label: '회전',
    unit: '°',
    min: -360,
    max: 360,
    default: 0,
    step: 1,
    decimals: 2,
    scale: 'linear',
  }),
  opacity: Object.freeze({
    key: 'opacity',
    label: '불투명도',
    unit: '%',
    min: 0,
    max: 100,
    default: 100,
    step: 1,
    decimals: 1,
    scale: 'linear',
  }),
  volume: Object.freeze({
    key: 'volume',
    label: '볼륨',
    unit: '%',
    min: 0,
    max: 200,
    default: 100,
    step: 1,
    decimals: 1,
    scale: 'linear',
  }),
});

export const PROPERTY_KEYS = Object.freeze(Object.keys(PROPERTY_DEFINITIONS));

const KEY_ORDER = new Map(PROPERTY_KEYS.map((key, index) => [key, index]));
const LEVEL_RANK = { '오류': 0, '경고': 1 };

const NUM_UNIT_RE =
  /^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)\s*(px|%|°|deg|degrees|픽셀|도)?$/i;

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isPlainObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const cmpStr = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function makeIssue(level, code, message, extra = {}) {
  return { level, code, message, ...extra };
}

function sortIssues(issues) {
  return [...issues].sort(
    (a, b) =>
      (LEVEL_RANK[a.level] ?? 9) - (LEVEL_RANK[b.level] ?? 9) ||
      cmpStr(a.code, b.code) ||
      cmpStr(a.property ?? '', b.property ?? '') ||
      cmpStr(a.message, b.message)
  );
}

function reasonCodesOf(issues) {
  const seen = new Set();
  const out = [];
  for (const issue of issues) {
    if (!seen.has(issue.code)) {
      seen.add(issue.code);
      out.push(issue.code);
    }
  }
  return out;
}

function normalizeUnit(unit) {
  if (!unit) return null;
  const lower = String(unit).toLowerCase();
  if (lower === 'px' || lower === '픽셀') return 'px';
  if (lower === '%') return '%';
  if (lower === '°' || lower === 'deg' || lower === 'degrees' || lower === '도') return '°';
  return null;
}

// 결정적 소수 반올림: 0.5는 0에서 먼 쪽으로 반올림하고 -0은 0으로 정규화한다.
export function roundToDecimals(value, decimals = 0) {
  if (!isNum(value)) return null;
  const d = Number.isInteger(decimals) && decimals >= 0 && decimals <= 10 ? decimals : 0;
  const factor = 10 ** d;
  const scaled = value * factor;
  const rounded = Math.round(scaled + Math.sign(scaled) * 1e-9) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function getPropertyDefinition(key) {
  if (typeof key !== 'string' || !hasOwn(PROPERTY_DEFINITIONS, key)) return null;
  return PROPERTY_DEFINITIONS[key];
}

function resolveDefinition(defOrKey) {
  if (typeof defOrKey === 'string') {
    const def = getPropertyDefinition(defOrKey);
    if (!def) throw new RangeError(`알 수 없는 속성: ${defOrKey}`);
    return def;
  }
  if (!isPlainObject(defOrKey)) {
    throw new TypeError('속성 정의(키 또는 정의 객체)가 필요합니다');
  }
  const { min, max } = defOrKey;
  if (!isNum(min) || !isNum(max) || max < min) {
    throw new RangeError('속성 범위(min/max)가 올바르지 않습니다');
  }
  const decimals =
    Number.isInteger(defOrKey.decimals) && defOrKey.decimals >= 0 && defOrKey.decimals <= 10
      ? defOrKey.decimals
      : 2;
  return {
    ...defOrKey,
    min,
    max,
    decimals,
    unit: typeof defOrKey.unit === 'string' ? defOrKey.unit : '',
    step: isNum(defOrKey.step) && defOrKey.step > 0 ? defOrKey.step : 1,
    scale: defOrKey.scale === 'log' ? 'log' : 'linear',
  };
}

// 숫자/문자열 입력을 파싱한다. 단위 접미사(px, %, °, deg, degrees)와 공백을 허용한다.
// defOrKey가 주어지면 단위가 속성 단위와 호환되는지 검사한다.
export function parseNumericInput(input, defOrKey) {
  let def = null;
  if (defOrKey != null) {
    def = typeof defOrKey === 'string' ? getPropertyDefinition(defOrKey) : isPlainObject(defOrKey) ? defOrKey : null;
    if (!def) {
      return {
        ok: false,
        code: '알수_없는_속성',
        message: `알 수 없는 속성 정의: ${String(defOrKey)}`,
        raw: input,
      };
    }
  }

  if (typeof input === 'number') {
    if (!Number.isFinite(input)) {
      return { ok: false, code: '숫자_아님', message: '유한한 숫자가 아닙니다', raw: input };
    }
    return { ok: true, value: input, unit: null, explicitUnit: false, percent: false, raw: input };
  }

  if (typeof input === 'string') {
    const text = input.trim();
    if (text === '') {
      return { ok: false, code: '빈_입력', message: '값이 비어 있습니다', raw: input };
    }
    const match = NUM_UNIT_RE.exec(text);
    if (!match) {
      return { ok: false, code: '숫자_아님', message: `숫자로 해석할 수 없습니다: ${input}`, raw: input };
    }
    const value = Number(match[1]);
    if (!Number.isFinite(value)) {
      return { ok: false, code: '숫자_아님', message: `유한한 숫자가 아닙니다: ${input}`, raw: input };
    }
    const unit = normalizeUnit(match[2]);
    if (def && unit && def.unit && unit !== def.unit) {
      return {
        ok: false,
        code: '단위_불일치',
        message: `단위 ${unit}이(가) 속성 단위 ${def.unit}와(과) 다릅니다`,
        raw: input,
      };
    }
    return {
      ok: true,
      value,
      unit,
      explicitUnit: unit !== null,
      percent: unit === '%',
      raw: input,
    };
  }

  if (input == null) {
    return { ok: false, code: '빈_입력', message: '값이 비어 있습니다', raw: input };
  }
  return { ok: false, code: '숫자_아님', message: '숫자 또는 숫자 문자열이 아닙니다', raw: input };
}

// 입력값을 속성 정의에 따라 정규화한다(파싱 → 범위 클램프 → 결정적 반올림).
export function normalizePropertyValue(propertyKey, input) {
  const def = getPropertyDefinition(propertyKey);
  if (!def) {
    return {
      ok: false,
      key: propertyKey,
      value: null,
      clamped: false,
      rounded: false,
      code: '알수_없는_속성',
      message: `알 수 없는 속성: ${String(propertyKey)}`,
      raw: input,
    };
  }
  const parsed = parseNumericInput(input, def);
  if (!parsed.ok) {
    return {
      ok: false,
      key: propertyKey,
      value: null,
      clamped: false,
      rounded: false,
      code: parsed.code,
      message: parsed.message,
      raw: input,
    };
  }

  const clampedValue = clamp(parsed.value, def.min, def.max);
  const roundedOnce = roundToDecimals(clampedValue, def.decimals);
  const finalValue = roundToDecimals(clamp(roundedOnce, def.min, def.max), def.decimals);
  const clamped = finalValue !== parsed.value;
  const rounded = roundedOnce !== clampedValue;

  return {
    ok: true,
    key: propertyKey,
    value: finalValue,
    clamped,
    rounded,
    unit: parsed.unit,
    raw: input,
  };
}

// 표시용 숫자 포맷(로케일 비의존, 결정적).
export function formatNumber(value, decimals = 2, options = {}) {
  if (!isNum(value)) return '';
  const d = Number.isInteger(decimals) && decimals >= 0 && decimals <= 10 ? decimals : 0;
  const rounded = roundToDecimals(value, d);
  let text = rounded.toFixed(d);
  if (options.trimTrailingZeros !== false && text.includes('.')) {
    text = text.replace(/0+$/, '').replace(/\.$/, '');
  }
  return text === '-0' ? '0' : text;
}

export function formatPropertyValue(propertyKey, value, options = {}) {
  const def = getPropertyDefinition(propertyKey);
  if (!def) return '';
  const normalized = normalizePropertyValue(propertyKey, value);
  if (!normalized.ok) return '';
  const numberText = formatNumber(normalized.value, def.decimals, options);
  if (options.withUnit === false) return numberText;
  if (!def.unit) return numberText;
  const needsSpace = def.unit === 'px';
  return `${numberText}${needsSpace ? ' ' : ''}${def.unit}`;
}

// 슬라이더 위치(0..1) <-> 값 변환. 선형 및 로그 스케일을 지원한다.
// 로그 스케일에서 min > 0이면 log(min..max), min <= 0이면 log1p(min..max)를 사용한다.
export function valueToSlider(value, defOrKey) {
  const def = resolveDefinition(defOrKey);
  const numeric = typeof value === 'number' && Number.isFinite(value) ? value : def.min;
  const v = clamp(numeric, def.min, def.max);
  if (def.max === def.min) return 0;
  let t;
  if (def.scale === 'log') {
    if (def.min > 0) {
      t = Math.log(v / def.min) / Math.log(def.max / def.min);
    } else {
      const span = def.max - def.min;
      t = span > 0 ? Math.log1p(v - def.min) / Math.log1p(span) : 0;
    }
  } else {
    t = (v - def.min) / (def.max - def.min);
  }
  return roundToDecimals(clamp(t, 0, 1), 6);
}

export function sliderToValue(position, defOrKey, options = {}) {
  const def = resolveDefinition(defOrKey);
  const numeric = typeof position === 'number' && Number.isFinite(position) ? position : 0;
  const p = clamp(numeric, 0, 1);
  let value;
  if (def.max === def.min) {
    value = def.min;
  } else if (def.scale === 'log') {
    if (def.min > 0) {
      value = def.min * (def.max / def.min) ** p;
    } else {
      const span = def.max - def.min;
      value = def.min + Math.expm1(p * Math.log1p(span));
    }
  } else {
    value = def.min + p * (def.max - def.min);
  }
  let snapped = value;
  if (options.snapToStep === true && isNum(def.step) && def.step > 0) {
    snapped = def.min + Math.round((value - def.min) / def.step) * def.step;
  }
  const rounded = roundToDecimals(clamp(snapped, def.min, def.max), def.decimals);
  return roundToDecimals(clamp(rounded, def.min, def.max), def.decimals);
}

// ---- 변경 묶음(트랜잭션) ----

function collectChangeEntries(changes) {
  const issues = [];
  const entries = [];
  if (changes == null) return { entries, issues };

  if (Array.isArray(changes)) {
    changes.forEach((item, index) => {
      if (!isPlainObject(item)) {
        issues.push(
          makeIssue('오류', '변경_형식_오류', `변경 항목 ${index + 1}이(가) 객체가 아닙니다`, { index })
        );
        return;
      }
      const rawKey = item.key ?? item.property ?? item.name;
      if (typeof rawKey !== 'string' || rawKey.trim() === '') {
        issues.push(
          makeIssue('오류', '변경_형식_오류', `변경 항목 ${index + 1}에 속성 키가 없습니다`, { index })
        );
        return;
      }
      const hasValue = hasOwn(item, 'value') || hasOwn(item, 'input');
      if (!hasValue) {
        issues.push(
          makeIssue('오류', '변경_형식_오류', `변경 항목 ${index + 1}에 값이 없습니다`, {
            index,
            property: rawKey.trim(),
          })
        );
        return;
      }
      entries.push({
        key: rawKey.trim(),
        value: hasOwn(item, 'value') ? item.value : item.input,
      });
    });
    return { entries, issues };
  }

  if (isPlainObject(changes)) {
    for (const key of Object.keys(changes)) {
      entries.push({ key, value: changes[key] });
    }
    return { entries, issues };
  }

  issues.push(
    makeIssue('오류', '변경_형식_오류', '변경 목록은 속성 객체 또는 배열이어야 합니다')
  );
  return { entries, issues };
}

function compareChangeEntries(a, b) {
  const ia = KEY_ORDER.has(a.key) ? KEY_ORDER.get(a.key) : PROPERTY_KEYS.length;
  const ib = KEY_ORDER.has(b.key) ? KEY_ORDER.get(b.key) : PROPERTY_KEYS.length;
  if (ia !== ib) return ia - ib;
  return cmpStr(a.key, b.key);
}

function planChanges(changes) {
  const collected = collectChangeEntries(changes);
  const entries = [...collected.entries].sort(compareChangeEntries);
  const issues = [...collected.issues];

  if (entries.length === 0 && issues.length === 0) {
    issues.push(makeIssue('오류', '빈_변경', '변경할 속성이 없습니다'));
  }

  const results = [];
  const patch = {};

  for (const entry of entries) {
    const res = normalizePropertyValue(entry.key, entry.value);
    if (!res.ok) {
      results.push({
        key: entry.key,
        input: entry.value,
        ok: false,
        value: null,
        clamped: false,
        rounded: false,
        unit: null,
        code: res.code,
        message: res.message,
      });
      issues.push(makeIssue('오류', res.code, res.message, { property: entry.key }));
      continue;
    }
    results.push({
      key: entry.key,
      input: entry.value,
      ok: true,
      value: res.value,
      clamped: res.clamped,
      rounded: res.rounded,
      unit: res.unit,
      code: null,
      message: null,
    });
    patch[entry.key] = res.value;
    if (res.clamped) {
      const def = getPropertyDefinition(entry.key);
      issues.push(
        makeIssue(
          '경고',
          '범위_보정',
          `${entry.key} 값이 허용 범위(${def.min}..${def.max})로 보정되었습니다`,
          { property: entry.key }
        )
      );
    }
  }

  const sortedIssues = sortIssues(issues);
  const hasError = sortedIssues.some((issue) => issue.level === '오류');
  return {
    ok: !hasError,
    status: hasError ? '오류' : sortedIssues.length > 0 ? '경고' : '통과',
    issues: sortedIssues,
    reasonCodes: reasonCodesOf(sortedIssues),
    changes: results,
    patch,
  };
}

export function applyPropertyPatch(currentValues = {}, patch = {}) {
  const base = isPlainObject(currentValues) ? currentValues : {};
  const add = isPlainObject(patch) ? patch : {};
  return { ...base, ...add };
}

// 여러 속성 동시 수정 트랜잭션을 계획한다.
// 반환된 patch는 검증을 통과한 속성만 담고, previousValues는 되돌리기용 스냅샷이다.
export function planPropertyTransaction(currentValues = {}, changes) {
  const base = isPlainObject(currentValues) ? currentValues : {};
  const plan = planChanges(changes);
  const previousValues = {};

  for (const key of Object.keys(plan.patch)) {
    const def = getPropertyDefinition(key);
    previousValues[key] =
      isPlainObject(currentValues) && hasOwn(currentValues, key)
        ? currentValues[key]
        : def.default;
  }

  const nextValues = applyPropertyPatch(base, plan.patch);
  return {
    ...plan,
    previousValues,
    nextValues,
    partial: !plan.ok && Object.keys(plan.patch).length > 0,
  };
}

// 트랜잭션의 previousValues로 현재 값을 되돌린다(원본 불변).
export function revertPropertyTransaction(currentValues = {}, transaction) {
  const base = isPlainObject(currentValues) ? currentValues : {};
  const previous = isPlainObject(transaction?.previousValues) ? transaction.previousValues : {};
  const patch = { ...previous };
  const hasPatch = Object.keys(patch).length > 0;
  const issues = hasPatch
    ? []
    : [makeIssue('오류', '빈_트랜잭션', '되돌릴 이전 값 스냅샷이 없습니다')];
  return {
    ok: hasPatch,
    status: hasPatch ? '통과' : '오류',
    patch,
    nextValues: applyPropertyPatch(base, patch),
    issues,
    reasonCodes: reasonCodesOf(issues),
  };
}

// ---- 다중 선택 ----

function normalizeSelection(selection) {
  if (!Array.isArray(selection)) {
    return {
      items: [],
      issues: [makeIssue('오류', '선택_목록_오류', '선택 목록은 배열이어야 합니다')],
    };
  }
  if (selection.length === 0) {
    return {
      items: [],
      issues: [makeIssue('오류', '빈_선택', '선택된 클립이 없습니다')],
    };
  }
  const issues = [];
  const items = selection.map((raw, index) => {
    if (isPlainObject(raw) && isPlainObject(raw.values)) {
      const id = typeof raw.id === 'string' && raw.id !== '' ? raw.id : `clip-${index + 1}`;
      return { id, values: raw.values };
    }
    if (isPlainObject(raw)) {
      const id = typeof raw.id === 'string' && raw.id !== '' ? raw.id : `clip-${index + 1}`;
      return { id, values: raw };
    }
    issues.push(
      makeIssue('오류', '선택_항목_오류', `선택 항목 ${index + 1}이(가) 객체가 아닙니다`, { index })
    );
    return { id: `clip-${index + 1}`, values: {} };
  });
  return { items, issues };
}

function effectiveValue(values, key) {
  const def = getPropertyDefinition(key);
  if (!def) return null;
  if (!isPlainObject(values) || !hasOwn(values, key)) return def.default;
  const res = normalizePropertyValue(key, values[key]);
  return res.ok ? res.value : def.default;
}

// 다중 선택 항목들의 속성별 공통값/혼합값(mixed)을 판정한다.
export function summarizeSelection(selection) {
  const { items, issues } = normalizeSelection(selection);
  const hasError = issues.some((issue) => issue.level === '오류');
  if (hasError) {
    const sorted = sortIssues(issues);
    return {
      ok: false,
      status: '오류',
      count: items.length,
      issues: sorted,
      reasonCodes: reasonCodesOf(sorted),
      properties: {},
      commonValues: {},
      mixedKeys: [],
      hasMixed: false,
    };
  }

  const properties = {};
  const commonValues = {};
  const mixedKeys = [];

  for (const key of PROPERTY_KEYS) {
    const def = PROPERTY_DEFINITIONS[key];
    const values = items.map((item) => effectiveValue(item.values, key));
    const first = values[0];
    const same = values.every((v) => Object.is(v, first));
    const status = same ? '공통' : '혼합';
    const value = same ? first : null;
    properties[key] = {
      key,
      label: def.label,
      unit: def.unit,
      status,
      value,
      values,
      display: same ? formatPropertyValue(key, value) : '혼합',
    };
    if (same) commonValues[key] = value;
    else mixedKeys.push(key);
  }

  return {
    ok: true,
    status: mixedKeys.length > 0 ? '혼합' : '공통',
    count: items.length,
    issues: [],
    reasonCodes: [],
    properties,
    commonValues,
    mixedKeys,
    hasMixed: mixedKeys.length > 0,
  };
}

// 다중 선택에 같은 변경을 일괄 적용하는 트랜잭션을 계획한다.
// 각 항목의 이전 값 스냅샷(perItem[].previousValues)과 다음 값을 함께 반환한다.
export function planBulkPropertyTransaction(selection, changes) {
  const sel = normalizeSelection(selection);
  const plan = planChanges(changes);
  const sortedIssues = sortIssues([...sel.issues, ...plan.issues]);
  const hasError = sortedIssues.some((issue) => issue.level === '오류');
  const summary = summarizeSelection(selection);

  const perItem = sel.items.map((item) => {
    const previousValues = {};
    for (const key of Object.keys(plan.patch)) {
      const def = getPropertyDefinition(key);
      previousValues[key] =
        isPlainObject(item.values) && hasOwn(item.values, key)
          ? item.values[key]
          : def.default;
    }
    return {
      id: item.id,
      previousValues,
      patch: { ...plan.patch },
      nextValues: applyPropertyPatch(item.values, plan.patch),
    };
  });

  return {
    ok: !hasError,
    status: hasError ? '오류' : sortedIssues.length > 0 ? '경고' : '통과',
    issues: sortedIssues,
    reasonCodes: reasonCodesOf(sortedIssues),
    changes: plan.changes,
    patch: plan.patch,
    perItem,
    summary,
  };
}
