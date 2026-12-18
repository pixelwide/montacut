# INTEGRATION — monta-autosave-recovery-prompt-ui-prep.mjs

DOM/런타임 의존 없는 순수 ESM(플랫폼 import 없음, Node 18+ `node --test`, 브라우저/워커 import 가능).
시간 단위 ms, 시각은 epoch ms(주입식 `nowMs` — 내부에서 시계를 읽지 않음). 반환 객체는 모두 deep-freeze.

## 본체 연결 지점

1. **후보 수집 → 판정**: `selectRecovery({ autosave, manual, preference? }, { supportedVersion?, preference? })`
   - 후보 형식: `{ savedAtMs, editCount, version, corrupt?, stats? }` (`stats`는 `{ clips, durationMs, ... }` 수치 맵).
   - 제외 사유(`candidates.<kind>.reason`): `'missing' | 'corrupt' | 'version-mismatch' | 'ok'` (손상 → 버전 순).
   - 반환: `{ version, supportedVersion, preference, candidates: { autosave, manual }, eligible: [kind...],
     recommended, selected, selection: 'recommended'|'preference'|'fallback'|'none', fallbackFrom, diff }`
   - `diff`: `{ available, timeDeltaMs, editDelta, statsDelta, summary }` — 자동저장본 − 수동 저장본 기준.
2. **기본 선택 규칙**: 둘 다 유효하면 `autosave.savedAtMs > manual.savedAtMs`일 때 자동저장본 추천,
   동시각이면 `editCount`가 클 때만 자동저장본, 그 외(동률 포함)는 마지막 수동 저장본.
   한쪽만 유효하면 그쪽, 둘 다 없으면 `selected: null`.
   `preference`로 강제 선택 가능하나 무효 후보면 유효 후보로 폴백(`selection: 'fallback'`, `fallbackFrom`).
3. **AI/API·레시피 진입점**: `resolveRecovery({ autosave, manual, choice })`
   - `choice`: `'auto'|'추천'|'autosave'|'자동저장'|'자동저장본'|'manual'|'수동저장'|'수동저장본'|'마지막 수동 저장본'`.
   - 잘못된 입력·타입은 `RecoveryPromptError`(`.errors` 배열).
4. **UI 문구**: `CHOICE_LABELS[selected ?? 'none']` (한글 라벨). `diff.summary`는 표시용 요약 문자열이며
   구조화 필드(`timeDeltaMs`, `editDelta`, `statsDelta`)로 원하는 포맷을 직접 만들 수 있음.
5. **복구 후 원본 보존/백업 이름**: `buildBackupPlan({ fileName | filePath, nowMs, recoveredKind?, existingNames? })`
   - 반환: `{ sourceName, backupName, tag, stamp, recoveredKind, preserveOriginal: true }`.
   - 규칙: `<stem>.<tag>-<UTC YYYYMMDD-HHmmss>[-2...]<ext>` (`tag`는 `autosave-recovery` | `manual-recovery`).
   - 경로 구분자(`/`, `\`) 처리·이름 문자 제한·UTC 스탬프는 모듈 내 "platform boundary" 한 곳에 모아 둠
     (macOS 개발 기준, Windows 빌드/테스트는 미수행). 충돌 검사는 대소문자 무시.
   - 실제 파일 복사/이름 변경은 본체 몫: 원본을 `backupName`으로 보존한 뒤 복구본을 원본 경로에 기록.
6. **영속화**: `serializeRecovery(result)` / `deserializeRecovery(json)`
   - `result`는 `selectRecovery()`/`resolveRecovery()` 출력. 스키마 `version: 1`.
   - `deserializeRecovery`는 알 수 없는 키·버전 불일치·파싱 오류·잘못된 후보 타입을 거부하고
     동일한 `selectRecovery` 결과를 재계산해 반환.

## 통합 시 주의점

- 후보의 `version`은 프로젝트/자동저장 스키마 버전. 본체 버전과 다르면 오류가 아니라 `version-mismatch` 제외 사유가 됨.
- `selectRecovery`는 후보의 알 수 없는 키를 무시(관대), `deserializeRecovery`는 거부(엄격).
- `buildBackupPlan`의 `nowMs`는 유효한 Date 범위여야 하며, 스탬프는 UTC 기준 — UI 표시 시 로컬 시각으로 변환할 것.
- 테스트 실행: `node --test monta-autosave-recovery-prompt-ui-prep.test.mjs`
