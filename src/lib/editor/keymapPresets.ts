export type PresetId = 'fcp' | 'premiere' | 'resolve' | 'capcut';

export type ActionId =
  | 'ACT-01'
  | 'ACT-02'
  | 'ACT-03'
  | 'ACT-04'
  | 'ACT-05'
  | 'ACT-06'
  | 'ACT-07'
  | 'ACT-08'
  | 'ACT-09'
  | 'ACT-10'
  | 'ACT-11'
  | 'ACT-12'
  | 'ACT-13'
  | 'ACT-14'
  | 'ACT-15'
  | 'ACT-16'
  | 'ACT-17'
  | 'ACT-18'
  | 'ACT-19'
  | 'ACT-20'
  | 'ACT-21'
  | 'ACT-22'
  | 'ACT-23'
  | 'ACT-24'
  | 'ACT-25'
  | 'ACT-26'
  | 'ACT-27'
  | 'ACT-28'
  | 'ACT-29'
  | 'ACT-30'
  | 'ACT-31'
  | 'ACT-32'
  | 'ACT-33'
  | 'ACT-34'
  | 'AUX-ESC'
  | 'AUX-STEP5L'
  | 'AUX-STEP5R'
  | 'AUX-PREVMARKER'
  | 'REV-ORIG'
  | 'REV-A'
  | 'REV-B';

export interface KeyBinding {
  code: string;
  mod: boolean;
  shift: boolean;
  alt: boolean;
  ctrl: boolean;
}

export interface ActionMeta {
  id: ActionId;
  group: 'P' | 'E' | 'M' | 'V' | 'AUX' | 'REV';
  labelKo: string;
  labelEn: string;
  labelJa: string;
  coreCommandLabel: string;
  preservesNonRippleDelete?: boolean;
}

