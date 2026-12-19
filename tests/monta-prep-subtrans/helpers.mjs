import { Cue } from "../../src/modules/monta-prep-subtrans/scripts/subtitle/index.mjs";

/** 원본 테스트의 make_cue(**overrides) 대응 헬퍼. */
export function makeCue(overrides = {}) {
  const data = {
    id: "c1",
    start: 0.0,
    end: 2.0,
    source: "안녕하세요 반갑습니다",
    target: "Hello nice to meet you",
    lang_pair: "ko->en",
    ...overrides,
  };
  return new Cue(data);
}

export function codes(findings) {
  return findings.map((f) => f.code);
}
