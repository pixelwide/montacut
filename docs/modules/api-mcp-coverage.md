# API · MCP · 레시피 커버리지 목록

기준 커밋: `6955acb` (main). 목적: **UI에서만 가능하고 API / MCP / 레시피로 호출할 수 없는 기능** 인벤토리.
문서 전용 단위 — 코드 수정 없음.

- **API** = `desktop/src/server.rs` 라우트(`/api/...`) + engine command 변형(편집 op)
- **MCP** = `src/modules/p65-batch-command-contract.mjs` 배치 커맨드 계약(호출: `tools/call`, tool `montacut.batch_edit`)
- **레시피** = 모듈 내부 `run*Recipe(state, recipeOrJson)` / AI recipe patch 계열

## 범례
- `Y` 호출 가능 · `-` 호출 불가 · `UI` UI 상태/렌더 전용(호출 대상 아님) · `?` 미확인
- 우선순위: **P0** 편집 핵심 기능 갭 · **P1** 다음 단계 후보 · **P2** 저빈도/보조
- **주의**: 서버 `/api/session/edit`은 `P65BatchEdit` 실행 어댑터가 아직 없고, MCP `montacut.batch_edit` 도구 등록도 계약 단계뿐이다(`docs/P65-BATCH-COMMAND-CONTRACT.md` "현재 한계"). 아래 표에서 `Y/계약`은 계약·정규화까지만 있고 실행 어댑터가 없는 상태, `-`는 아예 경로 자체가 없음.

## 0. 공통 기준선 (호출 가능한 것)

| 기능 | UI 위치 | API | MCP | 레시피 | 우선순위 |
|---|---|---|---|---|---|
| 배치 편집 공통 계약 | 해당 없음(계약) | Y `POST /api/session/edit` `{P65BatchEdit}` | Y/계약 `montacut.batch_edit` | UI | P0(어댑터) |
| 자동편집 레시피·호출 계약 | 해당 없음(레시피) | Y `POST /api/autoedit/recipe` | Y `montacut.auto_edit` (`/api/mcp/tools/call`) | Y `runAutoEditRecipe` | - |
| 세션 편집·키보드·포인터·undo/redo | EditorShell | Y `/api/session/*` | UI | UI | - |
| 클립 효과 set/apply/add/remove/move/enable/params/copy/paste | 효과 패널 | Y `/api/effects/*` | UI | UI | - |
| 이펙트 params (SetClipEffectParams) | 효과 패널 | Y `/api/effects/params` | UI | UI | - |
| 범위/선택 편집(분할·삭제·붙여넣기) | 툴바·단축키 | Y `/api/range/edit`, `/api/selection/edit` | ? | UI | - |
| 트랙 제어(mute/solo/lock) | 트랙 헤더 | Y `/api/tracks/control` | ? | UI | - |
| 오버랩 모드/적용/해제 | 타임라인 | Y `/api/overlap*` | UI | UI | - |
| 미디어 임포트·relink | 파일 관리 | Y `/api/media/import`, `/api/relink` | UI | UI | - |
| 템플릿/오디오 프리뷰 WAV | 더보기 | Y `GET /api/audio/preview_wav` | UI | UI | - |

> 위 기준선 외의 편집 op(`TrimEdge`, `RollEdit`, `MoveClips`, `DuplicateClips`, `RangeDelete`, `DropAssetInsert/Overwrite/Replace`, `RazorClick`, `SetClipTransform`, `UpdateSubtitle`, `SetClipEnabled`, `SetClipAudioMix`, `SetSequenceFormat`, `SetClipAttachment` 등)은 engine command 변형과 라우트가 일부만 대응한다. 아래 표의 `-` 는 UI/모듈 전용 경로이고 API·MCP 실행 경로가 없는 항목이다.

## 1. 타임라인 · 편집

