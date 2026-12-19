# INTEGRATION — 몬타컷 텍스트 오버레이 애니메이션 모듈 통합 준비

원본 `~/cb-work/montacut-text-overlay-anim-20261217/` 는 읽기만 했고 수정하지 않았습니다.
이 폴더(`~/cb-work/monta-prep-textoverlay/`)에 본체 통합용 준비본을 만들었습니다.

## 파일 목록

### 본체에 복사할 구현 모듈 (`scripts/text-overlay/`)

- `scripts/text-overlay/rational.mjs` — Python `fractions.Fraction` 대응 정확 유리수 연산(BigInt 분자/분모), `ValueError`, 반올림/내림/올림 헬퍼
- `scripts/text-overlay/overlay-anim.mjs` — 상수·이슈 코드, 데이터 모델(`Issue`, `Report`), 시간 헬퍼(`frameMs`, `toFrames`, `roundFrameIndex`, `snapMs`), 판정 로직(`checkOverlays`)
- `scripts/text-overlay/index.mjs` — 공개 API 재수출 (통합용 진입점)

### 검증·참고 자료 (이 폴더 기준)

- `test/overlay-anim.test.mjs` — `node:test` 테스트 34개 (원본 Python 테스트 20건 전부 대응 + 경계·오류 14건 보강)
- `package.json` — ESM 설정, `npm test` → `node --test`, 의존성 없음
- `INTEGRATION.md` — 이 문서

## 테스트 결과

- 실행 명령: `node --test` (또는 `npm test`)
- 결과: **34 tests / 34 pass / 0 fail** (Node v26.8.1, 의존성 없음)
- 원본 대조:
  - 원본 `python3 -m unittest -v test_overlay_anim` → **20 tests / OK**
  - 원본의 20개 테스트 케이스를 JS 테스트로 1:1 대응시켜 모두 통과 확인
  - 추가 14건: 정확 유리수 파싱, 헬퍼 fps 검증·음수 스냅 경계, 타입/비유한값 검증,
    기본 config 처리, 프레임 허용오차 경계, 클립 양끝 프레임 경계 이탈,
    빈 오버레이·잘못된 클립 단독 오류, z-order 예외 조합, 애니메이션 기본값·음수 duration,
    잘못된 범위에서의 검사 순서, minDisplayMs null/0/설정 기본값, 음수·bigint zIndex,
    이슈 정렬·NTSC fps 직렬화, `index.mjs` 공개 API 재수출

## 통합 시 복사 위치

- 구현 모듈 3개(`scripts/text-overlay/*.mjs`) → 본체 `scripts/text-overlay/` 로 복사
- 테스트를 함께 넣을 경우 `test/overlay-anim.test.mjs` → 본체 테스트 디렉터리(예: `test/`)로 복사
  - 테스트 import 경로가 `../scripts/text-overlay/overlay-anim.mjs`, `../scripts/text-overlay/index.mjs` 이므로
    본체에서도 테스트와 `scripts/text-overlay/` 의 상대 위치를 유지해야 합니다.
- 본체 `package.json` 은 덮어쓰지 말고 `"type": "module"` 여부만 확인
- 테스트는 기존과 같이 `node --test` 로 실행

## 사용 예시 (JS)

```js
import {
  checkOverlays,
  frameMs,
  snapMs,
} from "./scripts/text-overlay/index.mjs";

const clip = { id: "clip-1", startMs: 0, endMs: 2000 };
const overlays = [
  {
    id: "title-1",
    startMs: 0,
    endMs: 1000,
    zIndex: 1,
    entrance: { kind: "fade", durationMs: 300 },
    exit: { kind: "slide", durationMs: 300 },
  },
];
const report = checkOverlays(overlays, clip, {
  fps: 30,
  defaultMinDisplayMs: 500,
  frameToleranceMs: 0.001,
});
console.log(report.ok, report.toDict());
```

## 주의점

- 의존성 없는 Node ESM(>=20)입니다. 본체도 `"type": "module"` 이어야 합니다.
- 모든 판정 규칙·이슈 코드·심각도·임계값(기본 fps 30, 최소 표시 500ms, 프레임 허용오차 0.001ms,
  half-up 최근접 스냅, 반열린 구간 `[start, end)`)은 원본과 동일합니다.
- 입력 데이터는 Python dataclass 대신 일반 객체(plain object)입니다. 필드명은 본체 패턴에 맞춰
  camelCase를 사용합니다(아래 매핑 참고).