export const ACTION_CATALOG: ActionMeta[] = [
  { id: 'ACT-01', group: 'P', labelKo: '재생 / 일시정지', labelEn: 'Play / Pause', labelJa: '再生 / 一時停止', coreCommandLabel: 'Transport(LForward/KStop)' },
  { id: 'ACT-02', group: 'P', labelKo: '역방향 재생', labelEn: 'Play Backward', labelJa: '逆再生', coreCommandLabel: 'Transport(JReverse)' },
  { id: 'ACT-03', group: 'P', labelKo: '정지', labelEn: 'Stop', labelJa: '停止', coreCommandLabel: 'Transport(KStop)' },
  { id: 'ACT-04', group: 'P', labelKo: '정방향 재생', labelEn: 'Play Forward', labelJa: '順再生', coreCommandLabel: 'Transport(LForward)' },
  { id: 'ACT-05', group: 'P', labelKo: '이전 1프레임', labelEn: 'Previous 1 Frame', labelJa: '前へ1フレーム', coreCommandLabel: 'Transport(StepFrames(-1))' },
  { id: 'ACT-06', group: 'P', labelKo: '다음 1프레임', labelEn: 'Next 1 Frame', labelJa: '次へ1フレーム', coreCommandLabel: 'Transport(StepFrames(+1))' },
  { id: 'ACT-07', group: 'P', labelKo: '이전 편집점 점프', labelEn: 'Jump to Previous Edit Point', labelJa: '前の編集点へ移動', coreCommandLabel: 'Transport(PrevCut)' },
  { id: 'ACT-08', group: 'P', labelKo: '다음 편집점 점프', labelEn: 'Jump to Next Edit Point', labelJa: '次の編集点へ移動', coreCommandLabel: 'Transport(NextCut)' },
  { id: 'ACT-09', group: 'P', labelKo: '시작점(In) 지정', labelEn: 'Set In Point', labelJa: 'イン点を設定', coreCommandLabel: 'SetInPoint(playhead)' },
  { id: 'ACT-10', group: 'P', labelKo: '끝점(Out) 지정', labelEn: 'Set Out Point', labelJa: 'アウト点を設定', coreCommandLabel: 'SetOutPoint(playhead)' },
  { id: 'ACT-11', group: 'E', labelKo: '플레이헤드 분할', labelEn: 'Split at Playhead', labelJa: '再生ヘッドで分割', coreCommandLabel: 'SplitAtPlayhead' },
  { id: 'ACT-12', group: 'E', labelKo: '선택 도구', labelEn: 'Selection Tool', labelJa: '選択ツール', coreCommandLabel: 'ToolMode::Select' },
  { id: 'ACT-13', group: 'E', labelKo: '면도날 도구', labelEn: 'Razor Tool', labelJa: 'カミソリツール', coreCommandLabel: 'ToolMode::Razor' },
  { id: 'ACT-14', group: 'E', labelKo: '삽입 편집 (Insert)', labelEn: 'Insert Edit', labelJa: '挿入編集 (Insert)', coreCommandLabel: 'InsertRange' },
  { id: 'ACT-15', group: 'E', labelKo: '덮어쓰기 편집 (Overwrite)', labelEn: 'Overwrite Edit', labelJa: '上書き編集 (Overwrite)', coreCommandLabel: 'OverwriteRange' },
  { id: 'ACT-16', group: 'E', labelKo: '동일길이 교체 (Replace)', labelEn: 'Replace (Same Length)', labelJa: '同長で置換 (Replace)', coreCommandLabel: 'ReplaceSelectedSameLength' },
  { id: 'ACT-17', group: 'E', labelKo: '삭제 (비리플·갭 유지)', labelEn: 'Delete (Non-Ripple, Keep Gap)', labelJa: '削除（リップルなし・隙間維持）', coreCommandLabel: 'DeleteSelected { ripple: false }', preservesNonRippleDelete: true },
  { id: 'ACT-18', group: 'E', labelKo: '리플 삭제 (명시 선택)', labelEn: 'Ripple Delete (Explicit)', labelJa: 'リップル削除（明示）', coreCommandLabel: 'DeleteSelected { ripple: true }' },
  { id: 'ACT-19', group: 'E', labelKo: '에지 -1f 트림', labelEn: 'Trim Start Edge -1f', labelJa: '開始エッジ -1f トリム', coreCommandLabel: 'NudgeTrimEdge(-1, ripple:false)' },
  { id: 'ACT-20', group: 'E', labelKo: '에지 +1f 트림', labelEn: 'Trim End Edge +1f', labelJa: '終了エッジ +1f トリム', coreCommandLabel: 'NudgeTrimEdge(+1, ripple:false)' },
  { id: 'ACT-21', group: 'E', labelKo: '인접 경계 롤 -1f', labelEn: 'Roll Adjacent Boundary -1f', labelJa: '隣接境界ロール -1f', coreCommandLabel: 'NudgeRoll(-1)' },
  { id: 'ACT-22', group: 'E', labelKo: '인접 경계 롤 +1f', labelEn: 'Roll Adjacent Boundary +1f', labelJa: '隣接境界ロール +1f', coreCommandLabel: 'NudgeRoll(+1)' },
  { id: 'ACT-23', group: 'E', labelKo: '스냅 토글', labelEn: 'Toggle Snap', labelJa: 'スナップ切替', coreCommandLabel: 'ToggleSnap(!snap)' },
  { id: 'ACT-24', group: 'V', labelKo: '타임라인 줌 인', labelEn: 'Zoom Timeline In', labelJa: 'タイムライン拡大', coreCommandLabel: 'ZoomIn' },
  { id: 'ACT-25', group: 'V', labelKo: '타임라인 줌 아웃', labelEn: 'Zoom Timeline Out', labelJa: 'タイムライン縮小', coreCommandLabel: 'ZoomOut' },
  { id: 'ACT-26', group: 'V', labelKo: '실행 취소 (Undo)', labelEn: 'Undo', labelJa: '元に戻す (Undo)', coreCommandLabel: 'Session::undo' },
  { id: 'ACT-27', group: 'V', labelKo: '다시 실행 (Redo)', labelEn: 'Redo', labelJa: 'やり直す (Redo)', coreCommandLabel: 'Session::redo' },
  { id: 'ACT-28', group: 'V', labelKo: '프로젝트 저장', labelEn: 'Save Project', labelJa: 'プロジェクト保存', coreCommandLabel: 'ProjectStore::save_generation' },
  { id: 'ACT-29', group: 'M', labelKo: '선택 클립 HARD_LOCK 잠금/해제', labelEn: 'Toggle Hard Lock on Selected Clip', labelJa: '選択クリップの HARD_LOCK 切替', coreCommandLabel: 'LockHard / UnlockHard' },
  { id: 'ACT-30', group: 'M', labelKo: '다음 마커 이동', labelEn: 'Jump to Next Marker', labelJa: '次のマーカーへ', coreCommandLabel: 'JumpNextMarker' },
  { id: 'ACT-31', group: 'E', labelKo: '선택 클립 비활성화/활성화', labelEn: 'Toggle Clip Enabled', labelJa: '選択クリップの有効/無効切替', coreCommandLabel: 'SetClipEnabled' },
  { id: 'ACT-32', group: 'E', labelKo: '선택 클립 복제', labelEn: 'Duplicate Selected Clips', labelJa: '選択クリップを複製', coreCommandLabel: 'DuplicateClips' },
  { id: 'ACT-33', group: 'E', labelKo: '오디오 분리', labelEn: 'Detach Audio', labelJa: '音声を分離', coreCommandLabel: 'DetachAudio' },
  { id: 'ACT-34', group: 'E', labelKo: '오디오 다시 연결', labelEn: 'Reattach Audio', labelJa: '音声を再リンク', coreCommandLabel: 'ReattachAudio' },
  { id: 'AUX-ESC', group: 'AUX', labelKo: '드래그 취소 / 모달 닫기', labelEn: 'Cancel Drag / Close Modal', labelJa: 'ドラッグ取消 / モーダルを閉じる', coreCommandLabel: 'CancelDraft / CloseModal' },
  { id: 'AUX-STEP5L', group: 'AUX', labelKo: '이전 5프레임', labelEn: 'Previous 5 Frames', labelJa: '前へ5フレーム', coreCommandLabel: 'Transport(StepFrames(-5))' },
  { id: 'AUX-STEP5R', group: 'AUX', labelKo: '다음 5프레임', labelEn: 'Next 5 Frames', labelJa: '次へ5フレーム', coreCommandLabel: 'Transport(StepFrames(+5))' },
  { id: 'AUX-PREVMARKER', group: 'AUX', labelKo: '이전 마커 이동', labelEn: 'Jump to Previous Marker', labelJa: '前のマーカーへ', coreCommandLabel: 'JumpPrevMarker' },
  { id: 'REV-ORIG', group: 'REV', labelKo: '고정 A/B: 원안 (읽기 전용)', labelEn: 'Fixed A/B: Original (Read-Only)', labelJa: '固定A/B: 元版（読み取り専用）', coreCommandLabel: 'SelectPreviewBranch(null)' },
  { id: 'REV-A', group: 'REV', labelKo: '고정 A/B: 후보 A (읽기 전용)', labelEn: 'Fixed A/B: Candidate A (Read-Only)', labelJa: '固定A/B: 候補A（読み取り専用）', coreCommandLabel: 'SelectPreviewBranch(A)' },
  { id: 'REV-B', group: 'REV', labelKo: '고정 A/B: 후보 B (읽기 전용)', labelEn: 'Fixed A/B: Candidate B (Read-Only)', labelJa: '固定A/B: 候補B（読み取り専用）', coreCommandLabel: 'SelectPreviewBranch(B)' },
];

