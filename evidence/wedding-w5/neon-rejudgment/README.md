# 웨딩 W5 Neon 재판정 패키지

- 기준: `44170c76ea3ded482bc95bb7dd0b9d968d4701e7` + W5 image frame-0 decode fix (최종 커밋 HEAD)
- 캡처: `captures/C01~C10` (실앱 1920×1080, 더미 박스 금지)
- 판정 목록: `../neon-judgment-list.json`
- 규격 대조표: `spec-comparison.json`
- 선행 문서: `docs/modules/montacut-wedding-w2.md`, `docs/modules/montacut-wedding-w3.md`
- hidden files note: `~/workspace/.../neon-verdict.txt`, `REQUIREMENTS.md`, `SPEC-mood-lut.md`는 맥2에 부재하여 지시서 본문과 W2/W3 문서로 대조했다.

## 캡처 목록

- **C01** `C01-collection-skeleton.png` — 웨딩 M1 레시피 · 수집/구성: 합성 웨딩 샘플 26슬롯(24 미디어+2 카드) 배치; 141s = 135s 본편 + 블랙리더 3s×2, 1920×1080/24fps; 4막 26슬롯 타임라인 스켈레톤; 3색 비트 마커 범례·마커(다운비트/구조 전환/자막 인아웃); 예비 폴백 풀 6장; 더미 박스 없음
- **C02** `C02-generation-handoff.png` — 워크플로우 컷 보드 · 생성 모의 인계: 26컷 생성 요청/완료 모의 인계; 25 review_pending + 1 generating + queue 1 표시; 슬롯 ID 1:1·해치 플레이스홀더
- **C03** `C03-review-states.png` — 워크플로우 컷 보드 · 검수 상태 공존: 통과(approved S02); 재생성(regenerating S03); 폴백(fallback S04); 생성중(generating S05); 승인/폴백만 타임라인 자동 배치·미통과 해치
- **C04** `C04-revision-loop.png` — 수정 루프 · S03 재생성: 결함 칩(얼굴 이탈)+메모 입력; 수정 요청 후 regenerating 상태; 같은 슬롯 새 버전 대기(queue revision)
- **C05** `C05-timeline-handoff.png` — 웨딩 보드 · 타임라인 인계 26/26: 통과/폴백 26/26; 타임라인 슬롯 26 배치; 마감 대기·납품 대기 게이트; 카드 2슬롯·폴백 6장
- **C06** `C06-color-mix70.png` — 그레이딩 3단 고정 블록 · 컬러 컷 Mix 70%: 효과 스택 최상단 고정 순서 lookLut→skinGuard→filmTexture; Look LUT .cube 33, 컬러 컷 Mix 70% 자석 틱; 전후 비교 및 미리보기=출력 서명 일치
- **C07** `C07-bw-mix100.png` — 그레이딩 · 흑백 컷 Mix 100% + 분리형 필름 질감: 흑백 컷 Mix 100%; 피부톤 가드 강함; 그레인/비네트 분리 레이어(Off/Subtle/Editorial), 베이킹 금지; 미리보기=출력 필터 일치
- **C08** `C08-safe-zone-subtitles.png` — 타이포 가드레일 · 세이프존/자막 카운터: 자막 편집 시 15% 세이프존(1344×756) 자동 점등; 자막 7~9 권장, 10회 이상 앰버 경고; 검정 자막바 프리셋·토글 차단; 추천 페어 Noto Serif KR+Cormorant 고정 핀, 폰트 아코디언 접힘
- **C09** `C09-finalized-resumed.png` — 마감/납품 + 저장 후 재시작 재개: 사람 마감 확정·사람 납품 완료; 26컷 통과/폴백 유지; S03 수정 버전 2 유지·S04 폴백 유지; 서버 재시작 후 상태 유지
- **C10** `C10-export-result.png` — 로컬 출력 결과 · 1920×1080 141s MP4: 출력 완료 상태·출력 경로 표시; MP4 1920×1080 24fps 141s H.264/AAC; 컷 경계 27개·최대 오프셋 0f; A/B 일치·리플레이 일치·오디오 PCM 최대차 0; 사람 청감 확인은 사장님/사람 PENDING으로 분리

## 규격 대조표

| 요구사항 | 기준 | 실측 | 캡처 | 상태 |
|---|---|---|---|---|
| 합성 웨딩 샘플(실제 고객 자료 금지) | 지시서 W5 1 | syntheticOnly=true, customerDataUsed=false, 26 visual+1 audio synthetic assets | C01 | PASS |
| 수집→생성 모의 인계→검수(통과/재생성/폴백 각 1건 이상) | 지시서 W5 1 / W1 워크플로우 | 26컷 배치, 생성 모의 인계 25+1, S02 approved·S03 regenerating·S04 fallback 공존 | C01,C02,C03 | PASS |
| 타임라인 인계 26/26 + handoff | 지시서 W5 1 / W1 | timelineSlots 26 placed, handoff fcp.handoff.json approvedSlotIds 26, hatch 0 | C05 | PASS |
| 수정 루프 1회(결함 칩+메모→재생성→새 버전 같은 슬롯) | 지시서 W5 1 / W1 | S03 face_off+memo → regenerating → v2 revision → approved | C04 | PASS |
| 마감→납품 사람 게이트 | 지시서 W5 1 / W1 | finalize human done, deliver human done, manifest fcp.handoff.json, approved 26 | C09 | PASS |
| 출력→외부 재생 | 지시서 W5 1 | UI export success 1920×1080 24fps 3384f 141.000s h264/aac, decode/afplay/ffplay PASS, frames 5s/70s/136s non-black, 1s/140s black leaders | C10 | PASS |
| 세이프존 15%(1344×756) 자동 점등 + 자막 카운터 7~9/10회 앰버 + 검정 자막바 차단 | W3 / 지시서 | safeVisible=true, 1344×756, percent 15, count 10 warn amber, barBlocked true | C08 | PASS |
| 컬러 컷 Mix70% / 흑백 컷 Mix100% 전후비교 + 미리보기=출력 | W3 | color mix 0.7 plan match true, bw mix 1 grayscale(1.000), output filters hue=s=0/noise/vignette, plan match true | C06,C07 | PASS |
| 사장님 시각 승인 대기 항목은 설정값으로 분리(확정 취급 금지) | 지시서 공통 | pendingSeparated에 Neon 최종판정·사장님 직접완주·시각 승인 PENDING 유지, proxy pass 미인정 | - | PENDING_SEPARATED |
| 실패·플레이키는 PASS로 기록하지 않음 | 지시서 W5 3 | 초기 soak run-3 redo align timeout을 FLAKY로 기록, 현재 번들 3/3 PASS와 분리 | - | FLAKY_RECORDED |

## PENDING 분리

- Neon 최종판정: PENDING (대리 합격 금지)
- 사장님 시각 승인: PENDING (설정값 분리)
- 사장님 직접완주/Finder 드롭: PENDING
