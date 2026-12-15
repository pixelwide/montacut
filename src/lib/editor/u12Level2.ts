import type { PendingHumanCheckItem } from './types';

export type Level2AutoStatus = 'PASS' | 'FAIL' | 'NOT_RUN';
export type Level2RealStatus = 'PASS' | 'FAIL' | 'NOT_RUN';
export type Level2HumanStatus = 'PENDING_HUMAN_CHECK' | 'PASS' | 'FAIL';
export type Level2OverallStatus = 'PASS' | 'FAIL' | 'PENDING_REAL_WORKS_AND_HUMAN_CHECK';

export type U12HumanGroup = 'U07' | 'U08' | 'U10' | 'U11' | 'L2';

export interface U12HumanCheckItem extends PendingHumanCheckItem {
  group?: U12HumanGroup;
}

export interface Level2AxisRow {
  axis_id: string;
  axis_no: number;
  name: string;
  auto_cases: string[];
  real_cases: string[];
  human_checks: string[];
  auto: Level2AutoStatus;
  real: Level2RealStatus;
  human: Level2HumanStatus;
  overall: Level2OverallStatus;
}

export interface Level2MatrixResponse {
  schema_version: string;
  overall_status: Level2OverallStatus;
  rows: Level2AxisRow[];
  human_checks: U12HumanCheckItem[];
}

export interface WorklogEntryDto {
  unit: 'U12a' | 'U12b' | 'U12c';
  work_kind: 'SYNTHETIC_U12A' | 'MV_CHORUS_2ND' | 'MV_FULL_SONG' | 'SHORTS_REAL';
  machine_tag: string;
  source_copy_id?: string;
  source_sha256_before?: string;
  source_sha256_after?: string;
  human_active_ms: number;
  elapsed_total_ms: number;
  master_audio_corrupted: number;
  lock_breach: number;
  unintended_change: number;
  undo_failure: number;
  abs_path_leak_count: number;
  ime_leak_count: number;
  stale_preview_count: number;
  worst_ui_stall_ms: number;
  audio_underrun_count: number;
  human_checks_status: 'PENDING_HUMAN_CHECK' | 'PASS' | 'FAIL';
}

export interface DefectRetestEntryDto {
  defect_id: string;
  unit: 'U12a' | 'U12b' | 'U12c';
  work_kind: 'SYNTHETIC' | 'MV_CHORUS_2ND' | 'MV_FULL_SONG' | 'SHORTS_REAL';
  severity: 'Blocker' | 'Major' | 'Minor' | 'PerfWarning';
  symptom: string;
  root_cause: string;
  commit_sha: string;
  regression_test: string;
  retest_command: string;
  retest_result: 'OPEN' | 'FIXED_PENDING_MAC2' | 'PASS' | 'FAIL';
}

const CANONICAL_U07_CHECKS: U12HumanCheckItem[] = [
  { id: 'H-01', group: 'U07', title: '리타임·립싱크 보컬/안무 인지 정합성 확인', status: 'PENDING_HUMAN_CHECK' },
  { id: 'H-02', group: 'U07', title: '다해상도 실창 가독성 및 90% Safe Area 여백 확인', status: 'PENDING_HUMAN_CHECK' },
  { id: 'H-03', group: 'U07', title: '실제 편집 작업 중 키보드/마우스 조작감 확인', status: 'PENDING_HUMAN_CHECK' },
  { id: 'H-04', group: 'U07', title: 'Shorts/MV 다화면 종횡비 크롭·레터박스 정책 확인', status: 'PENDING_HUMAN_CHECK' },
];

const CANONICAL_U08_CHECKS: U12HumanCheckItem[] = [
  { id: 'M-01', group: 'U08', title: '46컷 풀 인제스트·640px 이하 프록시·서브롤/블라인드 격리·무단 리타임 없음', status: 'PENDING_HUMAN_CHECK' },
  { id: 'M-02', group: 'U08', title: '비트/보컬 앵커 립싱크·가창 체감(후렴 30초, A01~A10)', status: 'PENDING_HUMAN_CHECK' },
  { id: 'M-03', group: 'U08', title: '한글 IME 입력 중 타임라인 단축키 오동작 없음 확인', status: 'PENDING_HUMAN_CHECK' },
  { id: 'M-04', group: 'U08', title: '타임라인 마우스 드래그/트림/리플/줌 조작감 실물 확인', status: 'PENDING_HUMAN_CHECK' },
  { id: 'M-05', group: 'U08', title: '마스터 오디오 vs 믹싱 출력 위상/립싱크 청취 확인', status: 'PENDING_HUMAN_CHECK' },
];

