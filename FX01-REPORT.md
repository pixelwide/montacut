# FX01 효과 레지스트리 첫 슬라이스 보고서

## 구현 내용

- `src/modules/effect-registry.mjs`에 JSON 정의 v1 검증, ko/en/ja 라벨 조회, SHA-256 정의 해시, 파라미터 검증, 허용 primitive 컴파일과 `effects.list/describe/validate/apply/update/remove` 명령 façade를 추가했다.
- effect 정의는 `color`, `grain`, `style`, `lut`, `vignette`, `blur`, `sharpen`만 조합할 수 있다. 실행 코드, 알 수 없는 연산, 범위 밖 값, 임의 경로를 거부한다.
- 내장 정의는 색 보정, 그레인, 필름 스타일, 비네트, 블러, 샤픈을 제공한다. `src/effects/local/creator-soft-film.effect.json`은 JSON만으로 만든 다국어 숫자·선택·스위치 파라미터 샘플이다. 효과 패널은 이 스키마에서 숫자 입력, enum 선택, boolean 스위치를 만든다.
- 효과 패널이 Vite의 로컬 정의 폴더를 읽어 샘플과 내장 정의를 목록에 보여주고, 하나의 `SetClipEffects` 편집 명령으로 primitive 레이어를 적용한다. 기존 효과 패널의 복사·붙여넣기·순서·활성화·삭제 및 프로젝트 undo/redo 경로를 사용한다.
- 정의 잠금 정보(effectId/version/hash/seed/instanceId)는 `params.__fx01`에 저장한다. 엔진 `EffectLayer`가 알 수 없는 최상위 필드를 거부하므로 기존 Rust 모델을 바꾸지 않는 저장 호환 방식이다.
- 웨딩 세션에서는 Inspector 경계가 레지스트리를 비활성화한다. 정의 모듈과 JSON 폴더도 지연 로드되므로 기존 웨딩 경로에 레지스트리 초기화를 강제하지 않는다. `montacut-wedding.mjs`는 수정하지 않았다.
- `src/index.mjs`에서 레지스트리를 공개하고 기존 namespace 목록 테스트를 갱신했다.

## 검증 결과

- 레지스트리/통합/effect-stack/MV01 단위 테스트: 20/20 통과.
- 전체 Node 테스트: 7,041/7,041 통과.
- Vitest: 187/187 통과.
- `npm run test:scripts`: 6,796/6,796 통과(기존 desktop 바이너리 재사용, 신규 빌드 없음).
- `npm run gate:selfcheck`: PASS(vitest=187, node=7041, commits=1/1, placeholder scan PASS). 미추적 폴더를 읽는 회귀 검사를 포함한다.
- Svelte/TypeScript 체크: 오류 0건, 기존 접근성·상태 경고 20건.
- `npm run build:web`: 성공. Vite가 기존 접근성 및 번들 크기 경고를 출력했다.
- `npm ci`는 기존 `package-lock.json`을 변경하지 않았다.

## 남은 인수 항목과 제한

- MV01 비트 펀치는 현재 `origin/main`에 포함되어 있다. FX01 통합 테스트에서 `mvBeatPunch` 레이어 보존·필터 생성을 확인했으며, 별도의 선언형 MV01 레지스트리 정의를 추가하지는 않았다.
- 선언형 LUT 자산 ID 경로는 아직 없다. 스키마 연산 allowlist에 `lut`는 있지만 내장 LUT 효과는 등록하지 않았다. 기존 LUT 레이어는 유지했고, 새 JSON 정의의 파일/로컬 경로 참조는 거부한다.
- 샘플은 단위 테스트에서 등록·primitive 변환·출력 필터 계획 생성을 통과했다. 실제 원본 영상 MP4 내보내기/재생, 미리보기와 출력 프레임 비교, 반복 출력 프레임 비교 증거는 확보하지 못했다. 따라서 실앱 인수 완료나 출력 일치 완료로 판정하지 않는다.
- 패널은 JSON 정의의 숫자·선택·스위치 스키마에서 컨트롤을 생성하고 원자적 `SetClipEffects` 명령으로 수정한다. 내부 명령 façade는 구현했지만 앱의 AI/MCP 외부 진입점에는 아직 연결하지 않았다.
- 시드와 해시는 저장하지만, 현재 FFmpeg grain primitive가 `params.__fx01.seed`를 실제 noise seed로 사용하지 않는다. seed별 시각 변화와 교차 백엔드 프레임 결정성은 검증되지 않았다.
- UI 실물 확인은 진행하지 못했다. sandbox에서 desktop skills 조회와 Vite dev server localhost listen이 제한됐다.