| 기능 | UI 위치 | API | MCP | 레시피 | 우선순위 |
|---|---|---|---|---|---|
| 범위 잘라내기/추출 (range lift extract) | 타임라인 우클릭·단축키 | - | - | - | P0 |
| 트랙 간 클립 정렬/균등 분배 (align distribute) | 타임라인 다중 선택 | - | - | - | P1 |
| 클립 그룹/언그룹 · 링크 그룹 | 타임라인 컨텍스트 메뉴 | - | - | - | P1 |
| 클립 일괄 속성 초기화 (attribute reset batch) | 컨텍스트 메뉴 | - | - | Y `runClipAttributeResetRecipe` | P1 |
| 클립 일괄 색상 라벨 | 컨텍스트 메뉴 | ? `/api/selection/edit` | - | Y `runClipColorLabelRecipe` | P1 |
| 클립 복제 배열·오프셋 붙여넣기 | 클립 컨텍스트 메뉴 | - | - | Y `runClipPlacementRecipe` | P1 |
| 슬립/슬라이드 트림 (`slip-slide-ui`) | 타임라인 드래그 | - | - | - | P1 |
| 리플 트림 (`clip-trim-ripple`) | 단축키·드래그 | - | - | - | P1 |
| 애니매틱 스냅 (`magnetic-snap`, snap tolerance) | 툴바 | Y `ToggleSnap`(engine) | - | - | P2 |
| 갭 닫기 (`timeline-gap-close-ui`) | 컨텍스트 메뉴 | - | - | - | P1 |
| 클립 찾기 (`timeline-find-clip-ui`) | 타임라인 검색 | - | - | - | P2 |
| 마퀴 선택 (`timeline-marquee-select`) | 타임라인 드래그 | UI | - | - | P2 |
| 타임 A/B 루프 구간 (`timeline-ab-loop-range`) | 미리보기 | - | - | - | P2 |
| 타임라인 미니맵·줌 프리셋·눈금 격자 | 타임라인 하단 | UI | - | - | P2 |
| 트랙 높이 접기/확장 | 트랙 헤더 | - | - | - | P2 |
| 트랙 이름·색상 일괄 편집 | 트랙 헤더 다중 선택 | - | - | - | P1 |
| 트랙 헤더 우클릭 메뉴 | 트랙 헤더 | - | 계약(`TRACK_HEADER_MENU_API`) | UI | P1 |
| 멀티캠 전환 (`multicam-switch-ui`) | 소스 전환 툴바 | - | - | - | P1 |
| 중첩 컴파운드 클립 (`nested-compound-ui`) | 컨텍스트 메뉴 | - | - | - | P1 |
| 클립 프리즈 프레임 홀드 | 컨텍스트 메뉴 | - | - | - | P1 |
| 클립 역재생(reverse playback) | 클립 속성 패널 | - | - | - | P1 |
| 클립 속도 리플 푸시·속도 램프 | 클립 속성 패널 | - | - | - | P1 |
| 클립 포스터 프레임 지정 | 클립 속성 패널 | - | - | - | P1 |
| 클립 메타데이터 태그 편집 | 클립 인스펙터 | - | - | - | P1 |
| 클립 북마크 | 클립 인스펙터 | - | - | Y `runBookmarkRecipe` | P2 |
| 전환 duration 드래그·전환 계획 | 클립 경계 드래그 | - | - | - | P1 |
| 클립 잠금/음소거/솔로 일괄 처리 | 트랙 헤더 | ? `/api/tracks/control` | - | - | P2 |

## 2. 클립 속성 · 인스펙터

| 기능 | UI 위치 | API | MCP | 레시피 | 우선순위 |
|---|---|---|---|---|---|
| 클립 속도(pitch preserve)·속도 리플 | 인스펙터 | - | - | - | P1 |
| 블렌드 모드·불투명도 | 인스펙터 | - | - | - | P1 |
| 클립 크롭/화면비 잠금 | 인스펙터 | - | - | - | P1 |
| 클립 위치·크기·회전(transform) | 인스펙터 | Y `SetClipTransform`(engine) | - | - | P1 |
| 클립 오디오 믹스(믹스·게인 엔벌로프) | 인스펙터 | Y `SetClipAudioMix`(engine) | - | - | P1 |
| 키프레임 편집 · 키프레임 복사/붙여넣기 | 키프레임 패널 | - | - | - | P0 |
| 클립 볼륨/불투명도/줌팬 키프레임 UI | 인스펙터 | - | - | - | P1 |
| 마스크 편집(`mask-edit-ui`) | 인스펙터 | - | - | - | P1 |
| 앵커 포인트 편집 | 인스펙터 | - | - | - | P1 |
| 클립 블러 강도 | 이펙트 | - | - | - | P2 |
| 클립 이름 변경 · 유지구간(duration numeric) | 타임라인·인스펙터 | ? | - | - | P1 |
| 속성 붙여넣기 (`paste-attributes-ui`) | 컨텍스트 메뉴 | ? `/api/effects/paste` | - | - | P1 |
| 클립 속성 리셋 | 컨텍스트 메뉴 | - | - | - | P2 |

