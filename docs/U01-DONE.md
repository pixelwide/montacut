# U01 완료 보고 · M0 제품 기반

작성 2026-12-15 KST. 작성자: U01 마무리 워커(Muse 위임). 정본 지시: design-collab/PROMPT-dev-u01.md, 로드맵 §1 M0 행.

## 요약

- 앱공장 `svelte-vite` 제품 `montacut`(web, app, backend none)이 생성돼 있다.
- `engine/` Rust 워크스페이스(resolver 2, edition 2024, UNLICENSED, publish false)에 4크레이트가 있고 각 크레이트에 smoke 시험이 1건씩 있다: `montacut-ir`, `montacut-core`, `montacut-cli`, `montacut-bench`.
- Cargo target-dir은 `engine/.cargo/config.toml`로 외장 캐시 `/Volumes/HDD1/AI-Software-Factory/.build-cache/montacut-cargo-target`에 고정했다. `engine/target`은 없다.
- 통합 검사 진입점은 `scripts/test-all.sh`다(check → test → build:web → `cd engine && cargo test --workspace`).
- 독립 로컬 Git 저장소로 초기화했고 원격은 0건이다. 커밋 해시는 design-collab/DEV-U01-DONE.md에 기록한다(문서 자기참조 방지).

## 증거 구분

### A. Muse 검수(2026-12-15 12:33 KST, 이 워커가 실행하지 않음)

`./scripts/test-all.sh` exit 0. npm check 0 errors, npm test 4 passed, build:web 성공, cargo test --workspace 4크레이트 smoke 통과, engine/target 없음.

### B. 이 워커의 직접 실행(2026-12-15 12:36~12:40 KST)

| 명령 | 종료 코드 | 결과 |
|---|---|---|
| `./scripts/test-all.sh` | 0 | svelte-check 0 errors·0 warnings, vitest 1 file / 4 tests passed, vite build 성공(`dist/web`), cargo 4크레이트 smoke 각 1 passed, `ALL CHECKS PASSED` |
| `node factory/dist/src/cli/main.js inspect montacut` (Git 초기화 전) | 0 | readiness reasons `GIT_UNAVAILABLE`, `BASE_COMMIT_MISMATCH`, head null — Git 없음 때문 |
| `git init -b main` | 0 | 독립 저장소 |
| `git remote -v` | 0 | 출력 없음(원격 0건) |

- `npm ci --ignore-scripts`는 이 워커가 다시 실행하지 않았다. `node_modules`가 있고 `package-lock.json`이 바뀌지 않았기 때문이다(앱공장 지침: 의존성 변경 시에만 설치). 해당 단계 증거는 A와 워커 이전 실행(design-collab/dev-u01.log 요약)뿐이다.
- 커밋 후 inspect 결과는 design-collab/DEV-U01-DONE.md에 있다.

## 메타데이터 무변조

`project.yaml`, `scaffold.lock.json`의 SHA-256을 inspect 전·`test-all.sh` 후·커밋 후에 대조했고 변화 없음:

- project.yaml `f2a88d62973e94c69529a1bf04d633f77a83d54231d6a9bc460378c5bed18699`
- scaffold.lock.json `2408e73927f5585e15f59807c7276c43e2061a6b949a3bd94126fc79ed22afad`

## 지시서와 실제 CLI의 차이

| 지시 | 실제 | 조치 |
|---|---|---|
| `factory inspect montacut` | PATH에 `factory` 실행 파일 없음. `cd /Volumes/HDD1/AI-Software-Factory/factory && node dist/src/cli/main.js inspect montacut` 사용. `--help`는 `UNKNOWN_OPTION`(사용법은 인자 없이 호출하면 출력) | 명령 형태만 바꿈 |
| 스캐폴딩 `--template svelte-vite --platforms web --kind app --backend none` | 실제 CLI는 `factory scaffold <id> --name --package-name --platforms ...` 형태 | 이전 워커가 실행, 결과가 project.yaml과 일치 |
| `cargo test --manifest-path engine/Cargo.toml`(루트 실행) | `.cargo/config.toml`은 현재 디렉토리 기준으로만 탐색돼 `engine/target`이 생김 | `test-all.sh`를 `(cd engine && cargo test --workspace)`로 수정(이전 워커, `cargo clean`으로 정리) |
| `.gitignore` | 템플릿 `.gitignore`에 `engine/target/`, `.montacut-cache/` 추가 | 템플릿 해시(scaffold.lock `sourceFiles`)와 달라짐. 의도된 확장 |

## 잔여 사항·U02 인계

- UI는 템플릿 기본 화면이다. 편집기 기능은 없다(후속 단위).
- `fixtures/README.md`가 U02 예정 시편 경로(`fixtures/synthetic/`)를 안내한다.
- 외장 런타임 캐시 예약 경로: `/Volumes/HDD1/AI-Software-Factory/.build-cache/montacut-runtime-cache`.
- U02 입력: design-collab/DEV-ROADMAP-JOINT.md §4, 대상 `engine/crates/montacut-ir/`, `src/lib/ir/types.ts`, `fixtures/synthetic/`.
