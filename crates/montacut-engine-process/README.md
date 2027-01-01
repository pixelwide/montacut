# M06-02 엔진 프로세스

macOS에서 신뢰한 절대 실행 파일 경로와 소유자 전용 상위 디렉터리를 `EngineProcess::start(binary, base, Options::default())`에 전달합니다. 기본 기동 제한은 10초, 종료 단계별 대기는 1초입니다. 자식도 진입 후 10초 안에 confirm을 요구합니다. `status()`는 자식 상태를 확인하고 통신 실패 시 회수합니다. `shutdown()`은 정상 종료를 요청합니다. `disconnect()`는 상속 채널만 닫고 종료를 기다립니다.

## 구조와 경계

- `runtime_dir`은 절대 경로, 링크, 실제 UID, 모드, 소켓 경로의 바이트 길이를 검사합니다. 상위 디렉터리는 정규 경로여야 하며 그룹과 다른 사용자에게 쓰기를 허용할 수 없습니다. 매번 난수 16자리 하위 디렉터리를 배타 생성하고 충돌하면 최대 16회 시도합니다. `Options.fixed_name`은 충돌 시험 전용입니다. 기본값은 None입니다.
- `engine_process`는 환경을 비우고 고정 인자 하나와 표준 스트림을 설정합니다. stdin은 /dev/null이고, stdout과 stderr는 각각 별도 스레드에서 읽으며 앞 8 KiB까지 보관합니다. stderr를 오류에 붙이지 않습니다. 기한을 넘기면 SIGTERM, SIGKILL, wait 순으로 회수합니다. Drop에서도 정리를 시도합니다.
- `sys`는 Darwin 시스템 호출을 담당합니다. 상속 채널은 익명 스트림 socketpair입니다. 부모 끝은 close-on-exec이고 자식 끝만 3으로 복제합니다. pre_exec에서 4 이상을 모두 close-on-exec로 지정해 exec 시 닫습니다. exec 자체가 실패하면 Rust가 오류 파이프를 사용할 수 있습니다. 자식은 리스너를 열기 전에 실제 열린 FD를 검사합니다.
- `bootstrap`은 프레이밍, 기동별 OS 난수, HMAC-SHA-256과 고정 길이 증명 비교를 담당합니다. 신원의 출발점은 부모가 신뢰한 실행 파일에 넘긴 FD 3의 독점 보유입니다. launch를 읽을 수 있는 실행 파일은 비밀도 받으므로 호출자가 바이너리와 상위 경로를 신뢰해야 합니다. 비밀의 Debug 출력은 가리고 소유 버퍼는 폐기 시 지우려고 시도합니다. 컴파일러 임시 복사본과 해시 내부 메모리의 완전 소거는 보장하지 않습니다.
- `engine_runtime`은 상속 채널에서만 기동 정보를 받고 전용 프로세스에서 작업 디렉터리와 umask를 설정합니다. 디렉터리는 0700, 두 소켓은 0600입니다. confirm 검증 이후에만 accept하고 getpeereid 결과를 확인합니다. UID 불일치 또는 조회 실패는 거부로 집계합니다. 같은 UID의 연결은 M06-03 인증 절차로 넘깁니다.

## FD 3 메시지 동결

각 프레임은 본문 길이를 나타내는 big-endian u32와 UTF-8 JSON 객체입니다. 0 또는 16 KiB를 넘는 길이는 본문 할당 전에 거부합니다. 아래 이름은 객체의 유일한 최상위 키입니다. nonce, secret, proof는 각각 32개 바이트의 JSON 배열입니다. 세대 및 연결 수는 표준 십진 문자열입니다.

1. 부모가 `launch`에 protocolVersion, runtimeDir, control, frame, policy, parentNonce, secret을 넣습니다. 경로는 절대 경로이며 control.sock, frame.sock 순서입니다. 일회성 secret은 이 프레임으로만 전달합니다.
2. 자식이 `ready`에 ready와 proof를 넣습니다. 내부 ready 필드 순서는 identity, owner, childNonce, sockets, inheritedFds입니다. identity는 engineInstanceId, sessionId, sessionGeneration 순서입니다. sockets는 control, frame 순으로 각 [장치, inode]를 담습니다. inheritedFds의 허용값은 [0,1,2,3]입니다.
3. proof 입력은 serde_json의 공백 없는 배열 [방향, parentNonce, policy, 내부 ready]입니다. 방향은 자식 증명에서 `child`, 부모 증명에서 `parent`입니다. 부모가 자식 증명과 경로별 소켓 신원을 검사한 뒤 `confirm`에 proof를 보냅니다. 자식이 이를 검증하면 비밀을 폐기합니다. 부모는 첫 상태 응답까지 받아야 기동 성공을 반환합니다.
4. 부모의 `status`와 `shutdown` 값은 빈 객체입니다. 자식의 `report`는 identity, connectionGeneration, frameConnections, rejectedPeers, lastPeerUid, auth를 담습니다. 종료 요청 또는 상속 채널 EOF 이후 자식은 리스너를 닫고 소켓을 정리합니다.

engineInstanceId와 sessionId는 각각 UUIDv4입니다. sessionId는 엔진 세션의 껍데기를 식별합니다. 프로젝트 열기는 M06-04에서 처리합니다. 단순 재연결은 sessionId와 sessionGeneration을 유지하며 같은 UID의 control 연결마다 connectionGeneration이 증가합니다. 엔진 재기동은 비밀과 두 ID를 다시 만들고 sessionGeneration을 1로 시작합니다.

## 정리와 검증 한계

부모와 자식은 디렉터리 FD를 보관합니다. 소켓은 생성 당시 장치·inode·유형·UID가 일치할 때만 unlinkat으로 정리합니다. 부모는 자식 회수 후 인증된 ready에서 확인한 소켓을 정리하고 원래 디렉터리가 비어 있을 때만 제거합니다. 예상 밖 항목이나 교체된 자원은 보존하고 Cleanup 오류를 반환합니다. 자식이 bind 직후 인증된 ready를 전달하기 전에 강제 종료되면 부모가 생성 신원을 입증할 수 없어 잔여 항목을 보존합니다. 동일 UID 공격자가 검사와 삭제 사이에 이름을 바꾸는 경쟁을 원자적으로 차단하지 못합니다.

다른 UID의 실제 연결은 만들지 못했습니다. 불일치와 UID 조회 실패는 단위 시험으로 확인합니다. Codex 샌드박스에서 파일 경로 UDS bind가 EPERM으로 거부됐습니다. 메인이 맥1 샌드박스 밖에서 같은 코드를 재실행해 정상 기동을 포함한 단위 7개와 통합 11개를 모두 통과했습니다. 전체 게이트 결과는 [검증 로그](verification.log)에 있습니다.

## M06-03 인증과 협상

Slint 앱은 아직 연결하지 않았습니다. M06-03 시점의 capability 응답은 빈 배열이었습니다. M06-04에서 두 기능을 협상합니다. F1은 비활성입니다. frame 인증 성공으로 이미지 전송이나 버퍼 협상을 허용하지 않습니다.

### 신뢰 시작과 증명

기동마다 엔진이 별도 OS 난수로 owner를 만들고 FD 3의 서명된 ready에 포함합니다. owner의 clientId는 engineInstanceId입니다. 부모의 `owner()`가 경로 두 개, [dev, ino] 두 쌍, 신원과 자격을 가진 Access를 반환합니다. 자격 필드는 비공개이고 Access는 Debug나 Serialize를 구현하지 않습니다. 부모는 자격을 메모리에서만 관리합니다. 보조 grant의 API 반환이 이번 경계입니다. 실제 보조 프로세스는 연결하지 않습니다.

각 원문, nonce, 증명, 감싼 값은 32바이트를 패딩 없는 정규 Base64URL 43자로 표시합니다. URL 알파벳과 마지막 문자의 하위 2비트를 검사합니다. OS 난수의 토큰과 FD 3 기동 비밀은 서로 독립입니다. 자식은 ready 확인 직후 원문을 버리고 K만 보관합니다. K는 HMAC-SHA256(raw32, ASCII "montacut/v1/key")입니다. 비교는 기존 고정 길이 검증을 사용합니다.

M(label, body)는 K를 키로 한 HMAC-SHA256입니다. 입력은 M06-01 canonical로 직렬화한 JSON 배열 ["montacut/v1",label,body]입니다. 객체 키 순서는 정렬하고 UTF-8 공백을 생략합니다. 생략 가능한 필드는 타입 재직렬화 규칙을 따릅니다. 장치 번호와 inode는 JSON 정수 쌍입니다. 나머지 필드 형식은 프로토콜의 hello 타입을 따릅니다.

- H는 client.hello 전체입니다. credential에 M("client",[credential을 뺀 H,control 소켓 쌍])을 넣습니다. clientNonce, expectedEngineInstanceId, authKind, clientId, clientKind, 양 버전, 양 capability 배열, requestId, resumeSessionId와 resumeGeneration을 포함합니다. control은 u32 BE 길이와 JSON을 사용합니다. 버전과 기능 협상은 유효 증명과 nonce 검사 뒤에 실행합니다. resume 불일치는 AUTH_FAILED입니다. 인증 전 일반 요청에는 AUTH_REQUIRED를, 형식이 깨진 hello에는 AUTH_FAILED를 반환합니다.
- S는 server.hello입니다. serverProof는 M("server",[H,serverProof를 뺀 S])입니다. serverNonce, 연결 ID와 세대, 신원, 역할, 스코프, 선택 버전, capability와 비활성 사유, 만료 시각과 issuedCredential까지 보호합니다. 클라이언트는 증명·요청 ID·엔진·세션 확인 후에만 결과를 사용합니다. tokenExpiresAt은 UTC 초 단위 YYYY-MM-DDTHH:MM:SSZ입니다. 실제 기한은 단조 시계로 검사합니다.
- grant 교환 시 issuedCredential은 새 토큰과 M("exchange",[H,serverNonce])의 32바이트 XOR입니다. grant 키로 S를 확인하고 복원한 토큰 키로 후속 요청을 인증합니다. 토큰 재연결에는 issuedCredential이 없습니다. 소켓 신원과 세션은 엔진별로 고정합니다. 갱신, grant 생성, ticket 발급에는 각각 새 serverNonce를 씁니다. issuedCredential은 새 자격과 M("issue",[connectionId,순번,요청 본문,serverNonce])의 XOR입니다. 복호화에 앞서 응답 MAC을 확인합니다.
- 연결마다 1부터 순차 증가하는 암묵적 정수 순번을 사용합니다. 요청과 응답의 proofMac은 각각 M("request",[connectionId,순번,proofMac 제외 요청]), M("response",[connectionId,순번,proofMac 제외 응답])입니다. 새 연결 ID가 예전 요청 재생을 차단합니다. 오류는 고정된 type과 error.code만 보내며 인증 후에는 MAC을 붙입니다. 응답 검증 실패 시 해당 스트림을 버립니다.
- auth.renew 후 auth.renew.confirm은 새 키로 M("confirm",[connectionId,순번])을 만들어 proof에 넣고 기존 키로 요청을 서명합니다. 성공 응답부터 새 키를 씁니다. 확인이 없으면 옛 토큰으로는 최대 30초 동안만 재접속할 수 있습니다. 기존 만료를 연장하지 않습니다. client::rotation_due는 만료 300초 전을 반환합니다. 재연결에 성공하면 같은 clientId의 이전 control과 frame을 닫고 connectionGeneration을 증가시킵니다.

### 역할과 명령

M06-01 wire 이름을 사용합니다. clientKind는 표시용입니다. owner만 auth.grant.create와 auth.revoke를 호출합니다. grant 생성 본문은 type, clientId, role, scopes, ttlMs입니다. ttlMs는 교환 뒤 사용할 토큰의 수명입니다. 양수이면서 1800000 이하이고 정책 상한 이하여야 합니다. 이미 유효한 자격이 있는 대상은 BUSY입니다. auth.revoke는 clientId를 받습니다. 토큰, 승인권, ticket과 연결을 함께 무효화합니다. 스코프는 명시 신청한 집합만 발급합니다. 한 항목이라도 발급자와 역할 상한의 교집합을 벗어나면 PERMISSION_DENIED입니다. owner 권한과 변환 동의는 위임할 수 없습니다.

