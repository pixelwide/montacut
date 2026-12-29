# M06-01 공통 계약

이 패키지는 Slint 의존성이 없는 Rust 2024 라이브러리다. 공개 API는 `src/lib.rs`에서 가져온다. 인메모리 바이트와 전달받은 상태만 처리한다. 알려진 capability 목록은 문법과 협상 시험에 쓰며 이 패키지의 광고 목록은 비어 있다. F1은 타입과 계산식만 정의한다.

## 입력 처리

1. 제어 메시지는 종류를 정해 `Decoder::feed`에 전달한다. 길이는 접두사 4바이트를 제외한 big-endian u32다. 수신 종료 시 `finish`로 잘림을 확인한다. 오류가 나면 디코더를 폐기한다. 프레임의 첫 9바이트는 `frame_header`로 검사한다. 0x02만 양수 PNG 길이를 가지며 나머지는 0이다. 헤더 JSON은 별도 검사한다.
2. 외부 JSON은 `decode::<T>`로 읽는다. UTF-8 객체 한 개, 최대 64단계, 디코딩한 키의 유일성, 정수 리터럴 범위를 검사한다. 미지 필드도 검사 후 무시한다. 일반 serde 직접 호출은 중복 검사를 생략하므로 신뢰된 값에만 사용한다. 오류는 원문을 담지 않는 코드로 반환한다.
3. 구조를 읽은 다음 명령과 결과는 `validate`, 출처는 `validate_source`, 프레임 요청은 타임라인 프레임률과 함께 `validate`로 검사한다. `clientKind`는 요청 정보다. 권한과 인증을 결정하는 주체는 후속 엔진이다. `args`의 명령별 세부 스키마, 기본값과 자원 검사는 호출자가 담당한다. 미등록 명령과 중첩 일괄 명령은 거부한다.
4. 레이아웃은 픽셀 수를 먼저 확인하고 행을 256바이트 단위로 올린다. 마지막 행 패딩을 유효 바이트에서 뺀다. `check_region`으로 매핑 크기와 오프셋 합을 검사한다. 표시 판정은 읽기 전과 제출 직전에 수행한다. 오래된 프레임을 화면에서 제외해도 읽기 완료 증거는 계속 필요하다.

## M06-01 동결 결정

