import { LEVELS, REASON_MESSAGES, createFinding } from "./codes.mjs";
import { isEffectActive, normalizeEffects } from "./stack.mjs";

/**
 * before 효과가 after 효과보다 먼저 와야 한다.
 * 규칙 표만 수정하면 검사기가 그대로 확장된다.
 */
export const ORDER_RULES = [
  {
    id: "color-before-lut",
    before: "colorCorrect",
    after: "lut",
    level: LEVELS.ERROR,
    code: "순서위반_LUT이_색보정보다_앞섬",
  },
  {
    id: "transform-before-crop",
    before: "transform",
    after: "crop",
    level: LEVELS.ERROR,
    code: "순서위반_크롭이_변형보다_앞섬",
  },
  {
    id: "stabilize-before-crop",
    before: "stabilize",
    after: "crop",
    level: LEVELS.ERROR,
    code: "순서위반_크롭이_안정화보다_앞섬",
  },
  {
    id: "denoise-before-sharpen",
    before: "noiseReduce",
    after: "sharpen",
    level: LEVELS.ERROR,
    code: "순서위반_샤픈이_노이즈제거보다_앞섬",
  },
  {
    id: "key-before-color",
    before: "chromaKey",
    after: "colorCorrect",
    level: LEVELS.ERROR,
    code: "순서위반_색보정이_크로마키보다_앞섬",
  },
  {
    id: "key-before-lut",
    before: "chromaKey",
    after: "lut",
    level: LEVELS.ERROR,
    code: "순서위반_LUT이_크로마키보다_앞섬",
  },
  {
    id: "color-before-sharpen",
    before: "colorCorrect",
    after: "sharpen",
    level: LEVELS.WARNING,
    code: "순서주의_샤픈이_색보정보다_앞섬",
  },
  {
    id: "lut-before-sharpen",
    before: "lut",
    after: "sharpen",
    level: LEVELS.WARNING,
    code: "순서주의_샤픈이_LUT보다_앞섬",
  },
  {
    id: "color-before-overlay",
    before: "colorCorrect",
    after: "overlay",
    level: LEVELS.WARNING,
    code: "순서주의_오버레이가_색보정보다_앞섬",
  },
  {
    id: "lut-before-overlay",
    before: "lut",
    after: "overlay",
    level: LEVELS.WARNING,
    code: "순서주의_오버레이가_LUT보다_앞섬",
  },
];

export const KNOWN_EFFECT_TYPES = new Set([
  "transform",
  "crop",
  "stabilize",
  "noiseReduce",
  "denoise",
  "chromaKey",
  "colorCorrect",
  "lut",
  "sharpen",
  "blur",
  "overlay",
  "text",
  "speed",
  "transition",
  "scale",
  "audio",
  "subtitle",
  "mask",
  "composite",
  "keyframe",
  "custom",
]);

function targetOf(stack, kind) {
  return kind === "adjustmentLayer"
    ? { adjustmentLayerId: stack.id ?? null }
    : { clipId: stack.id ?? null };
}

function effectLabel(effect) {
  const id = effect && effect.id !== undefined ? effect.id : "?";
  const type = effect && effect.type !== undefined ? effect.type : "?";
  return `${type}(${id})`;
}

/**
 * 한 스택(클립 또는 조정 레이어)의 활성 효과 순서를 검사한다.
 * 비활성(enabled:false)과 우회(bypass:true) 효과는 활성 체인에서 제외한다.
 */
export function checkStackOrder(stack, kind = "clip") {
  const findings = [];
  const effects = normalizeEffects(stack);
  const active = effects
    .map((effect, index) => ({ effect, index }))
    .filter(({ effect }) => isEffectActive(effect));
  const target = targetOf(stack, kind);

  const seen = new Set();
  for (const rule of ORDER_RULES) {
    const befores = active.filter(({ effect }) => effect && effect.type === rule.before);
    const afters = active.filter(({ effect }) => effect && effect.type === rule.after);
    for (const before of befores) {
      for (const after of afters) {
        if (before.index <= after.index) continue;
        const key = `${rule.id}:${before.effect.id}:${after.effect.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        findings.push(
          createFinding(
            rule.level,
            rule.code,
            `${REASON_MESSAGES[rule.code]} [${effectLabel(before.effect)} → ${effectLabel(after.effect)}]`,
            {
              ...target,
              ruleId: rule.id,
              effectIds: [after.effect.id ?? null, before.effect.id ?? null],
            },
          ),
        );
      }
    }
  }

  const lutEffects = active.filter(({ effect }) => effect && effect.type === "lut");
  if (lutEffects.length > 1) {
    findings.push(
      createFinding(LEVELS.WARNING, "경고_중복_LUT", REASON_MESSAGES["경고_중복_LUT"], {
        ...target,
        effectIds: lutEffects.map(({ effect }) => effect.id ?? null),
      }),
    );
  }

  for (const { effect } of active) {
    const type = effect && effect.type;
    if (typeof type === "string" && type.length > 0 && !KNOWN_EFFECT_TYPES.has(type)) {
      findings.push(
        createFinding(
          LEVELS.WARNING,
          "경고_알수없는_효과유형",
          `${REASON_MESSAGES["경고_알수없는_효과유형"]} [${type}]`,
          { ...target, effectIds: [effect.id ?? null] },
        ),
      );
    }
  }

  if (findings.length === 0) {
    if (active.length === 0) {
      findings.push(
        createFinding(LEVELS.PASS, "통과_활성효과_없음", REASON_MESSAGES["통과_활성효과_없음"], target),
      );
    } else {
      findings.push(
        createFinding(LEVELS.PASS, "통과_효과순서_정상", REASON_MESSAGES["통과_효과순서_정상"], target),
      );
    }
  }

  return findings;
}