아래 기본 집합 B는 project.read, project.edit, history.write, media.read, media.import, analysis.run, render.start, job.cancel.own입니다. 표는 최대치입니다. 보조 클라이언트의 개별 권한은 매번 명시적 승인이 필요합니다.

| 역할 | 허용 스코프 |
| --- | --- |
| owner.ui | B, preview.read, project.save, project.lifecycle, job.cancel.any, auth.manage |
| tool.editor | B, preview.read, project.save |
| agent.ai | B, preview.read |
| mcp.bridge | B |
| observer | project.read |

동일 엔진은 owner 하나와 유효한 보조 토큰 7개를 허용합니다. 일시적으로 끊어진 토큰도 자리 하나를 점유합니다. 여덟 번째 보조 교환은 BUSY입니다. 단일 이벤트 루프가 협상과 교환을 직렬화합니다. 협상에 실패하면 grant가 남고 nonce는 소비됩니다. clientNonce는 자격당 16,384개까지 보관합니다. 상한에 도달하면 BUSY로 거절합니다. 레코드 상한은 owner 포함 128개입니다. 만료 진단은 만료 후 30초 동안 유지하고 이후 제거한 레코드는 AUTH_FAILED를 반환합니다.

ping, session.heartbeat, auth.grant.create, auth.revoke, auth.renew, auth.renew.confirm, frame.channel.issue를 처리합니다. M06-04부터 heartbeat는 현재 순번을 반환합니다. owner가 끊기면 changesBlocked를 즉시 설정하고 유예 중 보조 변경 요청을 거절합니다. 30초가 지나면 보조 자격을 폐기합니다. M06-03에서 command.execute 등은 권한 부족 시 PERMISSION_DENIED, 충분하면 열린 상태에 따라 SESSION_NOT_OPEN 또는 CAPABILITY_UNAVAILABLE을 반환하며 연결을 유지합니다. 지원 버전은 1.0입니다. PROTOCOL_INCOMPATIBLE, REQUIRED_CAPABILITY_MISSING, 선택 기능의 disabledCapabilities.reason은 기존 협상기를 사용합니다.

### 프레임과 수명

preview.read가 있는 control에서 frame.channel.issue를 호출합니다. 10초 이내에 frame.sock으로 0x01, JSON 헤더 길이(u32 BE), 0(u32 BE), frame.hello JSON을 보냅니다. clientId, connectionId, connectionGeneration, sessionId, sessionGeneration, clientNonce를 포함합니다. credential은 ticket 키의 M("frame-client",[credential 제외 헤더,frame 소켓 쌍])입니다. frame.ready의 serverProof는 M("frame-server",[전체 헤더,serverNonce])입니다. 성공 시 한 번만 소비합니다. control이 사라지거나 교체되면 관련 ticket과 frame을 폐기합니다. 데이터와 풀 요청은 CAPABILITY_UNAVAILABLE입니다. 오류 프레임 유형은 0x04입니다.

Options.policy 기본값이 각 상한입니다. 부모는 기동 전에, 자식은 bind 전에 검사합니다. 0과 상한 초과를 거부합니다. owner 8시간, 보조 30분, grant 60초, ticket 10초, 회전·owner 유예 각각 30초, 인증 누적 3초, 부분 메시지 무진행 5초입니다. 인증 전 16 KiB, 일반 요청 1 MiB, 인증 후 frame 헤더 64 KiB이며 선언 길이부터 검사합니다. 16개 미인증 연결과 8개 control, 8개 frame까지 32개 슬롯을 씁니다. 전용 자식의 단일 논블로킹 루프가 연결별로 한 번에 한 조각을 처리합니다. 종료와 FD 3 EOF 시 연결 및 리스너를 함께 폐기합니다.

같은 엔진의 두 소켓에 대해 로컬 UID 단위로 10초 안에 인증 5회 실패 시 신규 인증을 30초간 RATE_LIMITED로 제한합니다. 기존 인증 연결과 상속 채널의 상태 조회·종료는 유지됩니다. 주 앱은 제한 해제 후 다시 인증할 수 있습니다. report.auth는 authenticated, ownerConnected, auxiliary, frames, pending, failures, limited, changesBlocked를 담습니다. 기존 connectionGeneration은 수락 누계이고 server.hello 세대는 해당 clientId 기준입니다.

### 검증 범위와 한계

접속 전후 symlink_metadata, 소켓 유형, UID, 0600, 장치와 inode 및 상위 경로를 대조하고 양쪽에서 peer UID를 확인합니다. 같은 UID가 경로 검사 사이에 교체하거나 실시간으로 양방향 트래픽을 중계할 위험이 있습니다. 메시지 MAC은 위조와 순서 변경을 검사합니다. UDS 메타데이터의 기밀성, 동일 UID 메모리 접근 방지, 완전한 메모리 소거는 보장하지 않습니다. nonce 저장소는 메모리에만 존재합니다. 다른 UID의 실제 연결은 미검증입니다.

경로 기반 자식 통합 시험과 익명 socketpair 단위 시험을 따로 집계합니다. 실프로세스 측정은 인증 통합 시험의 각 반복이 검증된 뒤 출력하는 measured 행을 사용합니다. 메인이 샌드박스 밖 맥1에서 전체 게이트를 재실행해 엔진 48개와 프로토콜 36개가 전부 통과했습니다(2026-12-29 00:49~00:51 KST, verification.log 메인 재실행 절).

## M06-04 세션과 bootstrap

M06-04 시점의 격리 시험 엔진을 설명합니다. 기준 소스와 실제 Session 연결은 미확인이고 Slint 앱은 아직 미연결입니다. 시험에는 작업 폴더 tmp 아래에서 직접 만든 문서만 사용합니다. M06-04에서 편집, 저장, 변환, 명령 원장, 실도구 연결, 공유 메모리와 프레임 본문 전송은 비활성입니다. 변경을 실행하거나 저장용 문서를 DTO에서 복원하는 API가 없습니다.

### 시험 문서와 잠금

UTF-8 JSON 객체를 받습니다. 아래는 이 골격에서만 쓰는 최소 예입니다.

```json
{
  "schemaVersion": "0.2.1", "projectId": "p", "name": "sample",
  "timeline": {
    "frameRateNum": 30, "frameRateDen": 1, "durationFrames": 120,
    "width": 1920, "height": 1080, "audioSampleRate": 48000
  },
  "tracks": [{"id":"t"}], "media": [{"id":"m"}],
  "clips": [{"id":"c","trackId":"t","mediaId":"m"}],
  "effects": [{"id":"e","clipId":"c"}],
  "subtitles": [], "markers": [],
  "history": {"canUndo":false,"canRedo":false},
  "playback": {"position":0,"playing":false}
}
```

- 모든 배열은 필수입니다. ID는 영역별로 고유한 비어 있지 않은 문자열입니다. 클립에서 트랙과 미디어를, 효과에서 클립을 참조합니다. 타임라인은 음수가 아닌 정수를 사용하며 길이 외의 값은 양수입니다. 중복 키, 깊이 64 초과, 후행 데이터, 깨진 참조, 버전 불일치를 거부합니다. 숫자 표현에는 M06-01 엄격 디코더의 제한도 적용됩니다.
- 절대 경로의 일반 파일을 읽기 전용으로 열고 파일 기술자에 비차단 배타적 flock을 유지합니다. 장치와 inode로 별칭을 비교합니다. 잠금은 자발적입니다. 협조하지 않는 외부 쓰기와 파일 교체까지 막을 수 없습니다. 입력 상한은 128 MiB입니다. 원본의 미지 필드는 메모리에 유지합니다. 화면에는 명시한 표시 필드와 참조만 투영합니다. 파일 경로, 파형, 썸네일 본문은 포함하지 않습니다. 프로젝트 열기와 reset의 문서 검증은 이벤트 루프에서 동기 실행되므로 큰 파일이나 느린 볼륨은 처리 지연을 일으킬 수 있습니다.
- 정확히 0.2.0은 SCHEMA_CONVERSION_REQUIRED, 나머지 미지원 버전은 SCHEMA_UNSUPPORTED, 충돌은 BUSY, 누락은 ENTITY_NOT_FOUND, 접근 거부는 PERMISSION_DENIED입니다. 경로와 입력 본문을 오류나 상태에 복사하지 않습니다. 시험 파일의 원문과 투영은 별도 타입이며 화면 클라이언트는 투영의 정규 바이트만 보유합니다.

### 요청과 세대

- M06-04 시점에는 프로토콜 1.0에서 요청한 기능 중 `session.bootstrap.v1`, `session.events.v1`만 활성화합니다. 나머지 선택 기능은 disabledCapabilities에 사유를 넣고, 지원하지 않는 필수 기능은 REQUIRED_CAPABILITY_MISSING으로 거절합니다.
- owner의 project.lifecycle로 `project.open`에 type, requestId(UUIDv7), path를 보냅니다. `project.close`와 `session.reset`은 type과 requestId를 받습니다. 응답은 project.opened, project.closed, session.reset입니다. projectId, sessionId, sessionGeneration, revision, sequence, requiresBootstrap을 전달합니다. 같은 파일은 현재 결합을 반환하고 다른 파일은 먼저 닫아야 합니다. reset은 잠근 문서의 보존된 원문에서 투영을 재구성합니다.
- 제1부 §2.1은 다른 프로젝트에 새 sessionId를 할당합니다. 이 골격은 M06-02의 엔진 수명 UUID를 유지합니다. 초기 세대는 1이고 열기·닫기·강제 재구성마다 세대를 올립니다. revision과 sequence는 0으로 돌아갑니다. 기존 보조 자격과 미사용 grant, frame ticket 및 frame 연결을 폐기합니다. owner control과 상속 채널은 유지합니다. 세션과 세대를 함께 비교하므로 이전 세대 투영·이벤트·프레임은 재사용할 수 없습니다. 새 접속은 서버에서 세대를 다시 받고 명시적 resumeGeneration 불일치는 거부합니다.
- 닫을 때 기존 세대의 session.closing을 다음 순번에 등록하고 reset은 새 세대의 session.reset을 0에 등록합니다. 보조 연결은 마지막 통지를 보낸 뒤 닫습니다. 전송 중인 미완성 패킷이나 막힌 소켓에서는 철회가 우선합니다. 연결이 끊기면 전체 재조회가 필요합니다.

### 투영과 순서

