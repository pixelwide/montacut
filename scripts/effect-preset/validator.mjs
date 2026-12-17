// 몬타컷 이펙트 프리셋 적용·파라미터 범위 정합 검사기 핵심 로직

import {
  isPlainObject,
  validateParamDefinitions,
  validateParamValue,
  valuesEqual,
  typeOfValue
} from "./params.mjs";
import {
  isValidVersion,
  resolveMigrations,
  migrateParamsThroughSteps
} from "./version.mjs";

const MODES = Object.freeze(["append", "replace", "merge"]);
const MERGE_PREFERENCES = Object.freeze(["preserve", "overwrite"]);

function finding(severity, code, message, extra = {}) {
  const item = { severity, code, message };
  if (extra.param !== undefined) item.param = extra.param;
  if (extra.detail !== undefined) item.detail = extra.detail;
  return item;
}

function cloneEffect(effect) {
  return { ...effect, params: { ...(effect.params ?? {}) } };
}

function makeUniqueEffectId(stack, effectKind, preferred) {
  const used = new Set(stack.map((e) => e.id).filter((id) => typeof id === "string"));
  if (typeof preferred === "string" && preferred !== "" && !used.has(preferred)) {
    return preferred;
  }
  const base = `fx-${effectKind}`;
  for (let n = 1; n < 10000; n += 1) {
    const candidate = `${base}-${n}`;
    if (!used.has(candidate)) return candidate;
  }
  return `${base}-${used.size + 1}`;
}

function migrationFailureFinding(reason, fromVersion, toVersion, source, extra = {}) {
  const detail = { fromVersion, toVersion, source, ...extra };
  if (reason === "too-new") {
    return finding(
      "error",
      "버전_신규_불가",
      `${source === "overrides" ? "오버라이드" : "기존 이펙트"} 버전 ${fromVersion}이(가) 프리셋 버전 ${toVersion}보다 최신임`,
      { detail }
    );
  }
  if (reason === "invalid-version") {
    return finding(
      "error",
      "버전_형식_오류",
      `버전 형식 '${String(fromVersion)}' 또는 '${String(toVersion)}'을(를) 해석할 수 없음`,
      { detail }
    );
  }
  if (reason === "cycle") {
    return finding(
      "error",
      "버전_매핑_순환",
      `버전 ${fromVersion}에서 ${toVersion}(으)로의 매핑에 순환이 있음`,
      { detail }
    );
  }
  return finding(
    "error",
    "버전_매핑_없음",
    `프리셋 버전 ${fromVersion}에서 ${toVersion}(으)로의 파라미터 이름 매핑이 없음`,
    { detail }
  );
}

function runMigration({ preset, presetVersion, fromVersion, params, source, extraDetail, findings, renamed, changes }) {
  const resolved = resolveMigrations(preset, fromVersion);
  if (!resolved.ok) {
    findings.push(
      migrationFailureFinding(resolved.reason, fromVersion, presetVersion, source, extraDetail)
    );
    return { params: { ...params }, ok: false };
  }
  if (resolved.steps.length === 0) {
    return { params: { ...params }, ok: true };
  }

  const migrated = migrateParamsThroughSteps(params, resolved.steps);
  findings.push(
    finding(
      "warning",
      "버전_마이그레이션_적용",
      `${source === "overrides" ? "오버라이드" : "기존 이펙트"} 버전 ${fromVersion}을(를) 프리셋 버전 ${presetVersion}(으)로 마이그레이션함`,
      { detail: { fromVersion, toVersion: presetVersion, source, stepCount: resolved.steps.length, ...extraDetail } }
    )
  );

  for (const item of migrated.applied) {
    findings.push(
      finding(
        "warning",
        "파라미터_이름_변경",
        `구버전 파라미터 이름 '${item.from}'을(를) '${item.to}'(으)로 매핑함`,
        {
          param: item.to,
          detail: {
            from: item.from,
            to: item.to,
            source,
            fromVersion: item.fromVersion,
            toVersion: item.toVersion,
            ...extraDetail
          }
        }
      )
    );
    renamed.push({
      from: item.from,
      to: item.to,
      source,
      fromVersion: item.fromVersion,
      toVersion: item.toVersion,
      ...extraDetail
    });
    changes.push({
      param: item.to,
      action: "rename",
      fromParam: item.from,
      source,
      ...extraDetail
    });
  }

  for (const conflict of migrated.conflicts) {
    findings.push(
      finding(
        "error",
        "파라미터_이름_충돌",
        `구버전 파라미터 '${conflict.from}'과(와) 현재 파라미터 '${conflict.to}'이(가) 동시에 지정되어 충돌함`,
        {
          param: conflict.to,
          detail: { ...conflict, source, ...extraDetail }
        }
      )
    );
  }

  return { params: migrated.params, ok: true };
}

