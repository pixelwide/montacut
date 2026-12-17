import test from "node:test";
import assert from "node:assert/strict";
import { validateEffectPreset } from "./validator.mjs";
import { makePreset, makeClip, makeInput, codes, findingsByCode } from "./fixtures.mjs";

test("정상: append 적용은 통과 판정과 적용_정상 코드를 낸다", () => {
  const input = makeInput({ overrides: { radius: 24, quality: "high" } });
  const result = validateEffectPreset(input);
  assert.equal(result.verdict, "pass");
  assert.equal(result.summary.error, 0);
  assert.equal(result.summary.warning, 0);
  assert.ok(codes(result).includes("적용_정상"));
  assert.equal(result.applied.params.radius, 24);
  assert.equal(result.applied.params.quality, "high");
  assert.equal(result.applied.params.intensity, 0.5);
  assert.equal(result.applied.provenance.radius, "override");
  assert.equal(result.applied.provenance.intensity, "default");
  assert.equal(result.stackBefore.length, 0);
  assert.equal(result.stackAfter.length, 1);
  assert.equal(result.clip.effectCountAfter, 1);
});

test("정상: summary 합계와 verdict가 findings와 일치한다", () => {
  const result = validateEffectPreset(makeInput({ overrides: { radius: 150 } }));
  assert.equal(result.verdict, "error");
  assert.equal(result.summary.error, findingsByCode(result, "파라미터_범위_초과").length);
  assert.equal(result.summary.total, result.findings.length);
  assert.equal(
    result.summary.error + result.summary.warning + result.summary.pass,
    result.summary.total
  );
});

test("입력: 객체가 아니면 입력_형식_오류", () => {
  const result = validateEffectPreset(null);
  assert.equal(result.verdict, "error");
  assert.equal(result.applied, null);
  assert.ok(codes(result).includes("입력_형식_오류"));
});

test("입력: 프리셋이 없으면 프리셋_정의_오류와 applied null", () => {
  const input = makeInput();
  delete input.preset;
  const result = validateEffectPreset(input);
  assert.equal(result.verdict, "error");
  assert.equal(result.applied, null);
  assert.ok(codes(result).includes("프리셋_정의_오류"));
});

test("입력: 클립이 없으면 클립_정의_오류", () => {
  const input = makeInput();
  delete input.clip;
  const result = validateEffectPreset(input);
  assert.equal(result.verdict, "error");
  assert.ok(codes(result).includes("클립_정의_오류"));
});

test("입력: 클립 길이가 0 이하면 클립_길이_오류", () => {
  const result = validateEffectPreset(makeInput({ clip: makeClip({ durationMs: 0 }) }));
  assert.equal(result.verdict, "error");
  assert.ok(codes(result).includes("클립_길이_오류"));
});

test("입력: 지원하지 않는 모드는 모드_오류", () => {
  const result = validateEffectPreset(makeInput({ mode: "overwrite" }));
  assert.equal(result.verdict, "error");
  assert.ok(codes(result).includes("모드_오류"));
  assert.equal(result.mode, "append");
});

test("입력: policy.mergePreference 오류는 입력_형식_오류", () => {
  const result = validateEffectPreset(makeInput({ policy: { mergePreference: "newest" } }));
  assert.equal(result.verdict, "error");
  assert.ok(codes(result).includes("입력_형식_오류"));
});

test("입력: overrides가 객체가 아니면 입력_형식_오류", () => {
  const result = validateEffectPreset(makeInput({ overrides: [1, 2] }));
  assert.equal(result.verdict, "error");
  assert.ok(codes(result).includes("입력_형식_오류"));
});

test("입력: targetEffectId가 잘못된 타입이면 입력_형식_오류", () => {
  const result = validateEffectPreset(makeInput({ targetEffectId: 123 }));
  assert.equal(result.verdict, "error");
  assert.ok(codes(result).includes("입력_형식_오류"));
});

test("입력: 프리셋 버전 형식 오류", () => {
  const result = validateEffectPreset(makeInput({ preset: makePreset({ version: "two" }) }));
  assert.equal(result.verdict, "error");
  assert.ok(codes(result).includes("프리셋_정의_오류"));
});