- project.read로 `session.bootstrap`과 requestId를 보냅니다. 동시 요청은 연결당 하나입니다. bootstrap.accepted 응답에 이어 bootstrap.begin, bootstrap.chunk, bootstrap.end, 대기 이벤트, bootstrap.barrier를 보냅니다. 전송 준비 실패는 bootstrap.failed입니다. begin에 requestId, sessionId, sessionGeneration을 추가한 SessionBootstrapBegin을 사용합니다. 기존 BootstrapBegin과 조립 API도 유지합니다.
- kind가 protocol, session, snapshot, project, timeline, tracks, clips, media, effects, subtitles, markers, history, playback, jobs, capabilities, limitations, recovery인 레코드를 사용합니다. 엔티티의 키는 (kind,id)이며 refs 배열은 같은 두 필드로 대상을 지시합니다. 배열이 비면 해당 엔티티 레코드가 없습니다. jobs에는 조회 가능한 활성 작업이 들어갑니다. recovery는 빈 목록입니다. session에는 읽기 주체의 스코프를 담습니다.
- 한 틱에서 불변 투영 참조, 세대, revision, 순번 S와 S+1 구독을 함께 고정합니다. 작업 스레드가 정규 배열의 SHA-256 소문자 digest를 계산합니다. 전체 128 MiB, 인증 정보를 포함한 조각 1 MiB를 상한으로 둡니다. 레코드를 나누지 않으며 과대 항목은 BOOTSTRAP_TOO_LARGE입니다. 이벤트 루프는 연결별로 부분 쓰기를 처리합니다. 이벤트 1,024개 또는 8 MiB를 넘으면 대기열을 projection.invalidated 하나로 교체하고 재조회를 요구합니다.
- 응답의 요청 순번과 별도로 서버 푸시마다 pushSequence를 1부터 증가시킵니다. proofMac은 기존 연결 키로 push 도메인과 연결 ID, 순번, 증명을 뺀 메시지를 인증합니다. control 연결은 5초마다 session.heartbeat를 보냅니다. 직접 조회도 가능하며 latestSequence와 revision은 닫힌 상태에서 0입니다. M06-04 시점의 state.event는 수명 변경과 투영 무효화에 한정됩니다. M06-05의 편집 이벤트와 재조회 절차는 아래에 기술합니다.
- client::Replica는 Syncing에서 시작합니다. connect 뒤 reconnect로 세대를 지정하고 refresh로 전체 조회합니다. push로 받은 통지를 apply와 heartbeat에 전달하고 timeout으로 15초 무응답을 검사합니다. 재연결, 세대 변경, 순번 누락·역순, 리비전 불일치, 재조회 요구, 마지막 이벤트 유실 시 제출을 차단합니다. 동일 이벤트는 한 번만 반영하며 같은 순번의 상충 데이터는 오류입니다. 편집 delta는 재조회를 요구합니다.
- refresh와 install은 기존 화면을 유지한 채 조각과 참조, SHA-256, 세대, 연속 이벤트, 장벽까지 검사한 다음 교체합니다. 전체 수신 제한은 30초입니다. 3회 연속 실패하면 ReadOnly로 전이합니다. 성공한 전체 재조회가 실패 횟수를 지우고 Ready로 복귀하는 유일한 경로입니다. 연결을 다시 맺을 때마다 전체 재조회가 필요합니다. 재시도 시점은 호출자가 정합니다.

### 검증 경계

인증된 Unix 소켓 쌍과 경로를 bind하는 자식 프로세스의 결과를 별도로 집계합니다. 전자는 실제 인증·MAC·조각 전송을 실행합니다. 후자의 별칭 경합과 엔진 종료 후 잠금 해제는 2026-12-29 메인 샌드박스 밖 재실행에서 확인했습니다(엔진 59/59 통과). [검증 기록](verification.log)

## M06-05 명령 처리와 결과 원장

인증을 마친 control 연결에서 protocol 1.0의 `CommandEnvelope`를 `command.execute`로 받습니다. 협상과 투영에서 활성화하는 기능은 `session.bootstrap.v1`, `session.events.v1`, `command.execute.v1`, `command.dedup.v1`입니다. 협상은 요청한 항목에 한정합니다. 일괄 처리, 이력, 저장, 공유 메모리 등 미지원 선택 기능은 사유를 포함해 비활성으로 응답합니다.

### 실행 순서와 권한

1. 단일 제어 루프에서 연결, 서버가 인증한 clientId와 역할별 source, 협상 버전, 현재 범위, owner 연결 상태, 열린 문서, sessionId와 sessionGeneration, 등록된 명령 종류와 채널, 필수 baseRevision을 검사합니다. 역할은 owner.ui→ui, tool.editor→tool, agent.ai→ai, mcp.bridge→mcp입니다. observer는 편집할 수 없습니다. 보조 변경은 owner가 끊긴 동안 차단합니다.
2. 세대별 원장에서 commandId를 찾아 발급자와 의미 해시를 차례로 비교합니다. 요청 ID와 제출 시각은 해시에서 빠집니다. 보존 항목이 기준 리비전 비교와 수락 하한보다 우선합니다. 다른 발급자, 다른 의미, 처리 중인 요청은 각각 PERMISSION_DENIED, COMMAND_ID_REUSED, COMMAND_IN_PROGRESS입니다.
3. 신규 UUIDv7이 현재보다 5분 넘게 앞서면 거절합니다. 공간을 예약하고 처리 중으로 등록한 뒤 권한과 세대, baseRevision, expectedMediaGeneration을 다시 검사합니다. 시험 문서의 미디어 세대는 media 배열의 generation 최댓값이며 값이 없으면 0입니다.
4. 문서 사본과 새 투영을 준비한 뒤 상태 교체, 편집 번호와 순번 전진, 구독자 큐 등록, 원장 완료를 한 직렬 구간에서 처리합니다. 응답은 그 뒤에 보냅니다. 별도 직렬화 스레드는 구독 시작 시 고정한 투영과 메타데이터를 사용합니다.

### 메모리 편집

| kind | 필수 args | 시험 문서 필드 |
|---|---|---|
| track.mute | trackId, muted (bool) | mute |
| track.solo | trackId, solo (bool) | solo |
| track.export_enabled | trackId, enabled (bool) | output |

trackId는 공백 이외 문자를 포함하는 1~256바이트 문자열입니다. 경로 구분자, file: 접두사와 제어 문자를 거절합니다. 추가 인자는 허용하지 않습니다. 생략된 mute·solo는 false, output은 true로 해석합니다. 잠긴 트랙은 거절합니다. 같은 값은 Committed, changed=false로 새 편집 번호와 순번을 발급하지 않습니다. 변경 시 affected.trackIds를 반환하며 undoUnitId는 null입니다.

세대별 wire revision은 0부터 시작하는 실제 편집 확정 번호입니다. 바뀐 편집마다 1 증가하고 sequence도 1 증가합니다. project.changed에는 fromRevision, toRevision, commandId, originClientId, delta.affected를 담습니다. 구독자는 requiresBootstrap=false 이벤트를 받습니다. M06-05에서는 편집 후 재조회했고 M06-07부터 정상 변경을 증분 적용합니다. heartbeat, bootstrap.begin, snapshot, project.opened는 현재 번호를 사용합니다. session.closing은 구 세대의 최종 번호, session.reset은 새 세대의 0, projection.invalidated는 현재 번호를 양쪽에 싣습니다. close 응답은 닫힌 새 세대의 0입니다.

### 보존과 조회

- 원장 키는 엔진 세션 안의 (sessionGeneration, commandId)입니다. 최장 65,536건, 결과 JSON 128 MiB, 최초 완료 후 24시간을 적용합니다. 진행 중에는 256 KiB를 먼저 차감하고 완료 시 직렬화한 실제 바이트로 정산합니다. 완료된 순서로 퇴출하며 진행 중 항목은 유지합니다. 퇴출 시 수락 하한은 max(이전 하한, 퇴출 ID의 unix_ms+1)입니다. 하한 미만의 미등록 ID는 COMMAND_RESULT_EXPIRED입니다.
- 완료된 변경과 무변경, 리비전·미디어 충돌, 인자 오류, 대상 없음, 잠금, 등록된 미실행 명령의 거절을 보존합니다. 같은 기준에서 경합하면 먼저 확정된 변경만 반영됩니다. 충돌은 새 commandId와 최신 기준으로 다시 제출해야 합니다.
- 인증·역할·스코프·버전·세션·채널·종류·필수 기준 검사 실패, 발급자나 의미 불일치, 진행 중 중복, 미래 시각, 만료, 공간 부족은 새 결과로 저장하지 않습니다. 세대 전환마다 명령 원장과 하한을 초기화합니다. 재기동 시 이전 세션의 결과를 복구하지 않습니다.
- `command.status`는 requestId, commandId, sessionId, sessionGeneration과 project.read를 요구합니다. 발급자가 조회하면 완료된 command.result에 replayed=true, 새 requestId와 현재 currentRevision을 적용합니다. 최초 newRevision, sequence, 거절 당시 error.currentRevision은 보존합니다. 미지·만료·진행 중·타 주체는 type=error, requestId, commandId, error를 반환합니다. 조회는 실행을 유발하지 않습니다. Client::request_raw는 인증된 구조화 오류 전체를 반환합니다.
- project.open에 선택 commandId를 지정하면 엔진과 owner에 귀속된 별도 원장이 경로 SHA-256과 최초 성공 또는 실패를 보존합니다. 동일 경로와 유효한 결합은 재연결 후에도 최초 결과를 반환합니다. 다른 경로는 ID 재사용, 무효화된 성공은 만료로 처리합니다. 경로 원문은 보존하지 않습니다. 긴 프로젝트 ID가 4,096바이트를 넘으면 결과 요약에서 null로 축약하고 투영으로 조회합니다. project.close와 session.reset의 commandId는 이번 범위 밖입니다.
- 파싱 가능한 실행 요청은 command.result로 답합니다. 파싱 실패는 type=error입니다. StructuredError는 코드 기본값과 고정 문구를 사용하며 응답마다 traceId를 새로 만듭니다. 권한 거절에 details.requiredScope, 일시적 과부하에 retryAfterMs, 인자 오류에 안전한 fieldPath를 넣습니다.

### 검증 범위

tests/dispatcher.rs는 자식 엔진을 띄웁니다. 동일 시나리오를 인증한 UnixStream::pair에서도 실행합니다. 직렬 루프의 진행 중 상태는 일반 연결에서 관찰하기 어려워 예약 직후 재진입과 상태 조회를 단위 시험으로 확인합니다. 32건을 응답 수신 전에 전송하는 시험과 최초 응답을 읽지 않고 재접속하는 시험도 포함합니다.

문서 파일은 읽기 전용입니다. 편집은 메모리에만 남고 닫으면 사라집니다. 실제 Session과 수동 명령 매핑, Slint 연결은 보류 중입니다. Batch, 실행 취소·다시 실행, 검토 보류는 M06-06 범위입니다. 시험용 보조 연결만 사용합니다. 시험 문서 복제와 전체 투영 재구성은 동기식입니다. 큰 문서의 편집 지연은 측정하지 않았습니다.

## M06-06

이 절은 M06-05의 실행 목록과 이력 설명을 갱신합니다. 대상은 읽기 전용으로 연 시험 문서의 메모리 복제본입니다. 기준 커밋 1ed1537 대조, 실제 ManualCommand 매핑, Session·ProjectHost·Slint 연결은 보류 중입니다. 실제 프로젝트 저장과 변환을 제공하지 않으므로 저장 오류 뒤 메모리·디스크·복구본의 일치는 미증명입니다.

협상과 투영에서 활성화하는 항목은 session.bootstrap.v1, session.events.v1, command.execute.v1, command.dedup.v1, command.batch.v1, history.undo_redo.v1 여섯 개입니다. project.save.v1과 preview.shm_rgba8.v1을 포함한 나머지 등록 항목은 비활성 사유를 제공합니다. 실도구 접속과 공유 메모리 경로는 보류합니다.

### 시험 문서 편집 규칙

ID는 공백 외 문자가 있는 1~256바이트 문자열입니다. 슬래시, file: 접두사, 제어문자를 거부합니다. 프레임은 JSON u64 정수이고 deltaFrames는 부호 있는 64비트 십진 문자열입니다. 구간은 타임라인 안에 있어야 합니다. 잠긴 트랙과 그 클립·효과 편집, 잠긴 대상으로 이동, 중복 생성은 COMMAND_REJECTED입니다. 알 수 없는 인자와 형식 오류는 INVALID_ARGUMENT, 없는 대상은 ENTITY_NOT_FOUND입니다. 편집 결과의 affected와 createdIds는 종류별 ID를 정렬하고 중복을 제거합니다.