## 3. 오디오

| 기능 | UI 위치 | API | MCP | 레시피 | 우선순위 |
|---|---|---|---|---|---|
| 오디오 채널 매핑 / 스왑·모노 | 오디오 믹서 | - | - | - | P1 |
| 오디오 EQ·다이나믹스 | 오디오 효과 패널 | - | - | - | P1 |
| 오디오 컴프레서 ratio | 오디오 효과 패널 | - | - | - | P2 |
| 디에서(de-esser) · 노이즈 게이트 | 오디오 효과 패널 | - | - | - | P2 |
| 리버브 믹스 | 오디오 효과 패널 | - | - | - | P2 |
| 오디오 덕킹 | 오디오 효과 패널 | - | - | - | P1 |
| 페이드 곡선 핸들 편집 | 클립 페이드 핸들 | - | - | - | P1 |
| 라우드니스 노멀라이즈 | 오디오 패널 | - | - | - | P1 |
| 오디오 미터/피크 클립 표시 | 오디오 믹서 | UI | - | - | P2 |
| 오디오 싱크 오프셋 넛지 | 타임라인 | ? `/api/audio/detach` 아님 | - | Y `runOffsetNudgeRecipe` | P1 |
| 오디오 스템 익스포트 | 출력 패널 | - | 계약(recipe 모듈 존재) | Y `recipe.mjs` | P1 |
| 보이스오버 녹음 (`voiceover-record-ui`) | 툴바 | - | - | - | P1 |
| 오디오 전용 출력 포맷 | 출력 패널 | - | - | - | P1 |
| 클립 오디오 detach/relink | 컨텍스트 메뉴 | Y `/api/audio/detach` | - | - | - |
| 사일런스 트림(`silence-trim-ui`) | 오디오 패널 | - | - | - | P1 |

## 4. 색보정 · 이펙트

| 기능 | UI 위치 | API | MCP | 레시피 | 우선순위 |
|---|---|---|---|---|---|
| 컬러 패널 / 컬러 휠 LGG | 컬러 패널 | ? `/api/effects/params` | - | - | P1 |
| HSL 선택적 색보정 | 컬러 패널 | - | - | - | P1 |
| 색 프리셋 적용 | 컬러 패널 | Y `/api/effects/apply` | - | - | - |
| 크로마 키 | 이펙트 | - | - | - | P1 |
| 백그라운드 제거 | 이펙트 | - | Y/계약 | Y `runBackgroundRemoveRecipe` | P1 |
| 렌즈 보정 | 이펙트 | - | - | - | P2 |
| 샤픈·디테일 | 이펙트 | - | - | - | P2 |
| 스타일 룩 | 이펙트 | - | - | - | P2 |
| 프라이버시 블러 트랙 | 이펙트 | - | - | - | P1 |
| 스코프/히스토그램 | 미리보기 | UI | - | - | P2 |
| SAFE AREA 가이드 | 미리보기 | UI | - | Y `runSafeAreaGuideRecipe` | P2 |

## 5. 프로젝트 · 미디어 · 출력

