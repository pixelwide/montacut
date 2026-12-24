# 몬타컷 패치 분리 구조 규칙 (2026-12-24 사장님 지시)

사장님 원문: "그 구조를 배워서 개선하자. 패치 분리구조 좋아"
참고 키트: Concat V 토글 키트 — **업스트림 파일은 1~3줄 호출만 바꾸고, 판정 로직은 전용 모듈에 분리, 릴리스마다 패치 스택 재적용.**

이 문서는 몬타컷(코어 = `engine/` Rust, `desktop/` Rust 호스트, `src/lib/editor` TS, `src/components/editor` Svelte)에서
새 기능을 추가할 때 지켜야 하는 **패치 분리 규칙**이다. 기존 `src/modules/*.mjs` 모듈 관례(순수 ESM + 단위 테스트 + 문서 + `src/index.mjs` 네임스페이스)를 그대로 승계한다.

## 1. 세 계층

| 계층 | 위치 | 규칙 |
| --- | --- | --- |
| **코어(업스트림)** | `engine/crates/**`, `desktop/src/*.rs`, `src/lib/editor/**`, `src/components/editor/*.svelte` | 기능 로직을 넣지 않는다. 바뀌는 것은 **호출 지점 최소 줄(1~3줄)** + 필요 시 1줄 import만 |
| **전용 모듈** | `src/modules/<feature>.mjs` 또는 `src/modules/<feature>/{constants,state,plan,errors,platform,recipe,index}.mjs` | 판정·계산·상태 전이·레시피 등 기능 로직 전부. DOM·프레임워크·I/O 의존 금지(플랫폼 의존은 `platform.mjs` 한 곳에) |
| **회귀 테스트·문서** | `tests/<feature>.test.mjs`, `docs/modules/<feature>.md` | 모듈 단위 테스트 + 호스트가 위임하는지(중복 로직 0) 검증. 계약 문서에 호출 지점 표를 남긴다 |

## 2. 새 기능 단위 추가 절차

1. **모듈 먼저 작성** — `src/modules/<feature>.mjs`(또는 디렉토리)에 순수 함수로 판정 로직을 구현하고 `PREVIEW_`/`<FEATURE>_` 접두사 상수와 버전 상수(`<FEATURE>_VERSION`)를 둔다. 다른 모듈과 export 이름 충돌 금지.
2. **호스트는 호출만** — 코어/호스트 파일에는 import 1줄 + 호출 1~3줄만 넣는다. 인라인 조건문·보조 함수를 호스트에 남기지 않는다.
3. **테스트** — `tests/<feature>.test.mjs`에 ① 규칙/경계값 ② 이전 동작 회귀 ③ 호스트 파일을 읽어 "판정 로직이 모듈에만 있고 호스트에 없다"를 확인하는 위임 테스트를 넣는다.
4. **노출·문서** — `src/index.mjs`에 `export * as <namespace> from './modules/<feature>.mjs';`를 추가하고 `tests/index.test.mjs`의 `namespaces` 목록에 등록한다. `docs/modules/<feature>.md`에 파일 구성·호출 지점 표·판정 규칙·한계를 적는다.
5. **검증** — `node --test tests/<feature>.test.mjs tests/index.test.mjs` (+ 호스트가 Svelte면 `npm run check`, Rust 호스트면 해당 크레이트 테스트)만 돌린다.
6. **릴리스마다 패치 스택 재적용** — 업스트림이 바뀌면 코어 diff(호출 1~3줄)만 rebase한다. 모듈·테스트·문서는 코어 충돌 없이 그대로 이월된다.

## 3. 코어 변경 최소화 체크리스트

- [ ] 코어/호스트 파일 diff가 **1~3줄 호출(+1줄 import)**을 넘는가? 넘으면 판정 로직을 모듈로 더 밀어낸다.
- [ ] 호스트에 `if (...) { ... }` 형태의 판정 분기나 트랙/클립 종류 리터럴이 남았는가? 남으면 위반.
- [ ] 호스트 파일에서 삭제한 로직이 모듈의 테스트로 덮이는가? 안 덮이면 모듈이 아니라 "옮긴 코드"다.
- [ ] 한 번의 기능 추가에서 코어 파일 **2개 이상**을 건드리는가? 겹치는 병렬 단위가 있으면 보고서에 파일 이름으로 명시한다.
- [ ] 모듈은 순수 ESM인가(네트워크·파일·DOM·`process.env` 없는가)? 플랫폼 의존만 `platform.mjs`로 격리.
- [ ] 커밋 메시지에 `patch-split:` 접두사를 쓴다(예: `patch-split: extract preview visual frame resolution module`).

## 4. 이번 적용 사례 (기준선)

`src/components/editor/ViewerPanel.svelte`에 섞여 있던 미리보기 프레임 커버리지 판정(draft drag 프레임이 빈 구간이면 플레이헤드 유지, 비활성 클립 제외, gap 표시 조건)을 `src/modules/preview-visual-frame.mjs`로 분리했다.

| 항목 | 분리 전 | 분리 후 |
| --- | --- | --- |
| 호스트 인라인 판정 블록 | `$derived.by` 2블록(트랙 필터 + 클립 커버리지 2중) + gap 삼항 | 없음(호출 3줄) |
| 호스트 줄 수 | 859 | 846 (`+21 / -34`) |
| 판정 로직 위치 | `ViewerPanel.svelte` | `src/modules/preview-visual-frame.mjs` |
| 판정 테스트 | 없음 | `tests/preview-visual-frame.test.mjs` 10개(위임 테스트 포함) |
| 코어/호스트 외 변경 | — | 없음(다른 병렬 단위 충돌 0) |

자세한 계약은 `docs/modules/preview-visual-frame.md`를 따른다.
