# 몬타컷 자막 품질 검사기 프로토타입

자막 큐의 시간 정합(싱크)과 사용자 교정 사전 기반 오탈자 후보를 기계적으로 검사하는
의존성 없는 Node ESM 순수 모듈입니다. 결과는 **검수용 제안**이며 자동으로 자막을 수정하지 않습니다.

## 빠른 시작

```bash
node --test                              # 단위 테스트
node src/cli.js samples/normal.json      # 마크다운 리포트
node src/cli.js samples/sync-problems.json --json   # JSON 결과
```

라이브러리로 사용:

```js
import {
  validateInput,
  analyzeSubtitle,
  formatMarkdownReport,
  serializeResult,
} from './src/index.js';

const validation = validateInput(input);
const result = analyzeSubtitle(input); // 스키마 오류 시 SubtitleValidationError
const markdown = formatMarkdownReport(result);
const jsonText = serializeResult(result);
```

## 입력 스키마

```json
{
  "cues": [
    {
      "id": "cue-001",
      "startMs": 0,
      "endMs": 2200,
      "text": "안녕하세요, 몬타컷 자막입니다.",
      "speaker": "진행자"
    }
  ],
  "settings": {
    "minDurationMs": 800,
    "maxCps": 17,
    "minGapMs": 100,
    "corrections": { "몬타켓": "몬타컷" },
    "bannedPhrases": ["음...", "어..."],
    "requireSpeaker": true
  }
}
```

- `cues`: 배열. 각 큐는 `id`(비어 있지 않은 고유 문자열), `startMs`/`endMs`(0 이상의 유한한 숫자, 밀리초),
  `text`(문자열, 빈 문자열 허용 — QC 규칙에서 차단), `speaker`(선택, 문자열)를 가집니다.
- `settings`: 선택. 누락된 항목은 기본값으로 채워집니다.
  - `minDurationMs`: 기본 `800`
  - `maxCps`: 기본 `17` (0보다 큰 수)
  - `minGapMs`: 기본 `100`
  - `corrections`: 기본 `{}` (틀린 표현 → 올바른 표현, 문자열 키/값)
  - `bannedPhrases`: 기본 `[]` (비어 있지 않은 문자열 배열)
  - `requireSpeaker`: 기본 `false` (불리언)
- 스키마 오류는 `validateInput()`이 한국어 메시지 배열로 반환하고, `analyzeSubtitle()`은
  `SubtitleValidationError`(한국어 `errors` 배열 포함)를 던집니다.

## 검사 규칙

| 코드 | 등급 | 조건 | 메시지(요지) |
| --- | --- | --- | --- |
| `START_NOT_BEFORE_END` | 차단 | `startMs >= endMs` | 시작 시각이 끝 시각보다 빠르지 않음 |
| `OVERLAP` | 차단 | 시작 순으로 정렬했을 때 현재 큐 시작 < 지금까지 가장 늦은 큐 끝 | 이전 큐와 겹침(겹침 ms, 관련 큐 ID 포함) |
| `EMPTY_TEXT` | 차단 | `text`가 비어 있거나 공백만 있음 | 빈 텍스트 |
| `DURATION_TOO_SHORT` | 경고 | `0 < endMs - startMs < minDurationMs` | 표시 시간 부족 |
| `CPS_TOO_HIGH` | 경고 | 공백 제외 문자 수 ÷ 표시 초 > `maxCps` | 읽기 속도 초과 |
| `GAP_TOO_SHORT` | 경고 | 겹치지 않는 이전 큐와의 간격(ms) < `minGapMs` | 간격 부족 |
| `CORRECTION_SUGGESTED` | 경고 | 큐 텍스트에 교정 사전의 틀린 표현이 포함됨 | 교정 제안(틀린/올바른 표현, 횟수, 치환된 전체 텍스트) |
| `BANNED_PHRASE` | 경고 | 큐 텍스트에 금지 표현이 포함됨 | 금지 표현 포함 |
| `REPEATED_TEXT` | 경고 | 입력 순서상 바로 이전 큐와 공백 정규화 텍스트가 동일(빈 텍스트 제외) | 같은 텍스트 연속 반복 |
| `MISSING_SPEAKER` | 경고 | `requireSpeaker=true`이고 `speaker`가 없거나 공백만 있음 | 화자 표기 누락 |