| 기능 | UI 위치 | API | MCP | 레시피 | 우선순위 |
|---|---|---|---|---|---|
| 프로젝트 저장/열기/복원 | 파일 관리 | Y `/api/project/*` | - | - | - |
| 최근 프로젝트 복구 배너 | 시작·배너 | - | - | - | P2 |
| 종료 시 미저장 경고 | 창 닫기 | UI | - | - | P2 |
| 자동 백업/자동 저장 복구 프롬프트 | 더보기 | - | - | - | P1 |
| 프로젝트 스냅샷 | 더보기 | - | - | - | P1 |
| 프로젝트 미디어 컨소리데이트 | 파일 관리 | - | - | - | P1 |
| 상대 경로 관리(`project-media-relative-path`) | 파일 관리 | - | - | - | P2 |
| 미디어 풀 정렬·필터·검색 | 미디어 풀 | - | - | Y `runRecipe` | P2 |
| 미디어 풀 폴더 정리 / 스마트 컬렉션 / 미사용 정리 | 미디어 풀 | - | - | Y `runFolderOrganizeRecipe` / `runCollectionRecipe` / `runCleanupRecipe` | P1 |
| 미디어 풀 미사용 표시 | 미디어 풀 | - | - | Y `runMediaPoolIndicatorRecipe` | P2 |
| 미디어 임포트 중복 처리·실패 재시도 | 임포트 다이얼로그 | - | - | Y `runRecipe` | P1 |
| 미디어 임포트 진행 취소·대용량 진행률 | 임포트 다이얼로그 | Y `/api/media/import_dialog` | - | - | P2 |
| 누락 미디어 relink | 파일 관리 | Y `/api/relink` | - | - | - |
| 자동 프록시 설정·생성 상태 | 더보기 | - | - | - | P1 |
| 임포트 코덱 지원 판정 | 임포트 | - | - | - | P2 |
| 출력 프리셋 / 출력 포맷 설정 | 출력 패널 | - | - | - | P0 |
| 출력 큐 / 큐 일시정지·재개 | 출력 패널 | - | - | - | P1 |
| 출력 범위 · 스냅샷 편집 잠금 | 출력 패널 | - | - | - | P2 |
| 출력 크기·비트레이트 추정 | 출력 패널 | - | - | - | P2 |
| 출력 디스크 여유공간 사전 점검 | 출력 패널 | - | - | - | P1 |
| 출력 누락 미디어 사전 점검 | 출력 패널 | - | - | - | P1 |
| 출력 이력 · 완료 후 열기/검증 · 완료 알림 | 출력 패널 | - | - | - | P1 |
| 출력 차단 이유·해결 방법 안내 | 출력 패널 | UI | - | - | P2 |
| 자막 사이드카 출력 | 출력 패널 | - | - | - | P1 |
| GIF 익스포트 · 스틸 프레임 익스포트 | 출력 패널 | - | - | - | P1 |
| 프레임 추출 / 추출 캐시 재생성 | 툴바·캐시 | - | - | Y `runExtractRecipe` | P2 |
| 템플릿 라이브러리 | 더보기 | - | - | - | P2 |
| 워크스페이스 레이아웃 프리셋·도크 | 윈도우 | UI | - | Y `applyWorkspaceRecipe` | P2 |
| 키맵/단축키 설정 | 더보기 | - | - | - | P2 |
| 패널 밀도 설정 | 더보기 | UI | - | - | P2 |
| 히스토리 패널 (undo 스택 뷰) | 히스토리 | ? `/api/session/undo` | - | - | P2 |

## 6. 텍스트 · 자막 · 모션

| 기능 | UI 위치 | API | MCP | 레시피 | 우선순위 |
|---|---|---|---|---|---|
| 자막 텍스트 편집·문장 삭제 리플 | 자막 패널 | - | Y/계약 + `TRANSCRIPT_MCP_TOOL_NAMES` | Y `runTranscriptEditRecipe` | P1 |
| 자막 자동 줄바꿈·줄바꿈 규칙 | 자막 패널 | - | - | - | P2 |
| 자막 타이밍 시프트 | 자막 패널 | - | - | - | P1 |
| 자막 스타일 프리셋 · 배경 박스 패딩 | 자막 패널 | - | - | - | P2 |
| 자막 가라오케 하이라이트 | 자막 패널 | - | - | - | P2 |
| 텍스트 그림자/외곽선 · 그라디언트 채움 | 텍스트 패널 | - | - | - | P2 |
| 텍스트 커닝/행간 · 둥근 배경 패딩 | 텍스트 패널 | - | - | - | P2 |
| 타이핑 애니메이션 | 텍스트 패널 | - | - | - | P2 |
| 텍스트 편집 세션 | 텍스트 캔버스 | - | - | - | P2 |
| 데이터 기반 타이틀 템플릿 (PT01, wedding.title.classic.v1) | 타이틀 템플릿(텍스트 탭·인스펙터·중앙 뷰어) | Y `/api/titleplate/state`, `/api/titleplate/action` | Y `montacut.titleplate` | Y `/api/titleplate/recipe`, `runTitlePlateRecipe` | P1 |
| 스티커 계획 | 스티커 | - | - | - | P2 |
| 마커·챕터 관리 | 타임라인 마커 | - | - | - | P1 |
| 누락 폰트 대체 | 텍스트 패널 | - | - | Y `runFontSubstituteRecipe` | P1 |
| 자막 SRT/VTT 사이드카 내보내기 | 자막 패널 | - | - | - | P1 |
| UpdateSubtitle 편집 | 자막 패널 | Y `UpdateSubtitle`(engine) | - | - | P1 |

