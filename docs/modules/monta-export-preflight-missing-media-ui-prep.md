# MontaCut 내보내기 전 누락·오프라인 미디어 사전 점검 — 연결 지점

순수 모듈(`monta-export-preflight-missing-media-ui-prep.mjs`)은 DOM/fs/경로 API에 의존하지 않는다.
맥 전용 경로 해석·파일 존재 확인은 호스트(또는 교체 가능한 어댑터)에서 끝낸 뒤 결과만 `availability`로 넘긴다.

## 연결 지점

1. **내보내기 버튼 / MP4 인코더 시작 직전**
   - 타임라인 클립을 `clips[]`로 매핑: `clipId`, `mediaId?(미디어 라이브러리 ID)`, `sourcePath`, `availability('online'|'offline'|'missing')`, `durationSec`, `trimStartSec?`, `trimEndSec?`.
   - `evaluatePreflight({ clips, relinks? })` 호출.
   - `verdict === 'blocked'` → 내보내기 차단 + `missingMedia` 목록으로 재연결 UI 표시.
   - `verdict === 'warning'` → 경고만 표시하고 진행 허용(`warnings`의 `shortfallSec` 사용).

2. **재연결(Relink) 완료 후**
   - `relinkClips(clips, [{ mediaId|sourcePath, sourcePath?, availability?, durationSec? }])`로 클립 갱신 후 `evaluatePreflight` 재실행.
   - 또는 `evaluatePreflight({ clips, relinks })`로 한 번에 재점검.

3. **AI API / 레시피**
   - `PREFLIGHT_OPERATION`(`id: 'montacut.export.preflight'`, `version: 1`)의 `inputSchema`/`outputSchema`를 그대로 노출.
   - `runPreflightOperation({ operation: PREFLIGHT_OPERATION.id, input: { clips, relinks? } })` → `evaluatePreflight`와 동일 결과.

4. **결과 저장/전달**
   - `serializePreflight(result)` → JSON 문자열(`schemaVersion` 포함), `deserializePreflight(text)` → 검증된 결과 객체.
   - 잘못된 입력/직렬화는 `err.code === 'E_PREFLIGHT_INPUT'`으로 거부.

## API 요약

- `evaluatePreflight(input) -> { verdict, blocking, warnings, missingMedia, checkedClipCount }`
- `relinkClips(clips, relinks) -> normalizedClips`
- `runPreflightOperation({ operation, input }) -> result`
- `serializePreflight(result) -> string` / `deserializePreflight(string) -> result`
- 상수: `AVAILABILITY`, `ISSUE`, `VERDICT`, `PREFLIGHT_OPERATION`
