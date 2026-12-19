# INTEGRATION — 몬타컷 내보내기 프리셋 모듈 통합 준비

원본 `~/cb-work/cb-montaexport/` 는 읽기만 했고 수정하지 않았습니다.
이 폴더(`~/cb-work/monta-prep-exportpreset/`)에 본체 `scripts/export/preset-*` 통합용 준비본을 만들었습니다.

## 파일 목록

### 본체에 복사할 구현 모듈 (`scripts/export/`)

- `scripts/export/preset-matrix.mjs` — 컨테이너/코덱/픽셀/색공간/샘플레이트 호환 매트릭스와 추정 상수
- `scripts/export/preset-util.mjs` — 숫자 검증·반올림·포맷 유틸
- `scripts/export/preset-geometry.mjs` — 짝수 정렬, 상한 맞춤, 다운스케일/업스케일/fps 계산
- `scripts/export/preset-estimate.mjs` — 비트레이트 선택, 용량·인코딩 시간 추정, 플랫폼 상한 제안
- `scripts/export/preset-inspect.mjs` — 입력 검증, 프리셋별 오류/경고 판정, 검사 계획 생성
- `scripts/export/preset-report.mjs` — 프리셋 비교표 포함 마크다운 요약 렌더링
- `scripts/export/preset-cli.mjs` — 샘플 JSON → 계획 JSON/마크다운 요약 파일 생성 CLI
- `scripts/export/preset-index.mjs` — 공개 API 재수출(통합 진입점)

### 검증·참고 자료 (이 폴더 기준)

- `test/preset-matrix.test.mjs` — 매트릭스·상수·색공간 정규화 테스트 9개 (원본 유지, import 경로만 조정)
- `test/preset-geometry.test.mjs` — 짝수 정렬·상한 맞춤·업/다운스케일·fps 테스트 10개 (원본 유지, import 경로만 조정)
- `test/preset-estimate.test.mjs` — 비트레이트 선택·용량/시간 추정·정책 경계 테스트 17개 (원본 유지, import 경로만 조정)
- `test/preset-inspect.test.mjs` — 오류/경고 판정·입력 검증·요약·결정성 테스트 29개 (원본 유지, import 경로만 조정)
- `test/preset-report.test.mjs` — 마크다운 비교표/상세/가정·JSON 직렬화 테스트 5개 (원본 유지, import 경로만 조정)
- `test/preset-samples.test.mjs` — 합성 샘플 3건 기대 판정·CLI 파일 생성 테스트 6개 (원본 유지, import 경로만 조정)
- `test/preset-edge.test.mjs` — 경계·오류 테스트 29개 (보강)
- `samples/01-shorts-normal.json` — 합성 샘플 1 (쇼츠 정상)
- `samples/02-incompatible-overflow.json` — 합성 샘플 2 (코덱 비호환+상한 초과)
- `samples/03-hdr-master.json` — 합성 샘플 3 (HDR 마스터)
- `package.json` — ESM 설정, `exports`, `test` 스크립트, `engines.node >= 20`
- `INTEGRATION.md` — 이 문서

## 테스트 결과

- 실행 명령: `node --test` (또는 `npm test`)
- 결과: **105 tests / 105 pass / 0 fail** (Node v26.8.1, 외부 의존성 없음)
  - 원본 76건 유지 + 경계·오류 29건 보강
- CLI 스모크 확인:
  - `node scripts/export/preset-cli.mjs samples/01-shorts-normal.json <출력폴더>` → 계획 JSON·마크다운 요약 생성, 종료 코드 0
  - 인자 없이 실행 → 사용법을 stderr에 출력하고 종료 코드 1
- 판정 동일성:
  - 원본과 준비본의 판정 로직·임계값·오류/경고 코드·상수·메시지·출력 구조는 아래 버그 수정 외에는 동일합니다.
  - 합성 샘플 3건의 기대 판정과 원본 76개 테스트가 그대로 통과합니다.

