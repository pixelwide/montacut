# Montacut Studio Dark v2

기본 테마는 Neutral Graphite Dark다. Tungsten Amber는 주요 작업과 선택을 표시한다. 재생 위치에는 playhead, 위험과 음소거에는 danger를 사용한다. V1은 코발트, SFX는 보라, A1은 청록을 사용한다.

## 배치

Fluent 2의 4px 기본 단위로 간격을 4, 8, 12, 16, 20, 24px로 고정한다. Apple HIG의 정렬과 그룹화 원칙에 따라 창 양끝까지 상단 44px와 하단 28px 바를 배치한다. 작업 영역의 여백과 패널 간격은 8px다. 미디어 232px와 속성 256px 사이에서 프리뷰가 가로로 늘어난다. 최소 창은 1040×700px이다. 속성 콘텐츠는 가시 폭에 맞추고 상하 8px, 좌우 12px 여백을 둔다. 섹션 간격은 8px, 포맷과 토글 행 간격은 4px이며 높이가 부족하면 세로로 스크롤한다. 미디어가 비어 있을 때만 가져오기 버튼을 기본 강조색으로 표시한다.

헤더 32px 안에 24px 버튼을 중앙 정렬한다. 일반 버튼은 28px다. 타임라인은 216px이며 트랙 시작점은 64px, 간격은 48px, 높이는 44px다. 1px 경계, 2px 선택선과 아이콘 세부 치수는 그리드 예외다.

## 한국어 타이포그래피

macOS에서 Hiragino Sans와 시스템 한글 대체 글꼴을 사용한다. 브랜드 14px 700, 제어 12px 500, 주요 버튼 12px 700, 패널 제목과 믹서 라벨 11px 600, 메타 정보 10px 400을 사용한다. 시간은 Menlo 12px 600, 게인은 Menlo 11px 600으로 고정한다. 빈 상태 안내는 11px 500으로 줄바꿈하고 파일명은 한 줄 말줄임 처리한다.

## 네온 확정 토큰

| 이름 | 값 |
| --- | --- |
| `bg-stage` | `#08090c` |
| `bg-canvas` | `#0c0e12` |
| `bg-surface` | `#14171d` |
| `bg-surface-2` | `#1a1e26` |
| `bg-surface-3` | `#222732` |
| `bg-recessed` | `#0f1217` |
| `border-subtle` | `#252a34` |
| `border-strong` | `#384050` |
| `text-primary` | `#edf0f5` |
| `text-secondary` | `#a0abbc` |
| `text-muted` | `#808c9f` |
| `white` | `#ffffff` |
| `text-bright` | `#f0f4fa` |
| `text-label` | `#7e8aa0` |
| `text-title` | `#b5c0d4` |
| `accent-fill` | `#d98a24` |
| `accent-hover` | `#ffb754` |
| `accent-pressed` | `#c97d1c` |
| `accent-border` | `#f6b863` |
| `accent-soft` | `#2b2215` |
| `accent-text` | `#f8c67d` |
| `control-bg` | `#1e232c` |
| `control-border` | `#323947` |
| `control-text` | `#dce3ef` |
| `control-hover` | `#282f3b` |
| `control-pressed` | `#161a21` |
| `segment-bg` | `#141820` |
| `segment-selected` | `#283040` |
| `segment-border` | `#46536b` |
| `segment-hover` | `#1d222e` |
| `brand-bg` | `#1e232e` |
| `stage-border` | `#1f2532` |
| `empty-bg` | `#1a1f2a` |
| `empty-border` | `#272f40` |
| `empty-icon` | `#4c5870` |
| `timecode-bg` | `#0c0e13` |
| `timecode-border` | `#283042` |
| `ruler-bg` | `#12151d` |
| `ruler-corner` | `#161a24` |
| `ruler-major` | `#4a556a` |
| `ruler-minor` | `#2a3140` |
| `track-bg` | `#181c26` |
| `lane-video-bg` | `#12161f` |
| `lane-audio-bg` | `#101a1b` |
| `lane-grid` | `#1d2330` |
| `video-strip` | `#3b82f6` |
| `video-fill` | `#1c3257` |
| `video-border` | `#4c8bf5` |
| `video-secondary` | `#3b6db5` |
| `video-text` | `#9bc2ff` |
| `audio-strip` | `#2dd4bf` |
| `audio-fill` | `#123836` |
| `audio-border` | `#3be0cb` |
| `audio-text` | `#6be0c5` |
| `clip-text` | `#eef3fc` |
| `danger` | `#e5484d` |
| `danger-bg` | `#2c161a` |
| `danger-border` | `#6e2932` |
| `danger-text` | `#ffb4b9` |
| `space-1` | `4px` |
| `space-2` | `8px` |
| `space-3` | `12px` |
| `space-4` | `16px` |
| `space-5` | `20px` |
| `type-brand` | `14px` |
| `type-control` | `12px` |
| `type-meta` | `11px` |
| `type-micro` | `10px` |
| `radius-xs` | `2px` |
| `radius-sm` | `4px` |
| `radius-md` | `8px` |
| `accent` | `#f2a33c` |
| `bg-topbar` | `#14171d` |
| `bg-elevated` | `#1d222b` |
| `on-accent` | `#0b0d11` |
| `playhead` | `#ff5a36` |
| `status-ok` | `#34d399` |
| `control-disabled-bg` | `#14171e` |
| `control-disabled-border` | `#222731` |
| `text-disabled` | `#5d6676` |
| `lane-sfx-bg` | `#161420` |
| `sfx-strip` | `#a78bfa` |
| `sfx-fill` | `#281f42` |
| `sfx-border` | `#b794f6` |
| `sfx-text` | `#d8b4fe` |
| `video-fill-selected` | `#254373` |
| `sfx-fill-selected` | `#372a5c` |
| `audio-fill-selected` | `#1a4d4a` |
| `audio-wave` | `#2aa899` |
| `sfx-wave` | `#8f74d6` |
| `space-6` | `24px` |
| `ctrl-sm` | `24px` |
| `ctrl-md` | `28px` |
| `header-h` | `32px` |
| `topbar-h` | `44px` |
| `statusbar-h` | `28px` |
| `timeline-h` | `216px` |