test("입력: 프리셋 파라미터 중복 오류", () => {
  const preset = makePreset();
  preset.parameters.push({ name: "radius", type: "number", min: 0, max: 50, default: 5 });
  const result = validateEffectPreset(makeInput({ preset }));
  assert.equal(result.verdict, "error");
  assert.ok(codes(result).includes("프리셋_파라미터_중복"));
});

test("호환: 클립 종류가 compatibleClips에 없으면 클립_호환_불가", () => {
  const result = validateEffectPreset(makeInput({ clip: makeClip({ kind: "audio" }) }));
  assert.equal(result.verdict, "error");
  assert.ok(codes(result).includes("클립_호환_불가"));
  assert.equal(findingsByCode(result, "클립_호환_불가")[0].detail.clipKind, "audio");
});

test("호환: compatibleClips가 없으면 제한 없음으로 통과", () => {
  const preset = makePreset();
  delete preset.compatibleClips;
  const result = validateEffectPreset(makeInput({ preset }));
  assert.equal(result.verdict, "pass");
  assert.ok(codes(result).includes("클립_호환_정상"));
});

test("호환: compatibleClips가 빈 배열이면 호환 불가", () => {
  const result = validateEffectPreset(makeInput({ preset: makePreset({ compatibleClips: [] }) }));
  assert.equal(result.verdict, "error");
  assert.ok(codes(result).includes("클립_호환_불가"));
});

test("파라미터: 알 수 없는 오버라이드는 오류", () => {
  const result = validateEffectPreset(makeInput({ overrides: { glow: 3 } }));
  assert.equal(result.verdict, "error");
  const found = findingsByCode(result, "알_수_없는_파라미터");
  assert.equal(found.length, 1);
  assert.equal(found[0].param, "glow");
});

test("파라미터: allowUnknown이면 알 수 없는 오버라이드를 경고 후 무시", () => {
  const result = validateEffectPreset(
    makeInput({ overrides: { glow: 3 }, policy: { allowUnknown: true } })
  );
  assert.equal(result.verdict, "warning");
  assert.ok(codes(result).includes("알수없는_파라미터_무시"));
  assert.equal(Object.prototype.hasOwnProperty.call(result.applied.params, "glow"), false);
});

test("파라미터: 범위 초과는 오류와 클램프 제안값을 남기고 원래 값을 유지", () => {
  const result = validateEffectPreset(makeInput({ overrides: { radius: 150 } }));
  assert.equal(result.verdict, "error");
  const found = findingsByCode(result, "파라미터_범위_초과");
  assert.equal(found.length, 1);
  assert.equal(found[0].detail.clampSuggestion, 100);
  assert.equal(result.clampSuggestions.radius, 100);
  assert.equal(result.applied.params.radius, 150);
  assert.deepEqual(result.applied.clamped, {});
});

test("파라미터: autoClamp이면 경고로 바꾸고 클램프 값을 적용", () => {
  const result = validateEffectPreset(
    makeInput({ overrides: { radius: 150 }, policy: { autoClamp: true } })
  );
  assert.equal(result.verdict, "warning");
  assert.ok(codes(result).includes("파라미터_클램프_적용"));
  assert.equal(result.clampSuggestions.radius, 100);
  assert.equal(result.applied.params.radius, 100);
  assert.deepEqual(result.applied.clamped, { radius: 100 });
});

test("파라미터: 실제 NaN/Infinity도 비유한값 오류", () => {
  const nanResult = validateEffectPreset(makeInput({ overrides: { radius: Number.NaN } }));
  assert.equal(nanResult.verdict, "error");
  assert.ok(codes(nanResult).includes("파라미터_비유한값"));

  const infResult = validateEffectPreset(
    makeInput({ overrides: { intensity: Number.POSITIVE_INFINITY } })
  );
  assert.equal(infResult.verdict, "error");
  assert.ok(codes(infResult).includes("파라미터_비유한값"));
});

