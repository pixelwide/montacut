# INTEGRATION — 몬타컷 스토리보드 썸네일 그리드 모듈 통합 준비

원본 `~/cb-work/montacut-storyboard-grid-20261217/` 는 읽기만 했고 수정하지 않았습니다.
이 폴더(`~/cb-work/monta-prep-storyboard/`)에 본체 통합용 준비본을 만들었습니다.

## 파일 목록

### 본체에 복사할 구현 모듈 (`scripts/storyboard/`)

- `scripts/storyboard/planner.mjs` — 타임코드 변환(`parseTimecode`/`formatTimecode`), 썸네일 시점·그리드/페이지 계획(`planStoryboard`), 구조 재검사(`validatePlan`), 이슈 집계(`summarizeIssues`), `DEFAULT_OPTIONS` (순수 함수, 외부 의존성 0)
- `scripts/storyboard/index.mjs` — 공개 API 재수출

### 검증·참고 자료 (이 폴더 기준)

- `test/planner.test.mjs` — `node:test` 테스트 35개 (원본 16개 유지 + 경계·오류 19개 보강)
- `README.md` — 사용법·사유 코드·한계 (경로 갱신)
- `package.json` — ESM 설정 및 `test` 스크립트
- `INTEGRATION.md` — 이 문서

## 통합 시 복사 위치

- 구현 모듈 2개(`scripts/storyboard/planner.mjs`, `scripts/storyboard/index.mjs`) → 본체 `scripts/storyboard/` 로 복사
- 테스트를 함께 넣을 경우 `test/planner.test.mjs` → 본체 테스트 디렉터리(예: `test/`)로 복사
  - 테스트의 import 경로가 `../scripts/storyboard/planner.mjs`, `../scripts/storyboard/index.mjs` 이므로
    본체에서도 테스트와 `scripts/storyboard/` 의 상대 위치를 유지해야 합니다.
- 본체 `package.json` 은 덮어쓰지 말고 `"type": "module"` 여부만 확인
- 테스트는 기존과 같이 `node --test` 로 실행

## 테스트 결과

- 실행 명령: `node --test` (또는 `npm test`)
- 결과: **35 tests / 35 pass / 0 fail** (Node v26.8.1, 의존성 없음)
  - 원본 16건 유지 + 경계·오류 테스트 19건 보강
- 보강 범위: 잘못된 fps/비정수 프레임, 3자리 이상 시간, 타임코드/클립 오버플로, `minClipSec` 정확 경계,
  전부 짧은 클립, `validatePlan`의 relFrames 불일치·미지 클립·too_short 잔존 썸네일·비정상 구조 허용,
  음수/NaN/문자열 duration·startSec, 공백/비문자 sceneTag, 옵션 7종 동시 오류, 그리드 용량 오버플로,
  null/비객체 입력, 희소 clips 배열, `maxPages` 정확 경계, `summarizeIssues` 비배열/null, index 재수출.

## 주의점

- 의존성 없는 Node ESM(>=20)입니다. 본체도 `"type": "module"` 이어야 합니다.
- 공개 API(`DEFAULT_OPTIONS`, `parseTimecode`, `formatTimecode`, `planStoryboard`, `validatePlan`, `summarizeIssues`)와
  반환 구조·사유 코드는 원본과 동일하게 유지했습니다. 새 사유 코드는 추가하지 않았습니다.
- 파일 시스템·외부 네트워크를 사용하지 않는 순수 함수 모듈이며 합성 입력만 사용합니다. 입력 객체를 변경하지 않습니다.
- `planStoryboard(null)` / 비객체 입력은 이제 예외 대신 `ERR_NO_CLIPS` 를 담은 빈 계획을 반환합니다.
- `validatePlan(null)` 은 예외 없이 `{ ok: true, issues: [], errorCount: 0, warningCount: 0 }` 를 반환합니다.
  계획 존재 여부 자체를 엄격히 검사해야 하는 호출자는 호출 전에 `plan` 을 확인하세요.
- `validatePlan` 은 `plan.options` 가 일부 누락된 경우 `DEFAULT_OPTIONS` 로 보완해 검사합니다.
- `planStoryboard` 의 `clips` 가 희소 배열이면 빈 슬롯을 `clip-N` 클립으로 보고 `ERR_INVALID_DURATION` 을 냅니다(원본은 조용히 건너뜀).
- `durationSec`/`startSec`/`cols*rows` 가 프레임·용량 계산에서 `Infinity` 로 넘치는 경우 기존 사유 코드
  (`ERR_INVALID_DURATION`, `ERR_INVALID_TIMECODE`, `ERR_INVALID_OPTION`)로 오류 처리합니다.
