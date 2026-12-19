# 몬타컷 아카이브 매니페스트 무결성 검사기 (프로토타입)

의존성 없는 Node ESM 순수 모듈. 몬타컷 프로젝트를 아카이브/백업할 때 남긴 매니페스트와 실제 파일 스냅샷을 대조해
복원 전 **누락·손상·고아 파일·깨진 참조**를 기계적으로 판정한다.

- 실행 환경: Node 20+ (개발/검증은 v26.8.1), 외부 패키지 0개
- 실제 미디어 파일에는 접근하지 않으며, 입력은 합성 JSON 샘플/스냅샷 배열뿐이다.

## 파일 구성

```
package.json
scripts/archive/schema.mjs    입력 스키마 검증, 경로 검증, 한국어 오류 메시지
scripts/archive/inspect.mjs   검사 규칙, 판정, 누락·손상·고아 목록, 종류별 요약
scripts/archive/report.mjs    마크다운 리포트(toMarkdown), JSON 결과(toJson)
scripts/archive/index.mjs     공개 API 재수출
samples/normal.json           정상 샘플
samples/missing-corrupt.json  누락·손상 샘플
samples/orphan-broken.json    고아·참조 깨짐 샘플
test/*.test.mjs               node --test 단위 테스트
```

## 입력 스키마

```jsonc
{
  "manifest": [
    {
      "path": "media/raw/clip-001.mp4",   // 상대 경로(필수, '/' 구분, 절대 경로·..·역슬래시 금지)
      "kind": "media",                     // project | media | proxy | render | cache
      "size": 48000,                       // 0 이상 정수(바이트)
      "sha256": "64자리 16진수",           // 대소문자 허용, 비교 시 소문자 정규화
      "refs": ["projects/main.montacut.json"], // 참조 경로 배열(상대 경로)
      "required": true                     // 필수 여부(불리언)
    }
  ],
  "snapshots": [
    { "path": "media/raw/clip-001.mp4", "size": 48000, "sha256": "..." }
  ],
  "config": {
    "allowMissingCache": true,             // 기본 true
    "sizeTolerance": 0,                    // 기본 0 (바이트)
    "strictSize": false,                   // 기본 false: 크기 불일치 경고, true면 차단
    "ignoreOrphanPrefixes": ["cache/"]     // 기본 ["cache/"]: 고아 판정에서 제외할 접두사
  }
}
```

- `config`는 생략 가능하며 기본값으로 병합된다.
- 경로 규칙: 비어 있지 않은 문자열, POSIX `/` 구분자, 선행/후행/연속 `/` 금지, `.`/`..` 구간 금지,
  절대 경로(`/...`, `C:/...`) 금지, 제어 문자·역슬래시 금지.
- 스키마 오류는 `{ code, message, path?, index?, field? }` 형태이며 메시지는 한국어다.
- 경로의 제어 문자는 C0(`\u0000`~`\u001f`)과 DEL(`\u007f`)을 차단한다.

## 검사 규칙과 등급

| 코드 | 등급 | 조건 |
| --- | --- | --- |
| `MISSING_REQUIRED` | 차단 | `required: true` 항목의 파일이 스냅샷에 없음 (캐시여도 차단) |
| `MISSING_OPTIONAL` | 경고 | 선택 항목 누락. 단 `kind: "cache"`이고 `allowMissingCache: true`이면 이슈 없이 허용(누락 목록에 `allowed: true`로 기록) |
| `CHECKSUM_MISMATCH` | 차단 | 존재하는 파일의 sha256이 매니페스트와 다름 |
| `SIZE_MISMATCH` | 경고(기본) / 차단(`strictSize: true`) | `|실제 크기 - 기대 크기| > sizeTolerance` (허용 오차와 같으면 통과) |
| `ORPHAN_FILE` | 경고 | 스냅샷에 있으나 매니페스트에 없는 파일. `ignoreOrphanPrefixes`에 걸리면 고아에서 제외(`ignoredOrphans`) |
| `BROKEN_REF` | 차단 | 항목의 `refs` 대상 경로가 매니페스트에 없음 |
| `PROXY_NO_MEDIA_REF` | 경고 | `kind: "proxy"`인데 `refs`에 `kind: "media"` 항목이 하나도 없음 |
| `RENDER_NO_PROJECT_REF` | 경고 | `kind: "render"`인데 `refs`에 `kind: "project"` 항목이 하나도 없음 |
| `DUPLICATE_PATH` | 차단 | 매니페스트에 같은 경로가 두 번 이상 등장 |
| `DUPLICATE_SNAPSHOT_PATH` | 차단 | 스냅샷에 같은 경로가 두 번 이상 등장 |
| `ABSOLUTE_PATH` | 차단 | 절대 경로 |
| `PARENT_ESCAPE` | 차단 | `..` 구간으로 상위 디렉토리 탈출 |
| `INVALID_PATH` / `INVALID_KIND` / `INVALID_SIZE` / `INVALID_SHA256` / `INVALID_REFS` / `INVALID_REQUIRED` / `INVALID_CONFIG` / `INVALID_MANIFEST` / `INVALID_SNAPSHOTS` / `INVALID_INPUT` 등 | 차단 | 스키마 검증 실패. 스키마 오류가 하나라도 있으면 검사는 즉시 차단 판정을 내고 `schemaErrors`에 남긴다 |

### 판정