const CANONICAL_U10_CHECKS: U12HumanCheckItem[] = [
  { id: 'C-01', group: 'U10', title: '후보 비교(Orig / Option A / Option B) 전환 시 재생·오디오 드리프트 및 프리뷰 정확성 체감', status: 'PENDING_HUMAN_CHECK' },
  { id: 'C-02', group: 'U10', title: '부분 적용(번들 선택)·Undo/Redo·재열기 후 타임라인/Diff 일치 체감', status: 'PENDING_HUMAN_CHECK' },
  { id: 'R-01', group: 'U10', title: 'AI_GUARD 자동 잠금 보호 및 수동 해제/재편집 UX 납득성', status: 'PENDING_HUMAN_CHECK' },
  { id: 'R-02', group: 'U10', title: 'ReviewPending(<=3f 플래시 확인) 및 ConflictModal 닫힘 후 포커스/선택/B-trim/Undo 복구감', status: 'PENDING_HUMAN_CHECK' },
  { id: 'R-03', group: 'U10', title: '실제 하트투파트 후렴 2차 수정 E2E 적용·보컬/비트 싱크 체감', status: 'PENDING_HUMAN_CHECK' },
];

const CANONICAL_U11_CHECKS: U12HumanCheckItem[] = [
  { id: 'S-01', group: 'U11', title: '실제 낙원당구장 쇼츠 원본 1개 스튜디오 스테이징 및 9:16 리프레임 시각 구도 확인', status: 'PENDING_HUMAN_CHECK' },
  { id: 'S-02', group: 'U11', title: '한글 자막 줄바꿈·Safe Area 여백·가독성·IME 입력 실감 확인', status: 'PENDING_HUMAN_CHECK' },
  { id: 'S-03', group: 'U11', title: '대화/효과음/BGM 다중 트랙 믹싱 밸런스·페이드 청취 및 가이드 미노출 확인', status: 'PENDING_HUMAN_CHECK' },
  { id: 'S-04', group: 'U11', title: '프리뷰 vs 실렌더 9:16 결과물(SwBitExact/HwDecodeExact) 컷 전환 0f 체감 동기 확인', status: 'PENDING_HUMAN_CHECK' },
  { id: 'S-05', group: 'U11', title: 'LOCK-05 상대 타이밍 보호 규칙 체감 및 수동 Undo/Redo 복원 확인', status: 'PENDING_HUMAN_CHECK' },
];

const CANONICAL_L2_CHECKS: U12HumanCheckItem[] = [
  { id: 'L2-01', group: 'L2', title: 'HTP 후렴 2차(U10-A08) + 전곡(U12-R01) 결과물 리듬/싱크/보컬 정합 실물 확인', status: 'PENDING_HUMAN_CHECK' },
  { id: 'L2-02', group: 'L2', title: '낙원당구장 실물 쇼츠(U12-R02) 9:16 자막/음성/리액션/리타임 품질 실물 확인', status: 'PENDING_HUMAN_CHECK' },
  { id: 'L2-03', group: 'L2', title: '규격서 이식 결과(U12-R03)의 창작 의도 부합성 및 NEEDS_HUMAN_PICK 수용성 확인', status: 'PENDING_HUMAN_CHECK' },
  { id: 'L2-04', group: 'L2', title: '"다음 실제 MV·쇼츠 편집을 이 앱으로 끝까지 진행할 수 있는가?" 최종 Go/No-Go 서명', status: 'PENDING_HUMAN_CHECK' },
];

export function defaultL2HumanChecks(): U12HumanCheckItem[] {
  return CANONICAL_L2_CHECKS.map((item) => ({ ...item, status: 'PENDING_HUMAN_CHECK' }));
}

export function defaultAll23HumanChecks(): U12HumanCheckItem[] {
  return [
    ...CANONICAL_U07_CHECKS,
    ...CANONICAL_U08_CHECKS,
    ...CANONICAL_U10_CHECKS,
    ...CANONICAL_U11_CHECKS,
    ...CANONICAL_L2_CHECKS,
  ].map((item) => ({ ...item, status: 'PENDING_HUMAN_CHECK' }));
}

/**
 * Forces every item in the 23-check Level 2 human checklist back to `PENDING_HUMAN_CHECK`
 * so automated runners/UI never fabricate a human `PASS`.
 */
export function sanitizeAllHumanChecksPending(
  incoming?: PendingHumanCheckItem[],
): U12HumanCheckItem[] {
  const byId = new Map<string, string>();
  for (const item of incoming ?? []) {
    if (item && item.id) {
      byId.set(item.id, item.title);
    }
  }
  return defaultAll23HumanChecks().map((canonical) => ({
    ...canonical,
    title: byId.get(canonical.id) ?? canonical.title,
    status: 'PENDING_HUMAN_CHECK',
  }));
}