| kind | args와 동작 |
|---|---|
| track.mute, track.solo, track.export_enabled | trackId와 각각 muted, solo, enabled 부울로 mute, solo, output을 설정합니다. |
| track.add | trackId, 선택 name·type. mute·solo·locked는 false, output은 true입니다. order는 최대값 다음 번호이며 기존 순서가 없으면 트랙 개수입니다. |
| clip.insert | clipId, trackId, mediaId, startFrame, durationFrames(1 이상). sourceStart 기본 0, sourceEnd 기본 sourceStart+durationFrames이고 역전은 금지합니다. |
| clip.move, clip.move_many | clipId, startFrame, 선택 trackId. 길이를 생략한 시험 클립은 1프레임입니다. moves 배열은 1개 이상이며 중복 clipId를 거부합니다. |
| clip.duplicate | clipId, newClipId, 선택 startFrame(기본 원본 위치). 효과는 원본에 남습니다. |
| clip.trim_edge | clipId, edge, deltaFrames. start는 시작·소스 시작을 이동하고 길이에서 이동량을 뺍니다. end는 길이와 소스 끝에 이동량을 더합니다. 최소 길이 1, 소스 시작 0 이상, 끝은 시작 이상입니다. |
| clip.split | clipId, atFrame, newClipId. 내부 지점에서 나눕니다. 앞 ID와 효과를 유지하고 뒷부분의 소스 시작에 분할 오프셋을 더합니다. |
| clip.delete | clipId와 연결된 효과까지 함께 삭제합니다. |
| clip.audio_mix | clipId, muted·gain 중 하나 이상. 부울과 유한한 -60~12 수를 audioMuted·audioGain으로 투영합니다. |
| subtitle.update | subtitleId, text·startFrame·endFrame 중 하나 이상. 본문 1~4096자, 절대 경로·file: 접두사 금지. 시작 ≤ 끝 ≤ 타임라인 길이입니다. |
| effect.add | effectId, clipId, type, 선택 enabled(기본 true)·value. type은 비어 있지 않은 문자열입니다. |
| effect.update, effect.remove | effectId와 업데이트할 enabled·value 중 하나 이상을 받습니다. 삭제는 effectId만 받습니다. |

clip.overwrite, clip.roll, timeline.range_delete, proxy.start 등 미지원 명령의 command.execute 요청은 CAPABILITY_UNAVAILABLE로 확정합니다. 조회·미리보기·세션 제어·미등록 명령은 원장 진입 전에 거부합니다. 과거 ID는 기존 확정 결과를 재응답합니다.

### 사운드 위치 정렬

`analysis.sound_alignment`는 `analysis.run`과 작업 협상이 필요합니다. 인수는 `referenceClipId`와 중복 없는 `clipIds` 1~8개입니다. 30 fps 프로젝트에서 각 클립의 소스 구간을 모노 PCM으로 읽습니다. 각 구간은 0.5~600초이며 대상 전체가 기준 구간 안에 들어가야 합니다. 잠긴 대상과 잠긴 트랙은 제외합니다. 남은 대상 중 하나라도 신뢰도가 낮으면 작업 전체를 거절합니다. 완료된 작업의 `resultRef.matches`에 기준 구간 내 위치 `offsetSamples`, 타임라인 위치 `startSamples`(각각 48 kHz 단위), 상관계수 `confidence`가 들어갑니다.

`alignment.apply`는 `project.edit` 권한으로 같은 클라이언트의 성공한 분석 `jobId`만 받습니다. 현재 리비전, 분석 리비전, baseRevision이 같아야 합니다. 이동할 클립을 제외하고 충돌을 검사한 뒤 필요한 트랙을 생성합니다. 모든 변경을 한 번에 취소할 수 있습니다. HTTP와 MCP는 command.status의 affected.jobState가 SUCCEEDED가 된 뒤 적용합니다. 레시피는 분석과 적용을 각각 계획합니다.

### 원자성 및 이력

command.batch의 commands에는 편집 항목 {kind,args} 1~1024개가 들어갑니다. 중첩·이력·승인 요청은 INVALID_ARGUMENT입니다. 미지원 작업은 CAPABILITY_UNAVAILABLE입니다. 실패 시 error.failedIndex는 0부터 시작하며 fieldPath는 args.commands[i] 아래를 가리킵니다. 복제본에 순차 적용하고 투영 검증까지 성공해야 교체합니다. 상쇄나 동일 값은 changed=false이고 리비전·순번·이벤트·이력 증가가 없습니다. 순변경은 단건과 동일하게 편집 번호, 순번, project.changed, Undo 단위가 각 하나입니다. 원장 재응답은 이 작업을 반복하지 않습니다.

history.undo와 history.redo는 빈 객체를 받으며 project.edit와 history.write를 요구합니다. 세대별 공유 스택에 ID·전후 문서·영향 범위를 보관합니다. 복원할 때도 리비전은 증가합니다. 새 편집은 Redo를 비웁니다. 엔진 스택이 canUndo·canRedo를 결정합니다. 한 번 변경한 뒤에는 원본 상태까지 되돌려도 dirty=true입니다. 열기·닫기·초기화로 세대가 바뀌면 이력과 계획이 사라집니다. 초기화는 현재 메모리 내용을 재투영하고 닫은 뒤 열면 파일에서 다시 읽습니다.

최대 128단위, 전후 스냅샷 정규 바이트 합계 64 MiB입니다. 오래된 단위부터 제거합니다. 단일 단위가 한도를 넘으면 보관하지 않아 canUndo가 false입니다. 이 수치는 JSON 트리의 실제 힙 사용량을 제한하지 않습니다.

### 검토

격리 시험에서 clip.trim_edge로 실제 길이가 줄어 1~2프레임이 되면 해당 명령 또는 Batch 전체가 ReviewPending입니다. 실제 코어 검토 규칙은 미확인입니다. 원장 재응답과 command.status는 같은 reviewId를 돌려줍니다. 계획은 세대당 128개, 합계 16 MiB, 유효기간 10분입니다. 초과 시 BUSY와 retryAfterMs를 반환하고 만료 항목은 다음 접근에서 정리합니다.

review.apply는 새 commandId, reviewId와 planHash를 요구합니다. 발급 클라이언트, 권한, 기준 리비전, 미디어 세대, 해시를 검사하고 보관한 명령 전체를 재검증합니다. 한 번 확정한 뒤 계획을 소비합니다. 실패 시 계획은 만료까지 남고 과거 계획에 새 리비전을 붙일 수 없습니다.

### 검증 경계

tests/manual.rs는 기존 프로세스 실행기를 사용합니다. 동일한 tests/support/manual_cases.rs를 단위 시험에서는 인증된 Unix 소켓 쌍과 제어 루프에 연결합니다. 두 경로 모두 시험 문서의 SHA-256과 수정 시각을 비교합니다. 샌드박스 밖 실행 파일 기동과 TCP LISTEN 검증 결과는 verification.log에 별도로 기록합니다.

effect.value는 숫자·부울·안전한 문자열을 허용합니다. 응답 원장 예약과 이벤트 상한을 지키기 위해 영향 ID와 생성 ID의 정규 JSON 합계를 240 KiB로 제한하고 검토 응답의 영향 ID는 120 KiB로 제한합니다. 한도를 넘으면 확정 전에 MESSAGE_TOO_LARGE로 거부합니다. 이 시험 경로는 문서 전체를 복제하므로 대형 프로젝트의 지연과 실제 최대 상주 메모리는 측정 대상에 남습니다.

<a id="M06-07"></a>
## M06-07 상태 이벤트와 복구

### 확정 이벤트

이 절은 격리 시험 문서의 메모리 확정에 적용합니다. 단건, 일괄 편집, 승인 확정, Undo와 Redo가 공통 확정 지점에서 직전 불변 투영과 새 투영을 비교합니다. 거부, 검토 대기, 동일 결과와 중복 명령 재응답은 순번을 소비하지 않습니다. 여섯 개 활성 기능과 나머지 기능의 비활성 사유는 M06-06 절를 따릅니다. 읽기 권한이 있는 관찰자도 같은 순번을 받습니다. 프레임과 진행률은 이 순번을 사용하지 않습니다.

기존 state.event의 세션 ID·세대, sequence, eventKind, 전후 revision, commandId, originClientId, delta, invalidations, requiresBootstrap, emittedAtNs를 사용합니다. project.changed 한 건의 delta에는 다음 항목이 있습니다.

- upserts는 kind, id, record를 담습니다. record는 bootstrap의 해당 엔티티 전체입니다. tracks, media, clips, effects, subtitles, markers가 ID를 갖는 행입니다. kind와 id의 쌍이 키이므로 종류 사이에서 같은 ID를 사용할 수 있습니다.
- removes는 kind와 id로 삭제합니다. 분할로 생긴 행과 함께 바뀐 참조, 파생 삭제까지 투영 비교에서 얻습니다.
- replaceIndex는 종류별 전체 ID 순서입니다. 기존 위치에서 교체하고 삭제한 뒤 신규 ID를 수신 순서로 붙여 목표 배열을 얻을 수 있으면 빈 배열입니다. 트랙의 order 값 변경은 완전한 트랙 교체에 반영됩니다. 중간 삽입이나 이력 복원으로 배열 순서가 달라질 때만 해당 종류의 인덱스를 보냅니다.
- affected는 기존 명령 영향 요약이며 history는 canUndo와 canRedo, dirty는 true입니다. 이 값으로 ID가 없는 history와 프로젝트의 편집 상태를 갱신합니다. 본문에 저장 모델이나 임의 필드 패치를 담지 않습니다.
- 교체·삭제 합계가 1,024개를 넘거나 인증 봉투 공간을 포함해 256 KiB를 넘으면 해당 순번에 projection.invalidated와 requiresBootstrap=true를 보내고 delta를 비웁니다. 느린 구독자의 대기열은 1,024건 또는 8 MiB까지입니다. 초과한 구독자만 무효화하며 다른 구독자와 확정 처리는 계속됩니다.

인증된 control 구독자가 읽기를 멈추면 엔진은 전송 중인 푸시 한 건과 이미 쓴 바이트 위치를 보존합니다. heartbeat도 같은 방식으로 처리합니다. 5초 무진행 기한으로 이 연결을 끊으면 큐가 한도에 도달하기 전에 구독이 사라져 C07의 무효화 통지와 같은 연결에서의 재조회가 불가능합니다. 읽기가 재개되면 기존 패킷을 끝까지 보낸 뒤 대기열을 처리합니다. 큐 초과 시 해당 구독자에게 projection.invalidated와 requiresBootstrap=true를 전달합니다. 부분 요청과 일반 응답, 종료 통지에는 기존 무진행 기한을 적용하며 매 순회에서 자격 만료와 폐기를 먼저 검사합니다.

### Replica

Ready에서 세션·세대가 같고 sequence가 직전 값보다 1 크며 fromRevision이 현재 값이고 toRevision이 1 증가한 변경만 적용합니다. DTO 종류·ID·중복·링크·순서·크기를 검사하고 엔진 투영 허용 목록을 다시 통과시킵니다. 임시 레코드 배열의 전체 검증과 정규화가 끝난 뒤 바이트를 교체합니다. 같은 순번과 같은 내용은 최근 1,024건에서 한 번만 반영합니다. 같은 순번의 다른 내용, 역순, 누락, 잘못된 참조, 세대 전환, 종료와 무효화는 제출을 차단합니다. 마지막 이벤트 유실도 heartbeat의 latestSequence와 revision으로 판정합니다. 주기 통지가 대기 중인 편집보다 앞설 수 있습니다.

Replica는 Syncing으로 시작합니다. refresh는 인증된 연결에서 한 번에 한 요청을 처리합니다. 엔진은 같은 직렬 구간에서 불변 투영과 S를 고정하고 S+1 구독을 등록합니다. 별도 작업에서 직렬화하는 동안 발생한 이벤트는 조각 뒤, barrier 앞에 전달합니다. 수신 기한은 30초이고 복구 큐 한도는 1,024건·8 MiB입니다. Replica는 조각 순서, 세대, 총 크기, digest, 중복 ID와 참조를 검증하고 임시 투영에 대기 이벤트를 연속 적용합니다. 장벽 순번까지 일치해야 Ready로 교체합니다. 실패한 시도는 기존 화면을 교체하지 않습니다. 세 번 연속 실패하면 ReadOnly가 되며 성공한 전체 조회로만 복귀합니다.

연결을 잃으면 reconnect로 제출을 막습니다. 새 연결에서는 connectionGeneration을 확인하고 refresh를 수행합니다. 명령 전송은 submit_command로 제한하고 미확정 ID가 있으면 새 편집을 막습니다. 이벤트가 먼저 도착해도 응답은 commandId와 sequence를 대조하는 확인 용도입니다. 재접속 후 resolve_pending이 command.status를 조회하며 자동으로 다시 실행하지 않습니다. 엔진 세션 ID가 바뀌면 새 Replica가 필요합니다.