test("파라미터: 타입 불일치와 문자열 길이 위반", () => {
  const result = validateEffectPreset(
    makeInput({ overrides: { radius: "wide", label: "012345678901234567890123456789" } })
  );
  assert.equal(result.verdict, "error");
  assert.equal(findingsByCode(result, "파라미터_타입_불일치").length, 1);
  assert.equal(findingsByCode(result, "문자열_길이_위반").length, 1);
});

test("파라미터: 클립 길이 상한(maxFromClipDuration)과 autoClamp", () => {
  const preset = makePreset({
    id: "preset-transition",
    effect: "transition",
    parameters: [
      {
        name: "durationMs",
        type: "number",
        min: 100,
        max: 5000,
        default: 500,
        maxFromClipDuration: true
      }
    ]
  });
  const clip = makeClip({ durationMs: 1200 });
  const errorResult = validateEffectPreset(
    makeInput({ preset, clip, overrides: { durationMs: 2000 } })
  );
  assert.equal(errorResult.verdict, "error");
  assert.equal(errorResult.clampSuggestions.durationMs, 1200);

  const clampResult = validateEffectPreset(
    makeInput({ preset, clip, overrides: { durationMs: 2000 }, policy: { autoClamp: true } })
  );
  assert.equal(clampResult.verdict, "warning");
  assert.equal(clampResult.applied.params.durationMs, 1200);
});

test("버전: 오버라이드 구버전 이름 매핑 경고와 적용", () => {
  const result = validateEffectPreset(
    makeInput({ overrideVersion: "1.0.0", overrides: { blurRadius: 20 } })
  );
  assert.equal(result.verdict, "warning");
  assert.ok(codes(result).includes("버전_마이그레이션_적용"));
  assert.ok(codes(result).includes("파라미터_이름_변경"));
  assert.equal(result.applied.params.radius, 20);
  assert.equal(result.applied.provenance.radius, "override");
  assert.equal(result.applied.renamed.length, 1);
  assert.equal(result.applied.renamed[0].from, "blurRadius");
  assert.equal(result.applied.renamed[0].to, "radius");
});

test("버전: 구버전 이름과 현재 이름 동시 지정은 파라미터_이름_충돌", () => {
  const result = validateEffectPreset(
    makeInput({
      overrideVersion: "1.0.0",
      overrides: { blurRadius: 20, radius: 30 }
    })
  );
  assert.equal(result.verdict, "error");
  assert.ok(codes(result).includes("파라미터_이름_충돌"));
  assert.equal(result.applied.params.radius, 30);
});

test("버전: 오버라이드 버전이 프리셋보다 최신이면 버전_신규_불가", () => {
  const result = validateEffectPreset(
    makeInput({ overrideVersion: "3.0.0", overrides: { radius: 20 } })
  );
  assert.equal(result.verdict, "error");
  assert.ok(codes(result).includes("버전_신규_불가"));
});

test("버전: 오버라이드 버전 매핑이 없으면 버전_매핑_없음", () => {
  const result = validateEffectPreset(
    makeInput({ overrideVersion: "0.5.0", overrides: { radius: 20 } })
  );
  assert.equal(result.verdict, "error");
  assert.ok(codes(result).includes("버전_매핑_없음"));
});

test("병합: 기존 값과 기본값이 다르면 보존하고 경고", () => {
  const clip = makeClip({
    effects: [
      {
        id: "fx-blur-1",
        effect: "blur",
        presetId: "preset-blur-pro",
        presetVersion: "2.0.0",
        params: { radius: 20 }
      }
    ]
  });
  const result = validateEffectPreset(makeInput({ clip, mode: "merge" }));
  assert.equal(result.verdict, "warning");
  const preserve = findingsByCode(result, "기존_값_보존");
  assert.equal(preserve.length, 1);
  assert.equal(preserve[0].param, "radius");
  assert.equal(result.applied.params.radius, 20);
  assert.equal(result.applied.provenance.radius, "existing");
  assert.equal(result.stackAfter.length, 1);
  assert.equal(result.stackAfter[0].id, "fx-blur-1");
});