interface AxisTemplate {
  axis_no: number;
  axis_id: string;
  name: string;
  auto_cases: string[];
  real_cases: string[];
  human_checks: string[];
}

const AXIS_TEMPLATES: AxisTemplate[] = [
  {
    axis_no: 1,
    axis_id: 'L2-AX-01',
    name: '장기 타임라인 안정성',
    auto_cases: ['U12-A01'],
    real_cases: ['U12-R01_htp_full_song'],
    human_checks: ['M-01', 'L2-01'],
  },
  {
    axis_no: 2,
    axis_id: 'L2-AX-02',
    name: '성능·동시 부하 천장',
    auto_cases: ['U12-A02'],
    real_cases: ['U12-R01_htp_full_song', 'U12-R02_nakwon_shorts'],
    human_checks: ['H-03', 'M-04', 'S-01'],
  },
  {
    axis_no: 3,
    axis_id: 'L2-AX-03',
    name: '크래시/손상/이관 복구',
    auto_cases: ['U12-A03'],
    real_cases: ['U10-A08_htp_chorus_2nd', 'U12-R01_htp_full_song'],
    human_checks: ['C-02', 'R-03', 'S-05'],
  },
  {
    axis_no: 4,
    axis_id: 'L2-AX-04',
    name: '오프라인 이식성',
    auto_cases: ['U12-A04'],
    real_cases: ['U12-R01_htp_full_song', 'U12-R02_nakwon_shorts'],
    human_checks: ['M-02', 'R-02', 'S-04'],
  },
  {
    axis_no: 5,
    axis_id: 'L2-AX-05',
    name: '규칙/규격서 교차 작품 일반화',
    auto_cases: ['U12-A05'],
    real_cases: ['U12-R03_cross_work_ruleset_transfer'],
    human_checks: ['L2-03'],
  },
  {
    axis_no: 6,
    axis_id: 'L2-AX-06',
    name: '실편집 기능 완결성',
    auto_cases: ['U12-A06'],
    real_cases: ['U10-A08_htp_chorus_2nd', 'U12-R02_nakwon_shorts'],
    human_checks: ['M-05', 'R-01', 'S-02', 'S-03'],
  },
  {
    axis_no: 7,
    axis_id: 'L2-AX-07',
    name: '회귀 100% 무결성',
    auto_cases: ['U12-A07', 'U12-A08'],
    real_cases: ['U10-A08_htp_chorus_2nd', 'U12-R01_htp_full_song', 'U12-R02_nakwon_shorts'],
    human_checks: ['H-01', 'H-02', 'H-04', 'C-01', 'M-03'],
  },
  {
    axis_no: 8,
    axis_id: 'L2-AX-08',
    name: '실사용 완료 서명',
    auto_cases: ['U12-A01', 'U12-A02', 'U12-A03', 'U12-A04', 'U12-A05', 'U12-A06', 'U12-A07', 'U12-A08'],
    real_cases: [
      'U10-A08_htp_chorus_2nd',
      'U12-R01_htp_full_song',
      'U12-R02_nakwon_shorts',
      'U12-R03_cross_work_ruleset_transfer',
    ],
    human_checks: defaultAll23HumanChecks().map((c) => c.id),
  },
];

function reduceGateStatuses(ids: string[], map: Record<string, Level2AutoStatus>): Level2AutoStatus {
  let sawFail = false;
  let sawNotRun = false;
  for (const id of ids) {
    const st = map[id] ?? 'NOT_RUN';
    if (st === 'FAIL') sawFail = true;
    else if (st !== 'PASS') sawNotRun = true;
  }
  if (sawFail) return 'FAIL';
  if (sawNotRun || ids.length === 0) return 'NOT_RUN';
  return 'PASS';
}

function reduceHumanStatuses(
  ids: string[],
  checks: PendingHumanCheckItem[],
): Level2HumanStatus {
  const byId = new Map(checks.map((c) => [c.id, c.status]));
  let sawFail = false;
  let allPass = ids.length > 0;
  for (const id of ids) {
    const st = byId.get(id) ?? 'PENDING_HUMAN_CHECK';
    if (st === 'FAIL') {
      sawFail = true;
      allPass = false;
    } else if (st !== 'PASS') {
      allPass = false;
    }
  }
  if (sawFail) return 'FAIL';
  return allPass ? 'PASS' : 'PENDING_HUMAN_CHECK';
}

/**
 * Computes the Neon §2.5 8-row Level 2 matrix with strict 3-column separation (`auto`, `real`, `human`).
 * Never emits an interim `LEVEL_2_MV_ONLY` label (`OPEN-R16-3`).
 */
