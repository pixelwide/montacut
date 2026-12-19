# INTEGRATION — 몬타컷 color-preset 계획 모듈

본체(`~/montacut-publish`)는 읽기만 했고 수정·커밋하지 않았다.
이 폴더(`~/cb-work/monta-color-preset-prep`)의 순수 함수 모듈과 테스트만 준비했다.

## 산출물

- `color-preset-plan.mjs` — 입력 검증, 프리셋/오버라이드 해석, 강도 0..1 보간,
  ffmpeg 필터 계획 생성 (외부 의존성 없는 Node ESM, Node >= 20)
- `color-preset-plan.test.mjs` — `node --test` 단위 테스트 **41건 전수 통과**
  - 실행: `node --test` 또는 `npm test` (Node v26.8.1 기준)
  - 결과: **41 tests / 41 pass / 0 fail**
- `package.json` — `"type": "module"`, `test` 스크립트, `engines.node >= 20`
- `INTEGRATION.md` — 이 문서

## 본체 연결 지점

1. **복사 위치**
   - `color-preset-plan.mjs` → 본체 모듈 디렉터리(예: `scripts/color/`)
   - `color-preset-plan.test.mjs` → 본체 테스트 디렉터리(예: `scripts/color/` 또는 `test/`)
   - 테스트는 `./color-preset-plan.mjs` 상대 import 이므로 두 파일의 상대 위치를 유지.
   - 기존 `scripts/color/` 의 `analyzer.mjs`, `legal-range.mjs`, `lut-*.mjs` 와 파일명이 겹치지 않는다.
2. **UI/편집 상태 → 계획 생성**
   - 클립별 color-preset 상태를 `{ clipId, preset, intensity, overrides? }` 로 전달.
   - `validateClip(clip)` 로 저장/적용 전 즉시 검증(오류 코드·필드·메시지 반환).
   - `resolvePreset(clip)` 로 보간된 파라미터를 미리보기/저장 메타데이터에 사용.
   - 프리셋 목록 UI는 `PRESET_NAMES` + `PRESET_LABELS` 로 고정 순서 라벨을 표시.
3. **렌더 파이프라인 → ffmpeg 필터**
   - 클립별: `buildFilterPlan(clip)` → `{ ok, filterChain, filters, params, isNeutral }`
   - 타임라인 전체: `buildRenderPlan(clips)` → 클립별 계획 + 오류 목록 + 요약 집계.
   - `filterChain` 이 빈 문자열/`isNeutral: true` 이면 `-vf` 를 생략하거나 `null` 필터를 사용.
   - 예: `filterChain` 을 ffmpeg `-vf "<filterChain>"` 에 그대로 전달.
     필터 순서는 항상 `eq` → `colorbalance` → `vibrance` 로 결정적이다.
4. **오류 처리**
   - `buildRenderPlan` 은 예외를 던지지 않고 무효 클립을 `clips[i].ok=false`,
     `errors[]`, `summary.invalid` 로 격리하므로 렌더 전 사전 점검에 사용.
   - 중복 `clipId` 는 뒤쪽 항목을 `DUPLICATE_CLIP_ID` 로 무효 처리.

## 공개 API 요약

| 함수/상수 | 역할 |
| --- | --- |
| `PRESETS`, `PRESET_NAMES`, `PRESET_LABELS` | `neutral`, `warm`, `cool`, `cinematic`, `film`, `vivid`, `pastel`, `mono` + 한국어 라벨 |
| `NEUTRAL_PARAMS`, `PARAM_NAMES`, `PARAM_RANGES` | 중립값, 파라미터 목록, 허용 범위(양 끝 포함) |
| `validateIntensity(v)` | 강도 0..1 경계 포함 검증 |
| `validatePresetName(name)` | 프리셋 이름 검증(프로토타입 키 거부) |
| `validateOverrides(overrides)` | 오버라이드 키·범위·타입 검증 |
| `validateClip(clip)` | 클립 입력 전체 검증(오류 배열 반환) |
| `resolveParams(preset, overrides)` | 프리셋+오버라이드 병합(강도 적용 전) |
| `interpolateParams(params, intensity)` | 중립값 기준 선형 보간(0=중립, 1=대상) |
| `resolvePreset(clip)` | 검증 + 보간 파라미터 반환 |
| `buildFilters(params)` / `buildFilterPlan(clip)` | ffmpeg 필터 세그먼트/클립 계획 |
| `buildRenderPlan(clips)` | 다중 클립 계획, 오류 격리, 요약 |
| `clamp`, `roundTo`, `formatNumber` | 경계 제한·반올림·필터 숫자 포맷 유틸 |

## 동작 규칙

- 강도 `intensity` 는 `0` 과 `1` 을 포함하며, `0` 은 모든 파라미터가 중립값
  (gamma만 1, 나머지 0)으로 수렴하고 필터가 비어 중립 처리됩니다.
- `overrides` 는 프리셋 값 위에 덮어쓴 뒤 강도 보간을 적용합니다.
  허용 키는 `temperature, tint, exposure, contrast, saturation, highlights, shadows, gamma, vibrance`.
- 파라미터 범위(양 끝 포함): 대부분 `-1..1`, `gamma` 는 `0.5..2`.
- 알 수 없는 프리셋/파라미터 키와 프로토타입 키(`constructor`, `toString`, `__proto__` 등)는 거부합니다.
- 입력 객체는 변형하지 않으며, 희소 배열·null·원시값 클립도 예외 없이 집계합니다.
- `formatNumber` 는 `-0` 과 지수 표기를 제거해 필터 문자열을 안정적으로 만듭니다.

## 주의점

- 이 모듈은 **계획 생성 전용 순수 함수**이며 실제 픽셀 렌더나 ffmpeg 실행은 하지 않습니다.
  필터 문자열은 ffmpeg `eq` / `colorbalance` / `vibrance` 옵션 형식에 맞춘 것이며,
  이 맥에는 `ffmpeg` 바이너리가 없어 실행 검증은 하지 않았습니다(문자열 매핑 단위 테스트만 수행).
- `vibrance` 필터는 ffmpeg 빌드에 따라 없을 수 있으므로, 본체 ffmpeg 번들에 포함 여부를
  렌더 통합 시 확인하고 필요하면 `buildFilters` 에서 해당 세그먼트만 비활성화하면 됩니다.
- 합성 값만 사용하며 비밀·개인정보·네트워크·결제는 사용하지 않습니다.