## 7. AI · 검토 · 자동화

| 기능 | UI 위치 | API | MCP | 레시피 | 우선순위 |
|---|---|---|---|---|---|
| AI 편집 계획 미리보기 | 더보기 > AI | - | Y/계약 | Y `runEditPlanRecipe` | P1 |
| AI 후보 검토 | 더보기 > 후보 검토 | - | - | - | P1 |
| AI 레시피 패치 부분 적용·충돌 표시 | 더보기 > AI | - | - | Y | P1 |
| AI 커서 계획 · 라이브 뷰 계획 | AI | UI | - | - | P2 |
| 장면 전환 후보 검토·분할 적용 | 더보기 > 후보 검토 | - | Y/계약 | Y `runSceneCutReviewRecipe` | P1 |
| 장면 감지 자동 분할 | 타임라인 | - | - | - | P1 |
| 비트 분석·싱크·편집 계획 | 비트 패널 | Y `/api/beat/analyze`, `/plan`, `/edit` | - | Y `runBeatEditRecipe` | - |
| 타임라인 건강 경고 조회 | 경고 배지 | - | Y/계약 `montacut.timeline.healthWarnings` | Y `runTimelineHealthOperation` | P1 |
| 클립 교체(테이크 교체) | 컨텍스트 메뉴 | - | Y/계약 `executeClipReplaceCommand` | Y `runClipReplaceRecipe` | P1 |
| 사람 확인(확인 대기) 흐름 | 더보기 > 사람 확인 | - | - | - | P2 |
| 히스토리 브랜치 선택 | 히스토리 | Y `/api/session/branches/select` | - | - | - |

## 8. 갭 요약 (후속 단위 후보)

| 우선순위 | 기능 | 비고 |
|---|---|---|
| P0 | `P65BatchEdit` 실행 어댑터 + MCP `montacut.batch_edit` 등록 | 자동편집 레시피(`montacut.auto_edit`)는 연결·실증 완료. `P65BatchEdit`/`batch_edit` 계약 소비 어댑터는 후속 |
| P0 | 키프레임 편집·복사/붙여넣기 | engine 변형에 keyframe op 없음 |
| P0 | 출력 프리셋·출력 포맷 설정 | 출력 관련 `/api/*` 라우트 부재 |
| P0 | 범위 잘라내기/추출(range lift extract) | UI 모듈만 존재 |
| P1 | 트랙 헤더 메뉴·트랙 이름/색상 일괄 | `TRACK_HEADER_MENU_API.intents` 계약만 존재 |
| P1 | 클립 그룹/링크·정렬 분배·복제 배열·갭 닫기 | 타임라인 편집 갭 다수 |
| P1 | 오디오 채널 매핑·덕킹·EQ·스템 익스포트 | `/api/audio/*` 는 detach 만 존재 |
| P1 | 미디어 풀 폴더/스마트 컬렉션, 마커·챕터 | `/api/media/*` 는 import 계열만 존재 |
| P1 | 장면 감지 자동 분할, AI 후보 검토 | 검토 UI 모듈만 존재 |
| P2 | 미리보기 UI 계열(스코프·세이프 가이드·미니맵·줌) | UI 상태 전용, 호출 대상 아님. 우선순위 낮춤 |