전송 digest는 세션별 권한과 매 조회마다 새로 발급되는 snapshotId를 포함한 정규 레코드 배열의 SHA-256입니다. matches_snapshot은 독립 조회의 snapshotId만 현재 배열에 대입해 해당 조회의 전체 길이와 digest를 비교합니다. 비교 대상은 같은 권한의 구독자입니다. 증분 적용 시 현재 시험 구현은 전체 DTO 배열을 메모리에서 다시 검증하고 정규화하므로 대형 문서 성능은 미검증입니다.

### 검증 범위

tests/recovery.rs와 인증된 Unix 소켓 쌍이 같은 회복 시나리오를 사용합니다. C05는 begin 수신 후 조각을 읽기 전에 다른 연결에서 100건을 확정해 장벽까지 검증합니다. C07은 구독자 한쪽의 읽기를 늦춰 실제 대기열 초과와 재조회를 검증합니다. A02 100회 중 61~80회는 마지막 이벤트를 버린 뒤 heartbeat와 재접속으로 복구하는 §10.6 격리 시험입니다. C08은 하네스에서 응답을 버린 후 상태를 조회합니다. 프로세스별 실행 결과는 verification.log에 기록합니다.

기준 소스 1ed1537의 실제 Session/ProjectHost 투영 의미와 Slint 화면 연결은 미검증입니다. 파일 저장과 변환, 실도구 권한 부여, 공유 메모리 활성화는 보류합니다. C09의 저장 정책과 C10 저장 중 강제 종료 복구는 후속 저장 시험 대상입니다. 프레임 오채택 판정은 M06-08/09, 강제 종료 후 복구 구간은 M06-13에서 다룹니다.

## M06-08

### 채널과 권한

제어 소켓은 기존 길이 지정 JSON을 사용합니다. 프레임 소켓은 type 1바이트, JSON 길이와 바이너리 길이 각 4바이트(big endian), UTF-8 JSON, 바이너리 순서입니다. 01은 로그인과 요청, 02는 frame.ready와 PNG, 04는 구조화 오류입니다. 01·04의 바이너리 길이는 0입니다. M06-08 시점에는 인증 후 03 등록을 거절했습니다. M06-09의 03은 서버에서 소비자로 보내는 풀 제안 전용입니다. 알 수 없는 타입, 빈 헤더, 허용되지 않은 페이로드, 한도 위반, 중복 키, 부분 종료는 오류 후 닫거나 즉시 닫습니다. 수신 측은 합쳐진 메시지의 다음 접두사를 소비하지 않습니다. 인증 전 16 KiB, 인증 후 헤더 64 KiB, PNG 64 MiB입니다. 부분 무진행 5초와 F0 한 건 총 15초를 적용합니다.

M06-08 시점에는 기존 6개에 preview.png.v1을 추가하고 F1과 저장을 disabled로 두었습니다. frame.channel.issue는 preview.read 범위에서 10초 일회용 승인을 줍니다. frame.hello는 UID, 두 소켓의 신원, clientId, connectionId와 세대, sessionId와 세대, 현재 권한과 양쪽 증명을 확인합니다. 제어 연결 종료·교체, 권한 회수, 토큰 교체 확정과 세션 교체가 기존 승인과 프레임 연결을 무효화합니다. 같은 제어 연결에서 새 티켓을 소비하면 이전 프레임 소켓만 교체됩니다. connectionGeneration은 제어 재로그인 때 증가합니다. 프레임에서 편집과 공용 명령 실행을 차단하며 제어에서는 frame.request를 거절합니다.

§2.9에 따라 첫 프레임 헤더에 유효한 메시지 이름이 없거나 frame.hello의 증명이 누락·불일치하면 AUTH_FAILED를 반환하고 연결을 닫습니다. 인증 전에 frame.request 등 일반 요청을 보내면 AUTH_REQUIRED를 반환하고 연결을 닫습니다.

### 격리 합성 규칙

M06-01 FrameRequest를 엄격한 JSON 디코드 후 재직렬화해 비교합니다. 64비트 수는 정규 십진 문자열입니다. branchId(생략 가능)와 displayOptionsHash는 영문자·숫자·점·밑줄·하이픈 1~128바이트입니다. 분기 단독 점과 이중 점을 거절합니다. 문서와 인증 세대, 현재 revision, 0 이상 durationFrames 미만의 timelineFrame, 시험 문서의 frameRateNum/Den과 pts 유리수 동치, playback의 presentAtNs, f0와 null 풀을 확인합니다. 두 축 1~4096, 최대 8,847,360픽셀, 기존 layout의 정렬 포함 36 MiB를 요청과 IHDR에 각각 적용합니다.

프레임 연결별 FIFO 1개(최대 PNG 64 MiB)를 보관합니다. 정규 배열 [sessionId, sessionGeneration, revision, branchId, mediaGeneration, timelineFrame, width, height, quality, sourceMode, displayOptionsHash, "srgb-v1"]의 SHA-256이 키입니다. 세션 세대가 시험 문서를 구분합니다. revision이 바뀌면 전송 중인 바이트의 수명이 끝난 후 버립니다. 다른 미디어 세대나 키가 들어오면 이전 항목을 교체합니다. seek·clock·view·connection 세대와 요청 ID는 전달 검증에 씁니다. 같은 키의 PNG를 재사용해도 frameId와 전달 시각은 새로 만듭니다. (x,y)의 RGBA는 해시에서 x mod 10을 3배 한 위치부터 세 바이트에 각각 x 덧셈, y 덧셈, x XOR y와의 XOR를 적용하고 하위 8비트를 취하며 A는 255입니다.

프로세스당 렌더 작업 1개를 별도 스레드에서 실행합니다. 다른 연결의 동시 생성 요청에는 BUSY를 반환합니다. 연결마다 한 응답을 끝까지 전송한 뒤 다음 요청을 읽습니다. 한 번에 최대 64 KiB를 논블로킹으로 쓰며 PNG를 제어 루프에서 복제하지 않습니다. PNG 전송 중에는 소켓 쓰기 가능 신호를 최대 3ms 기다립니다. 신호가 오면 즉시 다음 루프에서 모든 연결을 다시 처리합니다. 대기 요청을 뷰 단위로 병합하는 스케줄러는 없습니다. 소비자가 최신 요청 ID로 늦은 결과를 폐기합니다.

### 응답과 검사

계약 용어는 고정된 프로토콜 이름으로 표현합니다. frame.ready는 FrameReady의 세션·세대·요청·뷰·분기·시각·렌더 옵션을 포함합니다. F0 확장 필드 payloadDigest는 PNG 전체의 소문자 SHA-256 64자리입니다. proofMac은 헤더와 요청 순서에 묶이며 클라이언트에서 확인하고 제거합니다. validBytes와 allocationBytes는 PNG 길이입니다. strideBytes 및 풀·버퍼·lease·쓰기 신호는 null, ownership=INLINE, writeComplete=true, releaseRequired=false, readCompletionMode=inline입니다. PNG는 top_left, BT.709 원색, sRGB, identity, full, straight, srgb-v1로 고정합니다. sourceModeRequested/Actual은 요청값, sourceWidth/Height는 패턴 크기, proxyGeneration=null, renderGraphVersion=pattern-v1, warnings=[]입니다. cacheHit는 PNG 재사용 여부입니다. engine-monotonic에서 renderStartedAtNs, writeCompletedAtNs, readySentAtNs를 기록합니다. 마지막 값은 소켓 쓰기 직전의 헤더 준비 시각입니다. 수신 완료 시각은 소비자 영역에 속합니다.

시험 인코더와 검사기는 8비트 RGBA, 비인터레이스, 필터 0, IHDR·IDAT 한 개·IEND, zlib 저장 블록(최대 65535바이트)만 지원합니다. 소비자는 헤더의 식별자와 시각, 바이트 수, SHA-256, 서명과 청크 CRC, IHDR와 요청 크기, 저장 블록의 길이와 보수, 행 크기, Adler-32, 모든 합성 픽셀과 끝 경계를 검사합니다. 해제 길이를 산출한 뒤에만 행 메모리를 확보합니다.

FrameConsumer.current를 최신 요청으로 갱신합니다. inspect는 해제 전에, submit은 모의 제출 직전에 세션과 연결, revision, seek·clock·media·view 세대, viewId, 표시 해시, 풀과 전송 방식, 요청 ID와 메타데이터를 대조합니다. still 목표, scrub 요청 ID, diagnostic 고정 비교, playback의 [presentAtNs, presentAtNs+duration)과 방향별 표시 이력을 검사합니다. 조기 도착은 Early로 보류하며 늦은 도착과 만료는 Late와 Expired로 구분합니다. Discard 열거형으로 세대 불일치, 대체 요청, 메타데이터, 해시, PNG 형식, 픽셀 오류를 구분합니다.

tests/frame.rs의 자식 프로세스 시험과 익명 소켓 시험은 tests/support/frame_cases.rs를 공유합니다. 파일 검사는 격리 시험 문서의 SHA-256과 수정 시각을 비교합니다. 합성 패턴과 제한된 PNG 경로에 대한 검증입니다. 기준 소스의 PNG 생성부와 의미 대조, 실제 합성·렌더와 Slint 표시, 일반 PNG 처리는 M08에 남습니다. 공유 메모리는 M06-09 범위입니다.

## M06-09

### 시험 경계와 권한

M06-09 당시 소유자 협상과 상태 투영의 활성 항목은 기존 7개와 `preview.shm_rgba8.v1`까지 8개입니다. 서버의 `owner.ui`와 `preview.read`를 모두 확인합니다. 보조 소비자는 승인된 F0만 요청할 수 있습니다. 저장, 실제 보조 도구 부여, 프로젝트 렌더, 화면 표시, 실제 GPU 완료와 F2·F3은 후속 범위입니다. 기준 커밋과 합성 의미를 대조하기 전까지 패턴은 이 격리 하네스 전용입니다.

기존 M06-01 와이어 형식이 기준입니다. 제어 연결에서 발급한 일회용 승인과 frame.hello를 사용하며 풀 요청과 lease 전이는 인증된 frame 채널로만 보냅니다. 제어 채널에서는 5초마다 오는 heartbeat를 명령 응답보다 먼저 받을 수 있습니다. Client가 서명과 순서를 확인해 별도로 보관합니다.

### 등록과 메모리

1. 01 frame.pool.request에 width, height, format=RGBA8을 보냅니다. 각 축 1~4096, 최대 8,847,360픽셀, 슬롯당 36 MiB입니다. strideBytes는 width × 4를 256바이트 경계까지 올립니다. allocationBytes는 strideBytes × height, validBytes는 strideBytes × (height − 1) + width × 4입니다. 프로토콜 layout과 검사된 크기로만 할당합니다.
2. 03 frame.pool.offer의 첫 바이트에 SCM_RIGHTS 한 묶음을 연결합니다. 0·1·2는 픽셀, 3은 동기화용 RO 핸들입니다. 각 객체는 128비트 이상 무작위 이름, shm_open 배타 생성, 0600, RW 및 RO 개방 직후 shm_unlink를 사용합니다. 수신 직후 CLOEXEC를 설정하고 소유권을 OwnedFd에 넘깁니다. 이름과 FD 번호는 JSON에 넣지 않습니다. 부분 전송 시 첫 성공 뒤 일반 쓰기로 이어갑니다. 송신자가 보낸 03은 거부합니다.
3. 수신자는 첫 바이트와 나머지 헤더·본문을 분리해 recvmsg로 읽습니다. 메시지 경계를 넘지 않습니다. 수신 시 메시지 종류와 FD 개수, 잘림 표시, 핸들 인덱스 순서, 길이, 접근 모드, UID와 레이아웃을 확인합니다. Darwin에서 짧은 보조 데이터 버퍼를 쓰면 잘린 권리가 보이지 않을 수 있어 수신 버퍼를 4 KiB로 고정합니다. 오류가 나면 수신한 FD를 닫습니다. mmap은 엔진 RW, 소비자 PROT_READ입니다. 매핑 뒤 전송용 FD를 닫습니다.
4. 제안 후 2초 안에 frame.pool.accept의 풀 ID와 세대가 일치해야 협상한 풀에 쓸 수 있습니다. 수락 전 재요청은 즉시 마지막 크기로 교체합니다. 150ms 병합은 사용하지 않습니다. 새 풀 발행 시 이전 풀의 신규 쓰기를 중단합니다. 기존 lease는 완료까지 유지합니다. 활성 풀과 회수 대기 풀은 각각 최대 1개, 작성 중 슬롯·동기화 영역을 포함한 합계 256 MiB입니다. 두 풀 모두 점유 중이면 BUSY입니다. 할당·협상 실패 시 F0를 요청할 수 있습니다.