모든 문제에는 `cueId`, `code`, `severity`(`blocking`/`warning`), `message`가 포함됩니다.

## 판정·점수

- 품질 점수 = `max(0, 100 - 15 × 차단 건수 - 5 × 경고 건수)`
- 등급: 90점 이상 `양호`, 70점 이상 `주의`, 그 미만 `불량`
- 결과 JSON 주요 필드: `score`, `grade`, `summary`, `settings`, `cues`(큐별 문제 목록),
  `issues`(전체 문제 평탄화), `corrections`(교정 제안 표 데이터)
- 마크다운 리포트: 요약 표, 큐별 문제 목록, 교정 제안 표, 판정 기준

## 합성 샘플

| 파일 | 의도 | 결과 요약 |
| --- | --- | --- |
| `samples/normal.json` | 정상 4큐 | 문제 0건, 100점(양호) |
| `samples/sync-problems.json` | 싱크 문제 5큐 | 겹침·시작>=끝 차단 2건, 시간 경고 6건, 40점(불량) |
| `samples/typos-repeats.json` | 오탈자·반복 5큐 | 빈 텍스트 차단 1건, 교정·금지어·반복·화자·시간 경고 8건, 45점(불량) |

## 한계

- CPS는 공백을 제외한 유니코드 코드 포인트 수 기준이며, 문장부호·숫자·영문도 1자로 셉니다.
  한국어 음절/단어 기반 읽기 속도 모델이나 화자별 속도 차이는 반영하지 않습니다.
- 교정 사전은 대소문자를 구분하는 **정확한 부분 문자열 일치**입니다.
  형태소 변형(예: 조사 결합)은 별도 사전 항목이 필요합니다.
- 교정 제안은 긴 키부터 순차 치환하므로, 올바른 표현이 다른 틀린 표현을 포함하면
  연쇄 치환이 일어날 수 있습니다. 제안은 검수 후 반영해야 합니다.
- 겹침은 시작 시각 정렬 기준으로 현재 큐에만 보고하며, 입력 순서와 무관하게 탐지합니다.
  간격 검사는 가장 늦게 끝나는 이전 큐를 기준으로 합니다.
- 연속 반복은 입력 순서상 바로 이전 큐와만 비교합니다(공백 정규화만 수행).
- 화자 표기 검사는 존재/공백 여부만 봅니다.
- 실제 몬타컷 프로젝트 파일·API에는 접근하지 않았고, 모든 샘플은 합성 데이터입니다.
- 자막 자동 수정, 파일 입출력 포맷(SRT/VTT) 변환, 맞춤법 형태소 분석은 범위 밖입니다.

## 실데이터 대조 절차 (검수용)

1. 몬타컷에서 대상 프로젝트의 자막 큐를 내보내 아래처럼 본 스키마 JSON으로 변환합니다.
   - 큐 ID → `id`, 시작/끝 타임코드(ms) → `startMs`/`endMs`, 자막 문자열 → `text`, 화자 → `speaker`
   - 타임코드가 초 단위면 ×1000, SRT `HH:MM:SS,mmm`은 밀리초로 환산
2. 프로젝트의 고유명사·자주 틀리는 표현을 `settings.corrections`, 금지 표현을 `bannedPhrases`에 넣고,
   실제 운영 기준에 맞게 `minDurationMs`/`maxCps`/`minGapMs`/`requireSpeaker`를 설정합니다.
3. `node src/cli.js <변환파일.json>`로 마크다운 리포트를, `--json`으로 JSON 결과를 생성합니다.
4. 사람 검수자가 큐별 문제 목록과 교정 제안 표를 원본 영상·대본과 대조해
   - 실제 오류(True Positive), 불필요한 경고(False Positive), 놓친 오류(False Negative)를 기록합니다.
5. 오탐/미탐 사례를 규칙·임계값·사전 조정에 반영하고, 조정 전후 점수와 건수를 비교합니다.
6. 결과는 제안으로만 사용하고 최종 반영은 검수자가 결정합니다.

### 참고: 실데이터 대조 기록 양식

| 큐 ID | 규칙 코드 | 판정(TP/FP/FN) | 검수 메모 |
| --- | --- | --- | --- |
| cue-001 | CORRECTION_SUGGESTED | TP | 고유명사 표기 확인 후 반영 |