- `restorable`: 차단 이슈가 0건이면 `true`
- `status`:
  - `blocked`: 차단 이슈 ≥ 1
  - `restorable_with_warnings`: 차단 0, 경고 ≥ 1
  - `restorable`: 이슈 0
- 결과 객체에는 `issues`, `missing`, `corrupted`(체크섬/크기 사유를 경로별로 병합), `orphans`, `ignoredOrphans`,
  `summaryByKind`(종류별 매니페스트 수·존재·누락·허용 누락·손상·기대/실제 바이트), `schemaErrors`, `config`가 포함된다.

## 사용 예

```js
import { readFileSync } from 'node:fs';
import { inspect, toMarkdown, toJson } from './scripts/archive/index.mjs';

const input = JSON.parse(readFileSync('samples/missing-corrupt.json', 'utf8'));
const result = inspect(input);

console.log(result.status, result.restorable); // blocked false
console.log(toMarkdown(result));               // 마크다운 리포트
console.log(toJson(result));                   // JSON 결과 문자열
```

테스트:

```bash
node --test
```

## 샘플 3건

| 파일 | 기대 결과 |
| --- | --- |
| `samples/normal.json` | `restorable`, 이슈 0건 |
| `samples/missing-corrupt.json` | `blocked` — 필수 미디어 누락(차단), 프록시 체크섬 불일치(차단), 렌더 크기 불일치(경고), 캐시 누락 허용 |
| `samples/orphan-broken.json` | `blocked` — 깨진 참조(차단), 프록시 원본 참조 없음(경고), 렌더 프로젝트 참조 없음(경고), 고아 파일(경고), `cache/` 고아 제외 |

## 한계

- **스냅샷은 외부에서 주어진 것으로 신뢰한다.** 이 모듈은 파일 시스템을 읽지 않으므로 실제 파일의 크기·sha256을
  수집하는 단계(스냅샷 생성기)는 별도로 필요하다. 스냅샷 자체가 거짓이면 검사 결과도 거짓이 된다.
- **경로 정규화·대소문자 처리를 하지 않는다.** `a/../b`, `./a`, 유니코드 NFC/NFD 차이, 대소문자만 다른 경로는
  서로 다른 경로로 취급하며, `..`/`.`/중복 슬래시는 애초에 스키마 오류로 차단한다.
- **심볼릭 링크·권한·타임스탬프·압축/암호화 상태는 검사하지 않는다.** 매니페스트에 담긴 경로·크기·sha256·참조만 본다.
- **의존 참조는 매니페스트 존재 여부만 본다.** 참조 대상이 손상·누락이어도 `BROKEN_REF`는 아니며, 해당 대상의
  누락/손상 이슈로 별도 보고된다. 참조 종류 적합성은 프록시→미디어, 렌더→프로젝트 두 규칙만 경고로 본다.
- **고아 캐시 제외는 경로 접두사 기반 추정이다.** 매니페스트에 없는 파일은 종류 정보가 없으므로 `ignoreOrphanPrefixes`
  (기본 `cache/`)로만 제외한다. 다른 캐시 디렉토리를 쓰면 설정으로 추가해야 한다.
- **크기 불일치와 체크섬 불일치가 동시에 나면 둘 다 보고한다.** `corrupted`에는 한 항목으로 병합되지만 이슈는 2건이다.
- 대용량 아카이브의 성능(수십만 파일)은 고려하지 않은 프로토타입이며, 전체를 메모리에 올린다.
- 실제 몬타컷 프로젝트의 매니페스트 형식과의 호환은 아직 검증되지 않았다(합성 샘플만 사용).

## 실프로젝트 대조 절차 (제안)

1. **스냅샷 생성(읽기 전용)**: 아카이브 대상 루트에서 파일 목록을 수집해 `{path, size, sha256}` 배열을 만든다.
   - 경로는 루트 기준 상대 경로로, `/` 구분자로 기록한다. 심볼릭 링크/제외 규칙은 수집 단계에서 결정한다.
   - `sha256sum` 등으로 체크섬을 계산한다(대용량은 스트리밍).
2. **매니페스트 추출**: 프로젝트 파일·미디어·프록시·렌더·캐시를 분류해 항목 배열을 만든다.
   - 각 항목에 `kind`, `size`, `sha256`, `refs`(프록시→원본 미디어, 렌더→프로젝트 등), `required`를 채운다.
   - 캐시 디렉토리가 `cache/`가 아니면 `config.ignoreOrphanPrefixes`에 실제 접두사를 넣는다.
3. **드라이런 검사**: `inspect({manifest, snapshots, config})`를 실행하고 `toMarkdown`/`toJson` 결과를 보관한다.
   - 먼저 `schemaErrors`가 0인지 확인한다(스키마 오류가 있으면 규칙 검사는 수행되지 않는다).
   - `blocked`이면 `issues`의 차단 항목부터, 이어서 경고 항목을 검토한다.
4. **튜닝**: 실제 운영에서 허용할 크기 변동이 있으면 `sizeTolerance`를, 크기까지 엄격히 보려면 `strictSize`를 조정한다.
   캐시 누락 정책은 `allowMissingCache`로 정한다.
5. **복원 리허설**: 차단 0건이 된 아카이브를 임시 디렉토리에 복원한 뒤 스냅샷을 다시 생성해 재검사를 통과하는지 확인한다.
6. **결과 반영**: 이 프로토타입의 규칙·등급·리포트는 제안이며, 실제 프로젝트 형식에 맞춰 검수 후 반영한다.