## 아스트라88 통합·검증 (2026-12-27)

- 기준: 원격 `origin/main` `c7ad610`(MV01 포함) 위 단일 커밋으로 재정렬했다. MV01과 파일 충돌 없이 병합됐고 `mvBeatPunch` 필터 경로를 유지했다.
- 반영 대상: 기존 FX01 변경 12파일 + `tests/effect-registry-integration.test.mjs` + 미추적 문서 2개(`PROMPT-fx01.md`, `astra-effect-plugin-20261227.md`) + 이 보고서 갱신, 총 15파일.
- UI·API·MCP·자동편집 레시피 일관성: 내장 레지스트리 정의를 기존 `effect-stack` 레이어 계약으로 컴파일하고, UI/API/MCP가 공유하는 `EffectLayer` 최상위 키만 사용하며, 직렬화 왕복·JS 필터 계획·CSS 계획이 직접 primitive 레이어와 동일함을 통합 테스트로 확인했다. `SetClipEffects` 명령은 기존 레시피 `effectStack` 경로와 같은 레이어 JSON을 사용한다.
- 기존 효과·프로젝트 호환성: 레지스트리 메타데이터가 없는 기존 레이어는 직렬화 형태가 그대로 보존된다. 복사·붙여넣기·병합 시 MV01 `mvBeatPunch`, 레거시 LUT, FX02 잠금 LUT(`cube`/`hash`/`strength`/`mode`) 레이어가 보존되고 레지스트리 레이어만 새 인스턴스 ID를 받는다. 복사본 인스턴스 ID가 기존 레이어 ID와 겹쳐도 전체 연산 ID 충돌을 피하고, 수정 명령은 인스턴스 ID로만 대상 레이어를 교체해 기존 레이어를 보존한다.
- FX02 의존성: FX02 브랜치(`f871ebe`)는 아직 main 미병합이며 `EffectsPanel.svelte`, `InspectorPanel.svelte`, `src/index.mjs`에서 향후 병합 충돌이 예상된다(`effect-stack.mjs`는 자동 병합). FX01은 `lut` 연산 allowlist만 두고 LUT 자산 ID 계약을 선점하지 않으므로 기능 의존성은 없다.
- 디스크: 맥2 여유가 47GiB대(50Gi 미만)여서 재생성 가능한 캐시(`/private/tmp/montacut-fx02-cargo`, publish `desktop/target/release/build`, npm 캐시, 생성 `dist`)만 정리해 50.45GiB로 회복한 뒤 신규 내부 빌드를 수행했고, 검증 후 `/private/tmp/fx01-cargo-target`을 정리해 최종 여유 약 50.4GiB를 유지했다. `BLOCKED_DISK` 해소.
- Cargo 검증(빌드 시작 여유 50.45GiB): `engine` `cargo test --workspace --locked --offline` 전체 통과, `desktop` `cargo test --locked --offline` lib 178건 포함 전체 통과(재실행 시 1차 flake 1건 해소). 테스트 환경은 `PATH=/opt/homebrew/bin:$PATH`, `MONTACUT_WEDDING_FONT_DIR=<repo>/assets/fonts`, `CARGO_TARGET_DIR=/private/tmp/fx01-cargo-target`를 사용했다.

## Git 상태

- 브랜치: `feat/monta-fx01-registry`, 기준 `origin/main` `c7ad610` 위 단일 커밋(`commits=1/1`), 작업 트리 깨끗함.
- 반영 파일 15개, `git diff --check` 통과. main 병합·push는 독립 검수 게이트 통과 후 진행한다.