test("병합: mergePreference=overwrite이면 기본값으로 덮어쓰고 경고", () => {
  const clip = makeClip({
    effects: [
      {
        id: "fx-blur-1",
        effect: "blur",
        presetId: "preset-blur-pro",
        presetVersion: "2.0.0",
        params: { radius: 20, intensity: 0.8 }
      }
    ]
  });
  const result = validateEffectPreset(
    makeInput({ clip, mode: "merge", policy: { mergePreference: "overwrite" } })
  );
  assert.equal(result.verdict, "warning");
  const overwrite = findingsByCode(result, "기존_값_덮어쓰기");
  assert.equal(overwrite.length, 2);
  assert.equal(overwrite[0].detail.source, "preset-default");
  assert.equal(result.applied.params.radius, 10);
  assert.equal(result.applied.params.intensity, 0.5);
  assert.equal(result.applied.provenance.radius, "preset-default");
});

test("병합: 오버라이드가 기존 값을 덮어쓰면 경고", () => {
  const clip = makeClip({
    effects: [
      {
        id: "fx-blur-1",
        effect: "blur",
        presetId: "preset-blur-pro",
        presetVersion: "2.0.0",
        params: { radius: 20 }
      }
    ]
  });
  const result = validateEffectPreset(
    makeInput({ clip, mode: "merge", overrides: { radius: 30 } })
  );
  const overrideWarnings = findingsByCode(result, "기존_값_덮어쓰기").filter(
    (f) => f.detail?.source === "override"
  );
  assert.equal(overrideWarnings.length, 1);
  assert.equal(overrideWarnings[0].detail.from, 20);
  assert.equal(overrideWarnings[0].detail.to, 30);
  assert.equal(result.applied.params.radius, 30);
  assert.equal(result.applied.provenance.radius, "override");
});

test("병합: 대상이 없으면 경고 후 새 이펙트로 추가", () => {
  const result = validateEffectPreset(makeInput({ mode: "merge" }));
  assert.equal(result.verdict, "warning");
  assert.ok(codes(result).includes("병합_대상_없음"));
  assert.equal(result.stackAfter.length, 1);
  assert.equal(result.stackAfter[0].presetId, "preset-blur-pro");
});

test("병합: 대상이 여러 개면 가장 마지막 것을 선택하고 경고", () => {
  const clip = makeClip({
    effects: [
      { id: "fx-blur-1", effect: "blur", params: { radius: 15 } },
      { id: "fx-blur-2", effect: "blur", params: { radius: 25 } }
    ]
  });
  const result = validateEffectPreset(makeInput({ clip, mode: "merge" }));
  assert.ok(codes(result).includes("다중_대상_이펙트"));
  assert.equal(result.stackAfter.length, 2);
  assert.equal(result.stackAfter[0].params.radius, 15);
  assert.equal(result.stackAfter[1].id, "fx-blur-2");
  assert.equal(result.stackAfter[1].params.radius, 25);
  assert.equal(result.applied.effectId, "fx-blur-2");
});

test("병합: 기존 이펙트가 구버전이면 이름을 매핑해 병합", () => {
  const clip = makeClip({
    effects: [
      {
        id: "fx-blur-old",
        effect: "blur",
        presetId: "preset-blur-pro",
        presetVersion: "1.0.0",
        params: { blurRadius: 20, strength: 0.8 }
      }
    ]
  });
  const result = validateEffectPreset(makeInput({ clip, mode: "merge" }));
  assert.equal(result.verdict, "warning");
  assert.ok(codes(result).includes("버전_마이그레이션_적용"));
  assert.equal(findingsByCode(result, "파라미터_이름_변경").length, 2);
  assert.equal(result.applied.params.radius, 20);
  assert.equal(result.applied.params.intensity, 0.8);
  assert.equal(result.stackAfter[0].presetVersion, "2.0.0");
});

test("병합: 기존 이펙트가 프리셋보다 최신이면 버전_신규_불가", () => {
  const clip = makeClip({
    effects: [
      {
        id: "fx-blur-new",
        effect: "blur",
        presetId: "preset-blur-pro",
        presetVersion: "3.0.0",
        params: { radius: 20 }
      }
    ]
  });
  const result = validateEffectPreset(makeInput({ clip, mode: "merge" }));
  assert.equal(result.verdict, "error");
  assert.ok(codes(result).includes("버전_신규_불가"));
});