export function computeLevel2Matrix(
  autoStatuses: Record<string, Level2AutoStatus>,
  realStatuses: Record<string, Level2RealStatus>,
  humanChecks: PendingHumanCheckItem[],
): Level2AxisRow[] {
  return AXIS_TEMPLATES.map((tpl) => {
    const auto = reduceGateStatuses(tpl.auto_cases, autoStatuses);
    const real = reduceGateStatuses(tpl.real_cases, realStatuses);
    const human = reduceHumanStatuses(tpl.human_checks, humanChecks);
    let overall: Level2OverallStatus = 'PENDING_REAL_WORKS_AND_HUMAN_CHECK';
    if (auto === 'FAIL' || real === 'FAIL' || human === 'FAIL') {
      overall = 'FAIL';
    } else if (auto === 'PASS' && real === 'PASS' && human === 'PASS') {
      overall = 'PASS';
    }
    return {
      axis_id: tpl.axis_id,
      axis_no: tpl.axis_no,
      name: tpl.name,
      auto_cases: [...tpl.auto_cases],
      real_cases: [...tpl.real_cases],
      human_checks: [...tpl.human_checks],
      auto,
      real,
      human,
      overall,
    };
  });
}

export function computeLevel2OverallStatus(rows: Level2AxisRow[]): Level2OverallStatus {
  if (rows.some((r) => r.overall === 'FAIL')) return 'FAIL';
  if (rows.length === 8 && rows.every((r) => r.overall === 'PASS')) return 'PASS';
  return 'PENDING_REAL_WORKS_AND_HUMAN_CHECK';
}

export function summarizeColumnReadiness(rows: Level2AxisRow[]): {
  autoReady: boolean;
  realReady: boolean;
  humanReady: boolean;
  partialAutoOnly: boolean;
} {
  const autoReady = rows.length === 8 && rows.every((r) => r.auto === 'PASS');
  const realReady = rows.length === 8 && rows.every((r) => r.real === 'PASS');
  const humanReady = rows.length === 8 && rows.every((r) => r.human === 'PASS');
  return {
    autoReady,
    realReady,
    humanReady,
    partialAutoOnly: autoReady && !realReady && !humanReady,
  };
}

export function validateWorklogEntry(entry: WorklogEntryDto): string[] {
  const errs: string[] = [];
  if (!entry.machine_tag || entry.machine_tag.trim().length === 0) {
    errs.push('machine_tag is required');
  }
  if (/\/Users\/|\/home\//.test(entry.machine_tag) || /\/Users\/|\/home\//.test(entry.source_copy_id ?? '')) {
    errs.push('host user home path (PII) is forbidden in worklog');
  }
  if (entry.work_kind !== 'SYNTHETIC_U12A') {
    if (!entry.source_sha256_before || !entry.source_sha256_after) {
      errs.push('source_sha256_before and source_sha256_after required for real works');
    } else if (entry.source_sha256_before !== entry.source_sha256_after) {
      errs.push('source_sha256_before !== source_sha256_after (source mutability violation)');
    }
  }
  const zeroFields: Array<[string, number]> = [
    ['master_audio_corrupted', entry.master_audio_corrupted],
    ['lock_breach', entry.lock_breach],
    ['unintended_change', entry.unintended_change],
    ['undo_failure', entry.undo_failure],
    ['abs_path_leak_count', entry.abs_path_leak_count],
    ['ime_leak_count', entry.ime_leak_count],
    ['stale_preview_count', entry.stale_preview_count],
    ['audio_underrun_count', entry.audio_underrun_count],
  ];
  for (const [k, v] of zeroFields) {
    if (v !== 0) errs.push(`${k} expected 0, got ${v}`);
  }
  if (entry.worst_ui_stall_ms >= 100) {
    errs.push(`worst_ui_stall_ms=${entry.worst_ui_stall_ms} >= 100ms hard fail threshold`);
  }
  return errs;
}

export function validateDefectRetestEntry(entry: DefectRetestEntryDto): string[] {
  const errs: string[] = [];
  if (!/^DEF-U12-\d{3}$/.test(entry.defect_id)) {
    errs.push(`invalid defect_id format: ${entry.defect_id}`);
  }
  if (
    (entry.severity === 'Blocker' || entry.severity === 'Major') &&
    entry.retest_result === 'PASS'
  ) {
    if (!entry.commit_sha || entry.commit_sha === '-') {
      errs.push('Blocker/Major PASS requires commit_sha');
    }
    if (!entry.regression_test || entry.regression_test === '-') {
      errs.push('Blocker/Major PASS requires regression_test');
    }
    if (!entry.retest_command || entry.retest_command === '-') {
      errs.push('Blocker/Major PASS requires retest_command');
    }
  }
  return errs;
}
