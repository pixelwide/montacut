# INTEGRATION — 몬타컷 리뷰 코멘트 구간 앵커 모듈 통합 준비

원본 `~/cb-work/montacut-review-comment-anchor-20261217/` 는 읽기만 했고 수정하지 않았습니다.
이 폴더(`~/cb-work/monta-prep-reviewanchor/`)에 본체 `scripts/review/` 통합용 준비본을 만들었습니다.
본체 main 은 직접 수정·커밋하지 않았습니다.

## 파일 목록

### 본체에 복사할 구현 모듈 (`scripts/review/`)

- `scripts/review/anchor.mjs` — 앵커 모델·검증·편집 연산별 재계산·체크리스트 정렬/포맷 (순수 모듈, 외부 의존성 0)
- `scripts/review/cli.mjs` — 합성 픽스처에 편집 연산을 적용해 체크리스트와 상태 요약 출력
- `scripts/review/index.mjs` — 공개 API 재수출 (통합용 진입점)

### 검증·참고 자료 (이 폴더 기준)

- `fixtures/synthetic.json` — 합성 클립 3개·코멘트 5개·편집 연산 4개(가상 표시명만 사용)
- `test/anchor.test.mjs` — `node:test` 테스트 34개 (원본 16개 유지 + 경계·오류 18개 보강)
- `README.md` — 구성·실행·모델·거부 규칙 (경로 갱신)
- `package.json` — ESM 설정, `exports`, `engines.node >= 20`, `test`/`demo`/`check` 스크립트
- `INTEGRATION.md` — 이 문서

## 테스트 결과

- 실행 명령: `node --test` (또는 `npm test`)
- 결과: **34 tests / 34 pass / 0 fail** (Node v26.8.1, 외부 의존성 없음)
  - 원본 테스트 16건은 이름과 단언을 그대로 유지해 통과
  - 경계·오류 테스트 18건 보강
- 데모 CLI 확인:
  - `node scripts/review/cli.mjs fixtures/synthetic.json` → 미해결 4건 체크리스트(`c-001`, `c-002`, `c-003`, `c-005`)와 앵커 상태 요약 출력, 종료 코드 0
  - 인자 없이 `node scripts/review/cli.mjs` 실행 시 `import.meta.url` 기준 기본 픽스처(`fixtures/synthetic.json`)를 읽어 동일하게 동작
- 보강 테스트 범위:
  - `addAnchor`: null/비객체 앵커, clipId 누락/공백/비문자열, author 공백, resolved 비불리언,
    비유한 수치, 타임라인 음수, 0길이 타임라인 허용, 클립 소스 범위 접촉 경계(`OUT_OF_CLIP_RANGE`),
    저장된 타임라인 입력값보다 클립 매핑 파생값 우선
  - `addClip`/`validateClip`: 중복 클립 ID, 역전·길이 초과·속도 0·음수 시작, null 입력
  - 편집 연산: 트림 범위 초과/음수/NaN/Infinity/미지 클립, 이동·속도 변경의 음수/NaN/Infinity/미지 클립,
    실패 시 상태 불변, 알 수 없는 클립 삭제, 알 수 없는 코멘트 해결, 해결 토글
  - `applyOps`: resolve 연산, 알 수 없는 연산, null/비배열 연산 목록
  - 고아: 완전 소실 후 일부 재겹침 시 `partial_loss` 복구, 고아 이동·속도 변경 중 마지막 타임라인 보존,
    고아 상태에서 클립 삭제 시 `clip_deleted` 전환
  - 체크리스트/시간/진입점/CLI: 미해결 0건, 음수·반올림 시간 표기, `index.mjs` 재수출, CLI 스모크

## 통합 시 복사 위치

- 구현 모듈 3개(`scripts/review/*.mjs`) → 본체 `scripts/review/` 로 복사
- 픽스처를 함께 넣을 경우 `fixtures/synthetic.json` → 본체 `fixtures/synthetic.json`
  - CLI 기본 경로가 `scripts/review/cli.mjs` 기준 `../../fixtures/synthetic.json` 이므로
    이 상대 위치를 유지해야 인자 없는 실행이 동작합니다.
