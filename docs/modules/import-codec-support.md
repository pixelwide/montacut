# import-codec-support 통합 메모

`src/modules/import-codec-support.mjs`는 DOM·브라우저·Node 전용 API에 의존하지 않는 순수 모듈이다. 모든 함수는 입력을 변경하지 않고 JSON 직렬화 가능한 동결 객체를 반환한다.

## 본체 연결 지점

| 영역 | API | 용도 |
| --- | --- | --- |
| 가져오기 파일 1건 판정 | `evaluateMediaSupport(media, options?)` | 컨테이너·영상/오디오 코덱·해상도·fps·비트레이트로 `status`/`reasons`/`ui` 산출 |
| 가져오기 목록 일괄 요약 | `summarizeImportBatch(items, options?)` | 상태별 개수·비율·변환 대상 목록·무효 항목 기록 |
| 메타데이터 정규화 | `normalizeMediaMeta(media)` | 별칭·대소문자·확장자 점 정리, 음수/비숫자 수치 0 방어 |
| AI/API 레시피 | `runImportCodecRecipe(recipe)` | `evaluate`/`summarize`/직렬화·복원 op를 이름으로 호출 |
| 판정 저장/복원 | `serializeImportVerdict` / `deserializeImportVerdict` | `{version:1, kind:'import-codec-verdict', verdict}` JSON |
| 요약 저장/복원 | `serializeImportSummary` / `deserializeImportSummary` | `{version:1, kind:'import-codec-summary', summary}` JSON |

## API 요약

- 상수: `IMPORT_STATUS`(`ready`/`proxy`/`transcode`/`unsupported`), `IMPORT_STATUSES`, `IMPORT_REASONS`, `IMPORT_LIMITS`, `IMPORT_STATUS_META`, `IMPORT_REASON_HINTS`, `IMPORT_CONTAINERS`, `IMPORT_VIDEO_CODECS`, `IMPORT_AUDIO_CODECS`, `IMPORT_RECIPE_OPS`
- 판정 결과 주요 필드: `status`, `primaryReason`, `reasons[]`, `proxyRecommended`, `editableNow`, `usableWithProxy`, `needsTranscode`, `supported`, `ui { icon, label, tone, hint }`, `warnings[]`
- 일괄 요약 주요 필드: `total`, `evaluatedCount`, `invalidCount`, `counts`, `readyCount`/`proxyCount`/`transcodeCount`/`unsupportedCount`, `readyRatio`/`usableRatio`/`transcodeRatio`/`unsupportedRatio`, `transcodeTargets`, `proxyTargets`, `unsupportedTargets`, `items`, `invalid`, `duplicateIds`

## 판정 규칙

- 우선순위: `unsupported` > `transcode` > `proxy` > `ready`.
- 지원 컨테이너: `mp4`, `mov`, `mkv`, `webm`, `avi`, `ts` (`m4v`→`mp4`, `mts`/`m2ts`→`ts`). 그 외 알려진 미지원 컨테이너(`wmv`, `flv`, `ogv`, `3gp`)와 낯선 컨테이너는 `unsupported`.
- 알 수 없는 코덱·메타데이터 누락(컨테이너/영상/오디오 코덱 없음)·컨테이너-코덱 불일치는 `transcode`. 명시적 미지원 코덱(`wmv3`, `vc1`, `rv40`, `theora`, `h263`, `wma`, `wmav2`, `adpcm`)은 `unsupported`.
- 오디오가 없으면 `hasAudio:false` 또는 `audioCodec:'none'`으로 표시하며 오디오 검사를 건너뛴다.
- 프록시 권장 기준 기본값: 가로 3840 이상 또는 세로 2160 이상, fps 60 이상, 비트레이트 50Mbps 이상(`IMPORT_LIMITS`, `options`로 일부 덮어쓰기 가능).
- 음수·비숫자 수치는 0으로 방어하고 `warnings`에 `INVALID_NUMERIC`을 남긴다.
- 일괄 요약은 null 항목(`null_entry`), 객체 아님(`invalid_entry`), id 누락(`missing_id`), 중복 id(`duplicate_id`)를 `invalid`에 기록하고 건너뛴다. 비율의 분모는 `evaluatedCount`이며 빈 목록이면 0이다.

## 주의점

- 실제 파일 프로브(ffprobe 등)·프록시 생성·트랜스코드 실행은 본체 몫이며 이 모듈은 판정 계산만 담당한다. 플랫폼 의존 인코더/경로는 본체 경계 뒤에 둔다(개발 기준 macOS, 이 모듈 자체는 플랫폼 무관).
- UI는 `ui.icon`/`ui.label`/`ui.hint` 한 줄 안내를 그대로 상태 배지·아이콘에 매핑한다(아이콘 중심 심플 UI).
- `deserializeImportVerdict`/`deserializeImportSummary`는 잘못된 버전·종류·상태·음수 수치를 예외로 거부하고, 복원 시 `ui`·플래그를 정규 규칙으로 재계산한다.
