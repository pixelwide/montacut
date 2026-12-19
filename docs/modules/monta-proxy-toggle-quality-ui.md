# 몬타컷 프록시 토글·화질 선택 UI 모듈 연동 메모

작업 위치: `~/cb-work/monta-proxy-toggle-quality-ui-prep` (맥2 독립, 본체 main 수정·병합·push 없음)

DOM·프레임워크·플랫폼 API 의존 없는 순수 ESM 상태 모듈이다. 실제 프록시 파일 생성·삭제는 하지 않고
프록시 사용 토글, 화질(`원본`/`1/2`/`1/4`) 선택, 프록시 생성 상태 표시에 필요한 상태 전이와 화면 산출값만 다룬다.

## 파일 구성

| 파일 | 역할 |
| --- | --- |
| `src/modules/monta-proxy-toggle-quality-ui.mjs` | 프록시 사용 토글·화질 선택·생성 상태 표시 순수 상태 모듈 |
| `tests/monta-proxy-toggle-quality-ui.test.mjs` | `node --test` 단위 테스트 13개 |
| `scripts/proxy-media-ui/proxy-media-ui.mjs` | 기존 프록시 모듈 재사용 스냅샷(본체 동일 경로, 바이트 동일) |
| `package.json` | `type: module`, `npm test` = `node --test` |
| `tests/node-test.log` | `node --test` 전원 통과 로그 |

## 기존 프록시 모듈 재사용 (중복 구현 없음)

`src/modules/monta-proxy-toggle-quality-ui.mjs`는 기존 `scripts/proxy-media-ui/proxy-media-ui.mjs`에서 아래를
그대로 import 해 재사용한다.

- `PROXY_STATES` (`none`/`pending`/`generating`/`done`/`failed`/`disconnected`)
- `RESOLUTION_PRESETS` (`1/2`, `1/4` 배율 값)
- `isValidState`, `transitionProxy` (허용 전이표)
- `setProxyProgress` (0~1 범위·단조 증가 검증)
- `getProxyBadge` (상태별 라벨·토큰·색상·단계·진행률)

이 모듈이 새로 제공하는 것은 UI 상태 래퍼(사용 토글, 화질 `원본`/`1/2`/`1/4` 선택, 파생 유효 모드/크기,
직렬화, API/AI 레시피)뿐이며 프록시 상태 머신·배지·프리셋을 다시 구현하지 않는다.
`scripts/proxy-media-ui/proxy-media-ui.mjs`는 본체 기존 파일과 `cmp` 바이트 동일 스냅샷이며,
본체 반영 시 이미 존재하는 파일을 그대로 사용한다.

## 본체 연결 지점

1. **프록시 미디어 사용 토글** — 편집기 미리보기/미디어 패널의 토글을 `setUseProxy(state, enabled)` 또는
   `toggleUseProxy(state)`에 연결한다. `useProxy=false`이면 유효 모드는 항상 `original`이다.
2. **화질 선택 (원본/1/2/1/4)** — `deriveView(state).qualityOptions`를 라디오/세그먼트 버튼에 그대로 매핑하고
   선택 시 `setQuality(state, option.id)`를 호출한다. 허용 값은 `original`, `1/2`, `1/4`뿐이며 `1/8` 등은 거부된다.
   아이콘 중심 심플 UI 원칙에 맞춰 각 옵션은 아이콘+짧은 라벨(툴팁/접근성 이름 포함)로 렌더한다.
3. **프록시 생성 상태 표시** — `deriveView(state)`의 `statusLabel`, `statusToken`, `statusColor`, `statusStage`,
   `showProgress`, `statusProgressPercent`, `notice`, `badge`를 그대로 배지/진행 표시에 사용한다.
   실제 생성 시작/진행/완료/실패/연결 끊김은 호스트가 `setProxyStatus(state, 'pending'|'generating'|'done'|'failed'|'disconnected')`,
   진행률 이벤트는 `setProxyProgress(state, 0..1)`로 반영한다. 파일 생성·삭제는 기존 `generate_proxy` 경로가 담당한다.
4. **원본/프록시 재생 전환·크기** — `getEffectiveMode(state)`, `getEffectiveQuality(state)`, `deriveView(state)`의
   `mode`, `width`, `height`, `sourceLabel`, `displayText`를 재생 소스 선택과 표시에 사용한다.
   프록시 모드 조건은 `useProxy === true && proxyStatus === 'done' && quality !== 'original'`이다.
5. **저장/복원** — 프로젝트/세션에 `serialize(state)` 저장, 복원 시 `deserialize(text)` 사용(스키마 v1).
6. **API/AI 레시피** — UI와 동일하게 `applyDirective(state, directive)` / `applyRecipe(state, directives)` 호출.
   레시피는 중간 실패 시 원자적으로 원본 상태를 반환한다.
7. **플랫폼 경계** — 맥 전용 경로·단축키(`proxyCacheDir`, `toggleSourceShortcut`)는 `PLATFORM_BOUNDARY` 한 곳에만
   두고 `macOnly` 목록으로 표시한다. 다른 OS는 이 객체 교체로 확장하며 Windows/Linux 빌드·테스트는 하지 않는다.

## 상태 전이

### 프록시 생성 상태 (기존 `proxy-media-ui` 전이표 재사용)

| from | 허용 to |
| --- | --- |
| `none` | `pending` |
| `pending` | `generating`, `none` |
| `generating` | `done`, `failed`, `none` |
| `done` | `disconnected`, `none`, `pending` |
| `failed` | `pending`, `none` |
| `disconnected` | `done`, `pending`, `none` |