### 게시와 읽기

엔진은 FREE→WRITING 예약 때 bufferGeneration을 올립니다. F0의 패턴 생성 함수와 키를 사용해 슬롯에 직접 행 단위로 쓰고 마지막 행을 포함한 패딩을 0으로 채웁니다. 한 번에 최대 1 MiB를 처리한 뒤 다음 이벤트 루프에서 이어 갑니다. 슬롯마다 같은 키가 남아 재작성을 생략한 경우에만 cacheHit=true입니다. 탐색·시계·뷰·연결·풀 세대는 전달 유효성 검사에 사용합니다. 별도의 엔진 전체 프레임 복사는 0회입니다.

동기화 매핑은 16 KiB입니다. 오프셋 0, 8, 16의 8바이트 정렬 AtomicU64에 슬롯 0, 1, 2의 세대를 네이티브 바이트 순서로 저장합니다. 초기값은 0입니다. 작성 완료 후 Release store, READY 공개, frame.ready, frame.acquire ACK, Acquire load 순으로 진행합니다. 소비자는 writeSignal과 bufferGeneration을 모두 대조하고 패딩을 검사하며 유효한 각 행을 한 번만 전용 RGBA 배열로 복사합니다. 소비자 API는 공유 슬라이스를 반환하지 않습니다.

01 frame.ready는 transport=f1, pixelFormat=RGBA8_UNORM, ownership=READY, writeComplete=true, releaseRequired=true, readCompletionMode=cpu_copy입니다. 세션·연결·풀·버퍼 세대, leaseId, writeSignal, 크기, 색, 시각, 품질과 진단 정보는 FrameReady를 따릅니다. top_left, BT.709, sRGB, identity, full, straight, srgb-v1을 사용합니다. 픽셀과 payloadDigest는 F1 메시지에 들어가지 않습니다. 시험에서 CPU 복사본 전체를 요청별 패턴과 대조합니다.

### 소유권과 재협상

- READY에서 frame.discard ACK로 FREE가 되거나, frame.acquire ACK로 READING이 됩니다. CPU 복사 후 frame.release로 반환합니다. 모의 GPU 시험에서는 READING에서 frame.submitted 승인 후 IN_FLIGHT가 되고, 모의 완료 시점의 GPU release로만 FREE가 됩니다. 미공개 WRITING은 취소할 수 있습니다.
- 전체 LeaseKey와 UUIDv7 operationId를 대조합니다. release에는 completionKind 및 readCompletedAtNs가 필요합니다. 최근 4,096개 전이에 대해 같은 ID·같은 본문은 같은 frame.ack을 반환합니다. 내용 충돌, 중복 반환이나 소유권 오류가 나면 해당 풀을 폐기합니다. 확인 대기 500ms에 같은 논리 요청을 한 번 더 보내고, 전체 2초 동안 확정할 수 없으면 프레임 연결을 닫습니다. 새 티켓으로 복구합니다. 정상 읽기는 2초를 넘겨도 소유권을 유지하고 후속 헤더에 read.delayed 경고를 냅니다.
- 세 슬롯이 모두 점유되면 BUSY로 응답합니다. 대기열은 만들지 않습니다. 소비자가 최신 요청을 골라 재시도합니다. 수락 전 크기 변경과 사용 중인 이전 풀 반환을 분리합니다. 프레임 연결·제어 연결의 종료나 교체, 권한 철회, 토큰 교체 확정, 세션 세대 변경은 기존 풀 쓰기 권한을 끝냅니다. 재접속은 새로운 UUID와 매핑을 사용합니다.
- Client::negotiate_pool → ReadPool::bind → receive → copy → FrameConsumer::submit 순서입니다. copy가 공유 픽셀을 읽기 전에 현재 요청과 시계를 검사합니다. 폐기 대상은 discard를 보냅니다. 복사본을 반환받으면 제출 직전 최신 상태와 시계로 submit을 호출합니다. CPU 복사 완료에 따른 반환과 화면 채택 판정은 독립적입니다. 대기·만료, 역방향, 여전히 유효한 세션·연결·버전·표시 옵션, 스크럽 목표와 진단 일치 등은 기존 소비자 검사를 사용합니다.

### 검증과 성능

tests/frame_f1.rs는 자식 엔진과 POSIX 공유메모리를 사용합니다. tests/support/f1_cases.rs는 이 경로와 익명 Unix 소켓 쌍의 공통 하네스입니다. 후자에는 시험 전용으로 0600 임시 파일을 열고 즉시 unlink한 뒤 매핑합니다. 실제 shm_open 권한 시험은 shared_memory::read_only가 별도로 수행합니다. 익명 소켓에서 ACK 유실 1회·2회를 주입합니다. 자식 통합 시험은 채널의 단독 소유권을 일회용 프로세스에 넘기고 종료시킵니다. 실제 GPU 참조는 모의 전이로 검사합니다.

엔진과 예제를 같은 프로필로 빌드합니다. 벤치는 examples/pattern.json을 읽고 전후 바이트를 대조합니다. 제어 heartbeat와 요청은 Client가 구별합니다.

```sh
export CARGO_HOME="$PWD/.cargo-home" CARGO_TARGET_DIR="$PWD/target" TMPDIR="$PWD/tmp"
export RUSTUP_TOOLCHAIN=1.97.0 CARGO_BUILD_JOBS=4
cargo build --offline --release -p montacut-engine-process --bin montacut-engine --example f1_bench
cargo run --offline --release -p montacut-engine-process --example f1_bench
```

1920×1080, 각 경로 준비 100회와 본 측정 1,000회입니다. 매회 프레임을 바꾸고 캐시 미스를 확인합니다. CLOCK_MONOTONIC_RAW의 공통 시각을 사용합니다. F1은 writeCompletedAtNs부터 acquire 왕복을 포함해 CPU 이미지 복사가 끝나는 시점까지 측정합니다. F0는 renderStartedAtNs부터 패턴 작성, PNG 인코딩·전송·복호·검증·복사까지 측정합니다. 동일 구간 비교에는 양쪽 요청 시작부터 모의 제출까지의 p95를 사용합니다. F1 총시간에는 release ACK도 포함합니다. FPS는 순차 사이클 1,000건을 합산한 값입니다. 각 분포의 중앙값·p95·p99·최댓값과 8ms, 50%, 33fps 목표 충족 여부를 출력합니다.

격리 소켓 비교는 `cargo test --offline --release -p montacut-engine-process --lib mapped_bench -- --ignored --nocapture`로 실행합니다. 이 측정은 같은 프로세스의 두 끝점과 시험 매핑을 사용합니다. 실프로세스·POSIX 경로 수치와 M08 실제 화면 판정은 별도 검증 대상입니다. 실합성, 기준 소스 1ed1537의 의미 대조, Slint 이미지 표시, 실제 GPU fence, F2/F3는 후속 단계입니다.

실제 엔진을 사용하는 프로세스 게이트에는 경로형 UDS bind와 POSIX shm_open 권한이 필요합니다. 격리 시험 자식 종료 검사는 단독 프레임 소켓을 가진 프로세스를 대상으로 합니다. D17의 60초 제어 진행 시험은 tests/support/frame_cases.rs의 F0 송신 포화 시나리오입니다. F1에서는 3개 lease 점유, 제어 ping, 2초 지연 경고, 완료 후 반환을 검사합니다. D11의 20회는 크기 한도 위반을 사용합니다. 보조 데이터 잘림 회귀 시험은 Darwin이 숨은 FD를 설치하지 않도록 전체 권리 묶음을 받은 다음 MSG_CTRUNC 플래그를 주입합니다. 시험별 실제 실행 결과와 샌드박스 밖에서 남은 항목은 verification.log에 기록합니다.

이번 샌드박스에서는 경로형 UDS 기동이 BindDenied, POSIX 객체 생성이 EPERM으로 종료됐습니다. 익명 소켓·즉시 삭제 파일 매핑으로 측정한 릴리스 결과는 다음과 같습니다.

| 구간(ms) | 중앙값 | p95 | p99 | 최대 |
| --- | ---: | ---: | ---: | ---: |
| F0 패턴 시작 → PNG 복원·검증 완료 | 107.124 | 118.378 | 123.812 | 226.653 |
| F0 요청 → 모의 제출 | 107.241 | 118.484 | 123.939 | 226.785 |
| F1 게시 → 전용 복사 완료 | 0.260 | 0.292 | 0.315 | 0.439 |
| F1 요청 → 모의 제출 | 5.717 | 5.905 | 6.177 | 16.721 |

동일 구간 p95 개선율 95.02%, 순차 173.47fps입니다. 실프로세스 측정은 기동 단계에서 중단되어 표본이 0건입니다.

## M06-10

격리 시험 문서용 호환 표면입니다. 기준 1ed1537과 기존 실제 호출의 전수 대조는
미완료입니다. 실도구 부여, 실문서 열기·변환·저장과 공개 승인은 보류합니다.
W1 대응표와 미충족 목록은 별도 인수합니다. W1-D~F에서 도구 동등성과 전환,
W1-G에서 기존 경로 폐기, 공식 P01~P12에서 공개 후보 승인을 판정합니다.
별도 실행 환경과 데이터 영역을 사용합니다.

### 시작 모드와 권한

모든 모드에서 UDS는 control.sock과 frame.sock 두 개입니다.
모드는 격리 엔진에 허용되는 실행 구성을 나타냅니다. 기본 시작 뒤 인증된
제어 요청으로 브리지 호출 또는 호환 모드를 명시합니다. 별도 CLI 플래그는 없습니다.

| 모드 | TCP | HTTP | MCP |
|---|---:|---|---|
| 기본 | 0 | 없음 | 없음 |
| headless | 0 | 없음 | 없음 |
| 진단 | 0 | 없음 | 없음 |
| MCP 브리지 | 0 | 없음 | 아래 두 도구 중 승인 범위 |
| HTTP 호환 | 1 | 아래 6개 | HTTP 경로 없음 |

소유자가 인증된 제어 연결에서 `Client::enable_http(OptIn::new("127.0.0.1:0".parse()?)?)`를
호출합니다. 주소와 별도 임의 Bearer는 기존 서명·봉인 응답을 통해 메모리로 전달합니다.
다른 시험 주체는 자신의 제어 연결에서 `http_ticket()`으로 해당 주체 전용 Bearer를
받습니다. 발급은 기존 역할·scope에 귀속합니다. 소유자 연결 종료나 회전 시 리스너를
회수합니다. 보조 연결 종료, 회전, 재발급, 만료, 철회 시 해당 권한을 폐기합니다.
다음 제어 루프에서 UDS를 먼저 처리하고 HTTP를 폴링합니다. 완전한 요청을 받았을 때
현재 키·연결·scope를 다시 확인합니다. 인증 관리와 역할 변경은 호환 표면에서 미등록입니다.

| HTTP 검사 | 수락 조건 또는 오류 |
|---|---|
| 바인드와 Host | 127.0.0.1:0만 구성 가능. 실제 숫자 IPv4와 할당 포트가 일치해야 함. IPv6 미지원 |
| 인증 | 별도 Bearer를 기존 고정 시간 비교기로 검증. 실패 시 일반 오류만 반환 |
| 브라우저 | Origin, Cookie, OPTIONS 거부. CORS 허용 헤더와 리디렉션 없음 |
| 요청 | HTTP/1.1, 정확한 메서드와 경로, POST application/json. 중복 헤더·중복 JSON 키·전송 인코딩·쿼리·절대 URI·경로 인코딩 거부 |
| 한도 | 헤더 64 KiB, 본문 1 MiB, JSON 응답 4 MiB, 동시 8개, 연결당 5초·요청 1개. PNG는 기존 F0 한도 |
| 오류 | 잘못된 입력 400, 인증 401, 정책 403, 미등록 404, 메서드 405, 크기 413/431, 형식 415. 명령 결과는 원래 구조를 유지 |