export function k(
  code: string,
  opts: { mod?: boolean; shift?: boolean; alt?: boolean; ctrl?: boolean } = {}
): KeyBinding {
  return {
    code,
    mod: Boolean(opts.mod),
    shift: Boolean(opts.shift),
    alt: Boolean(opts.alt),
    ctrl: Boolean(opts.ctrl),
  };
}

const SHARED_CORE: Record<
  | 'ACT-01'
  | 'ACT-02'
  | 'ACT-03'
  | 'ACT-04'
  | 'ACT-05'
  | 'ACT-06'
  | 'ACT-07'
  | 'ACT-08'
  | 'ACT-09'
  | 'ACT-10'
  | 'ACT-17'
  | 'ACT-18'
  | 'ACT-19'
  | 'ACT-20'
  | 'ACT-21'
  | 'ACT-22'
  | 'ACT-24'
  | 'ACT-25'
  | 'ACT-26'
  | 'ACT-27'
  | 'ACT-28'
  | 'ACT-29'
  | 'ACT-30'
  | 'ACT-31'
  | 'ACT-32'
  | 'ACT-33'
  | 'ACT-34'
  | 'AUX-ESC'
  | 'AUX-STEP5L'
  | 'AUX-STEP5R'
  | 'AUX-PREVMARKER'
  | 'REV-ORIG'
  | 'REV-A'
  | 'REV-B',
  KeyBinding