## 통합 시 복사 위치

- 구현 모듈 8개(`scripts/export/preset-*.mjs`) → 본체 `scripts/export/` 로 복사
- 테스트를 함께 넣을 경우 `test/preset-*.test.mjs` → 본체 테스트 디렉터리(예: `test/`)로 복사
  - 테스트는 `import.meta.url` 기준 상대 경로로 `../scripts/export/preset-*.mjs` 와 `../samples/` 를 참조합니다.
  - 테스트와 `scripts/export/`, `samples/` 의 상대 위치를 유지해야 합니다.
- 샘플을 함께 넣을 경우 `samples/*.json` → 본체 샘플 디렉터리(예: `samples/`)로 복사
- 본체 `package.json` 은 덮어쓰지 말고 `"type": "module"` 과 아래 `exports` 경로만 참고:
  - `"exports": "./scripts/export/preset-index.mjs"`
  - 테스트는 기존과 같이 `node --test`

### 기존 `scripts/export/` 준비본과 파일명 겹침 점검

`monta-prep-outname`(커밋 d1db78e 등 본체 통합분), `monta-prep-exportrecovery`, `monta-prep-batchexport` 의
`scripts/export/` 파일명과 비교했습니다. 모든 구현 모듈에 `preset-` 접두사를 붙여 겹침이 없습니다.

| 이 준비본 (`scripts/export/`) | 다른 준비본 파일명 | 겹침 |
| --- | --- | --- |
| `preset-matrix.mjs`, `preset-util.mjs`, `preset-geometry.mjs`, `preset-estimate.mjs`, `preset-inspect.mjs`, `preset-report.mjs`, `preset-cli.mjs`, `preset-index.mjs` | `analyzer.mjs`, `cli.mjs`, `constants.mjs`, `filename.mjs`, `index.mjs`, `recovery-*.mjs`, `graph-validator*.mjs` | 없음 |

기계 점검(`comm -12`) 결과 겹치는 파일명 0건입니다.

## 주의점

- 의존성 없는 Node ESM(>=20)입니다. 본체도 `"type": "module"` 이어야 합니다.
- 공개 API 이름과 반환 구조·판정 코드·임계값은 원본과 동일하게 유지했습니다
  (`preset-index.mjs` 에서 `inspectTimeline`, `inspectPreset`, `renderMarkdown`, `resolveGeometry`,
  `fitWithinCaps`, `resolveVideoBitrate`, `resolveAudioBitrate`, `estimateSize`, `estimateEncodingTime`,
  `normalizePolicy`, `validateTimeline`, `validatePreset`, `SCHEMA_VERSION` 등 재수출).
- CLI 사용법 경로는 `node scripts/export/preset-cli.mjs <sample.json> [outDir]` 로 바뀌었습니다.
  출력 파일명은 `<base>.plan.json`, `<base>.summary.md` 이며 `outDir` 가 없으면 재귀 생성합니다.
- `renderMarkdown` 은 `inspectTimeline` 결과와 같은 `timeline`/`policy`/`summary`/`presets` 구조를 필요로 합니다.
- 테스트는 `os.tmpdir()` 아래에 임시 디렉터리를 만들어 사용하며 삭제하지 않습니다. 외부 네트워크·인증·결제·개인정보는 사용하지 않습니다.
- 원본의 한계는 그대로 유지됩니다: 실제 미디어 파일·인코더·플랫폼 API를 호출하지 않는 메타데이터 기반 제안이며,
  오버헤드·속도 계수·호환 매트릭스·플랫폼 상한은 예시 가정입니다.
- `maxWidth`/`maxHeight` 최소값은 검증상 1까지 허용되지만 짝수 정렬 최소 출력은 2x2이므로, 상한이 1이면 제안 치수가 상한을 넘을 수 있습니다(원본 동작 유지).
- `preset.platform` 이 `null` 이면 빈 플랫폼(`maxSizeBytes: null`, `maxDurationSec: null`)으로 취급합니다(원본 동작 유지).
- `preset.platform`/`preset.bitrate` 등 선택 객체의 알 수 없는 추가 필드는 무시됩니다(원본 동작 유지).