### 격리 라우트 대응표

| 경로 | 연결 대상 |
|---|---|
| POST /api/command/execute | 수동 편집, 원자적 Batch, Undo/Redo, 검토 적용. 검증된 공통 명령과 Dispatcher |
| POST /api/command/status | 본인 명령 원장 조회 |
| GET /api/bootstrap | ProjectRead를 재검사한 현재 투영과 세션·리비전·순서. 대형 투영은 기존 UDS 분할 조회 사용 |
| POST /api/preview/frame.png | PreviewRead, F0 요청 검증과 공통 비동기 PNG 작업. 시험 패턴 |
| POST /api/recipe/plan | 현재 문서 복사본에서 편집과 Batch 분석 |
| POST /api/recipe/apply | 계획 검증 후 원래 commandId로 공통 명령 제출 |

프로젝트 열기·저장은 실문서 보류, 파형·썸네일은 파생 서비스 미구현,
재생은 M09, MP4 출력은 실엔진 대조 이후, UI 설정은 앱 내부 처리로 미등록입니다.
그 밖의 비공개·진단 전용 경로와 도구는 등록하지 않습니다.

인증된 UDS의 `adapter.mcp` 요청은 `request` 안에 JSON-RPC 2.0 객체 하나를 받습니다.
`tools/list`는 ProjectEdit 주체에게 command.execute, ProjectRead 주체에게
command.status를 표시합니다. `tools/call`은 arguments의 type과 이름을 대조하고
서버의 역할·클라이언트·scope를 재검사합니다. 명령 결과는 structuredContent에 보존합니다.
일반 자동 편집, 색 변환, 타이틀, 작업 흐름 후보는 각각 계획기·목록·그래픽 서비스·작업
서비스가 없어 제외합니다. 실행 가능한 명령 종류와 비활성 사유는
[src/public_boundary.rs](src/public_boundary.rs)의 KINDS, DISABLED에 동결했습니다.

`recipe.plan`은 projectId, sessionGeneration, 미디어 세대, baseRevision, 대상 및
원래 봉투를 연결별로 묶습니다. `recipe.apply`는 엔진이 발급한 계획의 무결성을 확인하고
기존 Dispatcher에서 권한, 멱등성, 리비전, 모든 하위 명령과 참조를 다시 검사합니다.
저장이나 허용 범위 밖 작업이 포함되면 후보 전체를 버립니다. 검토가 필요한 편집은
ReviewPending 결과와 기존 review.apply 승인을 사용합니다. 자동 계획 생성은 보류합니다.

### 공개 경계 검증

`public_boundary::surface(mode)`와 `gate(&surface)`로 등록 목록, 중복, 비활성
항목과 M06-12 기준 capability 11개를 검사합니다. §3.5~3.6의 `negotiate_capabilities`는
필수 요청과 사용 가능한 선택 요청만 활성 목록에 넣습니다. 기본 `Access::connect`는
두 목록이 비어 있어 응답도 비어 있습니다. adapter 시험은 `KNOWN_CAPABILITIES` 전체를
선택 요청으로 넣고 다시 서명해 활성 11개와 저장 기능의 비활성 사유를 확인합니다.
루트에서 `bash -n scripts/public-boundary-gate.sh` 후
`scripts/public-boundary-gate.sh "$BOUNDARY_DENY_FILE"`을 실행합니다.
스크립트는 PATH의 python3.14부터 python3.11까지, /opt/homebrew/bin/python3,
/usr/local/bin/python3, PATH의 python3 순으로 Python 3.11 이상과 tomllib 사용 가능 여부를 확인합니다.
사용 가능한 인터프리터가 없으면 stderr에 이유를 한 줄로 출력하고 코드 2로 종료합니다.
검사 결과는 PASS(0) 또는 FAIL(1)입니다. 골격 밖의 UTF-8 고정 문자열 목록에 한 줄에 하나씩
기록하며 빈 줄과 # 주석은 무시합니다. 대소문자를 구분하지 않습니다.
소스·시험·픽스처·README·스크립트와 Cargo manifest를 검사하고 실패 위치만 출력합니다.
시험 명령은 `cargo test --offline -p montacut-engine-process --no-fail-fast`입니다.

| 증빙 | 이 단위에서 판정 가능한 범위 |
|---|---|
| B02·B03·B08·B11, E06·E07 | 격리 모듈, HTTP 등록표, 도구 발견·직접 거부, capability 및 명령 열거. 런타임은 실소켓 재실행 필요 |
| B01·B04·B05·B09 | 외부 목록 대조, 의존성·빌드 설정·전체 스키마는 별도 인수. 스크립트는 골격 파일 범위 |
| B06·B07·B10·B12, E08·E10 | 공개 바이너리, 리소스, 독립 환경의 깨끗한 빌드, 문서와 배포 이력 검증 대기 |
| B17·E09 | 시험 주체와 합성 문서로 결과·재전송·원자성 검증. 승인된 실제 도구 검증 대기 |
| P01·P02 | 기존 저장소 FAIL 유지, 의존성 PASS 유지 |
| P03·P04·P05·P06 | 빌드 환경, 기능 목록, 번들, 바이너리 PENDING |
| P07 | API 목록과 거부 시험 부분 증빙, 공식 판정 PENDING |
| P08·P09·P10·P11·P12 | 자료, 문서, 독립 실행, 서명, 독립 검수 PENDING |

M00 §3의 P03·P08·P09 선행 실패 기록은 별도 해소 증거가 필요합니다.
이 표의 PENDING은 이번 단위의 인수 대기 상태입니다.

## M06-11

### 읽기 전용 검사

제어 채널의 두 `project.open` 형식과 복사본 재열기는 같은 문서 판독기와
Projection 검사를 통과해야 세션을 만듭니다. 이미 열린 세션과 다른 문서의 충돌은
BUSY입니다. 최초 버전 검사는 배타 잠금보다 앞섭니다. 세션 초기화는 메모리의
현재 버전 투영을 다시 검증합니다. 파일 복구·자동저장·저장 세대 로더는 없습니다.
어댑터와 Batch는 열기·저장 하위 작업을 실행 전에 거절합니다.

| schemaVersion | project.open |
| --- | --- |
| 정확히 `0.2.1` | 참조와 구조 검증 후 정상 열기 |
| 정확히 `0.2.0` | SCHEMA_CONVERSION_REQUIRED, REQUEST_CONVERSION_CONSENT |
| `0.1`, `0.1.9`, `0.2.2`, `0.2.10`, `0.2`, `v0.2.1`, 기타 미지원 문자열 | SCHEMA_UNSUPPORTED |
| 누락, 빈 문자열, 타입 오류, 손상·중복 키·불완전 JSON | INVALID_ARGUMENT |

기존 세션 시험의 `0.1` 기대값을 §8.3에 맞게 SCHEMA_UNSUPPORTED로 수정했습니다.
변환 가능한 정확한 구버전만 동의를 요청합니다.

### 인증된 제어 메시지

소유자 UI와 project.lifecycle 권한을 서버가 확인합니다. 기존 proofMac 검증을 마친
본문에서 아래 필드만 받습니다. 공통 필드는 문자열 type과 UUIDv7 requestId입니다.
UUID는 정규 36자, digest는 원문 바이트 SHA-256의 소문자 16진수 64자입니다.
경로 참조는 UTF-8 절대경로 1~4096바이트, 파일명 1~255바이트입니다.
빈 성분, 점·상위 이동 성분, 역슬래시, NUL, 끝 구분자, 이름 내 연속 점을 거절합니다.
경로는 제어 요청 안에서만 전달합니다. 응답·오류·원장에는 경로를 싣지 않습니다.

| type | 공통 필드 이외의 요청 필드 | 성공 응답의 주요 필드 |
| --- | --- | --- |
| project.inspect | sourceRef 문자열 | conversion.proposed, code=SCHEMA_CONVERSION_REQUIRED, conversionId UUID, sourceProjectId 문자열 1~256바이트, sourceSchemaVersion=0.2.0, targetSchemaVersion=0.2.1, sourceDigest, expiresAt |
| conversion.decline | conversionId UUID | conversion.declined |
| conversion.consent | conversionId UUID, sourceDigest, destinationRef 문자열 | conversion.consented, consentId UUID, expiresAt |
| conversion.apply | commandId UUIDv7, conversionId UUID, sourceDigest, destinationRef 문자열, consentId UUID | conversion.applied, commandId, replayed 불리언, projectId UUID, targetSchemaVersion=0.2.1 |

응답은 requestId를 돌려줍니다. expiresAt은 Unix 밀리초의 10진 문자열이며
서버는 단조 시계로 제안과 동의 각각 300초를 검사합니다. 소유자당 제안 하나를
유지합니다. 재검사·거부·만료·소비 후에는 이전 동의를 쓸 수 없습니다.
동의는 소유자, 열린 원본의 장치·inode, 문서 해시, 선택 세대 해시 목록(빈 배열),
고정 대상 버전, 열린 부모의 장치·inode, 목적지 이름에 묶입니다.
현재 엔진의 열기 원장은 commandId로 발급자와 요청 해시를 먼저 확인합니다.
해시 입력에서는 requestId만 뺍니다. 동일 요청은 기존 성공·오류를 replayed=true로 반환하고
다른 내용은 COMMAND_ID_REUSED입니다. 신규 예약 후 동의를 한 번 소비하고
실패도 기록합니다. 원장은 프로세스 수명과 기존 보존 한도를 따릅니다.
재시작하면 이전 동의는 소멸합니다. 열린 세션이 있으면 신규 적용은 BUSY입니다.

M06-11 당시 소유자가 요청할 수 있던 capability는 `schema.convert_copy.v1`을 포함해 9개입니다.
`project.save.v1`은 비활성입니다. HTTP·MCP·레시피에 변환 작업을 등록하지
않습니다. 프레임 채널과 보조 자격으로는 동의를 발급하거나 소비할 수 없습니다.

### 합성 문서와 게시

격리 작업 폴더 tmp 내부의 단일 일반 파일만 허용합니다. 변환 입력에는
`syntheticFixture: true`가 필요합니다. 링크와 기존 sourceProjectId, 미지원
requiredFeatures를 거부합니다. 새 projectId를 발급하고 sourceProjectId에
이전 ID를 넣습니다. schemaVersion을 0.2.1로 바꾸고 나머지 값은 원본 토큰을
보존합니다. 중첩 메타데이터와 소수 리터럴도 유지합니다. 미디어는 참조만 유지하며
검증 범위는 투영의 내부 ID 관계입니다. 외부 미디어 파일을 복제하거나 열지 않습니다.

동의 시점, 적용 시작과 게시 직전에 경로를 다시 열어 원본 식별자·해시와
목적지 부모·이름을 확인합니다. 목적지는 디렉터리 FD 기준으로 검사합니다.
공간은 출력 크기와 64 KiB 여유를 요구합니다. 같은 디렉터리에서 0600 임시 파일을
배타 생성하고 두 부분을 쓴 뒤 sync_all, 바이트 재독, 참조 검증을 수행합니다.
linkat으로 새 이름을 배타 게시하고 임시 이름을 제거한 뒤 부모를 동기화합니다.
게시 후 복사본의 inode·내용·투영과 원본 해시를 다시 확인합니다.
임시 이름이 바뀌면 기존 이름의 다른 inode를 지우지 않습니다. 게시 후 동기화나
재검증에 실패하면 오류를 반환합니다. 이미 생긴 최종 이름은 보존합니다.
적용 성공 뒤에는 세션이 비어 있습니다. 반환된 ID와 일치하는 복사본을
기존 project.open과 bootstrap으로 확인합니다. 원본은 다시 동의가 필요합니다.