- 시간 계산은 전부 `Rational`(BigInt 기반 정확 유리수)입니다. `frameMs`, `toFrames`, `snapMs` 는
  `Rational` 인스턴스를 반환하므로 숫자 비교가 필요하면 `.toNumber()`, 정확 비교는 `.equals()` 또는
  `.toString()` 을 사용하세요. `roundFrameIndex` 는 원본과 같이 정수(Number)를 반환합니다.
- JS `number` 입력은 `String(value)` 의 최단 10진 표현을 정확 유리수로 파싱합니다(Python
  `Fraction(str(float))` 과 동일한 값). `bigint` 정수 입력도 지원합니다.
- 잘못된 입력은 원본 `ValueError` 에 대응하는 `ValueError`(Error 하위 클래스)를 던집니다.
- `Report.ok` 는 error가 하나도 없을 때만 `true`(warning 허용)이며, `errors`/`warnings` 는 getter,
  `codes(severity?)`, `toDict()` 를 제공합니다.
- `toDict()` 의 키는 camelCase(`overlayId`, `relatedId`, `issueCount`, `errorCount`,
  `warningCount`, `frameMs`)입니다. JSON 소비 측에서 원본 snake_case가 필요하면 어댑터에서 변환하세요.
- 원본의 한계는 그대로 유지됩니다: 실제 렌더러 없이 수치만 검사, 애니메이션 내부 보간(이동 거리·이징·
  알파·타이핑 글자 수) 미검사, z-order는 동일 z_index 시간 겹침만 검사(O(n²)), 오디오/다중 트랙/
  가변 프레임레이트 미지원, 텍스트 내용 기반 최소 표시 시간 미반영.
- 합성 데이터만 사용하며 외부 네트워크·인증·결제·개인정보는 사용하지 않습니다.

## 원본과 달라진 점

### 1. 경로·모듈 구성·API 명명

- 단일 `overlay_anim.py` → `scripts/text-overlay/{rational,overlay-anim,index}.mjs`
- Python snake_case 필드/함수 → JS camelCase (본체 패턴):
  - `duration_ms` → `durationMs`
  - `start_ms` → `startMs`, `end_ms` → `endMs`
  - `z_index` → `zIndex`, `min_display_ms` → `minDisplayMs`
  - `default_min_display_ms` → `defaultMinDisplayMs`, `frame_tolerance_ms` → `frameToleranceMs`
  - `overlay_id` → `overlayId`, `related_id` → `relatedId`
  - `frame_ms()` → `frameMs()`, `to_frames()` → `toFrames()`,
    `round_frame_index()` → `roundFrameIndex()`, `snap_ms()` → `snapMs()`,
    `check_overlays()` → `checkOverlays()`
  - `Report.frame_ms` → `Report.frameMs`, `to_dict()` → `toDict()`
- 상수명(`ANIMATION_KINDS`, `ERROR`, `WARNING`, 13개 이슈 코드)은 원본과 동일합니다.
- `Animation`/`Overlay`/`Clip`/`CheckConfig` 는 별도 클래스 없이 일반 객체로 받습니다.
  `Issue`/`Report` 는 원본 메서드(`toDict`, `codes`, `errors`, `warnings`, `ok`)를 유지한 클래스입니다.
- `CheckConfig` 를 생략하거나 `null` 로 주면 기본값을 사용하고, 객체로 줄 때 일부 필드만 생략해도
  해당 필드는 기본값을 사용합니다.

### 2. 버그 수정

- `toFrames`/`roundFrameIndex` 가 `fps <= 0` 에서 검증 없이 0(또는 -0)을 반환하던 문제를 수정해
  `ValueError("fps must be > 0")` 를 던지도록 했습니다(`frameMs` 와 일관).
- `checkOverlays` 에 배열이 아닌 `overlays` 를 넘기면 순회 중 예외가 나던 부분을 명시적
  `ValueError("overlays must be an array")` 로 정리했습니다.
- `zIndex` 에 `bigint` 정수를 허용하고 내부 비교 시 Number/BigInt 혼용(예: `2` 와 `2n`)도
  동일 z_index로 일관되게 비교합니다.

### 3. 구현상 참고

- `_fmt` 메시지의 ms 표시는 `Number#toFixed(3)` 를 사용합니다. 판정 계산은 전부 정확 유리수로
  수행하며, 표시 문자열의 반올림 최후 자리는 Python float 포맷과 미세하게 다를 수 있습니다.
- `Report.toDict()` 키는 camelCase로 직렬화합니다(원본은 snake_case).
- `roundFrameIndex` 는 원본 int 와 같이 정수를 반환하므로 프레임 인덱스가 `2^53` 을 넘는 극단값에서는
  Number 정밀도 한계가 있습니다(내부 계산은 BigInt 유지).