- 원본의 한계는 그대로 유지됩니다: 실제 영상 디코딩·썸네일 이미지 생성·파일 I/O 없음, non-drop-frame 가정 및
  29.97/23.976 같은 비정수 fps 보정 없음, 균등 분할만 지원, 클립 타임라인 순서 가정, 겹침 중복 시점은 경고만,
  `validatePlan` 은 원본 입력과의 전체 재계산 대조는 하지 않음, 페이지 경계 검사는 구조 기준(렌더링 검증 아님).
- `minGapSec` 이 1프레임 미만으로 반올림되는 값(예: 30fps에서 0.01초)은 개수 축소 기준이 0프레임이 되어
  같은 프레임 중복 제거 경고로 처리됩니다(원본 동작 유지).

## 원본과 달라진 점

1. **경로·확장자·import 정리**
   - `src/planner.js` → `scripts/storyboard/planner.mjs`
   - `scripts/storyboard/index.mjs` 추가 (공개 API 재수출)
   - `test/planner.test.js` → `test/planner.test.mjs`, import 경로를 `../scripts/storyboard/planner.mjs` 로 변경
   - `package.json` name 을 `montacut-storyboard` 로, `exports`/`engines.node >= 20` 추가, `test` 는 `node --test`
   - `README.md` 의 파일 경로·사용 예 import 경로 갱신
2. **버그 수정**
   - `parseTimecode`: 시간 자릿수가 매우 커 프레임 계산이 `Infinity` 가 되면 `null` 대신 `Infinity` 를 반환하던 문제를 수정했습니다(유한값 검사 추가). 이제 `planStoryboard` 에서도 `ERR_INVALID_TIMECODE` 로 처리됩니다.
   - `planStoryboard`: `input` 이 `null` 이면 `input.options` 접근에서 `TypeError` 가 나던 문제를 수정했습니다. 비객체 입력도 빈 입력으로 처리해 `ERR_NO_CLIPS` 를 반환합니다.
   - `planStoryboard`: 희소 `clips` 배열에서 `forEach` 가 빈 슬롯을 건너뛰던 문제를 인덱스 `for` 루프로 수정했습니다. 빈 슬롯은 `clip-N` 의 `ERR_INVALID_DURATION` 으로 보고됩니다.
   - `planStoryboard`: `durationSec * fps`, `startSec * fps`, `startFrames + durationFrames` 가 `Infinity` 로 넘치면 `status: 'ok'` 인데 `timecode: null` 인 썸네일이 생성되던 문제를 수정했습니다. 각각 `ERR_INVALID_DURATION`/`ERR_INVALID_TIMECODE` 로 오류 처리합니다.
   - `normalizeOptions`: `cols * rows` 가 `Infinity` 로 넘치는 그리드 용량 오버플로를 `ERR_INVALID_OPTION` 으로 검출합니다.
   - `validatePlan`: `plan.options` 누락 시 기본 옵션으로 보완하고, `clips`/`thumbnails`/`pages` 안의 `null` 항목이나 누락된 옵션에서 예외가 나지 않도록 가드했습니다. 또한 `absFrames` 가 클립 범위 안이어도 `relFrames` 와 불일치하면 `ERR_THUMB_OUT_OF_RANGE` 로 검출하고, 클립 경계값이 비유한값이면 범위 밖으로 처리합니다.
   - `summarizeIssues`: `null`/비배열 입력에서 예외가 나거나 문자열을 순회하던 문제를 수정해 `{ errors: 0, warnings: 0, byCode: {} }` 를 반환하고, 객체가 아닌 항목은 건너뜁니다.
3. **테스트 보강 (19건 추가)**
   - 잘못된 fps·비정수 프레임·3자리 이상 시간, 타임코드/클립 시작·길이·종료 프레임 오버플로
   - `minClipSec` 정확 경계(같음 허용/미만 오류), 전부 짧은 클립의 빈 페이지
   - `validatePlan` 의 relFrames 불일치, 미지 클립 참조, too_short 잔존 썸네일, 비정상 구조(널 항목/옵션 누락)
   - 음수/NaN/문자열/누락 duration, 음수/NaN/문자열/Infinity startSec, 공백/비문자 sceneTag
   - 옵션 7종 동시 오류, 그리드 용량 오버플로, `maxPages` 정확 경계 및 0=무제한
   - null/undefined/비객체 입력, 비배열 clips, 희소 clips 배열
   - `summarizeIssues` null/비배열/비객체 항목, `index.mjs` 재수출 확인
