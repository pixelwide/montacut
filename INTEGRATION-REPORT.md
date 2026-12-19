# 몬타컷 완료 모듈 브랜치 통합 배치 CC 보고서

- 작업 위치: `~/cb-work/monta-integrate-batch-cc` (맥2 독립, 본체 main 수정·병합·push 금지)
- 기준 배치: CB (`cb/integrate-20261219-cb`, HEAD `c23878d9e8057259222e565f20225db04ada85bf`, CB 독립 검수 통과·수정 필요 0, CB 검수 지적 수정 커밋 없음)
- 통합 브랜치: `cb/integrate-20261219-cc`
- 통합 커밋: `9bac3ccfaf3e07c5f423612a26abecaccd6ba127` (`feat: integrate batch CC proxy toggle quality module`)
- 보고서 커밋: 본 문서가 포함된 후속 docs 커밋
- 본체 main 수정·병합·push 없음 (CB 로컬 저장소 클론 기반 독립 작업, push 없음)
- 개인 계정명·호스트명·개인 절대 경로 없음(신규·변경 파일 기준).

## 0. 결론

**CB(통과·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈 1개(프록시 토글·화질 선택 UI)를 중복 없이 통합했고, 전체 테스트 전원 통과를 확인했다.**

- 신규 통합 모듈: **1개** — `proxyToggleQuality` (`src/modules/monta-proxy-toggle-quality-ui.mjs`)
- 누적 구조(CC): `src/modules/` **254**개 엔트리, `src/index.mjs` **254**개 네임스페이스 export(중복 0·export 대상 파일 누락 0), `tests/` **255**개 엔트리, `docs/modules/` **254**개 문서.
- 전체 테스트: `node --test` **6399/6399 통과, 실패 0, EXIT:0** (CB 6386 + 신규 모듈 테스트 13).
- `tests/index.test.mjs` 단독: **233/233 통과, 실패 0, EXIT:0**.
- 신규 모듈 단독: **13/13 통과, 실패 0, EXIT:0**.
- `INTEGRATION.md` 최상단에 배치 CC 절을 추가해 신규 1개·본체 연결 지점·제외 사유를 명시했다.
- **GLM 사후 검수 대상**: 이 통합 결과와 보고서는 OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상이다(Z.AI GLM Coding Plan 경로 미사용). GLM 통과 전 main 병합·push 금지.

## 1. 신규 모듈 탐색과 증거

### 1-1. 탐색 시점·범위

- 기준 CB 보고서 커밋 `c23878d` 2026-12-19 20:46, CB 독립 검수 보고서 `monta-review-batch-cb/REVIEW-REPORT.md` 판정 **통과**, 수정 필요 **0건**(비차단 참고 3건)이라 CB 검수 지적 수정 커밋이 없다.
- 탐색 대상: `~/cb-work/` 전체에서 CB 보고서 커밋 이후 실행 시점까지 생성·갱신된 디렉토리·파일과 `logs/` (prompts 제외).
- CB 이후 갱신된 완료 산출물 전수 확인:
  - `monta-proxy-toggle-quality-ui-prep` (20:52~20:53): `src/modules/monta-proxy-toggle-quality-ui.mjs`, `tests/monta-proxy-toggle-quality-ui.test.mjs`, `scripts/proxy-media-ui/proxy-media-ui.mjs`, `INTEGRATION.md`, `package.json`, `tests/node-test.log`.
  - 원본 로그 `~/cb-work/logs/monta-proxy-toggle-quality-ui-prep.log` 말미 **`EXIT:0`**, 원본 테스트 **13/13 통과·실패 0**, `node --test` 재실행도 **13/13 통과·EXIT:0**.
  - 그 외 CB 이후 갱신 산출물은 CB 독립 검수 보고서(`monta-review-batch-cb/REVIEW-REPORT.md`, 모듈 아님), 본 배치 작업 저장소·로그·지시서뿐이다.
  - `monta-media-manager/scripts/proxy-media-ui/proxy-media-ui.mjs`(기존 본체 프록시 모듈)는 신규 모듈이 import하는 의존 스냅샷으로, 원본 작업 파일과 `cmp` 바이트 동일함을 확인했다.
- `failed` 표시됐으나 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위: 없음(신규 후보 자체가 정상 `EXIT:0`). 참고로 기존 제외 판정(픽돌이 타임라인 루프·타임라인 range loop·구돌이 색상 라벨 중복)은 CB까지의 판정을 그대로 유지한다.

### 1-2. 통합·제외·중복 상세

| 단위 | 상태 | 증거 | 처리 |
|---|---|---|---|
| 프록시 토글·화질 선택·생성 상태 UI (`monta-proxy-toggle-quality-ui-prep`) | 완료 | 원본 로그 `EXIT:0`, 원본 테스트 13/13 통과, 모듈·테스트·문서 바이트 동일 | **통합**: `proxyToggleQuality` (`src/modules/monta-proxy-toggle-quality-ui.mjs`) |
| 기존 프록시 모듈 스냅샷 (`scripts/proxy-media-ui/proxy-media-ui.mjs`) | 의존 재사용 | 본체 `monta-media-manager/scripts/proxy-media-ui/proxy-media-ui.mjs`와 `cmp` 일치, 원본 작업 스냅샷과도 일치 | `scripts/proxy-media-ui/`에 그대로 보존(중복 구현 없음) |
| `prepProxySync` | 기통합(AY) | 프록시 오디오 채널·싱크·타임코드·패딩 정합 검사 모듈 | 기능 직접 겹침 없음, 재통합 안 함 |
| `importCodecSupport` | 기통합(BH) | 가져오기 시 프록시 권장 판정 모듈 | 기능 직접 겹침 없음, 재통합 안 함 |
| 구돌이 클립 색상 라벨 (`scripts/clip-color-label/`) | BZ 중복 판정 | 기존 `clipColorLabelBatch`와 겹침 | 재통합 안 함 |
| 타임라인 썸네일·파형 캐시 재생성 (`thumbnailCacheRegen`) | 기통합(BW) | BW 통합 커밋 `47dbd24` | 재통합 안 함 |
| 픽돌이 클립 이름 일괄 변경 (`clipRename`) | 기통합(AW) | AW 보고서·`EXIT:0` | 재통합 안 함 |
| 픽돌이 타임라인 루프 (`pikdori-timeline-loop`) | 중복 제외 | 기존 `timelineLoopPlayback`과 겹침, 전용 통합 보고서 `6d10a5d` | 재통합 안 함 |
| `timeline-range-loop` | 중복 제외 | 기존 `timelineAbLoopRange`와 겹침 | 재통합 안 함 |
| CB 이후 다른 신규 완료 모듈 | 없음 | CB 이후 갱신된 `*.mjs`는 프록시 토글 모듈·테스트·의존 스냅샷뿐 | 추가 통합 없음 |
| 미완료 모듈 | 없음 | CB 이후 미완료로 남은 신규 모듈 후보 없음 | 제외 사유 없음 |
| A~CB 누적 253개 모듈 | 기통합 | CB 기준선 `c23878d`에 포함 | 재통합 안 함 |

### 1-3. 기준선 대조·export 충돌 확인

- 기준선 `c23878d` 대비 통합 커밋 `9bac3cc` 변경: 신규 4파일(`src/modules/monta-proxy-toggle-quality-ui.mjs`, `tests/monta-proxy-toggle-quality-ui.test.mjs`, `scripts/proxy-media-ui/proxy-media-ui.mjs`, `docs/modules/monta-proxy-toggle-quality-ui.md`), 수정 4파일(`src/index.mjs`, `tests/index.test.mjs`, `INTEGRATION.md`, `package.json`).
- export 이름 충돌 없음: `proxyToggleQuality` 신규 1개, `src/index.mjs` `export * as` **254**개·고유 네임스페이스 254개·고유 대상 경로 254개·export 대상 파일 누락 0개, 런타임 export 키 254개 고유.
- 파일명 충돌 없음: `src/modules/monta-proxy-toggle-quality-ui.mjs` 동일 파일명 없음, `docs/modules/monta-proxy-toggle-quality-ui.md` 동일 문서명 없음.
- `tests/index.test.mjs` 네임스페이스 목록에 `proxyToggleQuality` 추가(정렬 유지), 런타임 export 목록과 일치.

### 1-4. 테스트 전원 통과 증거

실행: 작업 위치 루트에서 `node --test` (로그 `/tmp/cc-full-test.log`, 말미 `EXIT:0` 기록)

```
ℹ tests 6399
ℹ suites 0
ℹ pass 6399
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
EXIT:0
```

- `node --test tests/index.test.mjs` → **233/233 통과, 실패 0, EXIT:0** (로그 `/tmp/cc-index-test.log`)
- `node --test tests/monta-proxy-toggle-quality-ui.test.mjs` → **13/13 통과, 실패 0, EXIT:0** (로그 `/tmp/cc-module-test.log`)
- 구조 검증: `src/modules/` 254개, `src/index.mjs` `export * as` 254개, 런타임 export 키 254 고유, export 대상 파일 누락 0, `tests/` 255개 엔트리, `docs/modules/` 254개.
- 원본 바이트 대조: 모듈·테스트·의존 스냅샷·보존 문서 모두 원본과 `cmp` 일치(테스트 import 경로 `../src/modules/monta-proxy-toggle-quality-ui.mjs`가 통합 저장소 구조에서 그대로 동작).

## 2. 누적 구조

| 항목 | 수치 | 확인 |
|---|---|---|
| `src/modules/` 엔트리 | 254 | CB 253 + 신규 1 |
| `src/index.mjs` 네임스페이스 export | 254 | 중복 0, export 대상 파일 누락 0, 런타임 키 254 고유 |
| `tests/` 엔트리 | 255 | CB 254 + 신규 테스트 1 |
| `docs/modules/` 보존 문서 | 254 | CB 253 + 신규 문서 1 |
| `scripts/proxy-media-ui/` | 1 | 기존 프록시 모듈 바이트 동일 의존 스냅샷 |
| 루트 `INTEGRATION.md` | 배치 CC 절 추가 | 신규 1개·본체 연결 지점·제외 사유 명시 |
| `package.json` | `name: monta-integrate-batch-cc` | `type: module`, `npm test` = `node --test` |

## 3. 변경 파일 (통합 커밋 `9bac3cc`)

| 파일 | 변경 내용 |
|---|---|
| `src/modules/monta-proxy-toggle-quality-ui.mjs` | 신규 모듈(프록시 사용 토글·화질 `원본`/`1/2`/`1/4`·생성 상태 UI 상태 모듈, 원본 바이트 동일) |
| `tests/monta-proxy-toggle-quality-ui.test.mjs` | 신규 모듈 테스트 13개(원본 바이트 동일) |
| `scripts/proxy-media-ui/proxy-media-ui.mjs` | 모듈이 import하는 기존 프록시 모듈 바이트 동일 스냅샷 |
| `docs/modules/monta-proxy-toggle-quality-ui.md` | 원본 `INTEGRATION.md` 바이트 동일 보존 |
| `src/index.mjs` | `export * as proxyToggleQuality` 추가 |
| `tests/index.test.mjs` | 네임스페이스 목록에 `proxyToggleQuality` 추가 |
| `INTEGRATION.md` | 최상단에 배치 CC 절 추가(본체 연결 지점·상태 전이·제외 사유) |
| `package.json` | 작업 이름 `monta-integrate-batch-cc`로 갱신 |

- 보고서 커밋에서 `INTEGRATION-REPORT.md`를 작성·갱신한다.
- 기존 253개 모듈 소스·테스트·문서는 변경하지 않았다.

## 4. 플랫폼·디자인 원칙 확인

- 맥 전용 경로·단축키(`proxyCacheDir`, `toggleSourceShortcut`)는 `PLATFORM_BOUNDARY` 한 곳에 모아 `macOnly`로 목록화했고 객체를 동결했다. 다른 OS는 이 객체 교체로 확장 가능하며 Windows·Linux 빌드·테스트는 수행하지 않는다.
- 실제 프록시 파일 생성·삭제 코드 없이 상태 전이·표시 산출만 다루며, 기존 프록시 상태 머신·전이표·배지·프리셋을 `scripts/proxy-media-ui/proxy-media-ui.mjs`에서 import 재사용해 중복 구현하지 않았다.
- 아이콘 중심 심플 UI 원칙에 맞춰 프록시 토글은 아이콘 버튼, 화질은 `원본`/`1/2`/`1/4` 세그먼트, 생성 상태는 짧은 배지·진행률 표시로 연결하도록 `INTEGRATION.md`에 명시했다.

## 5. GLM 사후 검수 대상

- **GLM 사후 검수 대상 (배치 CC 변경분)**:
  - `src/modules/monta-proxy-toggle-quality-ui.mjs`
  - `tests/monta-proxy-toggle-quality-ui.test.mjs`
  - `scripts/proxy-media-ui/proxy-media-ui.mjs`
  - `docs/modules/monta-proxy-toggle-quality-ui.md`
  - `src/index.mjs`, `tests/index.test.mjs`, `INTEGRATION.md`, `package.json`
  - `INTEGRATION-REPORT.md` (통합 모듈·테스트 6399/6399·제외 사유·브랜치·커밋)
  - 브랜치 `cb/integrate-20261219-cc`, 통합 커밋 `9bac3ccfaf3e07c5f423612a26abecaccd6ba127`, 보고서 커밋은 본 문서를 포함한 docs 커밋
- 기존 253개 모듈·테스트·문서는 CB까지의 검수 대상이며 CC 변경분 없음.
- **GLM 사후 검수 경로**: OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 대상. Z.AI GLM Coding Plan 경로는 사용하지 않는다. **GLM 통과 전 main 병합·push 금지.**
