# INTEGRATION — 몬타컷 style-look 계획 모듈

본체(`~/montacut-publish`)는 읽기만 했고 수정·커밋하지 않았다.
이 폴더(`~/cb-work/monta-style-look-prep`)에 통합 가능한 순수 함수 모듈과 테스트만 준비했다.

## 산출물

- `style-look-plan.mjs` — 입력 검증, 스타일/오버라이드 해석, 강도 0..1 보간,
  ffmpeg 필터 계획 생성 (외부 의존성 없는 Node ESM, Node >= 20)
- `style-look-plan.test.mjs` — `node --test` 단위 테스트 **49건 전수 통과**
  - 실행: `node --test` 또는 `npm test` (Node v26.8.1 기준)
  - 결과: **49 tests / 49 pass / 0 fail**
- `package.json` — `"type": "module"`, `test` 스크립트, `engines.node >= 20`
- `INTEGRATION.md` — 이 문서

## 본체 연결 지점

1. **복사 위치**
   - `style-look-plan.mjs` → 본체 모듈 디렉터리(예: `scripts/style-look/` 또는 `scripts/color/`)
   - `style-look-plan.test.mjs` → 본체 테스트 디렉터리(같은 폴더 또는 `test/`)
   - 테스트가 `./style-look-plan.mjs` 를 상대 import 하므로 두 파일의 상대 위치를 유지한다.
2. **UI/편집 상태 → 계획 생성**
   - 클립별 style-look 상태를 `{ clipId, style, intensity, overrides? }` 로 전달한다.
   - `validateClip(clip)` 로 저장/적용 전 즉시 검증(오류 코드·필드·메시지 반환).
   - `resolveStyle(clip)` 로 보간된 파라미터를 미리보기/저장 메타데이터에 사용.
   - 스타일 목록 UI는 `STYLE_NAMES` + `STYLE_LABELS` 로 고정 순서 라벨을 표시.
3. **렌더 파이프라인 → ffmpeg 필터**
   - 클립별: `buildClipPlan(clip)` → `{ ok, filterChain, filters, params, isNeutral }`
   - 타임라인 전체: `buildRenderPlan(clips)` → 클립별 계획 + 오류 목록 + 요약 집계.
   - `filterChain` 이 빈 문자열/`isNeutral: true` 이면 `-vf` 를 생략하거나 `null` 필터를 사용.
   - 예: `filterChain` 을 ffmpeg `-vf "<filterChain>"` 에 그대로 전달.
     필터는 항상 선형 체인이며 순서는
     `eq` → `colorbalance` → `curves` → `unsharp` → `gblur` → `vignette` → `noise` 로 결정적이다.
4. **오류 처리**
   - `buildRenderPlan` 은 예외를 던지지 않고 무효 클립을 `clips[i].ok=false`,
     `errors[]`, `summary.invalid` 로 격리하므로 렌더 전 사전 점검에 사용.
   - 중복 `clipId` 는 뒤쪽 항목을 `DUPLICATE_CLIP_ID` 로 무효 처리.
   - 빈 배열 슬롯은 `MISSING_CLIP`, 배열이 아니면 `INVALID_CLIPS`.

## 공개 API 요약

| 함수/상수 | 역할 |
| --- | --- |
| `STYLES`, `STYLE_NAMES`, `STYLE_LABELS` | `neutral`, `film`, `vintage`, `cinematic`, `dreamy`, `crisp`, `noir`, `pastel`, `vivid` + 한국어 라벨 |
| `NEUTRAL_PARAMS`, `PARAM_NAMES`, `PARAM_RANGES` | 중립값, 파라미터 목록, 허용 범위(양 끝 포함) |
| `validateIntensity(v)` | 강도 0..1 경계 포함 검증 |
| `validateStyleName(name)` | 스타일 이름 검증(프로토타입 키 거부) |
| `validateOverrides(overrides)` | 오버라이드 키·범위·타입 검증 |
| `validateClip(clip)` | 클립 입력 전체 검증(오류 배열 반환) |
| `resolveParams(style, overrides)` | 스타일+오버라이드 병합(강도 적용 전) |
| `interpolateParams(params, intensity)` | 중립값 기준 선형 보간(0=중립, 1=대상) |
| `resolveStyle(clip)` | 검증 + 보간 파라미터 반환 |
| `buildFilters(params)` / `buildClipPlan(clip)` | ffmpeg 필터 세그먼트/클립 계획 |
| `buildRenderPlan(clips)` | 다중 클립 계획, 오류 격리, 요약 |
| `clamp`, `roundTo`, `formatNumber` | 경계 제한·반올림·필터 숫자 포맷 유틸 |

## 파라미터 → ffmpeg 필터 매핑

- `exposure`, `contrast`, `saturation`, `gamma` → `eq`
  (`contrast=1+x`, `saturation=1+x`, `brightness=exposure`)
- `temperature`(양수=따뜻함), `tint`(양수=마젠타) → `colorbalance` (`rm/gm/bm`, 계수 0.4)
- `fade` → `curves=all='0/<fade*0.25> 1/1'` (암부 리프트)
- `sharpen` → `unsharp=5:5:<sharpen*1.5>:5:5:0`
- `soften` → `gblur=sigma=<soften*4>`
- `vignette` → `vignette=angle=<vignette*1.2>`
- `grain` → `noise=alls=<grain*30>:allf=t+u`

## 동작 규칙

- 강도 `intensity` 는 `0` 과 `1` 을 포함하며, `0` 은 모든 파라미터가 중립값
  (`gamma` 만 1, 나머지 0)으로 수렴하고 필터가 비어 중립 처리된다.
- `overrides` 는 스타일 값 위에 덮어쓴 뒤 강도 보간을 적용한다.
  허용 키는 `temperature, tint, exposure, contrast, saturation, gamma, fade, grain, vignette, sharpen, soften`.
- 파라미터 범위(양 끝 포함): `temperature/tint/exposure/contrast/saturation` 은 `-1..1`,
  `gamma` 는 `0.5..2`, `fade/grain/vignette/sharpen/soften` 은 `0..1`.
- 알 수 없는 스타일/파라미터 키와 프로토타입 키(`constructor`, `toString`, `__proto__` 등)는 거부한다.
- 입력 객체는 변형하지 않으며, 희소 배열·null·원시값 클립도 예외 없이 집계한다.
- `formatNumber` 는 `-0` 과 지수 표기를 제거해 필터 문자열을 안정적으로 만든다.
