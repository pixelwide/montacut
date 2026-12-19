# INTEGRATION — 몬타컷 chroma-key 계획 모듈

본체(`main`)는 수정하지 않았고, 이 폴더(`~/cb-work/monta-chroma-key-prep`)에
통합 가능한 순수 함수 모듈과 테스트만 준비했습니다.

## 산출물

- `chroma-key-plan.mjs` — 입력 검증, 프리셋/오버라이드 해석, 강도 0..1 보간,
  ffmpeg 필터 계획(`chromakey` + `colorchannelmixer` despill) 생성
  (외부 의존성 없는 Node ESM, Node >= 20)
- `chroma-key-plan.test.mjs` — `node --test` 단위 테스트 **61건 전수 통과**
  - 실행: `node --test` 또는 `npm test` (Node v26.8.1 기준)
- `package.json` — `"type": "module"`, `test` 스크립트, `engines.node >= 20`
- `INTEGRATION.md` — 이 문서

## 본체 연결 지점

1. **복사 위치**
   - `chroma-key-plan.mjs` → 본체 모듈 디렉터리(예: `scripts/chroma/` 또는 `src/lib/`)
   - `chroma-key-plan.test.mjs` → 본체 테스트 디렉터리(예: `test/`)
   - 테스트는 `./chroma-key-plan.mjs` 상대 import 이므로 두 파일의 상대 위치를 유지.
2. **UI/편집 상태 → 계획 생성**
   - 클립별 chroma-key 상태를 `{ clipId, preset, intensity, overrides? }` 로 전달.
     - `preset`: `green` | `blue`
     - `intensity`: 0..1 (0 = 키잉 없음, 1 = 프리셋/오버라이드 그대로)
     - `overrides?`: `{ keyColor?, similarity?, blend?, despill? }`
   - `validateClip(clip)` 로 저장/적용 전 즉시 검증(오류 코드·필드·메시지 반환).
   - `resolveKey(clip)` 로 보간된 파라미터·정규화 키 컬러·스필 채널을 미리보기/메타데이터에 사용.
3. **렌더 파이프라인 → ffmpeg 필터**
   - 클립별: `buildClipPlan(clip)` → `{ ok, keyColor, spillChannel, params, filters, filterChain, isNeutral }`
   - 타임라인 전체: `buildRenderPlan(clips)` → 클립별 계획 + 오류 목록 + 요약 집계.
   - `filterChain` 이 빈 문자열/`isNeutral: true` 이면 `-vf` 를 생략하거나 `null` 필터를 사용.
   - 예: `filterChain` 을 ffmpeg `-vf "<filterChain>"` 에 그대로 전달.
     필터 순서는 항상 `chromakey` → `colorchannelmixer`(despill) 로 결정적입니다.
4. **오류 처리**
   - `buildRenderPlan` 은 예외를 던지지 않고 무효 클립을 `clips[i].ok=false`,
     `errors[]`, `summary.invalid` 로 격리하므로 렌더 전 사전 점검에 사용.
   - 중복 `clipId` 는 뒤쪽 항목을 `DUPLICATE_CLIP_ID` 로 무효 처리.

## 공개 API 요약

| 함수/상수 | 역할 |
| --- | --- |
| `PRESETS`, `PRESET_NAMES` | `green`(`#00FF00`), `blue`(`#0000FF`) |
| `NEUTRAL_PARAMS`, `PARAM_NAMES`, `PARAM_RANGES` | 중립값(모두 0), 파라미터 목록, 허용 범위 0..1(양 끝 포함) |
| `MIN_KEY_DOMINANCE`, `SPILL_CHANNELS` | 키 컬러 우세 마진 하한 0.05, 스필 채널 `R/G/B` |
| `parseHexColor(v)` | `#RRGGBB`/`RRGGBB` 파싱 → 정규화 hex + 0..1 RGB |
| `keyColorDominance(rgb)` / `deriveSpillChannel(keyColor)` | 지배 마진 / 우세 채널 도출 |
| `validateIntensity(v)` | 강도 0..1 경계 포함 검증 |
| `validateClip(clip)` | 클립 입력 전체 검증(오류 배열 반환) |
| `resolveParams(preset, overrides)` | 프리셋+오버라이드 병합(강도 적용 전) |
| `interpolateParams(params, intensity)` | 중립값 기준 선형 보간(0=중립, 1=대상) |
| `resolveKey(clip)` | 검증 + 키 컬러/스필 채널 + 보간 파라미터 반환 |
| `buildFilters(params, keyColor)` / `buildClipPlan(clip)` | ffmpeg 필터 세그먼트/클립 계획 |
| `buildRenderPlan(clips)` | 다중 클립 계획, 오류 격리, 요약(`neutral`/`keyed`) |
| `clamp`, `roundTo`, `formatNumber` | 경계 제한·반올림·필터 숫자 포맷 유틸 |

## 동작 규칙

- `intensity` 는 `0` 과 `1` 을 포함하며, `0` 은 `similarity/blend/despill` 모두 0으로 수렴하고
  필터가 비어 중립 처리됩니다.
- `overrides` 는 프리셋 값 위에 덮어쓴 뒤 강도 보간을 적용합니다.
  허용 키는 `keyColor, similarity, blend, despill`.
- 파라미터 범위(양 끝 포함): `similarity`, `blend`, `despill` 모두 `0..1`.
- 키 컬러는 `#RRGGBB`(또는 `#` 없는 6자리 hex)만 허용하며 대문자 `#RRGGBB` 로 정규화합니다.
  최대 채널 − 차대 채널 마진이 `0.05` 미만(회색/흰색 등)이면 `KEY_COLOR_NOT_DOMINANT`.
- 알 수 없는 프리셋/파라미터 키와 프로토타입 키(`constructor`, `toString`, `__proto__` 등)는 거부합니다.
- 입력 객체는 변형하지 않으며, 희소 배열·null·원시값 클립도 예외 없이 집계합니다.
- ffmpeg 매핑:
  - `chromakey=color=0xRRGGBB:similarity=<s>:blend=<b>:yuv=0`
  - despill: `colorchannelmixer=<c><c>=1-d:<c><o1>=d/2:<c><o2>=d/2`
    (예: green → `colorchannelmixer=gg=0.5:gr=0.25:gb=0.25`)

## 주의점

- 이 모듈은 **계획 생성 전용 순수 함수**이며 실제 픽셀 렌더나 ffmpeg 실행은 하지 않습니다.
  필터 문자열은 ffmpeg `chromakey` / `colorchannelmixer` 옵션 형식에 맞춘 것이며,
  이 맥에는 `ffmpeg` 바이너리가 없어 실행 검증은 하지 않았습니다(문자열 매핑 단위 테스트만 수행).
- despill 은 `colorchannelmixer` 기반 단순 채널 혼합 근사입니다. 본체에서 고급 despill
  (피부톤 보호, hue 기반) 이 필요하면 `despillSegment` 만 교체하면 됩니다.
- `chromakey` 의 `yuv=0`(RGB 키잉)은 결정적 문자열 매핑을 위해 명시했습니다.
  본체 색 공간 정책에 따라 `yuv=1` 로 바꿀지 렌더 통합 시 확인하세요.
- 합성 값만 사용하며 비밀·개인정보·네트워크·결제는 사용하지 않습니다.
