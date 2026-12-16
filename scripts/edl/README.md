# CMX3600 EDL 교환 모듈 (`scripts/edl/`)

Montacut 타임라인/IR과 외부 NLE 사이의 CMX3600 EDL 텍스트를 다루는 **순수 ESM 모듈**입니다.
DOM, Node 전용 API, 앱 런타임(Apps in Toss/Capacitor), 외부 패키지 의존성이 없습니다.

## 파일

| 파일 | 역할 |
|---|---|
| `timecode.mjs` | 논드롭/드롭프레임 타임코드 ↔ 절대 프레임 인덱스 순수 변환 |
| `edl.mjs` | CMX3600 EDL 파싱/생성, 주석 보존, 줄 번호 포함 오류 |
| `index.mjs` | 공개 API 재수출 |
| `edl.test.mjs` | `node --test` 단위 테스트 38개 |
| `MAPPING.md` | Montacut IR/타임라인 구조와의 매핑 설계 메모 |

## 사용법

```js
import { parseEdl, generateEdl } from './scripts/edl/index.mjs';

const doc = parseEdl(edlText, { fps: 29.97 });

// doc = {
//   title: 'MY_SEQUENCE' | null,
//   fcm: 'NON-DROP FRAME' | 'DROP FRAME',
//   comments: ['...'],                  // 첫 이벤트 이전의 헤더/문서 주석
//   events: [{
//     number: 1, reel: 'AX', track: 'V',
//     editType: 'C' | 'D' | 'W',
//     transitionDuration: null | number, // 프레임 수 (D/W)
//     wipePattern: null | number,        // W의 선택적 wipe pattern
//     srcIn, srcOut, recIn, recOut,      // 0-based 절대 프레임 인덱스
//     comments: ['FROM CLIP NAME: A.MOV', ...]
//   }]
// }

const canonical = generateEdl(doc, { fps: 29.97 });
```

- `fps`는 숫자(`29.97`, `59.94`, `25` …) 또는 정확한 유리수(`{ num: 30000, den: 1001 }`)를 받습니다.
- `parseEdl(text, { fps, dropFrame })`에서 `FCM`이 있으면 파일의 `FCM`이 우선합니다.
  `FCM`이 없으면 `dropFrame` 옵션(기본 `false`)을 사용합니다.
- `parseEdl`은 타임코드를 **절대 프레임 인덱스**로 변환해 보관합니다. 따라서 같은 `fps`로
  `generateEdl`해야 원래 타임코드로 왕복됩니다.
- 드롭프레임은 `FCM: DROP FRAME`일 때 `;` 구분자로 생성됩니다. 입력은 `:`도 허용하며
  (`00:01:00:02`), 생성 시 `00:01:00;02`로 정규화됩니다.
- 생성 결과는 `TITLE`/`FCM` 헤더, 빈 줄, 이벤트, 이벤트별 주석 순서의 정규 형식입니다.
  `lineEnding: '\r\n'` 옵션으로 CRLF 출력이 가능합니다.

### 타임코드 API

```js
import {
  parseTimecode, formatTimecode, framesPerDay,
  resolveTimecodeRate, dropFramesPerMinute, isValidTimecode,
} from './scripts/edl/timecode.mjs';

parseTimecode('00:01:00;02', { fps: 29.97, dropFrame: true }); // 1800
formatTimecode(1800, { fps: 29.97, dropFrame: true });        // '00:01:00;02'
framesPerDay(29.97, true);                                    // 2589408
```

- 지원 베이스: 23.976(24), 24, 25, 29.97(30), 30, 48, 50, 59.94(60), 60 등 `Math.round(fps)`가
  1..99인 모든 fps. 드롭프레임은 nominal 30/60(29.97/30, 59.94/60)만 허용합니다.
- 드롭프레임 규칙: 매 분 2프레임(29.97) 또는 4프레임(59.94)을 드롭하되 10분 배수 분은 유지.
- `00:01:00;00`, `00:01:00;01`(29.97) 같은 드롭된 라벨은 `TC_DROPPED` 오류입니다.
- 24시간(00:00:00:00..23:59:59:FF) 범위를 벗어나면 `TC_OVERFLOW` 오류입니다.
- 논드롭 타임코드에 `;`를 쓰면 `TC_SEPARATOR` 오류입니다.

## 지원 문법 (CMX3600 부분집합)

```text
TITLE: <sequence name>
FCM: NON-DROP FRAME | DROP FRAME
* <comment>                                  (자유 주석, 그대로 보존)
NNN  REEL     TRACK EDIT [transition] SRC-IN SRC-OUT REC-IN REC-OUT
```