test("병합: 다른 프리셋에서 만든 이펙트면 경고하고 매핑하지 않는다", () => {
  const clip = makeClip({
    effects: [
      {
        id: "fx-other",
        effect: "blur",
        presetId: "other-preset",
        presetVersion: "1.0.0",
        params: { blurRadius: 20 }
      }
    ]
  });
  const result = validateEffectPreset(makeInput({ clip, mode: "merge" }));
  assert.ok(codes(result).includes("다른_프리셋_병합"));
  assert.ok(codes(result).includes("기존_파라미터_알수없음"));
  assert.equal(result.applied.params.radius, 10);
  assert.equal(result.applied.params.blurRadius, 20);
});

test("병합: 프리셋에 없는 기존 파라미터는 경고 후 보존", () => {
  const clip = makeClip({
    effects: [
      {
        id: "fx-blur-1",
        effect: "blur",
        presetId: "preset-blur-pro",
        presetVersion: "2.0.0",
        params: { radius: 10, glow: 2 }
      }
    ]
  });
  const result = validateEffectPreset(makeInput({ clip, mode: "merge" }));
  assert.equal(result.verdict, "warning");
  const unknown = findingsByCode(result, "기존_파라미터_알수없음");
  assert.equal(unknown.length, 1);
  assert.equal(unknown[0].param, "glow");
  assert.equal(result.applied.params.glow, 2);
  assert.equal(result.applied.provenance.glow, "existing");
});

test("교체: 대상 이펙트를 같은 위치에서 교체하고 기존 값 폐기를 경고", () => {
  const clip = makeClip({
    effects: [
      {
        id: "fx-blur-old",
        effect: "blur",
        presetId: "preset-blur-pro",
        presetVersion: "2.0.0",
        params: { radius: 42, glow: 2 }
      },
      { id: "fx-color-1", effect: "color", params: { value: 1 } }
    ]
  });
  const result = validateEffectPreset(
    makeInput({ clip, mode: "replace", overrides: { radius: 24 } })
  );
  assert.equal(result.verdict, "warning");
  assert.equal(result.stackAfter.length, 2);
  assert.equal(result.stackAfter[0].id, "fx-blur-old");
  assert.equal(result.stackAfter[0].effect, "blur");
  assert.equal(result.stackAfter[0].params.radius, 24);
  assert.equal(result.stackAfter[1].id, "fx-color-1");
  const discard = findingsByCode(result, "교체_기존값_폐기");
  assert.equal(discard.length, 2);
  assert.ok(discard.some((f) => f.param === "radius" && f.detail.reason === "changed"));
  assert.ok(discard.some((f) => f.param === "glow" && f.detail.reason === "removed"));
});

test("교체: 대상이 없으면 경고 후 새 이펙트로 추가", () => {
  const result = validateEffectPreset(makeInput({ mode: "replace" }));
  assert.equal(result.verdict, "warning");
  assert.ok(codes(result).includes("교체_대상_없음"));
  assert.equal(result.stackAfter.length, 1);
});

test("교체: 대상이 여러 개면 모두 제거하고 경고", () => {
  const clip = makeClip({
    effects: [
      { id: "fx-blur-1", effect: "blur", params: { radius: 15 } },
      { id: "fx-blur-2", effect: "blur", params: { radius: 25 } }
    ]
  });
  const result = validateEffectPreset(makeInput({ clip, mode: "replace" }));
  assert.ok(codes(result).includes("다중_대상_이펙트"));
  assert.equal(result.stackAfter.length, 1);
  assert.equal(result.stackAfter[0].effect, "blur");
  assert.notEqual(result.stackAfter[0].id, "fx-blur-1");
  assert.notEqual(result.stackAfter[0].id, "fx-blur-2");
});

test("대상 지정: 존재하지 않는 targetEffectId는 대상_이펙트_없음", () => {
  const result = validateEffectPreset(
    makeInput({ mode: "merge", targetEffectId: "fx-missing" })
  );
  assert.equal(result.verdict, "error");
  assert.ok(codes(result).includes("대상_이펙트_없음"));
  assert.equal(result.stackAfter.length, 1);
});

