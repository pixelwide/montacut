# MontaCut 내보내기 디스크 여유 사전점검 — 통합 가이드

## 산출물

- `monta-export-disk-space-preflight-ui-prep.mjs` — DOM/플랫폼 의존 없는 순수 결정 모듈 (167줄)
- `monta-export-disk-space-preflight-ui-prep.test.mjs` — `node --test` 10개 테스트 전원 통과 (138줄)

실행:

```bash
node --test
```

## 공개 API

| 함수 | 용도 |
| --- | --- |
| `assessExportDiskSpace(input)` | 핵심 판정. 예상 크기·임시 공간·여유 비교 후 `proceed` / `warn` / `block` 반환 |
| `normalizeInput(raw)` | 입력 검증·기본값 적용. 잘못된 값은 `PreflightInputError`(`code: 'INVALID_INPUT'`, `field`) |
| `estimateOutputBytes(input)` | 비트레이트(kbps)·길이(초) 기반 MP4 예상 바이트 |
| `serializeAssessment(result)` / `deserializeAssessment(text)` | JSON 직렬화 왕복. 봉투(`moduleId`, `schemaVersion`) 및 재계산 일치 검증 |
| `getOperationRecipe()` | AI API·레시피 엔진용 순수 연산 설명(입력 스키마·출력·예시) |
| `runOperation(input)` | 레시피 실행 진입점. `assessExportDiskSpace`와 동일 결과 |

### 입력

```json
{
  "bitrateKbps": 8000,
  "audioBitrateKbps": 192,
  "durationSec": 60,
  "freeBytes": 1000000000,
  "safetyMarginRatio": 0.1,
  "includeTempSpace": true
}
```

- `bitrateKbps`: 1 ~ 1,000,000 (필수)
- `durationSec`: 0.001 ~ 86,400 (필수)
- `freeBytes`: 0 이상 (필수)
- `audioBitrateKbps`: 0 이상, 기본 0
- `safetyMarginRatio`: 0 ~ 1, 기본 0.1
- `includeTempSpace`: boolean, 기본 `true` (임시 파일 공간을 출력 크기와 동일하게 계상)

### 판정 규칙

```
outputBytes   = ceil((videoKbps + audioKbps) * 1000 * durationSec / 8)
tempBytes     = includeTempSpace ? outputBytes : 0
writeBytes    = outputBytes + tempBytes
requiredBytes = ceil(writeBytes * (1 + safetyMarginRatio))
shortfallBytes = max(0, requiredBytes - freeBytes)

freeBytes >= requiredBytes            -> proceed
writeBytes <= freeBytes < requiredBytes -> warn  (실제 쓰기 가능, 안전 여유 부족)
freeBytes < writeBytes                -> block (실제 쓰기 불가)
```

부족 시 `recommendations`에 `lower_quality`(여유에 맞는 권고 비디오 비트레이트)와 `change_location`(필요 여유 바이트)이 포함된다. `proceed`면 빈 배열이다.

## UI 연동

- 내보내기 버튼 활성/경고 배너/차단 다이얼로그는 `status`로 분기하고, `estimate.requiredBytes`·`disk.shortfallBytes`·`recommendations`를 그대로 표시한다.
- 대상 경로의 여유 공간 조회는 호스트(맥) 계층에서 수행해 `freeBytes`로 주입한다. 모듈은 파일시스템·경로를 직접 다루지 않는다.
- `warn`에서는 진행 확인, `block`에서는 진행 비활성 + 권고(품질 낮추기/위치 변경) 노출을 권장한다.

## AI API / 레시피 연동

- `getOperationRecipe()`가 반환하는 객체를 그대로 JSON 직렬화해 연산 카탈로그에 등록한다.
- 호출자는 `runOperation(input)` 또는 `assessExportDiskSpace(input)`만 실행하면 되며, 네트워크·인증·결제 없이 결정적이다.
- 결과 저장/재전송이 필요하면 `serializeAssessment` → `deserializeAssessment`를 사용한다. 변조·스키마 불일치는 거부된다.

## 플랫폼 경계 (맥 기준)

- 모듈에는 `process`·`fs`·`path`·DOM·타이머 등 플랫폼 의존 코드가 전혀 없다. 바이트 계산만 수행하는 순수 경계다.
- 경로 해석, 실제 디스크 여유 조회, 인코더 옵션, 단축키는 호스트 어댑터 뒤에 두고 이 모듈에는 값만 전달한다.
- 현재 맥(macOS) 개발 기준으로만 검증한다. Windows/Linux 빌드·테스트는 이번 범위에 포함하지 않는다.
- 향후 플랫폼별 차이가 생기면 이 모듈이 아니라 호스트 어댑터 한 곳에 모은다.
