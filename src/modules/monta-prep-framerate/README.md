# montacut 프레임레이트 변환·풀다운 패턴 정합 검사기 (프로토타입)

순수 함수 기반 프로토타입. 의존성 없음(Node.js ESM, Node 18+ / `node --test`). 합성 입력만 사용합니다.

## 파일
- `scripts/framerate/framerate-check.mjs` — 파서 + 변환 매핑 생성 + 케이던스/저더/중복·누락 판정
- `scripts/framerate/index.mjs` — 공개 API 재수출
- `test/framerate-check.test.mjs` — `node:test` 테스트 43개
- `package.json` — `npm test` → `node --test`
- `INTEGRATION.md` — 본체 통합 준비 문서

## 사용법

```js
import { analyzeConversion } from './scripts/framerate/framerate-check.mjs';

const result = analyzeConversion({
  sourceFps: 23.976,          // number | "23.976" | "24000/1001" | "29.97" ...
  timelineFps: 29.97,
  conversion: 'pulldown',     // 'nearest' | 'blend' | 'optical-flow' | 'pulldown'
  pattern: '1:1:1:2',         // pulldown 필수, 그 외 선택(패턴 정합 검사용)
  phase: 0,                   // 선택: 패턴 시작 오프셋(정수)
  durationSeconds: 1,         // 선택: 기본 1초
  // sourceFrameCount / outputFrameCount 로 직접 지정 가능
});

console.log(result.status, result.reasonCodes, result.stats.judder);
```

실행:

```bash
cd ~/cb-work/monta-prep-framerate
node --test          # 또는 npm test
```

## 패턴 표기

패턴은 **소스 프레임 1개당 출력 프레임 반복 횟수**의 주기 배열입니다.

| 표기 | 배열 | 의미 |
|---|---|---|
| `1:1:1:2` | `[1,1,1,2]` | 4 소스 → 5 출력 (고전 24→30 / 23.976→29.97 프레임 풀다운) |
| `2:3` | `[2,3]` | 2 소스 → 5 출력 (24→60 필드 케이던스) |
| `3:2` | `[3,2]` | 위상 반전 |
| `2:2:2:4` | `[2,2,2,4]` | 4 소스 → 10 출력 |
| `1:2` / `2:2` | `[1,2]` / `[2,2]` | 1.5x / 2x |

커스텀 문자열(`"1:1:2"`), 배열(`[1,1,1,2]`), `phase`(정수) 지원. 회전(위상)이 다른 패턴은 `CADENCE_PHASE_SHIFT` 경고로 구분합니다.

## 판정 모델

- fps는 유리수로 정규화(23.976/23.98→24000/1001, 29.97→30000/1001, 59.94→60000/1001 등). 프레임 위치 계산은 정수 유리수 연산.
- `nearest`: 출력 타임스탬프에 가장 가까운 소스 프레임(0.5는 올림). 중복(`duplicate`)·누락(`skipped`)·스텝(hold/advance/jump) 분석.
- `blend`: floor/ceil 소스 프레임을 frac 가중치로 블렌드. 0.35~0.65 구간을 고스팅 위험으로 판정.
- `optical-flow`: floor/ceil 보간. 0.4~0.6 구간을 보간 아티팩트 위험으로 판정.
- `pulldown`: 패턴을 소스 프레임별 반복 횟수로 적용. fps 비율 대비 패턴 비율(±1% 오류, 미세 차이는 드리프트 경고), 출력 프레임 수 정합(±1 초과 오류, ±1 꼬리 잘림 경고) 검사.
- 저더: 홀드(중복) 또는 점프(프레임 건너뜀) 간격이 최빈 간격과 달라지는 구간을 세그먼트로 산출. 3장 이상 동일 프레임(연속 홀드 2회 이상)은 고위험.
- 결과: `status`(`ok`/`warning`/`error`), `ok`, `issues[{severity, code, message, details}]`, `reasonCodes[]`, `mapping[]`, `stats`.

### 사유 코드

| 코드 | 심각도 | 의미 |
|---|---|---|
| `INVALID_INPUT` / `INVALID_FPS` / `INVALID_CONVERSION` / `INVALID_DURATION` / `INVALID_PHASE` / `INVALID_PATTERN` / `INVALID_FRAME_COUNT` | error | 입력 검증 실패 |
| `PULLDOWN_PATTERN_REQUIRED` | error | pulldown인데 패턴 없음 |
| `PULLDOWN_RATIO_MISMATCH` | error | 패턴 비율과 fps 비율 1% 초과 차이 |
| `PULLDOWN_RATIO_DRIFT` | warning | 1% 이내 미세 비율 차이 |
| `PULLDOWN_FRAME_COUNT_MISMATCH` | error | 생성 출력 프레임 수가 기대치와 2 이상 차이 |
| `PULLDOWN_TAIL_TRUNCATION` | warning | 출력 프레임 수 1 차이(꼬리 잘림) |
| `CADENCE_MISMATCH` | error | 반복 케이던스가 패턴(회전 포함)과 불일치 |
| `CADENCE_PHASE_SHIFT` | warning | 패턴과 일치하지만 위상 오프셋 다름 |
| `DUPLICATE_FRAMES` | info/warning | 중복 출력 프레임 존재(규칙적이면 info, 불규칙/장런이면 warning) |
| `LONG_DUPLICATE_RUN` | warning | 동일 프레임 3장 이상 연속 |
| `FRAME_SKIPPED` | info/warning | 사용되지 않은 소스 프레임 존재 |
| `JUDDER_RISK` | warning | 케이던스 불규칙/장중복으로 저더 위험 medium/high |
| `GHOSTING_RISK` | warning | 블렌드 50/50 근접 프레임 존재 |
| `INTERPOLATION_ARTIFACT_RISK` | warning | 광학흐름 보간 중간 가중치 프레임 존재 |

## 한계
- 합성/수학적 모델이며 실제 영상 픽셀, 필드 인터레이스, 모션 추정 품질은 보지 않습니다.
- `pulldown`은 프레임 단위 반복 모델이며 필드 분리/재조합(interlaced field cadence)은 표현하지 않습니다.
- `nearest`의 0.5 타이브레이크는 올림(half-up) 고정입니다.
- 저더 위험은 케이던스 간격 기반 휴리스틱(점수/세그먼트)이며 시청 지각 실험으로 보정되지 않았습니다.
- 긴 타임라인은 `mapping[]`을 그대로 반환하므로 메모리가 프레임 수에 비례합니다(기본 1초, 세그먼트 최대 20개로 절단).
- 0.5~1000fps 범위 밖, 음수/비정수 프레임 수 등은 오류로 처리합니다.