## 원본과 달라진 점

1. **경로·확장자·파일명·import 정리**
   - `src/matrix.js` → `scripts/export/preset-matrix.mjs`
   - `src/util.js` → `scripts/export/preset-util.mjs`
   - `src/geometry.js` → `scripts/export/preset-geometry.mjs`
   - `src/estimate.js` → `scripts/export/preset-estimate.mjs`
   - `src/inspect.js` → `scripts/export/preset-inspect.mjs`
   - `src/report.js` → `scripts/export/preset-report.mjs`
   - `src/cli.js` → `scripts/export/preset-cli.mjs`
   - `src/index.js` → `scripts/export/preset-index.mjs`
   - 파일명 충돌 방지를 위해 모든 모듈과 테스트 파일에 `preset-` 접두사를 붙였습니다.
   - 모든 상대 import 를 `./preset-*.mjs` / `../scripts/export/preset-*.mjs` 로 변경했습니다.
   - `package.json` 을 통합 준비본용으로 새로 작성했습니다(`exports`, `test`, `engines.node >= 20`).
   - CLI 주석·사용법 경로를 `scripts/export/preset-cli.mjs` 로 변경했습니다.
2. **버그 수정**
   - **희소 `presets` 배열 집계 불일치**: `inspectTimeline` 이 `presets.map` 을 사용해 빈 슬롯을 건너뛰었습니다.
     그 결과 `summary.total` 과 실제 결과 수가 어긋나고 `presets` 배열에 `null`(JSON) 이 섞이며 `allReady` 가 부정확했습니다.
     `Array.from(presets, ...)` 로 모든 슬롯을 검증 대상에 포함해 빈 슬롯을 `presets[i]` 입력 오류로 처리합니다.
   - **`resolveVideoBitrate` 의 `null`/비객체 policy 원시 예외**: `null` policy 에서 `Cannot read properties of null` 이 나던 문제를
     명확한 한국어 `TypeError('policy는 객체여야 합니다.')` 로 수정했습니다(정책 생략 시 기본값은 그대로 허용).
   - **`suggestForSizeLimit` 의 알 수 없는 컨테이너**: 오버헤드 비율이 `undefined` 가 되어 `NaN` 을 반환하던 문제를
     `estimateSize` 와 같은 한국어 `TypeError` 로 수정했습니다.
   - **`renderMarkdown` 의 제목 이스케이프 누락**: 프리셋 이름에 `|`/줄바꿈이 있으면 상세 제목 마크다운이 깨지던 문제를
     비교표와 동일한 `escapeCell` 로 수정했습니다. 또한 `policy`/`summary` 가 빠진 불완전한 계획도 명확한 `TypeError` 로 거부합니다.
3. **테스트 보강 (29건 추가, 총 105건)**
   - `test/preset-edge.test.mjs`: 희소 `presets` 배열, 공백만 다른 중복 이름, `resolveVideoBitrate` 비객체 policy와 경계값,
     `suggestForSizeLimit` 컨테이너 오류·총 비트레이트 0, 정책 경계/오류, 타임라인·프리셋 선택 필드 기본값,
     오디오 채널 8/9·샘플레이트 경계(PCM 96kHz 6ch 포함), `fitWithinCaps` 한 축 null/0, 상한·fps·목표 정확 경계,
     단일 축 목표 비율 계산과 홀수 목표 짝수 정렬, HDR/색공간 조합, 플랫폼 용량·길이 정확 경계,
     `allowUpscale` 기본값, `estimateSize` 오류, 마크다운 이름 이스케이프·불완전 계획,
     CLI 파일 없음/잘못된 JSON/중첩 출력 폴더/인자 없음 종료 코드, `preset-index` 재수출 확인.