- 공통 제어·투영·프레임 버전은 각각 1.0이다. 프로토콜 버전은 선행 0 없는 u32 두 개다. 같은 메이저의 닫힌 구간에서 최고 공통 마이너를 고른다. capability는 소문자로 시작하는 영문 소문자·숫자·밑줄 이름 두 개와 양의 정규 십진 메이저로 구성한다. 필수·선택 간 중복도 거부한다. 선택 누락 사유 기본값은 `unavailable`이다. 지원 목록은 호출자가 입력한다.
- §2.1의 발급 권고는 v4다. 벡터 H가 v7 clientId를 사용하므로 일반 ID 수신은 소문자 8-4-4-4-12, RFC variant 10, 비영 UUID로 동결했다. commandId, requestId, frameRequestId, operationId는 v7만 허용한다. 생성자는 48비트 밀리초와 외부 난수 10바이트를 받아 버전과 variant 비트를 덮는다.
- 제1부 표와 충돌하는 요청·응답 필드는 H/C/F/L과 결과 벡터 이름을 따른다. 선택 필드 None은 생략한다. 명령의 세션 ID·세대·기준 리비전은 키를 모두 보내며 최초 열기는 세 값이 null이다. 프로젝트에 의존하는 작업 시작과 프리뷰는 기준 리비전이 필요하다. 세션 생성 전 거부 응답은 세션 ID·세대·현재 리비전이 모두 null이다.
- wire revision은 세션 세대별 단조 증가 편집 확정 번호다. 실제 변경이 있는 편집·실행취소·다시 실행마다 1 증가한다. 저장·작업 접수·거부·검토 보류는 증가시키지 않는다. 재응답에서는 최초 변경 번호와 순번을 유지하고 현재 번호는 더 클 수 있다.
- 64비트 정수 필드는 정규 10진 문자열이다. 동적 객체의 정수 리터럴은 i64 최솟값부터 u64 최댓값까지 허용한다. 타입을 아는 생산자가 64비트 필드를 문자열로 변환한다. 정규 JSON은 키를 유니코드 스칼라 순으로 재귀 정렬하고 배열 순서를 보존한다. UTF-8, 공백 없이 serde_json 최소 이스케이프를 사용한다. 음의 영은 0, 정수값 실수는 안전 범위 ±(2^53−1)에서 정수로 변환하며 그 밖의 정수값 실수는 거부한다. 소수는 고정 버전 serde_json의 유한 f64 표현을 따른다. 문자열의 유니코드 조합은 보존한다.
- 의미 해시 입력은 sessionId, sessionGeneration, clientId, baseRevision, kind, args, expectedMediaGeneration이다. 누락된 세대 옵션은 null로 정규화한다. 시도·명령 ID, 전송 시각, 출처, 추적 정보와 인증 정보는 제외한다. 정규 UTF-8에 SHA-256을 적용하고 소문자 64자리로 보낸다.
- 시간 변환은 i128 정수 중간값과 유클리드 나눗셈을 쓴다. 프레임 선택은 floor, 편집 양자화는 최근접이며 정확한 중간값은 더 큰 프레임을 고른다. 30000/1001 fps의 300프레임은 10,010ms다.
- credential은 32바이트를 표현하는 패딩 없는 Base64URL 문자 43자로 제한한다. Debug는 가린다. 직렬화 바이트는 전송용이다. 오류 생성자는 고정 메시지와 추적 ID만 만들며 TIMEOUT의 자동 재시도 기본값은 false다. 원래 명령 상태를 확인한 뒤 안전성이 확인된 경우에만 같은 명령 ID로 재조회한다.
- `session.heartbeat`와 `latestSequence`, `frame.ack`와 `transition`은 제안 표기다. `session.bootstrap` 요청 뒤 `bootstrap.begin/chunk/end`를 사용한다. 초과 코드는 `BOOTSTRAP_TOO_LARGE`다. 조각 번호는 0부터 시작한다. 모든 레코드를 한 배열에 순서대로 담아 정규화한 바이트로 길이와 해시를 검사한다. `verify_projection`은 호출자가 준 세대와 일반적인 kind/id, refs를 검사한다. 투영 스키마별 참조와 재조회 장벽은 후속 단위에서 검사한다.
- 풀 메시지 이름은 `frame.pool.request/offer/accept`다. 핸들 번호는 등록 메시지의 픽셀 3개와 동기화 1개에 대한 인덱스다. 완료 종류는 `cpu`와 `gpu`다. release에만 completionKind와 readCompletedAtNs 두 필드를 넣는다. 전이 식별자는 전체 lease 키, operationId, 전이 종류의 조합이다. 시간 경과를 해제 신호로 사용하지 않는다. 표시 모드별 최신 요청·시계·만료·진단 일치 여부는 호출자가 제공한다.

## 시험과 적용 경계

작업 루트에서 실행한다. 1분 부하가 8을 초과하면 8 이하로 내려올 때까지 대기한다.

```sh
export CARGO_HOME="$PWD/.cargo-home" CARGO_TARGET_DIR="$PWD/target" TMPDIR="$PWD/tmp"
export RUSTUP_TOOLCHAIN=1.97.0 CARGO_BUILD_JOBS=4
uptime
cargo test -p montacut-protocol --offline
uptime
cargo check -p montacut --offline
```

`tests/contract.rs`가 `tests/fixtures`의 정규 바이트를 비교한다. 자격 예제는 시험 전용 고정 문자열이다. 벡터 01·02, 05·06·08, 14·15, 16·17, 20, 28의 타입·순수 함수 조건을 확인한다. 01의 인증, 05·06의 실제 편집 횟수, 14·15의 복구 실행, 16·17의 실제 픽셀·ACK 보관, 20의 PNG 디코딩, 28의 원장 퇴출과 재기동은 통합 시험 범위다.

M06-02 이후의 소켓, 프로세스, 인증 검증, 명령 실행과 원장, 실제 프레임 전송은 이 패키지의 실행 범위 밖이다. 프로젝트 쓰기, 보조 클라이언트 권한 부여와 F1 활성화는 보류 상태다.

## M06-03 hello 픽스처 변경

32바이트의 패딩 없는 Base64URL은 43자이며 마지막 sextet의 하위 두 비트는 0이어야 합니다. Credential::encode와 decode로 왕복합니다. 예전 client.json 더미의 마지막 문자는 이 조건을 위반해 정규 값으로 바꿨습니다. client.json에 clientNonce와 expectedEngineInstanceId를, server.json에 role, serverNonce, serverProof를 추가했습니다. issuedCredential은 grant 교환에만 존재합니다. credential은 일회성 증명입니다. 예제는 타입 왕복용 고정 벡터로 실제 자격이 없습니다.