| 장애 지점 | 복구 판정 |
| --- | --- |
| 검사 직후·동의 직후 | 프로세스 종료 시 메모리 상태 소멸, 신규 파일 없음 |
| 임시 쓰기 중·검증 중·게시 직전 | 오류 반환 시 소유한 임시 이름 정리, 강제 종료 시 숨은 임시 파일이 남을 수 있음. 최종 이름 없음 |
| 게시 직후 | 최종 이름을 검증하고 재게시하지 않음. 강제 종료 시 임시 이름과 최종 이름이 같은 inode를 가리킬 수 있음 |
| 공간 부족·검증 실패·목적지 선점 | 원본 및 기존 파일 보존. 새 검사와 동의 필요 |

강제 종료 후 자동으로 임시 파일을 찾아 지우는 작업은 없습니다. 재시작 후
기존 결과는 project.open으로 검증합니다. 프로세스 재시작을 가로지르는 원장 복구,
전원 차단에 대한 내구성 및 외부 프로세스가 마지막 검사 직후 원본을 쓰는 상황까지
검증한 범위는 아닙니다. 큰 문서 검사·동기화 동안 제어 루프에서 동기 I/O가 발생합니다.

### 시험 대응과 한계

| 항목 | 재현 시험과 판정 |
| --- | --- |
| E01·23 | exact_versions_and_malformed, conversion_wire_pair에서 구버전 열기·우회 거부, 원본 해시·mtime·항목 수 확인 |
| E02·E05·23 | clock_and_decline에서 거부 후 31초와 제안·동의 각각 300초를 모의합니다. 호출 0, 원본 쓰기 0, 신규 세대 0을 확인합니다. |
| E03·24 | conversion_wire_pair와 tests/conversion.rs가 같은 시나리오로 복사본 한 개, 원본 유지, 재전송·ID 충돌, 재열기와 bootstrap을 검사합니다. |
| E04 | failures_and_recovery, crash_stages에서 6단계 반환 오류와 별도 자식 6회 SIGKILL, 공간 부족, 정상 세대 표본 보존을 검사합니다. |
| 25 | before_link_races와 invalid_destinations_and_binding이 파일 교체, 동일 inode 내용 변경, 부모 교체, 선점, 링크와 동의 재사용을 검사합니다. |
| 권한 | http_and_adapter_denials, conversion_control_only, conversion_wire_pair가 라우터·브리지·레시피·보조 자격·Batch를 검사합니다. |

기준 1ed1537의 store.rs·migrate.rs·세션 스냅샷·실제 세대 형식 대조 후 규칙을
다시 확정해야 합니다. 실제 변환은 프로젝트별 사장님 명시 동의가 필요합니다.
실제 세대 대조·저장 기능은 보류합니다. 원본과 복사본 모두 자동저장 타이머와
저장 경로가 없습니다. 실프로세스 검증 상태는 verification.log에 기록합니다.

## M06-12

작업은 `job.progress.v1`과 `job.cancel.v1`을 모두 협상합니다. 기본 Client는 두 역량을 요청합니다.
`render.start`는 앱과 같은 Rust MP4 출력기를 사용합니다. 별도 `render.mp4.v1` 협상 항목은 추가하지 않습니다.
분석·프록시, 원본 미디어 파이프라인이 없는 문서, 효과나 자막이 있는 문서는 `CAPABILITY_UNAVAILABLE`로 거부합니다.

### 호출 형식

기존 인증 제어 채널을 사용합니다. 명령은 `command.execute` 공통 봉투를 따릅니다.
접수 제한은 5초입니다. 응답을 잃으면 같은 세션과 발급자로 `command.status`를
조회하거나 같은 commandId로 재전송합니다. 대기열 등록과 원장 완료는 같은
제어 루프에서 처리합니다. HTTP와 MCP의 기존 command.execute에서 시작과 취소를 지원합니다.
레시피는 render.start 계획 시 목적지와 문서만 검사하며 적용 시 같은 명령을 실행합니다.
배치 내부에서는 편집만 허용합니다. MCP 브리지는 command.status로 본인 명령 결과를 확인합니다.

| 요청 | 필수 입력 | 결과 |
|---|---|---|
| render.start | commandId, baseRevision, args.destinationRef 문자열 하나 | command.result의 jobId와 affected.jobState |
| job.cancel | commandId, args.jobId UUID 하나. baseRevision은 null 허용 | 같은 jobId와 CANCEL_REQUESTED |
| job.list | type, requestId UUIDv7 | job.list.result의 requestId, jobs 배열 |
| job.get | type, requestId UUIDv7, jobId UUID | job.get.result의 requestId, job 객체 |

추가 인자와 잘못된 타입은 거부합니다. 접수는 Committed, changed=false이고
sequence와 newRevision은 null입니다. 재전송은 최초 결과의 식별자와 원장에 반영된
종료 상태를 돌려줍니다. 다른 내용의 ID 재사용은 COMMAND_ID_REUSED입니다.
발급자가 다르면 PERMISSION_DENIED입니다. 접수·취소·진행 통지는 편집 리비전,
상태 이벤트 순번과 실행 취소 이력에 영향을 주지 않습니다.

destinationRef는 UTF-8 절대경로로 최대 4,096바이트입니다. 엔진이 지정한 작업 루트 안으로 제한합니다. 부모는 이미 존재해야 합니다. 심볼릭 링크,
비어 있는 경로 요소, 점 경로, 역슬래시, NUL, 기존 목적지를 거부합니다.
마지막 이름은 1~255바이트이며 연속된 두 점과 내부 임시 이름 접두사를 금지합니다.
목적지 원문은 명령 비교용 해시에만 반영합니다. 응답에는 절대경로가 없습니다.

### 진행과 접근 범위

| 현재 상태 | 가능한 다음 상태 |
|---|---|
| QUEUED | RUNNING, CANCEL_REQUESTED |
| RUNNING | SUCCEEDED, FAILED, CANCEL_REQUESTED |
| CANCEL_REQUESTED | CANCELLED, 정리 실패 시 FAILED |
| 재기동 시 확인되지 않은 기록 | INTERRUPTED |
| SUCCEEDED, FAILED, CANCELLED, INTERRUPTED | 종료 |

job.progress 통지, 목록 원소와 단건 요약은 같은 구조입니다.

| 필드 | 형식 |
|---|---|
| type, jobId, jobKind | job.progress, UUID, render.start 또는 analysis.sound_alignment |
| jobSequence, completedUnits, totalUnits, sourceRevision | 부호 없는 십진 문자열 |
| state, stage, cancellable | 위 상태명, 현재 단계명, 취소 가능 여부 |
| progress, estimatedRemainingMs | 완료 비율 0~1 또는 null, 추정 시간 null |
| resultRef | 성공 시 name, size 십진 문자열, digest SHA-256. 그 외 null |
| error | 실행 오류는 구조화 오류, 중단은 code와 temporaryCleaned, 그 외 null |

작업별 순번은 1부터 증가합니다. 중간 통지는 100ms 이상 간격으로 압축하며
단계 변경과 종료 통지는 즉시 큐에 넣습니다. 느린 연결에 통지가 512개 이상
밀리면 신규 접수를 BUSY로 제한합니다. 연결이 끊기면 목록이나 단건 조회로
복구합니다. 인증된 응답 사이에 heartbeat, 상태 이벤트, 작업 통지가 섞일 수 있습니다.
작업 통지는 별도의 상태 sequence를 소비하지 않습니다.

주 앱은 전체, 보조 클라이언트는 본인이 시작한 작업만 볼 수 있습니다.
읽기에는 project.read가 필요합니다. job.get은 보이지 않는 ID와 없는 ID에
JOB_NOT_FOUND를 반환합니다. bootstrap의 jobs.items에는 활성 작업만 넣습니다.
시작에는 render.start, 본인 취소에는 job.cancel.own, 다른 사람의 작업 취소에는
job.cancel.any가 필요합니다. 인증된 역할과 실제 연결을 기준으로 검사합니다.

### 실행과 게시

- 한 번에 1건을 쓰고 접수 순으로 4건까지 대기합니다. 초과 시 재시도 가능한 BUSY를 원장에 기록합니다. 같은 commandId로는 처음 거부를 재생합니다.
- durationFrames는 1~65,536입니다. 접수 시 목적지에 1 MiB 이상 여유 공간이 있어야 합니다. 최종 크기는 인코딩 후 결정됩니다.
- 접수 시점의 문서와 리비전을 고정합니다. 별도 스레드가 원본 영상을 합성하고 오디오를 믹싱합니다. FFmpeg와 FFprobe는 열린 파일의 fd: 프로토콜을 사용합니다. H.264 영상과 48 kHz 스테레오 AAC의 시작점·길이·디코딩 개수를 확인하고 실제 파일의 SHA-256을 계산합니다.
- 대기 취소는 쓰기를 시작하지 않습니다. 실행 중 취소는 믹싱, 프레임 처리, 검증 및 해시 계산에서 확인하고 작업 스레드와 임시 파일을 정리한 뒤 CANCELLED를 통지합니다.
- 같은 디렉터리에 0600 임시 파일을 배타 생성하고 동기화합니다. 부모와 임시 파일의 장치·inode, 출력 길이를 재확인합니다. 최종 게시의 판정점은 덮어쓰기를 허용하지 않는 linkat입니다. 게시와 취소는 한 제어 루프에서 직렬화합니다. 취소 수락 후에는 게시 경로에 진입할 수 없습니다. 게시 후 취소는 JOB_NOT_CANCELLABLE입니다.
- 게시 뒤 임시 이름을 제거하고 디렉터리를 동기화합니다. 게시가 확정된 후 정리에 실패하면 성공 결과에 cleanupPending을 표시합니다. 실패하거나 취소된 작업은 자신이 소유한 inode만 정리합니다.
- 종료 시각이 최신인 256개와 24시간 중 먼저 도달하는 기준으로 상세 요약을 없앱니다. 미완료 항목은 보존합니다. 접수 원장에서 명령이 유지되는 동안 affected.jobState로 종료 상태를 확인할 수 있습니다.

### 중단과 재기동

시작자 연결이 끊겨도 작업을 진행합니다. 주 앱 유실 시 보조 변경을 차단하고
기본 30초 유예가 지나면 활성 작업을 취소합니다. 정상 종료 시에도 게시 전에
남은 작업을 중단합니다. fixture 루트의 0600 저널에는 작업 ID, 리비전, 단위 수,
상대 부모 위치와 디렉터리·임시 파일 식별자만 기록합니다. 파일 잠금을 획득한
엔진만 정리합니다. 재기동 시 주 앱에서 INTERRUPTED로 조회할 수 있습니다.
이전 세션 원장과 인증 정보는 재사용하지 않습니다.

복구는 같은 fixture 루트의 저널만 한 차례 검사합니다. 잠금은 같은 파일 시스템의
협조하는 엔진에 적용됩니다. 잘못된 저널, 바뀐 디렉터리, 확인할 수 없는 inode는
임의로 삭제하지 않습니다. 임시 파일 생성과 inode 기록 사이의 강제 종료에서는
수동 정리가 필요할 수 있습니다. 게시 직후 저널 삭제 전에 죽으면 완성 파일이
이미 존재할 수 있습니다. 이 경우에도 확인되지 않은 결과는 INTERRUPTED로 표시하며
자동 재실행과 기존 파일 교체를 금지합니다. 실제 런타임 복구와 전원 장애 후
완료 판정은 후속 단위에서 재확정합니다.

| 계약 시험 | 실행 경로와 확인 대상 |
|---|---|
| 21 | vector_21, unread_job_acknowledgement. 응답 유실, 재접속, 목록·단건·원장 ID 일치, 편집 전 프레임 색상과 실제 파일 digest 비교 |
| 22 | vector_22, publication_and_cancel_at_same_boundary, concurrent_cancel_and_publish_keep_one_terminal_event. 게시 순서 양쪽과 경쟁 시 종료 이벤트 한 건, 최종 파일 존재 여부 |
| 별도 회귀 | job_control_pairs는 인증된 소켓 쌍에서 공통 사례를 실행합니다. tests/job.rs는 엔진 자식을 직접 시작하여 정상 종료, 강제 종료, 재기동 및 살아 있는 다른 엔진의 잠금을 추가로 확인합니다. |

실행 환경별 결과는 [검증 기록](verification.log)에 있습니다.