- **헤더**: `TITLE`, `FCM`은 선택이며 이벤트보다 앞에 와야 합니다. 중복/이벤트 뒤 헤더는 오류.
  `FCM` 별칭 `NDF`/`DF`와 대소문자 변형은 정규화합니다.
- **이벤트 번호**: 1..999999. 생성 시 3자리 0 패딩(`001`). 중복 번호는 오류.
- **릴명**: 공백 없는 1..8자.
- **트랙**: `V`, `V1`, `V2`, `A`, `A1`, `A2`, `AA`, `B`, `G` 및 `/` 조합
  (`AA/V`, `V/A`, `A/V` 등). 소문자는 대문자로 정규화합니다.
- **편집 코드**: `C`(컷), `D <duration>`(디졸브), `W [<pattern>] <duration>`(와이프).
  duration은 1..999프레임, wipe pattern은 0..999. `K` 등은 미지원 오류.
- **타임코드**: `HH:MM:SS:FF` 또는 드롭프레임 `HH:MM:SS;FF`. 소스/레코드 구간은
  `out > in`이고 소스 길이와 레코드 길이가 같아야 합니다.
- **주석**: `*`로 시작하는 줄 전체를 보존합니다. 첫 이벤트 이전 주석은 `doc.comments`,
  이벤트 뒤 주석은 직전 이벤트의 `comments`에 붙습니다. `* FROM CLIP NAME: ...`,
  빈 `*` 줄, 파일 끝 주석도 보존됩니다.

## 오류 처리

- `EdlParseError`: `line`(1-based), `code`, 메시지 `line N: ...`를 가집니다.
  예: `EDL_EVENT_FIELDS`, `EDL_EVENT_NUMBER`, `EDL_REEL`, `EDL_TRACK`, `EDL_EDIT_CODE`,
  `EDL_TRANSITION`, `EDL_TIMECODE`, `EDL_RANGE`, `EDL_DURATION`, `EDL_FCM`,
  `EDL_HEADER_DUP`, `EDL_HEADER_ORDER`, `EDL_DUP_EVENT`, `EDL_NO_EVENTS`.
- `TimecodeError`: `code`(`TC_BAD_SYNTAX`, `TC_RANGE`, `TC_DROPPED`, `TC_SEPARATOR`,
  `TC_DROP_UNSUPPORTED`, `TC_BAD_FPS`, `TC_BAD_FRAMES`, `TC_OVERFLOW`)를 가집니다.
- `EdlValidationError`: `generateEdl`에 전달한 문서 구조/값이 잘못된 경우(`EDL_*`, `TC_*`).

## 테스트

```sh
node --test scripts/edl/edl.test.mjs
# 또는 저장소 전체 스크립트 테스트
npm run test:scripts
```

테스트는 타임코드 경계(논드롭/29.97/59.94 드롭프레임, 10분/24시간 경계, 10분 블록 전 프레임
왕복), 다중 트랙, 디졸브/와이프, 주석 보존, 드롭프레임 EDL, 왕복 변환, 줄 번호/코드별 오류
케이스를 포함합니다.

## 한계

- CMX3600의 전체 기능이 아닌 실무 교환에 필요한 부분집합입니다. `K`(key), GPI, M2,
  오디오 채널별 상세 트랙, 속도 변경, 키프레임, 자막, 마커는 표현하지 않습니다.
- EDL에는 fps가 없으므로 호출자가 `fps`를 반드시 동일하게 넘겨야 합니다.
- 릴명은 8자로 제한되며, 긴 파일명/에셋 ID는 `* FROM CLIP NAME` 주석이나 외부 매핑으로
  보완해야 합니다.
- 이벤트 간 전환 중첩/프레임 정합성(예: 디졸브 duration과 실제 레코드 겹침)은 파서가
  교차 검증하지 않습니다. `duration`은 양수 1..999만 검사합니다.
- `TITLE`/`FCM` 앞에 있던 주석은 정규 출력에서 `FCM` 뒤로 이동합니다(의미/순서는 보존).
- 드롭프레임 EDL의 `FCM`과 `fps`가 맞지 않으면(예: 25fps + DROP FRAME) 파싱 오류입니다.
- 생성기는 최소 1개 이벤트를 요구하며, 소스/레코드 길이가 같은 이벤트만 출력합니다.

IR 매핑 제안은 [MAPPING.md](./MAPPING.md)를 참고하세요.
