// 파라미터 정의·값 검증, 클램프 제안 계산 (의존성 없는 순수 모듈)

export const PARAM_TYPES = Object.freeze(["number", "integer", "boolean", "string", "enum"]);

// JSON 파일에서는 NaN/Infinity를 표현할 수 없으므로 합성 입력에서만 쓰는 문자열 센티널을 허용한다.
export const NON_FINITE_SENTINELS = Object.freeze({
  NaN: Number.NaN,
  Infinity: Number.POSITIVE_INFINITY,
  "-Infinity": Number.NEGATIVE_INFINITY
});

export function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function typeOfValue(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

export function valuesEqual(a, b) {
  if (Object.is(a, b)) return true;
  if (typeof a === "object" && typeof b === "object" && a !== null && b !== null) {
    try {
      return JSON.stringify(a) === JSON.stringify(b);
    } catch {
      return false;
    }
  }
  return false;
}

export function clampNumber(value, min, max) {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function finding(severity, code, message, extra = {}) {
  const item = { severity, code, message };
  if (extra.param !== undefined) item.param = extra.param;
  if (extra.detail !== undefined) item.detail = extra.detail;
  return item;
}

function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function withUnit(value, unit) {
  return unit ? `${value}${unit}` : String(value);
}

function describeFinite(value) {
  if (Number.isNaN(value)) return "NaN";
  if (value === Number.POSITIVE_INFINITY) return "Infinity";
  if (value === Number.NEGATIVE_INFINITY) return "-Infinity";
  return String(value);
}

/**
 * 프리셋 파라미터 정의 자체를 검사하고 정규화된 정의 목록을 돌려준다.
 * 클립 길이 의존(maxFromClipDuration) 검사는 실제 값 검증 단계에서 수행한다.
 */
export function validateParamDefinitions(parameters) {
  const findings = [];
  const defs = [];
  const seen = new Set();

  if (!Array.isArray(parameters)) {
    findings.push(
      finding("error", "프리셋_정의_오류", "프리셋 parameters가 배열이 아님", {
        detail: { actualType: typeOfValue(parameters) }
      })
    );
    return { findings, defs };
  }

  if (parameters.length === 0) {
    findings.push(
      finding("warning", "프리셋_파라미터_없음", "프리셋에 정의된 파라미터가 없음")
    );
  }

  parameters.forEach((rawDef, index) => {
    if (!isPlainObject(rawDef)) {
      findings.push(
        finding("error", "프리셋_정의_오류", `파라미터 정의 #${index}가 객체가 아님`, {
          detail: { index, actualType: typeOfValue(rawDef) }
        })
      );
      return;
    }

    const name = rawDef.name;
    if (typeof name !== "string" || name.trim() === "") {
      findings.push(
        finding("error", "프리셋_정의_오류", `파라미터 정의 #${index}에 유효한 name이 없음`, {
          detail: { index }
        })
      );
      return;
    }

    if (seen.has(name)) {
      findings.push(
        finding("error", "프리셋_파라미터_중복", `프리셋 파라미터 이름 '${name}'이(가) 중복됨`, {
          param: name,
          detail: { index }
        })
      );
      return;
    }
    seen.add(name);

    const type = rawDef.type;
    if (!PARAM_TYPES.includes(type)) {
      findings.push(
        finding("error", "프리셋_정의_오류", `파라미터 '${name}'의 타입 '${String(type)}'이(가) 지원되지 않음`, {
          param: name,
          detail: { type, supportedTypes: [...PARAM_TYPES] }
        })
      );
      return;
    }

    const def = {
      name,
      type,
      default: rawDef.default,
      unit: typeof rawDef.unit === "string" ? rawDef.unit : undefined
    };

    let defValid = true;

    if (type === "number" || type === "integer") {
      if (rawDef.min !== undefined) {
        if (!isFiniteNumber(rawDef.min)) {
          findings.push(
            finding("error", "프리셋_범위_정의_오류", `파라미터 '${name}'의 min이 유한한 숫자가 아님`, {
              param: name,
              detail: { min: rawDef.min }
            })
          );
          defValid = false;
        } else {
          def.min = rawDef.min;
        }
      }
      if (rawDef.max !== undefined) {
        if (!isFiniteNumber(rawDef.max)) {
          findings.push(
            finding("error", "프리셋_범위_정의_오류", `파라미터 '${name}'의 max가 유한한 숫자가 아님`, {
              param: name,
              detail: { max: rawDef.max }
            })
          );
          defValid = false;
        } else {
          def.max = rawDef.max;
        }
      }
      if (def.min !== undefined && def.max !== undefined && def.min > def.max) {
        findings.push(
          finding("error", "프리셋_범위_정의_오류", `파라미터 '${name}'의 min(${def.min})이 max(${def.max})보다 큼`, {
            param: name,
            detail: { min: def.min, max: def.max }
          })
        );
        defValid = false;
      }
      if (rawDef.maxFromClipDuration !== undefined) {
        if (typeof rawDef.maxFromClipDuration !== "boolean") {
          findings.push(
            finding("error", "프리셋_정의_오류", `파라미터 '${name}'의 maxFromClipDuration이 불리언이 아님`, {
              param: name,
              detail: { maxFromClipDuration: rawDef.maxFromClipDuration }
            })
          );
          defValid = false;
        } else {
          def.maxFromClipDuration = rawDef.maxFromClipDuration;
        }
      }

      if (!defValid) return;

      if (typeof def.default !== "number" || !Number.isFinite(def.default)) {
        findings.push(
          finding("error", "프리셋_기본값_오류", `파라미터 '${name}'의 기본값이 유한한 숫자가 아님`, {
            param: name,
            detail: { default: def.default }
          })
        );
        return;
      }
      if (type === "integer" && !Number.isInteger(def.default)) {
        findings.push(
          finding("error", "프리셋_기본값_오류", `파라미터 '${name}'의 기본값 ${def.default}이(가) 정수가 아님`, {
            param: name,
            detail: { default: def.default }
          })
        );
        return;
      }
      if (
        (def.min !== undefined && def.default < def.min) ||
        (def.max !== undefined && def.default > def.max)
      ) {
        findings.push(
          finding("error", "프리셋_기본값_오류", `파라미터 '${name}'의 기본값 ${def.default}이(가) 정의된 범위를 벗어남`, {
            param: name,
            detail: { default: def.default, min: def.min ?? null, max: def.max ?? null }
          })
        );
        return;
      }
    } else if (type === "boolean") {
      if (typeof def.default !== "boolean") {
        findings.push(
          finding("error", "프리셋_기본값_오류", `파라미터 '${name}'의 기본값이 불리언이 아님`, {
            param: name,
            detail: { default: def.default }
          })
        );
        return;
      }
    } else if (type === "string") {
      for (const key of ["minLength", "maxLength"]) {
        if (rawDef[key] !== undefined) {
          if (!Number.isInteger(rawDef[key]) || rawDef[key] < 0) {
            findings.push(
              finding("error", "프리셋_범위_정의_오류", `파라미터 '${name}'의 ${key}가 0 이상 정수가 아님`, {
                param: name,
                detail: { [key]: rawDef[key] }
              })
            );
            defValid = false;
          } else {
            def[key] = rawDef[key];
          }
        }
      }
      if (def.minLength !== undefined && def.maxLength !== undefined && def.minLength > def.maxLength) {
        findings.push(
          finding("error", "프리셋_범위_정의_오류", `파라미터 '${name}'의 minLength가 maxLength보다 큼`, {
            param: name,
            detail: { minLength: def.minLength, maxLength: def.maxLength }
          })
        );
        defValid = false;
      }
      if (!defValid) return;
      if (typeof def.default !== "string") {
        findings.push(
          finding("error", "프리셋_기본값_오류", `파라미터 '${name}'의 기본값이 문자열이 아님`, {
            param: name,
            detail: { default: def.default }
          })
        );
        return;
      }
      const len = def.default.length;
      if (
        (def.minLength !== undefined && len < def.minLength) ||
        (def.maxLength !== undefined && len > def.maxLength)
      ) {
        findings.push(
          finding("error", "프리셋_기본값_오류", `파라미터 '${name}'의 기본값 길이 ${len}이(가) 허용 범위를 벗어남`, {
            param: name,
            detail: { default: def.default, minLength: def.minLength ?? null, maxLength: def.maxLength ?? null }
          })
        );
        return;
      }
    } else if (type === "enum") {
      if (!Array.isArray(rawDef.values) || rawDef.values.length === 0) {
        findings.push(
          finding("error", "프리셋_정의_오류", `파라미터 '${name}'의 enum values가 비어 있지 않은 배열이 아님`, {
            param: name,
            detail: { values: rawDef.values }
          })
        );
        return;
      }
      def.values = [...rawDef.values];
      if (!def.values.some((allowed) => valuesEqual(allowed, def.default))) {
        findings.push(
          finding("error", "프리셋_기본값_오류", `파라미터 '${name}'의 기본값이 enum 허용값에 없음`, {
            param: name,
            detail: { default: def.default, values: def.values }
          })
        );
        return;
      }
    }

    defs.push(def);
  });

  if (findings.every((f) => f.severity !== "error")) {
    findings.push(
      finding("pass", "프리셋_정의_정상", "프리셋 파라미터 정의가 유효함", {
        detail: { parameterCount: defs.length }
      })
    );
  }

  return { findings, defs };
}

/**
 * 파라미터 값 하나를 검증한다.
 * 반환: { findings, value(정규화된 입력값), appliedValue(클램프 반영값), clampSuggestion, clamped }
 */
export function validateParamValue(def, rawValue, options = {}) {
  const { clipDurationMs = null, autoClamp = false } = options;

  let value = rawValue;
  if (
    (def.type === "number" || def.type === "integer") &&
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(NON_FINITE_SENTINELS, value)
  ) {
    value = NON_FINITE_SENTINELS[value];
  }

  const base = { value, appliedValue: value, clampSuggestion: null, clamped: false };

  if (def.type === "number" || def.type === "integer") {
    if (typeof value !== "number") {
      return {
        ...base,
        findings: [
          finding(
            "error",
            "파라미터_타입_불일치",
            `파라미터 '${def.name}'은(는) ${def.type === "integer" ? "정수" : "숫자"} 타입이어야 하나 ${typeOfValue(rawValue)} 값이 들어옴`,
            {
              param: def.name,
              detail: { expected: def.type, actual: typeOfValue(rawValue), value: rawValue }
            }
          )
        ]
      };
    }

    if (!Number.isFinite(value)) {
      return {
        ...base,
        findings: [
          finding(
            "error",
            "파라미터_비유한값",
            `파라미터 '${def.name}' 값이 유한한 숫자가 아님 (${describeFinite(value)})`,
            {
              param: def.name,
              detail: { expected: def.type, value: describeFinite(value) }
            }
          )
        ]
      };
    }

    if (def.type === "integer" && !Number.isInteger(value)) {
      return {
        ...base,
        findings: [
          finding(
            "error",
            "파라미터_정수_아님",
            `파라미터 '${def.name}' 값 ${value}이(가) 정수가 아님`,
            {
              param: def.name,
              detail: { value }
            }
          )
        ]
      };
    }

    const min = def.min ?? Number.NEGATIVE_INFINITY;
    let max = def.max ?? Number.POSITIVE_INFINITY;
    let effectiveMax = null;
    if (
      def.maxFromClipDuration === true &&
      typeof clipDurationMs === "number" &&
      Number.isFinite(clipDurationMs) &&
      clipDurationMs > 0
    ) {
      const bounded = Math.min(max, clipDurationMs);
      if (bounded !== max) effectiveMax = bounded;
      max = bounded;
    }

    if (value < min || value > max) {
      const clampedValue = clampNumber(value, min, max);
      const rangeDetail = {
        value,
        min: Number.isFinite(min) ? min : null,
        max: Number.isFinite(max) ? max : null,
        clampSuggestion: clampedValue
      };
      if (effectiveMax !== null) rangeDetail.effectiveMax = effectiveMax;
      if (def.maxFromClipDuration === true) rangeDetail.maxFromClipDuration = true;

      if (autoClamp) {
        return {
          value,
          appliedValue: clampedValue,
          clampSuggestion: clampedValue,
          clamped: true,
          findings: [
            finding(
              "warning",
              "파라미터_클램프_적용",
              `파라미터 '${def.name}' 값 ${withUnit(value, def.unit)}이(가) 허용 범위를 벗어나 클램프 제안값 ${withUnit(clampedValue, def.unit)}(으)로 대체됨`,
              { param: def.name, detail: rangeDetail }
            )
          ]
        };
      }

      return {
        value,
        appliedValue: value,
        clampSuggestion: clampedValue,
        clamped: false,
        findings: [
          finding(
            "error",
            "파라미터_범위_초과",
            `파라미터 '${def.name}' 값 ${withUnit(value, def.unit)}이(가) 허용 범위를 벗어남 (클램프 제안값: ${withUnit(clampedValue, def.unit)})`,
            { param: def.name, detail: rangeDetail }
          )
        ]
      };
    }

    return {
      ...base,
      findings: [
        finding("pass", "파라미터_정상", `파라미터 '${def.name}' 값 ${withUnit(value, def.unit)}이(가) 유효함`, {
          param: def.name,
          detail: { value, ...(def.unit ? { unit: def.unit } : {}) }
        })
      ]
    };
  }

  if (def.type === "boolean") {
    if (typeof value !== "boolean") {
      return {
        ...base,
        findings: [
          finding(
            "error",
            "파라미터_타입_불일치",
            `파라미터 '${def.name}'은(는) 불리언 타입이어야 하나 ${typeOfValue(rawValue)} 값이 들어옴`,
            {
              param: def.name,
              detail: { expected: "boolean", actual: typeOfValue(rawValue), value: rawValue }
            }
          )
        ]
      };
    }
    return {
      ...base,
      findings: [
        finding("pass", "파라미터_정상", `파라미터 '${def.name}' 값이 유효함`, {
          param: def.name,
          detail: { value }
        })
      ]
    };
  }

  if (def.type === "string") {
    if (typeof value !== "string") {
      return {
        ...base,
        findings: [
          finding(
            "error",
            "파라미터_타입_불일치",
            `파라미터 '${def.name}'은(는) 문자열 타입이어야 하나 ${typeOfValue(rawValue)} 값이 들어옴`,
            {
              param: def.name,
              detail: { expected: "string", actual: typeOfValue(rawValue), value: rawValue }
            }
          )
        ]
      };
    }
    const length = value.length;
    const tooShort = def.minLength !== undefined && length < def.minLength;
    const tooLong = def.maxLength !== undefined && length > def.maxLength;
    if (tooShort || tooLong) {
      return {
        ...base,
        findings: [
          finding(
            "error",
            "문자열_길이_위반",
            `파라미터 '${def.name}' 문자열 길이 ${length}이(가) 허용 범위(${def.minLength ?? 0}~${def.maxLength ?? "∞"})를 벗어남`,
            {
              param: def.name,
              detail: {
                length,
                minLength: def.minLength ?? null,
                maxLength: def.maxLength ?? null
              }
            }
          )
        ]
      };
    }
    return {
      ...base,
      findings: [
        finding("pass", "파라미터_정상", `파라미터 '${def.name}' 값이 유효함`, {
          param: def.name,
          detail: { length }
        })
      ]
    };
  }

  if (def.type === "enum") {
    const allowed = def.values.some((candidate) => valuesEqual(candidate, value));
    if (!allowed) {
      return {
        ...base,
        findings: [
          finding(
            "error",
            "열거값_불일치",
            `파라미터 '${def.name}' 값 ${JSON.stringify(value)}이(가) 허용된 열거값에 없음`,
            {
              param: def.name,
              detail: { value, allowed: def.values }
            }
          )
        ]
      };
    }
    return {
      ...base,
      findings: [
        finding("pass", "파라미터_정상", `파라미터 '${def.name}' 값 ${JSON.stringify(value)}이(가) 유효함`, {
          param: def.name,
          detail: { value }
        })
      ]
    };
  }

  // validateParamDefinitions를 통과한 정의라면 여기까지 오지 않는다.
  return {
    ...base,
    findings: [
      finding("error", "프리셋_정의_오류", `파라미터 '${def.name}'의 타입 '${String(def.type)}'을(를) 검증할 수 없음`, {
        param: def.name,
        detail: { type: def.type }
      })
    ]
  };
}