test("대상 지정: 종류가 다른 이펙트를 지정하면 경고", () => {
  const clip = makeClip({
    effects: [{ id: "fx-color-1", effect: "color", params: { value: 1 } }]
  });
  const result = validateEffectPreset(
    makeInput({ clip, mode: "merge", targetEffectId: "fx-color-1" })
  );
  assert.ok(codes(result).includes("대상_이펙트_종류_불일치"));
  assert.equal(result.applied.effectId, "fx-color-1");
  assert.equal(result.stackAfter.length, 1);
});

test("추가: 같은 종류의 이펙트가 이미 있으면 중복_이펙트 경고", () => {
  const clip = makeClip({
    effects: [{ id: "fx-blur-1", effect: "blur", params: { radius: 12 } }]
  });
  const result = validateEffectPreset(makeInput({ clip, mode: "append" }));
  assert.equal(result.verdict, "warning");
  assert.ok(codes(result).includes("중복_이펙트"));
  assert.equal(result.stackAfter.length, 2);
});

test("추가: 최대 이펙트 개수를 넘으면 이펙트_개수_초과 오류", () => {
  const clip = makeClip({
    maxEffects: 1,
    effects: [{ id: "fx-blur-1", effect: "blur", params: { radius: 12 } }]
  });
  const result = validateEffectPreset(makeInput({ clip, mode: "append" }));
  assert.equal(result.verdict, "error");
  assert.ok(codes(result).includes("이펙트_개수_초과"));
  assert.equal(result.stackAfter.length, 2);
});

test("클립: 기존 이펙트 형식 오류", () => {
  const clip = makeClip({
    effects: [{ effect: "blur", params: "bad" }]
  });
  const result = validateEffectPreset(makeInput({ clip }));
  assert.equal(result.verdict, "error");
  assert.ok(codes(result).includes("기존_이펙트_형식_오류"));
  assert.equal(result.stackBefore.length, 0);
});

test("클립: effects가 배열이 아니면 클립_정의_오류", () => {
  const result = validateEffectPreset(makeInput({ clip: makeClip({ effects: "none" }) }));
  assert.equal(result.verdict, "error");
  assert.ok(codes(result).includes("클립_정의_오류"));
});

test("클립: maxEffects가 0 이상 정수가 아니면 클립_정의_오류", () => {
  const result = validateEffectPreset(makeInput({ clip: makeClip({ maxEffects: -1 }) }));
  assert.equal(result.verdict, "error");
  assert.ok(codes(result).includes("클립_정의_오류"));
});

test("불변성: 입력 객체를 변경하지 않고 스택을 복제한다", () => {
  const clip = makeClip({
    effects: [
      {
        id: "fx-blur-old",
        effect: "blur",
        presetId: "preset-blur-pro",
        presetVersion: "1.0.0",
        params: { blurRadius: 20 }
      }
    ]
  });
  const input = makeInput({ clip, mode: "merge", overrides: { quality: "high" } });
  const snapshot = JSON.stringify(input);
  const result = validateEffectPreset(input);
  assert.equal(JSON.stringify(input), snapshot);
  assert.notEqual(result.stackBefore[0], input.clip.effects[0]);
  assert.notEqual(result.stackAfter[0], input.clip.effects[0]);
  assert.notEqual(result.stackAfter[0].params, input.clip.effects[0].params);
});

test("프리셋: 파라미터가 비어 있으면 경고만 남기고 적용", () => {
  const preset = makePreset({ parameters: [] });
  const result = validateEffectPreset(makeInput({ preset }));
  assert.equal(result.verdict, "warning");
  assert.ok(codes(result).includes("프리셋_파라미터_없음"));
  assert.deepEqual(result.applied.params, {});
});

test("프리셋: 정의 오류가 있으면 오류 판정", () => {
  const preset = makePreset({
    parameters: [{ name: "radius", type: "number", min: 10, max: 5, default: 7 }]
  });
  const result = validateEffectPreset(makeInput({ preset }));
  assert.equal(result.verdict, "error");
  assert.ok(codes(result).includes("프리셋_범위_정의_오류"));
});