> = {
  'ACT-01': k('Space'),
  'ACT-02': k('KeyJ'),
  'ACT-03': k('KeyK'),
  'ACT-04': k('KeyL'),
  'ACT-05': k('ArrowLeft'),
  'ACT-06': k('ArrowRight'),
  'ACT-07': k('ArrowUp'),
  'ACT-08': k('ArrowDown'),
  'ACT-09': k('KeyI'),
  'ACT-10': k('KeyO'),
  'ACT-17': k('Backspace'),
  'ACT-18': k('Backspace', { shift: true }),
  'ACT-19': k('BracketLeft'),
  'ACT-20': k('BracketRight'),
  'ACT-21': k('BracketLeft', { shift: true }),
  'ACT-22': k('BracketRight', { shift: true }),
  'ACT-24': k('Equal', { mod: true }),
  'ACT-25': k('Minus', { mod: true }),
  'ACT-26': k('KeyZ', { mod: true }),
  'ACT-27': k('KeyZ', { mod: true, shift: true }),
  'ACT-28': k('KeyS', { mod: true }),
  'ACT-29': k('KeyL', { mod: true }),
  'ACT-30': k('KeyM'),
  'ACT-31': k('KeyV'),
  'ACT-32': k('KeyD', { mod: true }),
  'ACT-33': k('KeyA', { alt: true }),
  'ACT-34': k('KeyA', { alt: true, shift: true }),
  'AUX-ESC': k('Escape'),
  'AUX-STEP5L': k('ArrowLeft', { shift: true }),
  'AUX-STEP5R': k('ArrowRight', { shift: true }),
  'AUX-PREVMARKER': k('KeyM', { shift: true }),
  'REV-ORIG': k('Digit1', { ctrl: true }),
  'REV-A': k('Digit2', { ctrl: true }),
  'REV-B': k('Digit3', { ctrl: true }),
};

export const KEYMAP_PRESETS: Record<PresetId, Record<ActionId, KeyBinding>> = {
  fcp: {
    ...SHARED_CORE,
    'ACT-11': k('KeyB', { mod: true }),
    'ACT-12': k('KeyA'),
    'ACT-13': k('KeyB'),
    'ACT-14': k('KeyW'),
    'ACT-15': k('KeyD'),
    'ACT-16': k('KeyR', { shift: true }),
    'ACT-23': k('KeyN'),
  },
  premiere: {
    ...SHARED_CORE,
    'ACT-11': k('KeyK', { mod: true }),
    'ACT-12': k('KeyA'),
    'ACT-13': k('KeyC'),
    'ACT-14': k('Comma'),
    'ACT-15': k('Period'),
    'ACT-16': k('KeyR', { shift: true }),
    'ACT-23': k('KeyS'),
  },
  resolve: {
    ...SHARED_CORE,
    'ACT-11': k('KeyB', { mod: true }),
    'ACT-12': k('KeyA'),
    'ACT-13': k('KeyB'),
    'ACT-14': k('F9'),
    'ACT-15': k('F10'),
    'ACT-16': k('F11'),
    'ACT-23': k('KeyN'),
  },
  capcut: {
    ...SHARED_CORE,
    'ACT-11': k('KeyB', { mod: true }),
    'ACT-12': k('KeyA'),
    'ACT-13': k('KeyB'),
    'ACT-14': k('KeyW'),
    'ACT-15': k('KeyD'),
    'ACT-16': k('KeyR', { shift: true }),
    'ACT-23': k('KeyN'),
  },
};

export const PRESET_LABELS: Record<PresetId, string> = {
  fcp: 'Final Cut Pro',
  premiere: 'Premiere Pro',
  resolve: 'DaVinci Resolve',
  capcut: 'CapCut',
};