/**
 * 이펙트 프리셋 적용·파라미터 정합 검사.
 * 입력을 변경하지 않고 판정 결과 객체를 반환한다.
 */
export function validateEffectPreset(input) {
  const findings = [];
  const changes = [];
  const renamed = [];

  if (!isPlainObject(input)) {
    findings.push(
      finding("error", "입력_형식_오류", "입력이 JSON 객체가 아님", {
        detail: { actualType: typeOfValue(input) }
      })
    );
    return finalizeResult({
      input: {},
      presetInfo: { id: null, version: null, effect: null },
      clipInfo: { id: null, kind: null, durationMs: null, effectCountBefore: 0, effectCountAfter: 0 },
      mode: null,
      findings,
      clampSuggestions: {},
      applied: null,
      stackBefore: [],
      stackAfter: []
    });
  }

  const presetRaw = input.preset;
  const clipRaw = input.clip;
  const presetIsObject = isPlainObject(presetRaw);
  const clipIsObject = isPlainObject(clipRaw);

  // ---- 프리셋 정의 검사 ----
  let presetId = null;
  let presetEffect = null;
  let presetVersion = "1.0.0";
  let presetVersionValid = true;
  let compatibleClips;
  let defs = [];

  if (!presetIsObject) {
    findings.push(
      finding("error", "프리셋_정의_오류", "입력에 프리셋 객체가 없음", {
        detail: { actualType: typeOfValue(presetRaw) }
      })
    );
  } else {
    if (typeof presetRaw.id === "string" && presetRaw.id.trim() !== "") {
      presetId = presetRaw.id;
    } else {
      findings.push(finding("error", "프리셋_정의_오류", "프리셋 id가 비어 있거나 문자열이 아님"));
    }

    if (typeof presetRaw.effect === "string" && presetRaw.effect.trim() !== "") {
      presetEffect = presetRaw.effect;
    } else {
      findings.push(finding("error", "프리셋_정의_오류", "프리셋 effect 종류가 비어 있거나 문자열이 아님"));
    }

    if (presetRaw.version !== undefined) {
      if (typeof presetRaw.version !== "string" || !isValidVersion(presetRaw.version)) {
        presetVersionValid = false;
        presetVersion = String(presetRaw.version);
        findings.push(
          finding("error", "프리셋_정의_오류", `프리셋 버전 '${String(presetRaw.version)}' 형식이 올바르지 않음`, {
            detail: { version: presetRaw.version }
          })
        );
      } else {
        presetVersion = presetRaw.version;
      }
    }

    if (presetRaw.compatibleClips !== undefined) {
      if (!Array.isArray(presetRaw.compatibleClips)) {
        findings.push(
          finding("error", "프리셋_정의_오류", "프리셋 compatibleClips가 배열이 아님", {
            detail: { actualType: typeOfValue(presetRaw.compatibleClips) }
          })
        );
      } else {
        compatibleClips = presetRaw.compatibleClips;
      }
    }

    if (presetRaw.migrations !== undefined && !Array.isArray(presetRaw.migrations)) {
      findings.push(
        finding("error", "프리셋_정의_오류", "프리셋 migrations가 배열이 아님", {
          detail: { actualType: typeOfValue(presetRaw.migrations) }
        })
      );
    }

    const defsResult = validateParamDefinitions(presetRaw.parameters);
    findings.push(...defsResult.findings);
    defs = defsResult.defs;
  }

  const defMap = new Map(defs.map((def) => [def.name, def]));

  // ---- 클립 검사 ----
  let clipId = null;
  let clipKind = null;
  let clipDurationMs = null;
  let clipDurationValid = true;
  let clipMaxEffects;
  let stackBefore = [];

  if (!clipIsObject) {
    findings.push(
      finding("error", "클립_정의_오류", "입력에 클립 객체가 없음", {
        detail: { actualType: typeOfValue(clipRaw) }
      })
    );
  } else {
    if (typeof clipRaw.id === "string" && clipRaw.id.trim() !== "") {
      clipId = clipRaw.id;
    }
    if (typeof clipRaw.kind === "string" && clipRaw.kind.trim() !== "") {
      clipKind = clipRaw.kind;
    } else {
      findings.push(finding("error", "클립_정의_오류", "클립 kind가 비어 있거나 문자열이 아님"));
    }

    if (
      typeof clipRaw.durationMs !== "number" ||
      !Number.isFinite(clipRaw.durationMs) ||
      clipRaw.durationMs <= 0
    ) {
      clipDurationValid = false;
      findings.push(
        finding("error", "클립_길이_오류", "클립 durationMs가 0보다 큰 유한한 숫자가 아님", {
          detail: { durationMs: clipRaw.durationMs }
        })
      );
    } else {
      clipDurationMs = clipRaw.durationMs;
    }

    if (clipRaw.maxEffects !== undefined) {
      if (!Number.isInteger(clipRaw.maxEffects) || clipRaw.maxEffects < 0) {
        findings.push(
          finding("error", "클립_정의_오류", "클립 maxEffects가 0 이상 정수가 아님", {
            detail: { maxEffects: clipRaw.maxEffects }
          })
        );
      } else {
        clipMaxEffects = clipRaw.maxEffects;
      }
    }

    if (clipRaw.effects === undefined) {
      stackBefore = [];
    } else if (!Array.isArray(clipRaw.effects)) {
      findings.push(
        finding("error", "클립_정의_오류", "클립 effects가 배열이 아님", {
          detail: { actualType: typeOfValue(clipRaw.effects) }
        })
      );
    } else {
      clipRaw.effects.forEach((rawEffect, index) => {
        if (
          !isPlainObject(rawEffect) ||
          typeof rawEffect.effect !== "string" ||
          rawEffect.effect.trim() === "" ||
          (rawEffect.params !== undefined && !isPlainObject(rawEffect.params))
        ) {
          findings.push(
            finding("error", "기존_이펙트_형식_오류", `기존 이펙트 #${index} 형식이 올바르지 않음`, {
              detail: { index }
            })
          );
          return;
        }
        stackBefore.push({
          ...rawEffect,
          params: isPlainObject(rawEffect.params) ? { ...rawEffect.params } : {}
        });
      });
    }
  }

  // ---- 모드·정책·오버라이드 형식 ----
  let mode = input.mode === undefined ? "append" : input.mode;
  if (!MODES.includes(mode)) {
    findings.push(
      finding("error", "모드_오류", `적용 모드 '${String(mode)}'이(가) 지원되지 않음 (append/replace/merge)`, {
        detail: { mode, supportedModes: [...MODES] }
      })
    );
    mode = "append";
  }

  const policyRaw = input.policy === undefined ? {} : input.policy;
  const policy = { autoClamp: false, allowUnknown: false, mergePreference: "preserve" };
  if (!isPlainObject(policyRaw)) {
    findings.push(
      finding("error", "입력_형식_오류", "policy가 객체가 아님", {
        detail: { actualType: typeOfValue(policyRaw) }
      })
    );
  } else {
    policy.autoClamp = policyRaw.autoClamp === true;
    policy.allowUnknown = policyRaw.allowUnknown === true;
    if (policyRaw.mergePreference !== undefined) {
      if (!MERGE_PREFERENCES.includes(policyRaw.mergePreference)) {
        findings.push(
          finding(
            "error",
            "입력_형식_오류",
            `policy.mergePreference '${String(policyRaw.mergePreference)}'이(가) 지원되지 않음 (preserve/overwrite)`,
            { detail: { mergePreference: policyRaw.mergePreference, supported: [...MERGE_PREFERENCES] } }
          )
        );
      } else {
        policy.mergePreference = policyRaw.mergePreference;
      }
    }
  }

  let overridesRaw = input.overrides === undefined ? {} : input.overrides;
  if (!isPlainObject(overridesRaw)) {
    findings.push(
      finding("error", "입력_형식_오류", "overrides가 객체가 아님", {
        detail: { actualType: typeOfValue(overridesRaw) }
      })
    );
    overridesRaw = {};
  }

  let targetEffectId;
  if (input.targetEffectId !== undefined) {
    if (typeof input.targetEffectId !== "string" || input.targetEffectId.trim() === "") {
      findings.push(
        finding("error", "입력_형식_오류", "targetEffectId가 비어 있지 않은 문자열이 아님", {
          detail: { targetEffectId: input.targetEffectId }
        })
      );
    } else {
      targetEffectId = input.targetEffectId;
    }
  }

  // ---- 클립 호환성 ----
  if (clipKind && presetIsObject) {
    if (Array.isArray(compatibleClips)) {
      if (compatibleClips.length === 0) {
        findings.push(
          finding("error", "클립_호환_불가", `프리셋 '${presetId ?? "(없음)"}'의 compatibleClips가 비어 있어 클립 종류 '${clipKind}'에 적용할 수 없음`, {
            detail: { clipKind, compatibleClips: [] }
          })
        );
      } else if (!compatibleClips.includes(clipKind)) {
        findings.push(
          finding("error", "클립_호환_불가", `이펙트 '${presetEffect ?? "(없음)"}'은(는) 클립 종류 '${clipKind}'과(와) 호환되지 않음 (허용: ${compatibleClips.join(", ")})`, {
            detail: { clipKind, compatibleClips: [...compatibleClips], effect: presetEffect }
          })
        );
      } else {
        findings.push(
          finding("pass", "클립_호환_정상", `이펙트 '${presetEffect ?? "(없음)"}'이(가) 클립 종류 '${clipKind}'과(와) 호환됨`, {
            detail: { clipKind, compatibleClips: [...compatibleClips] }
          })
        );
      }
    } else {
      findings.push(
        finding("pass", "클립_호환_정상", `클립 종류 '${clipKind}'에 대한 별도 호환 제한이 없어 호환으로 간주함`, {
          detail: { clipKind, compatibleClips: null }
        })
      );
    }
  }

  // 프리셋 객체 자체가 없으면 여기서 마무리
  if (!presetIsObject) {
    return finalizeResult({
      input,
      presetInfo: { id: null, version: null, effect: null },
      clipInfo: {
        id: clipId,
        kind: clipKind,
        durationMs: clipDurationValid ? clipDurationMs : null,
        effectCountBefore: stackBefore.length,
        effectCountAfter: stackBefore.length
      },
      mode,
      findings,
      clampSuggestions: {},
      applied: null,
      stackBefore,
      stackAfter: stackBefore.map(cloneEffect)
    });
  }

  // ---- 오버라이드 버전 마이그레이션 ----
  const overrideSourceVersion =
    input.overrideVersion === undefined ? presetVersion : input.overrideVersion;
  let migratedOverrides = { ...overridesRaw };

  if (
    presetVersionValid &&
    overrideSourceVersion !== presetVersion
  ) {
    if (typeof overrideSourceVersion !== "string" || !isValidVersion(overrideSourceVersion)) {
      findings.push(
        migrationFailureFinding("invalid-version", overrideSourceVersion, presetVersion, "overrides")
      );
    } else {
      const migration = runMigration({
        preset: presetRaw,
        presetVersion,
        fromVersion: overrideSourceVersion,
        params: migratedOverrides,
        source: "overrides",
        extraDetail: {},
        findings,
        renamed,
        changes
      });
      migratedOverrides = migration.params;
    }
  }

  // ---- 적용 대상 선택 (merge / replace) ----
  let targets = [];
  let explicitTargetMissing = false;
  if (mode === "merge" || mode === "replace") {
    if (targetEffectId !== undefined) {
      const idx = stackBefore.findIndex((effect) => effect.id === targetEffectId);
      if (idx >= 0) {
        targets = [idx];
      } else {
        explicitTargetMissing = true;
        findings.push(
          finding("error", "대상_이펙트_없음", `지정한 대상 이펙트 '${targetEffectId}'을(를) 클립 스택에서 찾을 수 없음`, {
            detail: { targetEffectId, mode }
          })
        );
      }
    } else if (presetEffect) {
      stackBefore.forEach((effect, index) => {
        if (effect.effect === presetEffect) targets.push(index);
      });
    }

    if (!explicitTargetMissing && targets.length === 0) {
      const code = mode === "merge" ? "병합_대상_없음" : "교체_대상_없음";
      findings.push(
        finding(
          "warning",
          code,
          mode === "merge"
            ? `병합할 기존 '${presetEffect}' 이펙트가 없어 새 이펙트로 추가함`
            : `교체할 기존 '${presetEffect}' 이펙트가 없어 새 이펙트로 추가함`,
          { detail: { effect: presetEffect, mode } }
        )
      );
    }
    if (targets.length > 1) {
      findings.push(
        finding(
          "warning",
          "다중_대상_이펙트",
          `'${presetEffect}' 이펙트가 ${targets.length}개 있어 ${mode === "merge" ? "가장 마지막 이펙트를 병합 대상으로" : "모두 교체 대상으로"} 선택함`,
          { detail: { effect: presetEffect, mode, count: targets.length, indices: [...targets] } }
        )
      );
    }
    if (targets.length > 0 && targetEffectId !== undefined) {
      const targetEffect = stackBefore[targets[0]];
      if (presetEffect && targetEffect.effect !== presetEffect) {
        findings.push(
          finding(
            "warning",
            "대상_이펙트_종류_불일치",
            `지정한 대상 이펙트 '${targetEffect.id ?? targets[0]}'의 종류 '${targetEffect.effect}'이(가) 프리셋 이펙트 '${presetEffect}'와(와) 다름`,
            { detail: { targetEffectId, targetEffect: targetEffect.effect, presetEffect } }
          )
        );
      }
    }
  }

  const mergeTargetIndex =
    mode === "merge" && targets.length > 0 ? targets[targets.length - 1] : null;
  const mergeTarget = mergeTargetIndex === null ? null : stackBefore[mergeTargetIndex];
  let existingParams = null;

  if (mergeTarget) {
    existingParams = { ...mergeTarget.params };

    const foreignPreset =
      typeof mergeTarget.presetId === "string" &&
      presetId !== null &&
      mergeTarget.presetId !== presetId;

    if (foreignPreset) {
      findings.push(
        finding(
          "warning",
          "다른_프리셋_병합",
          `병합 대상 이펙트가 다른 프리셋 '${mergeTarget.presetId}'에서 생성됨 (현재 프리셋 '${presetId}')`,
          {
            detail: {
              existingPresetId: mergeTarget.presetId,
              presetId,
              effectId: mergeTarget.id ?? null
            }
          }
        )
      );
    } else if (presetVersionValid) {
      const existingSourceVersion =
        typeof mergeTarget.presetVersion === "string"
          ? mergeTarget.presetVersion
          : presetVersion;
      if (existingSourceVersion !== presetVersion) {
        const migration = runMigration({
          preset: presetRaw,
          presetVersion,
          fromVersion: existingSourceVersion,
          params: existingParams,
          source: "existing",
          extraDetail: { effectId: mergeTarget.id ?? null },
          findings,
          renamed,
          changes
        });
        existingParams = migration.params;
      }
    }

    for (const key of Object.keys(existingParams)) {
      if (!defMap.has(key)) {
        findings.push(
          finding(
            "warning",
            "기존_파라미터_알수없음",
            `병합 대상 이펙트의 파라미터 '${key}'이(가) 프리셋 정의에 없어 그대로 보존함`,
            {
              param: key,
              detail: { effectId: mergeTarget.id ?? null, value: existingParams[key] }
            }
          )
        );
      }
    }
  }

  // ---- 최종 파라미터 값 결정 ----
  const chosen = {};
  const provenance = {};

  for (const def of defs) {
    if (mergeTarget && Object.prototype.hasOwnProperty.call(existingParams, def.name)) {
      const existingValue = existingParams[def.name];
      if (valuesEqual(existingValue, def.default)) {
        chosen[def.name] = existingValue;
        provenance[def.name] = "existing";
      } else if (policy.mergePreference === "overwrite") {
        chosen[def.name] = def.default;
        provenance[def.name] = "preset-default";
        findings.push(
          finding(
            "warning",
            "기존_값_덮어쓰기",
            `병합 시 기존 파라미터 '${def.name}' 값 ${JSON.stringify(existingValue)}을(를) 프리셋 기본값 ${JSON.stringify(def.default)}(으)로 덮어씀`,
            {
              param: def.name,
              detail: {
                from: existingValue,
                to: def.default,
                source: "preset-default",
                mergePreference: "overwrite"
              }
            }
          )
        );
        changes.push({
          param: def.name,
          action: "overwrite",
          from: existingValue,
          to: def.default,
          source: "preset-default"
        });
      } else {
        chosen[def.name] = existingValue;
        provenance[def.name] = "existing";
        findings.push(
          finding(
            "warning",
            "기존_값_보존",
            `병합 충돌: 파라미터 '${def.name}'의 기존 값 ${JSON.stringify(existingValue)}을(를) 보존함 (프리셋 기본값 ${JSON.stringify(def.default)})`,
            {
              param: def.name,
              detail: {
                existing: existingValue,
                presetDefault: def.default,
                source: "preserve"
              }
            }
          )
        );
        changes.push({
          param: def.name,
          action: "preserve",
          existing: existingValue,
          presetDefault: def.default,
          source: "preserve"
        });
      }
    } else {
      chosen[def.name] = def.default;
      provenance[def.name] = "default";
    }
  }

  // 오버라이드 적용
  for (const key of Object.keys(migratedOverrides)) {
    const overrideValue = migratedOverrides[key];
    if (!defMap.has(key)) {
      if (policy.allowUnknown) {
        findings.push(
          finding(
            "warning",
            "알수없는_파라미터_무시",
            `알 수 없는 오버라이드 파라미터 '${key}'을(를) 무시함`,
            { param: key, detail: { value: overrideValue, allowUnknown: true } }
          )
        );
      } else {
        findings.push(
          finding(
            "error",
            "알_수_없는_파라미터",
            `프리셋에 없는 오버라이드 파라미터 '${key}'이(가) 지정됨`,
            { param: key, detail: { value: overrideValue } }
          )
        );
      }
      continue;
    }

    const previous = chosen[key];
    const existingHasKey =
      mergeTarget !== null &&
      Object.prototype.hasOwnProperty.call(existingParams, key);

    if (existingHasKey && !valuesEqual(existingParams[key], overrideValue)) {
      findings.push(
        finding(
          "warning",
          "기존_값_덮어쓰기",
          `병합 시 오버라이드가 기존 파라미터 '${key}' 값 ${JSON.stringify(existingParams[key])}을(를) ${JSON.stringify(overrideValue)}(으)로 덮어씀`,
          {
            param: key,
            detail: {
              from: existingParams[key],
              to: overrideValue,
              source: "override",
              mergePreference: policy.mergePreference
            }
          }
        )
      );
      changes.push({
        param: key,
        action: "override",
        from: existingParams[key],
        to: overrideValue,
        source: "override"
      });
    } else if (!valuesEqual(previous, overrideValue)) {
      changes.push({
        param: key,
        action: "override",
        from: previous,
        to: overrideValue,
        source: "override"
      });
    }

    chosen[key] = overrideValue;
    provenance[key] = "override";
  }

  // ---- 파라미터 값 검증 ----
  const finalParams = {};
  const clampSuggestions = {};
  const clamped = {};

  for (const def of defs) {
    const result = validateParamValue(def, chosen[def.name], {
      clipDurationMs: clipDurationValid ? clipDurationMs : null,
      autoClamp: policy.autoClamp
    });
    findings.push(...result.findings);
    finalParams[def.name] = result.appliedValue;

    if (result.clampSuggestion !== null && result.clampSuggestion !== undefined) {
      clampSuggestions[def.name] = result.clampSuggestion;
    }
    if (result.clamped) {
      clamped[def.name] = result.appliedValue;
      changes.push({
        param: def.name,
        action: "clamp",
        from: result.value,
        to: result.appliedValue,
        source: "autoClamp"
      });
    }
  }

  // 병합 대상의 프리셋 미정의 파라미터는 값 검증 없이 보존한다.
  if (mergeTarget) {
    for (const key of Object.keys(existingParams)) {
      if (!defMap.has(key)) {
        finalParams[key] = existingParams[key];
        provenance[key] = "existing";
      }
    }
  }

  // ---- 교체 시 기존 값 폐기 경고 ----
  if (mode === "replace" && targets.length > 0) {
    for (const index of targets) {
      const oldEffect = stackBefore[index];
      for (const key of Object.keys(oldEffect.params)) {
        const newHasKey = Object.prototype.hasOwnProperty.call(finalParams, key);
        if (!newHasKey || !valuesEqual(oldEffect.params[key], finalParams[key])) {
          findings.push(
            finding(
              "warning",
              "교체_기존값_폐기",
              `교체 시 기존 파라미터 '${key}' 값 ${JSON.stringify(oldEffect.params[key])}이(가) ${newHasKey ? `새 값 ${JSON.stringify(finalParams[key])}(으)로 변경` : "제거"}됨`,
              {
                param: key,
                detail: {
                  effectId: oldEffect.id ?? null,
                  from: oldEffect.params[key],
                  to: newHasKey ? finalParams[key] : null,
                  reason: newHasKey ? "changed" : "removed"
                }
              }
            )
          );
          changes.push({
            param: key,
            action: "discard",
            from: oldEffect.params[key],
            to: newHasKey ? finalParams[key] : null,
            source: "replace",
            effectId: oldEffect.id ?? null
          });
        }
      }
    }
  }

  // ---- 새 스택 구성 ----
  let newEffect;
  let stackAfter;

  if (mode === "merge" && mergeTarget) {
    newEffect = {
      ...mergeTarget,
      effect: presetEffect,
      presetId,
      presetVersion,
      params: finalParams
    };
    stackAfter = stackBefore.map((effect, index) =>
      index === mergeTargetIndex ? newEffect : cloneEffect(effect)
    );
  } else if (mode === "replace" && targets.length > 0) {
    const firstTarget = targets[0];
    const preferredId =
      targets.length === 1 && typeof stackBefore[firstTarget].id === "string"
        ? stackBefore[firstTarget].id
        : undefined;
    const effectId = makeUniqueEffectId(
      preferredId !== undefined
        ? stackBefore.filter((_, index) => !targets.includes(index))
        : stackBefore,
      presetEffect,
      preferredId
    );
    newEffect = {
      id: effectId,
      effect: presetEffect,
      presetId,
      presetVersion,
      params: finalParams
    };
    const remaining = stackBefore
      .filter((_, index) => !targets.includes(index))
      .map(cloneEffect);
    remaining.splice(firstTarget, 0, newEffect);
    stackAfter = remaining;
  } else {
    if (mode === "append") {
      const sameKindCount = stackBefore.filter((effect) => effect.effect === presetEffect).length;
      if (sameKindCount > 0) {
        findings.push(
          finding(
            "warning",
            "중복_이펙트",
            `클립에 이미 '${presetEffect}' 이펙트가 ${sameKindCount}개 있어 추가 적용 시 중복됨`,
            { detail: { effect: presetEffect, existingCount: sameKindCount } }
          )
        );
      }
    }
    const effectId = makeUniqueEffectId(stackBefore, presetEffect, input.newEffectId);
    newEffect = {
      id: effectId,
      effect: presetEffect,
      presetId,
      presetVersion,
      params: finalParams
    };
    stackAfter = [...stackBefore.map(cloneEffect), newEffect];
  }

  if (clipMaxEffects !== undefined && stackAfter.length > clipMaxEffects) {
    findings.push(
      finding(
        "error",
        "이펙트_개수_초과",
        `클립 이펙트 스택이 최대 허용 개수(${clipMaxEffects})를 초과함 (${stackAfter.length}개)`,
        { detail: { maxEffects: clipMaxEffects, count: stackAfter.length } }
      )
    );
  }

  const applied = {
    effectId: newEffect.id ?? null,
    effect: newEffect.effect,
    params: finalParams,
    provenance,
    renamed: [...renamed],
    clamped: { ...clamped },
    changes: [...changes]
  };

  return finalizeResult({
    input,
    presetInfo: { id: presetId, version: presetVersion, effect: presetEffect },
    clipInfo: {
      id: clipId,
      kind: clipKind,
      durationMs: clipDurationValid ? clipDurationMs : null,
      effectCountBefore: stackBefore.length,
      effectCountAfter: stackAfter.length
    },
    mode,
    findings,
    clampSuggestions,
    applied,
    stackBefore: stackBefore.map(cloneEffect),
    stackAfter: stackAfter.map(cloneEffect)
  });
}

function finalizeResult({
  input,
  presetInfo,
  clipInfo,
  mode,
  findings,
  clampSuggestions,
  applied,
  stackBefore,
  stackAfter
}) {
  const hasError = findings.some((f) => f.severity === "error");
  const hasWarning = findings.some((f) => f.severity === "warning");

  if (!hasError && !hasWarning) {
    findings.push(
      finding("pass", "적용_정상", "프리셋이 오류·경고 없이 적용 가능함", {
        detail: { effect: presetInfo.effect, mode }
      })
    );
  }

  const summary = {
    error: findings.filter((f) => f.severity === "error").length,
    warning: findings.filter((f) => f.severity === "warning").length,
    pass: findings.filter((f) => f.severity === "pass").length,
    total: findings.length
  };

  const verdict = summary.error > 0 ? "error" : summary.warning > 0 ? "warning" : "pass";

  return {
    id: typeof input.id === "string" ? input.id : null,
    title: typeof input.title === "string" && input.title.trim() !== "" ? input.title : null,
    verdict,
    mode,
    preset: { ...presetInfo },
    clip: { ...clipInfo },
    summary,
    findings,
    clampSuggestions: { ...clampSuggestions },
    applied,
    stackBefore,
    stackAfter
  };
}