- 테스트를 함께 넣을 경우 두 방식 중 하나를 선택합니다.
  1. 준비본 관례 유지: `test/anchor.test.mjs` → 본체 `test/anchor.test.mjs`
     (`../scripts/review/...` import 유지, `node --test` 로 실행)
  2. 본체 `test:scripts` 자동 수집에 태우기: `test/anchor.test.mjs` → 본체 `scripts/review/anchor.test.mjs`
     (본체 `package.json` 의 `"test:scripts": "node --test \"scripts/**/*.test.mjs\""` 가 수집)
     - 이 경우 테스트 안의 import 를 `../scripts/review/anchor.mjs` → `./anchor.mjs`,
       `../scripts/review/index.mjs` → `./index.mjs`,
       픽스처 경로 `../fixtures/synthetic.json` → `../../fixtures/synthetic.json` 로 조정해야 합니다.
- 본체 `package.json` 은 덮어쓰지 말고 `"type": "module"` 여부만 확인합니다. 참고 스크립트:
  - `"test:scripts": "node --test \"scripts/**/*.test.mjs\""` (본체 기존 패턴)
  - `"review:anchor:check": "node scripts/review/cli.mjs fixtures/synthetic.json"`

## u10Review 연계점

본체의 `src/lib/editor/u10Review.ts` 는 U10 후보 검토 UI용 순수 헬퍼 모음입니다
(`buildTimelineCandidateOverlayModel`, `defaultU10HumanChecks`, `sanitizeHumanChecksPending`,
`summarizeNoSolution`, `summarizeBaselineComparison`, `findOverlappingLocks`,
`collectSelectedFlashRanges`, `isDisabledPreviewSlot` 등). 현재 이 파일은 프레임 기반
후보/번들/잠금/플래시 검토를 다루며, 클립 편집 후 리뷰 코멘트 앵커를 재계산하는 모델은 없습니다.
신규 `scripts/review/anchor.mjs` 가 그 모델을 제공하므로 다음 지점에서 연계합니다.

1. **편집 후 앵커 재계산 (스크립트/데스크톱 호스트 측)**
   - `trimClip` / `moveClip` / `changeClipSpeed` / `deleteClip` 또는 `applyOps` 로 클립 편집을 반영한 뒤
     `buildReviewChecklist(state)` / `formatChecklist(state)` 결과를 리뷰 코멘트 체크리스트로 사용합니다.
   - U10 검토 적용(`/api/review/apply`, 수동 트림/이동/속도 변경/삭제) 후 리뷰 코멘트 사이드카나
     응답에 상태(`ok`/`partial_loss`/`orphan`)를 실어 보낼 때 이 모듈을 호출하는 것이 1차 연계점입니다.
2. **u10Review 프레임 좌표 ↔ 앵커 ms 좌표 변환 경계**
   - `u10Review.ts` 의 `JsonTimeRange`/`tl_range` 는 프레임 번호(`start.num`, `end.num`) 기반이고
     이 모듈은 클립 소스/타임라인 밀리초(ms) 기반입니다. 연계 시 프로젝트 fps 로
     `ms = frame / fps * 1000` 변환하고, 클립의 `sourceInMs`·`timelineStartMs`·`speed` 로
     소스 구간과 타임라인 구간을 매핑해야 합니다. 역방향으로 UI 오버레이에 표시할 때는
     타임라인 ms 를 다시 프레임으로 변환합니다.
   - `findOverlappingLocks`·`collectSelectedFlashRanges`·`buildTimelineCandidateOverlayModel` 등
     기존 u10Review 함수는 대체하지 않고 그대로 두며, 리뷰 코멘트 체크리스트만 이 모듈 결과를 사용합니다.
3. **사람 확인 체크리스트 연계**
   - `HumanCheckDrawer.svelte` 의 `u10` 탭/내보내기 패키지에 리뷰 코멘트 체크리스트를 포함할 경우
     `formatChecklist(state)` 마크다운 또는 `buildReviewChecklist(state)` 구조를 그대로 전달할 수 있습니다.
   - 단, `u10Review.ts` 는 브라우저/TypeScript 모듈이고 이 모듈은 Node ESM 스크립트(`.mjs`)입니다.
     `src/lib/editor/u10Review.ts` 에서 직접 import 하려면 Vite/TS 경로·타입 결정이 필요하므로,
     우선은 스크립트/CLI/데스크톱 호스트 측에서 호출하고 UI 는 API·사이드카·내보내기 결과로 받는 방식을 권장합니다.
4. **합성 픽스처/CLI**
   - `scripts/review/cli.mjs` 로 합성 클립/코멘트/편집 연산 JSON 을 검증해 U10 연계 전 회귀 확인에 사용할 수 있습니다.

## 주의점

