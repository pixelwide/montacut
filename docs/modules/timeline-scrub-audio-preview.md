# INTEGRATION — timeline-scrub-audio-preview

DOM·프레임워크·Node API 의존 없는 순수 ESM 모듈. 시간 단위는 초(floating point)이며, 입력은 변경하지 않고 모든 함수는 예외 대신 `{ ok, reason, message }` 결과를 반환한다.
스크럽 상태 전이(`begin/move/end/cancel`)와 미리듣기 구간 계산(`computeScrubAudioPreview`)이 같은 계산을 공유하므로, UI 미리보기와 AI/API·레시피 판정이 항상 일치한다.

## 파일
- `src/modules/timeline-scrub-audio-preview.mjs` — 순수 상태 전이·구간 계산·AI 명령/레시피 모듈
- `src/modules/timeline-scrub-audio-preview.test.mjs` — `node --test` 54개 테스트
- `node-test.log` — `node --test` 전원 통과 로그 (tests 54 / pass 54 / fail 0)

## 본체 연결 지점
1. **세션 생성**: 타임라인 진입 시 `createScrubSession({ scrubId, position: playhead, playing, timeline: { start: 0, end: duration }, options })` → `session`.
   - `options`는 기본값(`minDuration 0.08`, `maxDuration 0.4`, `baseDuration 0.16`, `velocityGain 0.05`, `behindRatio 0.25`)을 쓰고 필요 시 일부만 덮어쓴다.
2. **포인터 다운(스크럽 시작)**: `beginScrub(session, { position, now })`
   - `event.pausedPlayback === true`이면 본체 플레이어를 일시정지한다(`session.playing === false`). 원래 재생 상태는 `session.wasPlaying`에 보관된다.
   - 드롭·클릭 핸들러에서는 `beginScrub`를 호출하지 않고 기존 재생 상태만 유지하면 재생이 새는 것을 막는다.
3. **포인터 이동(스크럽 중)**: `moveScrub(session, { position, now | dt, velocity?, tracks })`
   - `preview.token`이 새 미리듣기 토큰, `preview.supersedesToken`이 직전 토큰이다. 직전 미리듣기를 중지하고 `preview.shouldPlay === true`일 때만 `preview.segment.start ~ end` 구간을 재생한다(마지막 위치만 유효).
   - `preview.duplicate === true`이면 같은 위치·같은 가청 트랙의 반복 이벤트이므로 재생하지 않는다(`shouldPlay:false`, 토큰 유지).
   - `preview.overlapsPrevious`/`preview.overlap`으로 직전 구간과의 겹침을 알 수 있다.
4. **포인터 업(스크럽 종료)**: `endScrub(session, { position?, now })`
   - `event.stopPreview === true`로 미리듣기를 중지하고, `event.resumePlayback === true`이면 본체 재생을 재개한다. 최종 플레이헤드는 `playback.position`.
5. **취소(Esc·드래그 취소 등)**: `cancelScrub(session)`
   - `event.position === session.startPosition`으로 복귀하고 `event.resumePlayback`으로 원래 재생/정지 상태를 복원한다.
6. **트랙 매핑**: 본체 트랙을 `{ id, kind, locked?, muted?, clips?: [{ id, start, end|duration, locked?, muted? }] }`로 전달한다.
   - `locked` 트랙 → `LOCKED_TRACK`, `muted` 트랙 → `MUTED_TRACK`, 자막/텍스트 등 비오디오 트랙 → `NON_AUDIO_TRACK`으로 `preview.skippedTracks`에 기록되고 `preview.tracks`/`highlights`에서 제외된다(우선순위: locked → muted → non-audio).
   - 잠긴/음소거 클립은 `preview.skippedClips`에 기록되고 파형 하이라이트 클립에서 제외된다.
7. **아이콘 중심 UI**: `preview.visual`은 텍스트 없이 `mode:'icon'`, `showText:false`, `playhead: { visible, position, icon:'playhead' }`, `waveform: { highlighted, start, end, trackIds, icon:'waveform' }`만 제공한다. 스크럽 중에는 재생 헤드와 파형 강조(`highlights`)만 렌더하면 된다.
8. **AI/API·레시피**:
   - `executeScrubAudioCommand(input, { op, params })` — `op`: `scrub.create | scrub.begin | scrub.move | scrub.end | scrub.cancel | scrub.preview` (짧은 이름 `begin`/`move`/`end`/`cancel`/`preview`도 허용). `input`은 `{ session, tracks, timeline, options, position, playing, scrubId, now }`.
   - `runScrubAudioRecipe(input, steps)` — `{ op, params }` 배열을 순서대로 실행하며 `session`을 이어 전달한다. 첫 실패에서 중단하고 `failedStep`, `results`, `session`, `preview`를 반환한다.

