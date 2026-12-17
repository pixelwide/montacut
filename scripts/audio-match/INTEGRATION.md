# 통합 가이드 — audio-match (클립 자동 매칭·일괄 정렬)

## 사장님 지시 (2026-12-17 21:42~21:45 KST)
- 어떤 길이든 클립이 원곡의 어떤 부분인지 자동 매칭해 타임라인 자동 배치. 짧은 클립은 신뢰도 기준 엄격히.
- 클립 20~100개 일괄 정렬. 겹치는 클립은 후보 묶음이 아니라 겹칠 때마다 새 트랙을 만들어 해당 위치에 배치. 트랙 수는 겹침 깊이만큼 자동 증가, 메인 트랙 선택·전환 가능.
- 신뢰도 낮은 건 미배치 목록+후보 제시.
- 조작: 마스터 오디오 트랙 핀/잠금 지정(없으면 가장 긴 오디오 자동 후보), 미디어 풀 다중선택/폴더 드래그→'원곡에 맞춰 정렬' 버튼, 실행 전 미리보기(배치 위치·새 트랙 수·미배치 수) 확인 후 적용, 되돌리기.
- AI는 API·레시피로 마스터+클립 목록만 넘기면 동일 결과(결정적 재현).

## API
- `envelopeFromPcm(samples, sampleRate, hopSec)` — RMS 엔벨로프
- `matchEnvelope(clipEnv, trackEnv, options)` — 정규화 상호상관, 후보 top5, 신뢰도 high/medium/low
- `matchClipToSoundtrack(clipPcm, trackPcm, sampleRate, options)`
- `batchAlignClips(clips, trackEnv, options)` — 배치 리포트(assignments·takeGroups·unplaced·recipe), `options.mainTrackIndex`
- `selectMasterTrack(tracks)` — 핀/잠금 우선, 없으면 가장 긴 오디오
- `previewBatchAlign(clips, trackEnv, options)` — dryRun 미리보기

## 실증 (2026-12-17)
실제 MV 후렴 30초 원곡 vs 클립 46개 일괄 2.1초. 배치 36개(점수 0.93~0.999, 컷 경계 연속), 미배치 10개(구간 밖 c09/c16, 점수 0.66~0.69 후보 제시), 트랙 10개 자동 생성.

## 남은 것
- UI 버튼·미리보기 모달·되돌리기 연결 (모듈 준비 완료)
- 오디오 약한 경우 립싱크 타이밍·가사 정렬·메타데이터 보조 (Astra 설계 판정 대기)
- 우클릭 메뉴 '사운드 위치 정렬': 타임라인·미디어 풀 양쪽, 다중 선택·이미 배치된 클립 재정렬 포함, 잠긴 클립은 건드리지 않음(모듈 locked 제외 구현, 메뉴 UI 연결 남음) (2026-12-17 21:46 지시)

## UI 연결 (2026-12-17 후속)
- 타임라인 클립·미디어 풀 자산 우클릭 → '사운드 위치 정렬' 미리보기 모달(배치/새 트랙/미배치, 메인 트랙 선택, 적용, 되돌리기). 잠긴 클립 제외.
- 반복 후렴 모호성 가드(AMBIGUOUS_REPEAT, 자동 확정 금지), 프레임 경계 스냅(fps), 레시피 지문+verifyBatchRecipe 결정적 재현 검증.
- UI 계획 모듈 src/lib/editor/audioAlign.ts (같은 규칙, 테스트 포함).