- 의존성 없는 Node ESM(>=20)입니다. 본체도 `"type": "module"` 이어야 합니다.
- 파일 시스템 접근은 CLI 의 픽스처 JSON 읽기뿐이며, 모듈은 순수 함수입니다. 외부 네트워크·인증·결제·개인정보를 사용하지 않습니다.
- 공개 API(`AnchorError`, `validateClip`, `validateAnchor`, `createState`, `addClip`, `addAnchor`,
  `trimClip`, `moveClip`, `changeClipSpeed`, `deleteClip`, `setResolved`, `buildReviewChecklist`,
  `formatTime`, `formatChecklist`, `applyOps`)와 상태/사유 코드는 원본과 동일하게 유지했습니다.
- 단위는 ms 이고 타임라인 좌표는 `timelineStartMs + (sourceMs - sourceInMs) / speed` 로 파생합니다.
  앵커의 저장된 타임라인 입력값은 `addAnchor` 시 클립 매핑값으로 덮어씁니다.
- 원본의 한계는 그대로 유지됩니다: 단일 트랙 가정, 클립 삭제·길이 변경 시 뒤 클립을 당기는 리플 편집 미지원,
  부분 소실 앵커는 클램핑된 구간만 저장하므로 이후 클립을 다시 늘려도 원래 잘린 구간은 자동 복원되지 않음,
  트랙 간 겹침·다중 트랙 정렬·영속화 범위 밖.
- 고아(`orphan`) 앵커는 `moveClip`/`changeClipSpeed` 중 마지막 타임라인을 보존하고, `trimClip` 으로 다시 겹치면
  `ok`/`partial_loss` 로 복구됩니다. `deleteClip` 은 기존 고아도 `clip_deleted` 사유로 바꿉니다.
- CLI 기본 픽스처 경로는 `scripts/review/cli.mjs` 기준 `../../fixtures/synthetic.json` 입니다.
  본체에서 픽스처 위치가 다르면 인자로 경로를 넘기거나 기본 경로를 조정해야 합니다.
- `scripts/review/` 는 본체에 아직 없는 신규 디렉터리이며, 본체 통합 워커가 진행 중인 `scripts/archive/` 와 겹치지 않습니다.
- 합성 데이터만 사용하며 결과는 제안이며 실제 적용 전 검토가 필요합니다.

## 원본과 달라진 점

1. **경로·확장자·import 정리**
   - `src/anchor.js` → `scripts/review/anchor.mjs` (로직 유지, 확장자·위치 변경)
   - `src/cli.js` → `scripts/review/cli.mjs`, import 를 `./anchor.mjs` 로 변경
   - `scripts/review/index.mjs` 추가 (공개 API 재수출)
   - `test/anchor.test.js` → `test/anchor.test.mjs`, import 를 `../scripts/review/anchor.mjs`,
     `../scripts/review/index.mjs` 로 변경
   - `package.json` name 을 `montacut-review-anchor` 로, `exports`·`engines.node >= 20`·`description`·
     `demo`/`check` 스크립트 추가 (`test` 는 `node --test`)
   - `README.md` 의 파일·실행 경로 갱신, `INTEGRATION.md` 추가
   - CLI 기본 픽스처 경로를 cwd 상대 `fixtures/synthetic.json` 에서 모듈 기준 `../../fixtures/synthetic.json` 으로 변경
2. **버그 수정**
   - `addAnchor`: `null`/비객체 앵커에서 `anchor.clipId` 접근 중 `TypeError` 가 나던 문제를 수정해
     `AnchorError('INVALID_ANCHOR')` 로 거부합니다.
   - `addAnchor`: `clipId` 가 누락·공백·비문자열이면 `requireClip(undefined)` 로 흘러
     `UNKNOWN_CLIP` 이 되던 문제를 수정해 `INVALID_ANCHOR` 로 거부합니다(존재하는 형식의 clipId 인데
     클립이 없을 때만 `UNKNOWN_CLIP`).
   - `applyOps`: `null`/비객체 연산 항목에서 `op.op` 접근 중 `TypeError` 가 나던 문제와
     비배열 `ops` 의 예외를 `AnchorError('UNKNOWN_OP')` 로 정리했습니다.
   - `createState`: `clips`/`anchors` 에 `null`/`undefined` 가 오면 `for...of` 에서 `TypeError` 가 나던 문제를
     빈 컬렉션으로 처리하도록 수정했습니다.
3. **테스트 보강 (18건 추가, 16 → 34)**
   - 위 수정 사항에 대한 회귀 테스트와 함께 앵커/클립 검증 경계, 편집 값 오류, 고아 복구·전환,
     체크리스트 빈 상태, 시간 표기 경계, `index.mjs` 재수출, CLI 스모크 테스트를 추가했습니다.