## API 요약
- 상수: `SCRUB_AUDIO_PREVIEW_VERSION`, `SCRUB_PHASES`, `SCRUB_DIRECTIONS`, `SCRUB_SKIP_REASONS`, `SCRUB_REASONS`, `DEFAULT_SCRUB_AUDIO_OPTIONS`, `SCRUB_AUDIO_ICONS`, `SCRUB_AUDIO_PLATFORM`, `SCRUB_AUDIO_OPERATIONS`
- 상태 전이: `createScrubSession(input)` → `{ ok, session }`, `beginScrub(session, input)`, `moveScrub(session, input)`, `endScrub(session, input)`, `cancelScrub(session, input?)`, `getScrubPlayback(session)`
- 구간 계산: `computeScrubAudioPreview({ position, previousPosition?, direction?, velocity?|speed?, dt?, timeline?, options?, tracks? })`
- AI: `executeScrubAudioCommand(input, command)`, `runScrubAudioRecipe(input, steps)`

### 입력 계약
- `timeline`: `{ start?: number(0), end?: number|null }` — `end`가 `null`/생략이면 상한 없음. `end < start`나 비유한수는 `INVALID_TIMELINE`.
- `position`: 초 단위 유한수. 타임라인 밖이면 경계로 클램프하고 `clamped:true`/`requestedPosition`을 반환.
- `direction`: `forward | backward | stationary`. 생략 시 직전 위치와의 차이로 추론하고, 같은 위치 지터는 직전 방향을 유지.
- `velocity`: 0 이상의 초/초. 생략 시 `dt`(또는 `now`와 세션의 `lastMoveAt` 차이)로 `|Δposition| / dt`를 계산하고, 둘 다 없으면 0(=기본 길이).
- `tracks`: 배열. `undefined`/`null`은 `NO_TRACKS`, 배열이 아니면 `INVALID_TRACKS`.
- `options`: 잘못된 값은 기본값으로 보정하고 `maxDuration >= minDuration`, `baseDuration`은 `[min,max]`로 클램프.

### 미리듣기 결과 계약
`{ ok, active, audible, reason, position, requestedPosition, clamped, direction, velocity, duration, segment, timeline, options, tracks, skippedTracks, skippedClips, highlights, visual, dedupeKey, shouldPlay, token, supersedesToken, duplicate, replacedPrevious, overlapsPrevious, overlap }`
- `segment`: `{ start, end, duration, desiredStart, desiredEnd, desiredDuration, before, after, startClamped, endClamped, shortened, belowMin, empty }`
  - 이동 방향으로 창을 비대칭 배치(전진: 뒤 `behindRatio` / 앞 `1-behindRatio`, 후진: 반대, 정지: 반반), 속도에 따라 길이를 늘리고 `[minDuration, maxDuration]`으로 제한.
  - 타임라인 시작·끝에 닿으면 창을 안쪽으로 밀어 길이를 유지하고, 타임라인이 더 짧으면 가용 구간만 사용(`shortened`, `belowMin`).
- `reason`: 성공 시 `null` 또는 `NO_TRACKS | NO_AUDIBLE_TRACKS | EMPTY_TIMELINE`.
- `moveScrub` 실패 시 세션은 그대로이며 `reason`은 `INVALID_SESSION | NOT_SCRUBBING | INVALID_INPUT | INVALID_POSITION | INVALID_TIME | INVALID_DIRECTION | INVALID_VELOCITY | INVALID_TRACKS` 중 하나.

## export 이름 충돌 확인
- 본체 통합 트리(`monta-integrate-batch-bk`)의 `src/` 전체에서 위 export 식별자 18개 모두 기존 선언 0건, `src/modules/timeline-scrub-audio-preview.mjs` 경로도 미존재.

## 플랫폼 경계 (맥 기준)
- 코어에 OS 분기·경로·인코더·단축키 의존 없음. `SCRUB_AUDIO_PLATFORM = { target: 'darwin', timeUnit: 'seconds', macOnly: [], dependencies: [] }`로 맥 기준임을 명시. 맥 전용 부분은 **없음**.
- 포인터 좌표→시간 변환, 오디오 재생/정지, `now`(performance.now 등) 주입은 호스트 어댑터 계층에 둔다. Windows/Linux 빌드·테스트는 하지 않는다.

## 테스트 증거
- 실행: `node --test` (작업 루트)
- 결과: `tests 54`, `pass 54`, `fail 0` (`node-test.log`)
- 범위: 상수/메타, 세션 생성·정규화·입력 방어, 시작(재생 상태 보관·일시정지), 이동(방향/속도/경계/클램프/토큰/중복 제거/겹침), 종료(원래 재생 상태 복원), 취소(시작 위치·재생 상태 복원), 트랙·클립 음소거/잠금/비오디오 제외, 빈 타임라인·짧은 타임라인, 불변성(frozen 입력), JSON 왕복, 아이콘 UI 힌트, AI 명령·레시피·실패 전파, 일요일 저녁 타임라인 편집 시나리오.