- 같은 상태로의 `setProxyStatus`는 `changed:false`로 성공, 허용되지 않은 전이는 `ILLEGAL_TRANSITION`으로 거부한다.
- 진행률은 `0..1` 범위이며 감소할 수 없다. `done` 전이 시 진행률은 `1`이 된다.
- `setProxyProgress` 실패 사유: `INVALID_PROGRESS`, `PROGRESS_OUT_OF_RANGE`, `PROGRESS_REGRESSION`.

### 유효 모드/화질 불변식

- `effectiveQuality === 'original'` (따라서 `mode === 'original'`) 조건:
  `useProxy === false` 또는 `proxyStatus !== 'done'` 또는 `quality === 'original'`.
- `proxyStatus`가 `none`/`pending`/`generating`/`failed`/`disconnected`로 바뀌면 파생 모드는 자동으로 `original`이다.
- `useProxy`를 끄면 선택한 `quality` 값은 보존되지만 파생 모드/화질은 `original`이다.
- `setQuality`/`setUseProxy`는 프록시 준비 전에도 선택 자체는 허용하고, 표시는 `notice`로 원본 재생을 안내한다.
- 모든 변경 함수는 `{ ok, state, changed }`, 거부 시 `{ ok:false, state(원본 복제), changed:false, reason, message }`를 반환한다.
- `createState`/`serialize`/`deserialize`/`computeProxySize`는 범위 밖 입력에 `RangeError`, `deserialize` 비문자열은 `TypeError`.

### API 요약

- 상수: `SCHEMA_VERSION`, `SOURCE_MODES`, `PROXY_STATUSES`, `QUALITY_OPTIONS`, `QUALITY_IDS`, `DEFAULT_SOURCE`, `PLATFORM_BOUNDARY`
- 상태: `createState`, `deriveView`, `getEffectiveQuality`, `getEffectiveMode`
- 변경: `setUseProxy`, `toggleUseProxy`, `toggleSource`, `setQuality`, `setProxyStatus`, `setProxyProgress`, `setSource`
- 계산/저장: `computeProxySize`, `serialize`, `deserialize`
- API/AI: `applyDirective`, `applyRecipe`
  - 지시어: `setUseProxy{enabled}`, `toggleUseProxy`, `toggleSource`, `setQuality{quality}`, `setRatio{ratio}`(별칭),
    `setProxyStatus{status}`, `setProxyProgress{progress}`, `setSource{width,height}`

### 레시피 예시

```js
applyRecipe(state, [
  { type: 'setProxyStatus', status: 'pending' },
  { type: 'setProxyStatus', status: 'generating' },
  { type: 'setProxyProgress', progress: 0.5 },
  { type: 'setProxyStatus', status: 'done' },
  { type: 'setQuality', quality: '1/4' },
]);
```

## export 이름 충돌 확인

- 본체(`~/cb-work/monta-media-manager`) `src/`·`scripts/`에 `monta-proxy-toggle-quality-ui.mjs` 동일 파일명이 없음을 확인했다.
- 모듈 내부 export 이름 중복 없음(기본 export 객체와 이름 export가 동일 심볼을 가리킴).
- 기존 `scripts/proxy-media-ui/proxy-media-ui.mjs`와 `setProxyProgress` 이름이 겹치므로 본 모듈은 기존 함수를
  `applyProxyProgress`로 별칭 import 하고, 소비자는 네임스페이스 import(`import * as proxyToggleQualityUi`) 또는
  명시적 named import를 사용한다(배럴에서 `export *` 혼합 시 `setProxyProgress` 충돌 주의).
- `createState`/`serialize`/`deserialize`/`applyRecipe` 등 일반 이름은 본체 다른 `scripts/*-ui.mjs`에도 존재하므로
  모듈별 네임스페이스 export 관례를 그대로 따른다.

## 테스트 증거

- 실행: `node --test` (작업 위치 루트, `npm test` 동일)
- 결과: **tests 13 / pass 13 / fail 0 / skipped 0**, exit code 0
- 로그: `tests/node-test.log`
- 범위: 화질 옵션 정확히 `원본`/`1/2`/`1/4` 및 기존 프리셋 재사용, 상태 기본값/범위 밖 거부, 사용 토글 파생 모드,
  화질 선택 검증, 기존 전이표 기반 상태 전이, 진행률 단조 증가, 프록시 크기/표시 산출, 전체 생성 상태 표시,
  소스 치수 검증, 직렬화 왕복·엄격 거부, 지시어/레시피 원자 실패, 플랫폼 경계 동결, 기본 export API 노출.

## GLM 사후 검수 대상

- 검수 경로: **OpenCode Go 경유 GLM (`opencode-go/glm-5.3-flash`)**. Z.AI GLM Coding Plan 경로는 사용하지 않는다.
- **GLM 통과 전 main 병합·push 금지.**
- 중점 확인 항목:
  1. 화질 선택 값이 정확히 `original`/`1/2`/`1/4`이고 `1/8` 등 범위 밖 값이 거부되는지
  2. 기존 `scripts/proxy-media-ui/proxy-media-ui.mjs`의 상태 상수·전이표·배지·프리셋을 재사용하고 중복 구현하지 않았는지
  3. `useProxy=false`·프록시 미완료·`quality='original'`일 때 파생 모드가 `original`로 유지되는지
  4. 생성 상태 표시(`statusLabel`/`notice`/진행률/배지)와 상태 전이 사유가 일관적인지
  5. `serialize`/`deserialize` 스키마 v1 엄격 검증과 레시피 원자적 실패
  6. 실제 프록시 파일 생성·삭제 코드가 없고, 맥 전용 항목이 `PLATFORM_BOUNDARY.macOnly`에 분리·동결되어 있는지
  7. 산출물에 개인 절대 경로·비밀·인증 정보가 없는지
