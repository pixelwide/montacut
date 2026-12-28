import test from 'node:test';
import assert from 'node:assert/strict';
import * as index from '../src/index.mjs';

const namespaces = [
  'adjustmentLayer',
  'aiCandidateReview',
  'aiCursor',
  'aiEditPlanPreview',
  'aiLiveView',
  'aiRecipePatchApply',
  'anchorPoint',
  'aspectRatioIconPopup',
  'audioChannelMapping',
  'audioChannelSwapMono',
  'audioCompressorRatio',
  'audioDeesser',
  'audioDucking',
  'audioEqDynamics',
  'audioFadeCurve',
  'audioFadeCurveHandle',
  'audioMeter',
  'audioMeterPeakClip',
  'audioMixerPanel',
  'audioNoiseGate',
  'audioReverbMix',
  'audioStemExport',
  'audioSyncOffsetNudge',
  'autoReframe',
  'autobackupRestorePoint',
  'autosaveRecoveryPrompt',
  'backgroundRemove',
  'beatEdit',
  'beatSync',
  'blendOpacity2',
  'blurStrength',
  'chromaKey',
  'clipAlignDistribute',
  'clipAttributeResetBatch',
  'clipAudioDetachRelink',
  'clipBlendMode',
  'clipBookmark',
  'clipColorLabelBatch',
  'clipCropAspectLock',
  'clipDuplicateArray',
  'clipDuplicatePasteOffset',
  'clipDurationNumericInput',
  'clipFreezeFrameHold',
  'clipGainEnvelope',
  'clipGroupUngroup',
  'clipLinkGroup',
  'clipMetadataTag',
  'clipOpacityKeyframe',
  'clipPosterFrame',
  'clipPosterFramePick',
  'clipRename',
  'clipReplace',
  'clipReplaceTake',
  'clipReversePlayback',
  'clipSelection',
  'clipSlipSlide',
  'clipSlipSlideTrim',
  'clipSpeedPitchKeep',
  'clipSpeedRamp',
  'clipSpeedRipplePush',
  'clipSplitMerge',
  'clipTrimRipple',
  'clipVolumeKeyframe',
  'clipZoomPanKeyframe',
  'colorGrade',
  'colorHslSelective',
  'colorPanel',
  'colorPreset',
  'colorTemperatureTint',
  'colorWheelLgg',
  'commandPalette',
  'cropSafeareaOverlay',
  'cropTransform',
  'denoise',
  'detachAudio',
  'dragSelectEdit',
  'effectFavoritesRecent',
  'effectPack',
  'effectRegistry',
  'effectStack',
  'effectStackPanel',
  'emptyProjectImportCta',
  'exportAudioOnlyFormat',
  'exportCompleteReveal',
  'exportDiskSpacePreflight',
  'exportHistory',
  'exportPreflightMissingMedia',
  'exportQueue',
  'exportQueuePauseResume',
  'exportRange',
  'exportSizeBitrateEstimate',
  'exportSnapshotEditLock',
  'exportSubtitleSidecar',
  'exportVerifyOpen',
  'fftAnalysis',
  'frameExtract',
  'frameStepTimecodeJump',
  'freezeReverse',
  'fx03Primitives',
  'fx04Primitives',
  'gifExport',
  'historyPanel',
  'iconToolbar',
  'importCodecSupport',
  'importDuplicate',
  'importFailureRetry',
  'importLargeFileProgress',
  'inspectorProperty',
  'jlCut',
  'keyframeCopyPaste',
  'keyframeEdit',
  'lensCorrection',
  'loudnessNormalize',
  'lutCube',
  'magneticSnap',
  'markerChapter',
  'maskEdit',
  'mediaBinSortFilter',
  'mediaImportDuplicateChoice',
  'mediaImportProgressCancel',
  'mediaImportQueue',
  'mediaPoolFolderOrganize',
  'mediaPoolSearchFilterSort',
  'mediaPoolSmartCollection',
  'mediaPoolUnusedCleanup',
  'mediaPoolUnusedIndicator',
  'mediaRelink',
  'missingFontSubstitute',
  'motionTracking',
  'multiMouseEdit',
  'multicamAngleSwitch',
  'multicamSwitch',
  'nestedCompound',
  'outputFormat',
  'p65BatchCommandContract',
  'panelDensity',
  'pasteAttributes',
  'playbackDeleteClip',
  'playbackDropResume',
  'playheadPreviewControl',
  'prepArchive',
  'prepAudioMix',
  'prepAutosave',
  'prepBatchExport',
  'prepColorLut',
  'prepColorSpace',
  'prepCrossfade',
  'prepDucking',
  'prepExportPreset',
  'prepExportRecovery',
  'prepFontGlyph',
  'prepFrameRate',
  'prepFrameRate2',
  'prepLegalRange',
  'prepOutName',
  'prepPitchPreserve',
  'prepProxySync',
  'prepRank',
  'prepReviewAnchor',
  'prepSpeaker',
  'prepSpeed',
  'prepStoryboard',
  'prepSubTrans',
  'prepTextOverlay',
  'prepTimecode',
  'previewAdaptiveQuality',
  'previewFrameCaptureSave',
  'previewFullscreenTheater',
  'previewPlaybackQuality',
  'previewPlaybackSpeed',
  'previewPlaybackSpeedStep',
  'previewSafeAreaGuide',
  'previewVisualFrame',
  'previewZoomPan',
  'privacyBlurTrack',
  'projectBackupRestore',
  'projectCanvasResizeReframe',
  'projectCloseUnsavedDialog',
  'projectMediaConsolidate',
  'projectMediaRelativePath',
  'projectNotesPanel',
  'projectSaveConflict',
  'projectSnapshot',
  'projectTemplateSaveApply',
  'proxyToggleQuality',
  'rangeLiftExtract',
  'rangeSelectEdit',
  'recentProjectRecoveryBanner',
  'recentProjects',
  'renderCacheRange',
  'renderCancelCleanup',
  'renderFailRetry',
  'renderFrameDropReport',
  'safeAreaGuide',
  'safeMarginGuides',
  'saveConflictRecovery',
  'sceneCutReview',
  'sceneDetectSplit',
  'scopeHistogram',
  'sessionRestoreView',
  'sharpenDetail',
  'shortcutKeymap',
  'silenceTrim',
  'soundAlignAbPreview',
  'soundAlignBatchProgress',
  'soundAlignBatchUndo',
  'soundAlignLowConfidenceQueue',
  'soundAlignLowConfidenceReview',
  'soundAlignOverlapTrack',
  'soundAlignPreviewRange',
  'soundAlignUndo',
  'soundVisualizer',
  'sourceMonitorInoutInsert',
  'speedRamp',
  'splitPipLayout',
  'stabilizer',
  'stabilizer2',
  'sticker',
  'stillFrameExport',
  'styleLook',
  'subtitleAutoLineSplit',
  'subtitleBgboxPadding',
  'subtitleEdit',
  'subtitleFontSizeBulk',
  'subtitleImportOffset',
  'subtitleKaraokeHighlight',
  'subtitleLinebreak',
  'subtitleSpeakerLabel',
  'subtitleStyleBatch',
  'subtitleStylePreset',
  'subtitleTimingShift',
  'templateLibrary',
  'textBgRoundedPadding',
  'textClipInlineEdit',
  'textCounterRoll',
  'textEdit',
  'textGradientFill',
  'textKerningLeading',
  'textShadowOutline',
  'textStylePresetApply',
  'textTypingAnim',
  'thumbnailCacheRegen',
  'timelineAbLoopRange',
  'timelineBatchTrimGap',
  'timelineClipDragMove',
  'timelineClipDurationBadgeGap',
  'timelineDragEdgeAutoscroll',
  'timelineDropInsertIndicator',
  'timelineFindClip',
  'timelineGapClose',
  'timelineGapFindNav',
  'timelineHealthWarning',
  'timelineLoopPlayback',
  'timelineMarkerChapter',
  'timelineMarkers',
  'timelineMarqueeSelect',
  'timelineMinimap',
  'timelineRulerGrid',
  'timelineScrollFollowPlayhead',
  'timelineScrubAudioPreview',
  'timelineSearchJump',
  'timelineSplitAtPlayheadBatch',
  'timelineThumbWave',
  'timelineThumbWave2',
  'timelineTrackHeaderContextMenu',
  'timelineZoomPresetFit',
  'timelineZoomScroll',
  'trackHeader',
  'trackHeaderControl',
  'trackHeightCollapse',
  'trackHeightCollapseModel',
  'trackLockMuteSoloBulk',
  'trackNameColorBulk',
  'transcriptTextEditRipple',
  'transitionDurationDrag',
  'transitionPlan',
  'transitionUi',
  'voiceoverRecord',
  'workspaceDock2',
  'workspaceLayoutPreset',
];

test('exposes every integrated module under its namespace', () => {
  assert.deepEqual(Object.keys(index).sort(), namespaces);
});

test('sound align low confidence queue namespace queues low confidence clips', () => {
  const M = index.soundAlignLowConfidenceQueue;
  const state = M.createQueue([
    { id: 'c1', confidence: 0.4, start: 0, duration: 100, track: 0, candidates: [{ offset: 10, score: 0.9 }] },
  ], { threshold: 0.6 });
  assert.equal(M.pendingQueue(state).length, 1);
});

test('export history namespace records an export', () => {
  const M = index.exportHistory;
  const history = M.recordExport(M.createHistory(), {
    preset: 'p', outputPath: '/tmp/a.mp4', status: 'done', durationMs: 100, completedAt: 1000,
  });
  assert.equal(M.listHistory(history).length, 1);
});

test('timeline search jump namespace searches items', () => {
  const M = index.timelineSearchJump;
  const result = M.searchItems([{ id: 'c1', type: 'clip', label: 'Hook', startMs: 0 }], { query: 'hook' });
  assert.equal(result.total, 1);
});

test('subtitle font size bulk namespace scales font sizes', () => {
  const M = index.subtitleFontSizeBulk;
  const cmd = M.createScaleCommand({ cues: [{ id: 'a', fontSize: 20 }], factor: 1.5 });
  assert.equal(M.applyCommand(cmd).changes[0].after, 30);
});

test('preview playback speed step namespace steps speed up', () => {
  const M = index.previewPlaybackSpeedStep;
  const state = M.stepSpeed(M.createState(), 'up');
  assert.equal(state.rate, 2);
});

test('sound align batch progress namespace summarizes progress', () => {
  const M = index.soundAlignBatchProgress;
  const state = M.createProgress(['a', 'b']);
  assert.equal(M.getProgressSummary(state).total, 2);
});

test('export queue pause resume namespace pauses a running item', () => {
  const M = index.exportQueuePauseResume;
  const queue = M.createQueue([{ id: 'a', status: 'running' }]);
  const next = M.applyCommand(queue, M.createCommand('pause', 'a'));
  assert.equal(next[0].status, 'paused');
});

test('media import duplicate choice namespace normalizes a darwin path', () => {
  const M = index.mediaImportDuplicateChoice;
  assert.equal(M.normalizePath('/a/b.MOV', { platform: 'darwin' }), '/a/b.mov');
});

test('clip opacity keyframe namespace adds a keyframe', () => {
  const M = index.clipOpacityKeyframe;
  const track = M.addKeyframe(M.createTrack({ duration: 10 }), { time: 5, opacity: 0.5 });
  assert.equal(track.keyframes.length, 2);
});

test('clip crop aspect lock namespace converts to pixel rect', () => {
  const M = index.clipCropAspectLock;
  const state = M.createState({ source: { width: 1920, height: 1080 } });
  const rect = M.toPixelRect(state);
  assert.equal(rect.width, 1920);
});

test('preview adaptive quality namespace sets manual scale', () => {
  const M = index.previewAdaptiveQuality;
  const state = M.setManualScale(M.createState(), 0.5);
  assert.equal(state.scale, 0.5);
});

test('timeline drag edge autoscroll namespace computes edge velocity', () => {
  const M = index.timelineDragEdgeAutoscroll;
  const state = M.createState({
    viewport: { width: 1000, height: 400 },
    scroll: { x: 100, y: 40, maxX: 1000, maxY: 200 },
    drag: { time: 2, track: 3 },
  });
  assert.equal(state.config.edgeWidth, M.DEFAULT_CONFIG.edgeWidth);
});

test('export size bitrate estimate namespace recommends a bitrate', () => {
  const M = index.exportSizeBitrateEstimate;
  assert.ok(M.recommendedBitrateKbps({ width: 1920, height: 1080, fps: 30 }) > 0);
});

test('clip zoom pan keyframe namespace samples a preset', () => {
  const M = index.clipZoomPanKeyframe;
  const spec = M.applyPreset('zoom-in');
  const rect = M.sampleRect(spec, 0.5);
  assert.ok(rect.w > 0 && rect.w <= 1);
});

test('color wheel lgg namespace converts a wheel to rgb', () => {
  const M = index.colorWheelLgg;
  const state = M.createState();
  const rgb = M.wheelToRgb(state.lift);
  assert.equal(typeof rgb.r, 'number');
});

test('clip blend mode namespace sets a track blend mode', () => {
  const M = index.clipBlendMode;
  const state = M.setTrackBlendMode(M.createBlendState(), 'multiply');
  assert.equal(state.track.blendMode, 'multiply');
});

test('audio channel swap mono namespace builds a swap matrix', () => {
  const M = index.audioChannelSwapMono;
  const built = M.buildChannelMatrix(2, M.normalizeSettings({ swap: true }));
  assert.deepEqual(built.matrix, [[0, 1], [1, 0]]);
});

test('export subtitle sidecar namespace plans a sidecar file', () => {
  const M = index.exportSubtitleSidecar;
  const cmd = M.createSubtitleSidecarCommand({ outputName: 'clip.mp4', mode: 'sidecar', formats: ['srt'] });
  assert.equal(M.planSidecarOutput(cmd, []).files.length, 1);
});

test('clip speed ramp namespace reports playback length', () => {
  const M = index.clipSpeedRamp;
  const clip = { durationMs: 10_000, segments: [{ startMs: 0, endMs: 10_000, startSpeed: 1, endSpeed: 1, easing: 'linear' }] };
  assert.equal(M.clipPlaybackMs(clip), 10_000);
});

test('project backup restore namespace sorts snapshots newest first', () => {
  const M = index.projectBackupRestore;
  const result = M.normalizeSnapshots([
    { id: 's1', createdAt: '2025-01-01T00:00:00Z', reason: 'manual', sizeBytes: 100, clipCount: 2, pinned: false },
    { id: 's2', createdAt: '2025-01-03T00:00:00Z', reason: 'auto', sizeBytes: 300, clipCount: 5, pinned: false },
  ]);
  assert.equal(result[0].id, 's2');
});

test('recent projects namespace records a project', () => {
  const M = index.recentProjects;
  const list = M.addRecentProject([], '/tmp/a.montacut');
  assert.equal(M.listRecentProjects(list, { exists: () => true })[0].name, 'a.montacut');
});

test('import failure retry namespace queues a failure', () => {
  const M = index.importFailureRetry;
  const result = M.addFailure(M.createQueue(), { fileName: 'a.mp4', size: 10, error: 'timeout' });
  assert.equal(result.ok, true);
});

test('save conflict recovery namespace detects no conflict for unchanged state', () => {
  const M = index.saveConflictRecovery;
  const base = M.createSnapshot({ hash: 'h1', modifiedAt: 100 });
  const result = M.detectConflict({ base, disk: base, local: M.createLocalState({ hash: 'h1' }) });
  assert.equal(result.status, 'none');
});

test('sound align preview range namespace builds a preview range', () => {
  const M = index.soundAlignPreviewRange;
  const state = M.createPreviewState({
    clipId: 'clip-a', durationMs: 10_000, points: [{ pointId: 'p1', atMs: 2000 }],
  });
  const range = M.getPreviewRange(state);
  assert.equal(range.lengthMs, 2000);
});

test('export verify open namespace verifies an ok export', () => {
  const M = index.exportVerifyOpen;
  const result = M.verifyExportFile({
    outputPath: '/out/final.mp4',
    actual: { exists: true, sizeBytes: 1000, durationSec: 10 },
    expected: { sizeBytes: 1000, durationSec: 10 },
  });
  assert.equal(result.status, 'ok');
});

test('render cancel cleanup namespace requests cancel', () => {
  const M = index.renderCancelCleanup;
  const state = M.applyCommand(M.createSession({ runId: 'r1' }), { op: 'requestCancel' });
  assert.equal(state.state, 'cancel_requested');
});

test('playback drop resume namespace resumes after drop when previously playing', () => {
  const M = index.playbackDropResume;
  const dragging = M.applyCommand(M.createSession({ dragId: 'd1', playing: true, position: 1 }), {
    op: 'beginDrag', playing: true, position: 2,
  });
  const dropped = M.applyCommand(dragging, { op: 'completeDrop' });
  assert.equal(M.restorePlan(dropped).action, 'resume');
});

test('session restore view namespace restores a valid view', () => {
  const M = index.sessionRestoreView;
  const out = M.restoreViewState(
    { version: 2, playhead: 12, selectedClipId: null, scrollLeft: 0, zoom: 100 },
    { duration: 60, viewportWidth: 800, clips: [] },
  );
  assert.equal(out.playhead, 12);
});

test('export preflight missing media namespace accepts online clips', () => {
  const M = index.exportPreflightMissingMedia;
  const result = M.evaluatePreflight({
    clips: [{
      clipId: 'c1', mediaId: 'm1', sourcePath: '/media/a.mp4', availability: 'online',
      durationSec: 10, trimStartSec: 0, trimEndSec: 10,
    }],
  });
  assert.equal(result.verdict, 'ok');
});

test('timeline batch trim gap namespace plans a target trim', () => {
  const M = index.timelineBatchTrimGap;
  const plan = M.planBatchTrim({
    clips: [{ id: 'a', start: 0, duration: 4 }], selectedIds: ['a'], mode: 'target', targetDuration: 2,
  });
  assert.equal(plan.changes[0].duration, 2);
});

test('export audio only format namespace validates a wav config', () => {
  const M = index.exportAudioOnlyFormat;
  const result = M.validateAudioOnlyExport({
    format: 'wav', sampleRate: 48000, channels: 2, startMs: 0, endMs: 1000, fileName: 'clip.wav',
  });
  assert.equal(result.ok, true);
});

test('media pool unused cleanup namespace finds unused media', () => {
  const M = index.mediaPoolUnusedCleanup;
  const state = M.createCleanupState({ media: [{ id: 'm1' }] });
  assert.deepEqual(state.candidates, ['m1']);
});

test('timeline gap find nav namespace finds a gap between clips', () => {
  const M = index.timelineGapFindNav;
  const gaps = M.findGaps({ tracks: [{ id: 'v1', clips: [{ start: 0, end: 100 }, { start: 300, end: 400 }] }] });
  assert.equal(gaps.length, 1);
  assert.deepEqual(gaps[0], { trackId: 'v1', start: 100, end: 300, duration: 200 });
});

test('project canvas resize reframe namespace resolves a vertical canvas', () => {
  const M = index.projectCanvasResizeReframe;
  const canvas = M.resolveCanvas('9:16');
  assert.equal(canvas.width, 1080);
  assert.equal(canvas.height, 1920);
});

test('timeline clip duration badge gap namespace computes clip duration frames', () => {
  const M = index.timelineClipDurationBadgeGap;
  const out = M.computeClipBadge({ frameRate: '30', clip: { id: 'c1', startFrame: 100, endFrame: 130 } });
  assert.equal(out.clip.durationFrames, 30);
});


test('playback delete clip namespace keeps playhead and reports deletion', () => {
  const M = index.playbackDeleteClip;
  const out = M.deleteClip(
    { clips: [{ id: 'a', startMs: 0, durationMs: 1000 }, { id: 'b', startMs: 1000, durationMs: 1000 }], playheadMs: 1500, playing: true },
    { type: 'deleteClip', clipId: 'a', ripple: false },
  );
  assert.equal(out.state.clips.length, 1);
  assert.equal(out.outcome.playheadAction, 'held');
});

test('import large file progress namespace reports total files', () => {
  const M = index.importLargeFileProgress;
  const state = M.createState({ files: [{ id: 'a', bytesTotal: 100 }, { id: 'b', bytesTotal: 200 }] });
  assert.equal(M.statusOf(state), 'idle');
  assert.equal(M.progressOf(state).totalFiles, 2);
});

test('timeline scroll follow playhead namespace scrolls near edge', () => {
  const M = index.timelineScrollFollowPlayhead;
  const state = M.createFollowState({
    duration: 60000, viewport: { start: 0, end: 10000 }, mode: 'continuous', zoom: 0.1, marginPx: 100,
  });
  const out = M.tickFollow(state, { playhead: 9500, now: 0 });
  assert.equal(out.scrolled, true);
  assert.equal(out.viewport.start, 500);
});

test('autosave recovery prompt namespace selects newer autosave', () => {
  const M = index.autosaveRecoveryPrompt;
  const out = M.selectRecovery({
    autosave: { savedAtMs: 2000, editCount: 12, version: 1, stats: { clips: 8, durationMs: 120000 } },
    manual: { savedAtMs: 1000, editCount: 5, version: 1, stats: { clips: 6, durationMs: 90000 } },
  });
  assert.equal(out.selected, 'autosave');
});

test('sound align overlap track namespace places overlapping clip on new track', () => {
  const M = index.soundAlignOverlapTrack;
  const out = M.createOverlapLayout({
    tracks: ['v1'],
    clips: [
      { clipId: 'a', trackId: 'v1', start: 0, duration: 100 },
      { clipId: 'b', trackId: 'v1', start: 50, duration: 100 },
    ],
  });
  assert.deepEqual(out.tracks, ['v1', 'new-track-1']);
});

test('text style preset apply namespace applies a style preset', () => {
  const M = index.textStylePresetApply;
  const out = M.applyPreset(
    [{ id: 'c1', style: { color: '#111111', align: 'left' } }],
    { type: M.OP_TYPE, preset: { style: { color: '#ffffff', align: 'center' } } },
  );
  assert.equal(out.clips[0].style.color, '#ffffff');
  assert.equal(out.clips[0].style.align, 'center');
});

test('render frame drop report namespace accepts a clean sequence', () => {
  const M = index.renderFrameDropReport;
  const report = M.buildFrameDropReport({
    frames: [{ frame: 0, timestampMs: 0 }, { frame: 1, timestampMs: 33.333 }],
  });
  assert.equal(report.decision, 'ok');
  assert.equal(report.summary.missingFrames, 0);
});

test('clip speed pitch keep namespace sets speed with pitch preserved', () => {
  const M = index.clipSpeedPitchKeep;
  const out = M.setClipSpeed(M.createState([{ id: 'c1', speed: 1 }]), 'c1', { speed: 2, pitchKeep: true });
  const clip = out.clips.find((c) => c.id === 'c1');
  assert.equal(clip.speed, 2);
  assert.equal(clip.pitchKeep, true);
});

test('subtitle import offset namespace shifts cues', () => {
  const M = index.subtitleImportOffset;
  const out = M.previewOffset([{ id: 'a', start: 1000, end: 2000, text: 'one' }], { offsetMs: 500 });
  assert.equal(out.cues[0].start, 1500);
  assert.equal(out.changedCount, 1);
});

test('project notes panel namespace adds a note', () => {
  const M = index.projectNotesPanel;
  const out = M.applyOperation([], {
    op: 'add',
    note: { id: 'n1', text: 'fix audio pop', start: '00:00:10', end: '00:00:12', createdAt: 1 },
  });
  assert.equal(out.notes.length, 1);
  assert.equal(out.notes[0].start, 10000);
});

test('render fail retry namespace decides retry range for a failed segment', () => {
  const M = index.renderFailRetry;
  const plan = {
    totalDurationMs: 10000,
    segments: [
      { id: 's0', startMs: 0, endMs: 3000 },
      { id: 's1', startMs: 3000, endMs: 6000 },
      { id: 's2', startMs: 6000, endMs: 10000 },
    ],
  };
  const job = M.recordFailure(M.createJob(plan), { segmentId: 's1', atMs: 4000, reason: 'encoder' });
  const out = M.decideRetry(job, { maxRetries: 2, overlapMs: 250 });
  assert.equal(out.action, 'retry');
  assert.equal(out.range.startMs, 2750);
  assert.equal(out.range.endMs, 6250);
});

test('sound align batch undo namespace undoes a batch alignment', () => {
  const M = index.soundAlignBatchUndo;
  const state = M.recordBatchAlign({
    batchId: 'b1',
    before: [{ clipId: 'c1', trackId: 't1', start: 0, duration: 1 }],
    after: [{ clipId: 'c1', trackId: 't1', start: 2, duration: 1 }],
    now: 1000,
    ttlMs: 500,
  });
  const out = M.undoBatch(state, { now: 1100 });
  assert.equal(out.changes[0].to.start, 0);
  assert.deepEqual(out.state.undone, ['c1']);
});

test('sound align undo namespace applies and undoes a clip alignment', () => {
  const M = index.soundAlignUndo;
  const state = M.createAlignSnapshot({
    batchId: 'b1',
    before: [{ clipId: 'c1', trackId: 't1', start: 0, duration: 2 }],
    after: [{ clipId: 'c1', trackId: 't1', start: 5, duration: 2 }],
    now: 1000,
    ttlMs: 500,
  });
  const applied = M.applyAlign(state, { now: 1100 });
  assert.equal(applied.changes.length, 1);
  assert.equal(applied.state.clips[0].status, 'applied');
  const undone = M.undoAlign(applied.state, { now: 1150 });
  assert.equal(undone.changes[0].to.start, 0);
});

test('import duplicate namespace builds a replace plan for a duplicate file', () => {
  const M = index.importDuplicate;
  const state = M.createImportState({
    existing: [{ id: 'e1', path: '/Volumes/Media/Clip.MOV', size: 1000, mtimeMs: 100 }],
    incoming: [{ id: 'i1', path: '/volumes/media/clip.mov', size: 1000, mtimeMs: 100 }],
    clips: [],
  });
  const plan = M.buildPlan(M.setChoice(state, 'i1', 'replace'));
  assert.equal(plan.operations[0].op, 'replace');
  assert.equal(plan.operations[0].mediaId, 'e1');
});

test('sound align low confidence review namespace queues a low confidence clip', () => {
  const M = index.soundAlignLowConfidenceReview;
  const state = M.createReviewQueue(
    [{ id: 'c1', confidence: 0.4, originalOffset: 0, candidates: [{ offset: 0.2, score: 0.9 }] }],
    { threshold: 0.7 },
  );
  assert.equal(M.getReviewSummary(state).pending, 1);
  assert.equal(M.reviewQueue(state)[0].id, 'c1');
});

test('timeline split at playhead batch namespace splits a selected clip', () => {
  const M = index.timelineSplitAtPlayheadBatch;
  const state = M.createState({
    playhead: 5,
    selectedClipIds: ['c1'],
    tracks: [{ id: 'v1', clips: [{ id: 'c1', start: 0, duration: 10, sourceStart: 2 }] }],
  });
  const res = M.splitAtPlayhead(state, { mode: M.MODES.SELECTED });
  assert.equal(res.applied.length, 1);
  assert.equal(res.state.tracks[0].clips.length, 2);
});

test('export disk space preflight namespace proceeds with ample space', () => {
  const M = index.exportDiskSpacePreflight;
  const result = M.assessExportDiskSpace({
    bitrateKbps: 8000, audioBitrateKbps: 192, durationSec: 60, freeBytes: 1_000_000_000,
  });
  assert.equal(result.status, 'proceed');
});

test('clip volume keyframe namespace samples an added keyframe', () => {
  const M = index.clipVolumeKeyframe;
  const track = M.addKeyframe(M.createTrack({ durationMs: 1000 }), { timeMs: 500, db: -6 });
  assert.equal(M.sampleDb(track, 500), -6);
});

test('ai recipe patch apply namespace applies a selected volume patch', () => {
  const M = index.aiRecipePatchApply;
  const patch = M.createPatch({
    timeline: { duration: 100, clips: [{ id: 'a', start: 0, duration: 30 }] },
    items: [{ id: 'v', type: 'volume', clipId: 'a', volume: 0.5 }],
  });
  const out = M.applyPatch(patch);
  assert.equal(out.timeline.clips[0].volume, 0.5);
  assert.deepEqual(out.applied, ['v']);
});

test('media pool smart collection namespace filters videos', () => {
  const M = index.mediaPoolSmartCollection;
  const matched = M.evaluateRule(
    [{ id: 'v1', type: 'video' }, { id: 'a1', type: 'audio' }],
    { conditions: [{ field: 'type', value: 'video' }] },
  );
  assert.deepEqual(matched.map((a) => a.id), ['v1']);
});

test('project template save apply namespace generates a unique name', () => {
  const M = index.projectTemplateSaveApply;
  assert.equal(M.uniqueName('Shorts', ['Shorts']), 'Shorts (2)');
});

test('autobackup restore point namespace adds a restore point', () => {
  const M = index.autobackupRestorePoint;
  const added = M.addRestorePoint([], {
    createdAt: '2025-01-01T00:00:00Z', reason: 'manual', summary: 'initial',
  });
  assert.equal(added.points.length, 1);
});

test('audio fade curve namespace edits a fade length', () => {
  const M = index.audioFadeCurve;
  const state = M.createFadeState({ clipDuration: 4, in: { length: 1, curve: 'linear' } });
  const edited = M.applyFadeEdit(state, { in: { length: 2, curve: 's-curve' } });
  assert.equal(edited.in.length, 2);
  assert.equal(edited.in.curve, 's-curve');
});

test('subtitle style batch namespace applies a style patch', () => {
  const M = index.subtitleStyleBatch;
  const cues = [{
    id: 'a',
    style: { fontSize: 32, textColor: '#ffffff', backgroundColor: '#000000', position: 'bottom-center' },
  }];
  const cmd = M.buildBatchCommand({ scope: { type: 'all' }, style: { fontSize: 40 } });
  const result = M.applyBatchStyle(cues, cmd);
  assert.equal(result.cues[0].style.fontSize, 40);
});

test('project save conflict namespace detects external modification', () => {
  const M = index.projectSaveConflict;
  const result = M.detectConflict({
    baseline: { hash: 'h1', modifiedAt: 100 },
    disk: { hash: 'h2', modifiedAt: 200 },
    dirty: true,
  });
  assert.equal(result.kind, 'external-modified');
});

test('icon toolbar namespace builds primary and overflow actions', () => {
  const M = index.iconToolbar;
  const toolbar = M.buildToolbarModel({ platform: 'darwin' });
  assert.equal(toolbar.primaryItems.length, 7);
  assert.equal(toolbar.overflow.id, 'more');
});

test('panel density namespace builds property panel with advanced collapsed', () => {
  const M = index.panelDensity;
  const model = M.buildPanelModel('property', { platform: 'darwin' });
  assert.equal(model.panelId, 'property');
  assert.deepEqual(model.collapsedSectionIds, ['advanced']);
});

test('empty project import cta namespace exposes dropzone and file picker CTA', () => {
  const M = index.emptyProjectImportCta;
  const model = M.buildImportCtaViewModel(M.createInitialState(), { platform: 'darwin' });
  assert.equal(model.dropzone.visible, true);
  assert.equal(model.filePickerCta.shortcut, '⌘O');
});

test('frame step timecode jump namespace steps one frame', () => {
  const M = index.frameStepTimecodeJump;
  const state = M.createPlayheadState({ fps: 30, durationFrames: 300, frame: 10 });
  const next = M.stepPlayheadFrames(state, 'right', 1);
  assert.equal(next.frame, 11);
});

test('preview playback speed namespace changes preview speed', () => {
  const M = index.previewPlaybackSpeed;
  const state = M.createPreviewSpeedState({ speed: 1 });
  const result = M.changePreviewSpeed(state, 'up');
  assert.equal(result.state.speed, 1.5);
});

test('timeline clip drag move namespace moves a clip across tracks', () => {
  const M = index.timelineClipDragMove;
  const state = M.createClipDragState({
    tracks: [{ id: 't1' }, { id: 't2' }],
    clips: [{ id: 'c1', trackId: 't1', start: 0, duration: 30 }],
  });
  const moved = M.moveClipOnce(state, { clipIds: ['c1'], deltaTime: 10, deltaTrack: 1 });
  assert.equal(moved.clips[0].start, 10);
  assert.equal(moved.clips[0].trackId, 't2');
});

test('source monitor inout insert namespace inserts a source range', () => {
  const M = index.sourceMonitorInoutInsert;
  const state = M.createSourceInsertState({
    fps: 30,
    assets: [{ id: 'a1', durationFrames: 300 }],
    sourceAssetId: 'a1',
    sourceInFrame: 0,
    sourceOutFrame: 30,
    playhead: 0,
    tracks: [{ id: 't1', clips: [] }],
  });
  const result = M.insertSourceRange(state, { trackId: 't1', mode: 'ripple' });
  assert.equal(result.ok, true);
  assert.equal(result.state.tracks[0].clips.length, 1);
});

test('project media relative path namespace prepares relative media record', () => {
  const M = index.projectMediaRelativePath;
  const prepared = M.prepareMediaForSave({
    media: { id: 'm1', path: '/Users/tester/Movies/demo/media/clip.mp4' },
    projectFilePath: '/Users/tester/Movies/demo/project.monta.json',
  });
  assert.equal(prepared.relativePath, 'media/clip.mp4');
  assert.equal(prepared.pathMode, 'relative');
});

test('export snapshot edit lock namespace locks snapshot while edit stays allowed', () => {
  const M = index.exportSnapshotEditLock;
  const state = M.startExportSnapshot(M.createExportSnapshotState(), {
    project: { timeline: { clips: [], tracks: [] } },
    exportId: 'e1',
    now: 1000,
  });
  const ui = M.getExportSnapshotUi(state, { now: 1500 });
  assert.equal(ui.isRendering, true);
  assert.equal(ui.editAllowed, true);
});

test('clip speed ripple push namespace changes clip speed and duration', () => {
  const M = index.clipSpeedRipplePush;
  const state = M.createSpeedRippleState({
    tracks: [{ id: 't1', clips: [{ id: 'c1', start: 0, duration: 4, sourceDuration: 4, speed: 1 }] }],
  });
  const result = M.changeClipSpeed(state, { clipId: 'c1', speed: 2 });
  assert.equal(result.ok, true);
  assert.equal(result.state.tracks[0].clips[0].duration, 2);
});

test('sound align ab preview namespace toggles before/after and keeps playhead', () => {
  const M = index.soundAlignAbPreview;
  const state = M.createAbPreviewState({
    clips: [{ clipId: 'c1', originalStartMs: 1000, alignedStartMs: 1600 }],
    activeSide: 'before',
    playheadMs: 2500,
  });
  const toggled = M.toggleActiveSide(state);
  assert.equal(toggled.activeSide, 'after');
  assert.equal(toggled.playheadMs, 2500);
  assert.equal(M.getClipComparison(toggled, 'c1').effectiveStartMs, 1600);
});

test('recent project recovery banner namespace sorts recents and marks missing', () => {
  const M = index.recentProjectRecoveryBanner;
  const list = M.buildRecentProjectList([
    {
      path: '/Users/me/Movies/Old.montacut',
      name: 'Old',
      lastOpenedAt: '2026-12-18T10:00:00.000Z',
      exists: true,
    },
    {
      path: '/Users/me/Movies/Gone.montacut',
      name: 'Gone',
      lastOpenedAt: '2026-12-19T12:00:00.000Z',
      exists: false,
    },
  ], { platform: 'darwin' });
  assert.equal(list.length, 2);
  assert.equal(list[0].name, 'Gone');
  assert.equal(list[0].missing, true);
});

test('clip rename namespace plans and applies batch clip renames', () => {
  const M = index.clipRename;
  const clips = [
    { id: 'c1', name: '인트로', track: 'V1', start: 10 },
    { id: 'c2', name: '댄스', track: 'V1', start: 0 },
  ];
  const plan = M.planClipRenames(clips, {
    pattern: 'Scene {index:02} - {name}',
    orderBy: 'start',
  });
  const renamed = M.applyClipRenames(clips, plan);
  assert.deepEqual(renamed.map((clip) => clip.name), [
    'Scene 02 - 인트로',
    'Scene 01 - 댄스',
  ]);
});

test('adjustmentLayer namespace exports module API', () => {
  const M = index.adjustmentLayer;
  assert.ok(M && Object.keys(M).length > 0);
});

test('aiCandidateReview namespace exports module API', () => {
  const M = index.aiCandidateReview;
  assert.ok(M && Object.keys(M).length > 0);
});

test('aiCursor namespace exports module API', () => {
  const M = index.aiCursor;
  assert.ok(M && Object.keys(M).length > 0);
});

test('aiLiveView namespace exports module API', () => {
  const M = index.aiLiveView;
  assert.ok(M && Object.keys(M).length > 0);
});

test('anchorPoint namespace exports module API', () => {
  const M = index.anchorPoint;
  assert.ok(M && Object.keys(M).length > 0);
});

test('audioChannelMapping namespace exports module API', () => {
  const M = index.audioChannelMapping;
  assert.ok(M && Object.keys(M).length > 0);
});

test('audioCompressorRatio namespace exports module API', () => {
  const M = index.audioCompressorRatio;
  assert.ok(M && Object.keys(M).length > 0);
});

test('audioDeesser namespace exports module API', () => {
  const M = index.audioDeesser;
  assert.ok(M && Object.keys(M).length > 0);
});

test('audioEqDynamics namespace exports module API', () => {
  const M = index.audioEqDynamics;
  assert.ok(M && Object.keys(M).length > 0);
});

test('audioMixerPanel namespace exports module API', () => {
  const M = index.audioMixerPanel;
  assert.ok(M && Object.keys(M).length > 0);
});

test('audioNoiseGate namespace exports module API', () => {
  const M = index.audioNoiseGate;
  assert.ok(M && Object.keys(M).length > 0);
});

test('autoReframe namespace exports module API', () => {
  const M = index.autoReframe;
  assert.ok(M && Object.keys(M).length > 0);
});

test('beatSync namespace exports module API', () => {
  const M = index.beatSync;
  assert.ok(M && Object.keys(M).length > 0);
});

test('beatEdit namespace exports module API', () => {
  const M = index.beatEdit;
  assert.ok(M && Object.keys(M).length > 0);
});

test('blendOpacity2 namespace exports module API', () => {
  const M = index.blendOpacity2;
  assert.ok(M && Object.keys(M).length > 0);
});

test('blurStrength namespace exports module API', () => {
  const M = index.blurStrength;
  assert.ok(M && Object.keys(M).length > 0);
});

test('chromaKey namespace exports module API', () => {
  const M = index.chromaKey;
  assert.ok(M && Object.keys(M).length > 0);
});

test('clipAlignDistribute namespace exports module API', () => {
  const M = index.clipAlignDistribute;
  assert.ok(M && Object.keys(M).length > 0);
});

test('clipDuplicateArray namespace exports module API', () => {
  const M = index.clipDuplicateArray;
  assert.ok(M && Object.keys(M).length > 0);
});

test('clipGainEnvelope namespace exports module API', () => {
  const M = index.clipGainEnvelope;
  assert.ok(M && Object.keys(M).length > 0);
});

test('clipLinkGroup namespace exports module API', () => {
  const M = index.clipLinkGroup;
  assert.ok(M && Object.keys(M).length > 0);
});

test('clipMetadataTag namespace exports module API', () => {
  const M = index.clipMetadataTag;
  assert.ok(M && Object.keys(M).length > 0);
});

test('clipPosterFrame namespace exports module API', () => {
  const M = index.clipPosterFrame;
  assert.ok(M && Object.keys(M).length > 0);
});

test('clipSelection namespace exports module API', () => {
  const M = index.clipSelection;
  assert.ok(M && Object.keys(M).length > 0);
});

test('clipSlipSlideTrim namespace exports module API', () => {
  const M = index.clipSlipSlideTrim;
  assert.ok(M && Object.keys(M).length > 0);
});

test('clipSlipSlide namespace exports module API', () => {
  const M = index.clipSlipSlide;
  assert.ok(M && Object.keys(M).length > 0);
});

test('clipSplitMerge namespace exports module API', () => {
  const M = index.clipSplitMerge;
  assert.ok(M && Object.keys(M).length > 0);
});

test('clipTrimRipple namespace exports module API', () => {
  const M = index.clipTrimRipple;
  assert.ok(M && Object.keys(M).length > 0);
});

test('clipReplace namespace exports module API', () => {
  const M = index.clipReplace;
  assert.ok(M && Object.keys(M).length > 0);
});

test('clipReplaceTake namespace plans, applies, views, and undoes a take replacement', () => {
  const M = index.clipReplaceTake;
  let state = M.createClipReplaceState({
    clips: [{
      id: 'c1', trackId: 'v1', start: 100, duration: 60,
      sourceId: 'asset-a', sourceIn: 10, sourceOut: 70,
      effects: { brightness: 0.2 }, keyframes: [{ t: 0 }], subtitles: [{ text: 'hi' }],
    }],
    candidates: [{
      id: 'take-1', name: 'Take 1', sourceId: 'asset-b',
      duration: 60, inPoint: 0, outPoint: 60,
    }],
    selectedTargetIds: ['c1'],
    selectedCandidateId: 'take-1',
  });
  const plan = M.buildClipReplacePlan(state);
  assert.equal(plan.canApply, true);
  const applied = M.applyClipReplacePlan(state);
  assert.equal(applied.ok, true);
  assert.equal(applied.state.clips[0].sourceId, 'asset-b');
  const view = M.buildClipReplaceTakeView(applied.state);
  assert.equal(view.targetRows.length, 1);
  const undone = M.undoClipReplace(applied.state);
  assert.equal(undone.ok, true);
  assert.equal(undone.state.clips[0].sourceId, 'asset-a');
});

test('colorGrade namespace exports module API', () => {
  const M = index.colorGrade;
  assert.ok(M && Object.keys(M).length > 0);
});

test('colorHslSelective namespace exports module API', () => {
  const M = index.colorHslSelective;
  assert.ok(M && Object.keys(M).length > 0);
});

test('colorPanel namespace exports module API', () => {
  const M = index.colorPanel;
  assert.ok(M && Object.keys(M).length > 0);
});

test('colorPreset namespace exports module API', () => {
  const M = index.colorPreset;
  assert.ok(M && Object.keys(M).length > 0);
});

test('colorTemperatureTint namespace exports module API', () => {
  const M = index.colorTemperatureTint;
  assert.ok(M && Object.keys(M).length > 0);
});

test('commandPalette namespace exports module API', () => {
  const M = index.commandPalette;
  assert.ok(M && Object.keys(M).length > 0);
});

test('cropSafeareaOverlay namespace exports module API', () => {
  const M = index.cropSafeareaOverlay;
  assert.ok(M && Object.keys(M).length > 0);
});

test('cropTransform namespace exports module API', () => {
  const M = index.cropTransform;
  assert.ok(M && Object.keys(M).length > 0);
});

test('denoise namespace exports module API', () => {
  const M = index.denoise;
  assert.ok(M && Object.keys(M).length > 0);
});

test('detachAudio namespace exports module API', () => {
  const M = index.detachAudio;
  assert.ok(M && Object.keys(M).length > 0);
});

test('effectFavoritesRecent namespace tracks favorites and recent effects', () => {
  const M = index.effectFavoritesRecent;
  let state = M.createEffectPanelState({ recentLimit: 2 });
  state = M.toggleEffectFavorite(state, 'fx-glow');
  state = M.recordRecentEffect(state, 'fx-zoom');
  state = M.recordRecentEffect(state, 'fx-glow');
  state = M.recordRecentEffect(state, 'fx-shake');
  assert.deepEqual(state.favorites, ['fx-glow']);
  assert.deepEqual(state.recent, ['fx-shake', 'fx-glow']);
  state = M.setFavoritesOnlyFilter(state, true);
  const view = M.buildEffectPanelView([
    { id: 'fx-zoom', name: 'Zoom', category: 'motion', kind: 'effect' },
    { id: 'fx-glow', name: 'Glow', category: 'color', kind: 'effect' },
    { id: 'fx-shake', name: 'Shake', category: 'motion', kind: 'effect' },
  ], state);
  assert.deepEqual(view.visible.map((item) => item.id), ['fx-glow']);
  assert.equal(view.recentSection.count, 2);
});

test('effectStackPanel namespace exports module API', () => {
  const M = index.effectStackPanel;
  assert.ok(M && Object.keys(M).length > 0);
});

test('exportQueue namespace exports module API', () => {
  const M = index.exportQueue;
  assert.ok(M && Object.keys(M).length > 0);
});

test('frameExtract namespace exports module API', () => {
  const M = index.frameExtract;
  assert.ok(M && Object.keys(M).length > 0);
});

test('freezeReverse namespace exports module API', () => {
  const M = index.freezeReverse;
  assert.ok(M && Object.keys(M).length > 0);
});

test('gifExport namespace exports module API', () => {
  const M = index.gifExport;
  assert.ok(M && Object.keys(M).length > 0);
});

test('inspectorProperty namespace exports module API', () => {
  const M = index.inspectorProperty;
  assert.ok(M && Object.keys(M).length > 0);
});

test('jlCut namespace exports module API', () => {
  const M = index.jlCut;
  assert.ok(M && Object.keys(M).length > 0);
});

test('keyframeCopyPaste namespace exports module API', () => {
  const M = index.keyframeCopyPaste;
  assert.ok(M && Object.keys(M).length > 0);
});

test('keyframeEdit namespace exports module API', () => {
  const M = index.keyframeEdit;
  assert.ok(M && Object.keys(M).length > 0);
});

test('lensCorrection namespace exports module API', () => {
  const M = index.lensCorrection;
  assert.ok(M && Object.keys(M).length > 0);
});

test('loudnessNormalize namespace exports module API', () => {
  const M = index.loudnessNormalize;
  assert.ok(M && Object.keys(M).length > 0);
});

test('magneticSnap namespace exports module API', () => {
  const M = index.magneticSnap;
  assert.ok(M && Object.keys(M).length > 0);
});

test('maskEdit namespace exports module API', () => {
  const M = index.maskEdit;
  assert.ok(M && Object.keys(M).length > 0);
});

test('mediaBinSortFilter namespace exports module API', () => {
  const M = index.mediaBinSortFilter;
  assert.ok(M && Object.keys(M).length > 0);
});

test('mediaImportQueue namespace exports module API', () => {
  const M = index.mediaImportQueue;
  assert.ok(M && Object.keys(M).length > 0);
});

test('mediaRelink namespace exports module API', () => {
  const M = index.mediaRelink;
  assert.ok(M && Object.keys(M).length > 0);
});

test('motionTracking namespace exports module API', () => {
  const M = index.motionTracking;
  assert.ok(M && Object.keys(M).length > 0);
});

test('multicamSwitch namespace exports module API', () => {
  const M = index.multicamSwitch;
  assert.ok(M && Object.keys(M).length > 0);
});

test('nestedCompound namespace exports module API', () => {
  const M = index.nestedCompound;
  assert.ok(M && Object.keys(M).length > 0);
});

test('outputFormat namespace exports module API', () => {
  const M = index.outputFormat;
  assert.ok(M && Object.keys(M).length > 0);
});

test('pasteAttributes namespace exports module API', () => {
  const M = index.pasteAttributes;
  assert.ok(M && Object.keys(M).length > 0);
});

test('playheadPreviewControl namespace exports module API', () => {
  const M = index.playheadPreviewControl;
  assert.ok(M && Object.keys(M).length > 0);
});

test('previewPlaybackQuality namespace exports module API', () => {
  const M = index.previewPlaybackQuality;
  assert.ok(M && Object.keys(M).length > 0);
});

test('privacyBlurTrack namespace exports module API', () => {
  const M = index.privacyBlurTrack;
  assert.ok(M && Object.keys(M).length > 0);
});

test('projectMediaConsolidate namespace exports module API', () => {
  const M = index.projectMediaConsolidate;
  assert.ok(M && Object.keys(M).length > 0);
});

test('projectSnapshot namespace exports module API', () => {
  const M = index.projectSnapshot;
  assert.ok(M && Object.keys(M).length > 0);
});

test('rangeLiftExtract namespace exports module API', () => {
  const M = index.rangeLiftExtract;
  assert.ok(M && Object.keys(M).length > 0);
});

test('renderCacheRange namespace exports module API', () => {
  const M = index.renderCacheRange;
  assert.ok(M && Object.keys(M).length > 0);
});

test('safeAreaGuide namespace exports module API', () => {
  const M = index.safeAreaGuide;
  assert.ok(M && Object.keys(M).length > 0);
});

test('safeMarginGuides namespace exports module API', () => {
  const M = index.safeMarginGuides;
  assert.ok(M && Object.keys(M).length > 0);
});

test('sceneDetectSplit namespace exports module API', () => {
  const M = index.sceneDetectSplit;
  assert.ok(M && Object.keys(M).length > 0);
});

test('scopeHistogram namespace exports module API', () => {
  const M = index.scopeHistogram;
  assert.ok(M && Object.keys(M).length > 0);
});

test('shortcutKeymap namespace exports module API', () => {
  const M = index.shortcutKeymap;
  assert.ok(M && Object.keys(M).length > 0);
});

test('silenceTrim namespace exports module API', () => {
  const M = index.silenceTrim;
  assert.ok(M && Object.keys(M).length > 0);
});

test('speedRamp namespace exports module API', () => {
  const M = index.speedRamp;
  assert.ok(M && Object.keys(M).length > 0);
});

test('splitPipLayout namespace exports module API', () => {
  const M = index.splitPipLayout;
  assert.ok(M && Object.keys(M).length > 0);
});

test('stabilizer namespace exports module API', () => {
  const M = index.stabilizer;
  assert.ok(M && Object.keys(M).length > 0);
});

test('stabilizer2 namespace exports module API', () => {
  const M = index.stabilizer2;
  assert.ok(M && Object.keys(M).length > 0);
});

test('sticker namespace exports module API', () => {
  const M = index.sticker;
  assert.ok(M && Object.keys(M).length > 0);
});

test('styleLook namespace exports module API', () => {
  const M = index.styleLook;
  assert.ok(M && Object.keys(M).length > 0);
});

test('subtitleEdit namespace exports module API', () => {
  const M = index.subtitleEdit;
  assert.ok(M && Object.keys(M).length > 0);
});

test('subtitleLinebreak namespace exports module API', () => {
  const M = index.subtitleLinebreak;
  assert.ok(M && Object.keys(M).length > 0);
});

test('subtitleSpeakerLabel namespace exports module API', () => {
  const M = index.subtitleSpeakerLabel;
  assert.ok(M && Object.keys(M).length > 0);
});

test('subtitleStylePreset namespace exports module API', () => {
  const M = index.subtitleStylePreset;
  assert.ok(M && Object.keys(M).length > 0);
});

test('subtitleTimingShift namespace exports module API', () => {
  const M = index.subtitleTimingShift;
  assert.ok(M && Object.keys(M).length > 0);
});

test('templateLibrary namespace exports module API', () => {
  const M = index.templateLibrary;
  assert.ok(M && Object.keys(M).length > 0);
});

test('textCounterRoll namespace exports module API', () => {
  const M = index.textCounterRoll;
  assert.ok(M && Object.keys(M).length > 0);
});

test('textEdit namespace exports module API', () => {
  const M = index.textEdit;
  assert.ok(M && Object.keys(M).length > 0);
});

test('textGradientFill namespace exports module API', () => {
  const M = index.textGradientFill;
  assert.ok(M && Object.keys(M).length > 0);
});

test('textKerningLeading namespace exports module API', () => {
  const M = index.textKerningLeading;
  assert.ok(M && Object.keys(M).length > 0);
});

test('textShadowOutline namespace exports module API', () => {
  const M = index.textShadowOutline;
  assert.ok(M && Object.keys(M).length > 0);
});

test('textTypingAnim namespace exports module API', () => {
  const M = index.textTypingAnim;
  assert.ok(M && Object.keys(M).length > 0);
});

test('timelineLoopPlayback namespace exports module API', () => {
  const M = index.timelineLoopPlayback;
  assert.ok(M && Object.keys(M).length > 0);
});

test('timelineMinimap namespace exports module API', () => {
  const M = index.timelineMinimap;
  assert.ok(M && Object.keys(M).length > 0);
});

test('timelineRulerGrid namespace exports module API', () => {
  const M = index.timelineRulerGrid;
  assert.ok(M && Object.keys(M).length > 0);
});

test('timelineThumbWave namespace exports module API', () => {
  const M = index.timelineThumbWave;
  assert.ok(M && Object.keys(M).length > 0);
});

test('timelineZoomScroll namespace exports module API', () => {
  const M = index.timelineZoomScroll;
  assert.ok(M && Object.keys(M).length > 0);
});

test('trackHeaderControl namespace exports module API', () => {
  const M = index.trackHeaderControl;
  assert.ok(M && Object.keys(M).length > 0);
});

test('trackHeader namespace exports module API', () => {
  const M = index.trackHeader;
  assert.ok(M && Object.keys(M).length > 0);
});

test('trackLockMuteSoloBulk namespace exports module API', () => {
  const M = index.trackLockMuteSoloBulk;
  assert.ok(M && Object.keys(M).length > 0);
});

test('trackNameColorBulk namespace exports module API', () => {
  const M = index.trackNameColorBulk;
  assert.ok(M && Object.keys(M).length > 0);
});

test('transitionDurationDrag namespace exports module API', () => {
  const M = index.transitionDurationDrag;
  assert.ok(M && Object.keys(M).length > 0);
});

test('transitionPlan namespace exports module API', () => {
  const M = index.transitionPlan;
  assert.ok(M && Object.keys(M).length > 0);
});

test('transitionUi namespace exports module API', () => {
  const M = index.transitionUi;
  assert.ok(M && Object.keys(M).length > 0);
});

test('voiceoverRecord namespace exports module API', () => {
  const M = index.voiceoverRecord;
  assert.ok(M && Object.keys(M).length > 0);
});

test('workspaceDock2 namespace exports module API', () => {
  const M = index.workspaceDock2;
  assert.ok(M && Object.keys(M).length > 0);
});

test('timelineThumbWave2 namespace exports module API', () => {
  const M = index.timelineThumbWave2;
  assert.ok(M && Object.keys(M).length > 0);
});

test('audioDucking namespace exports module API', () => {
  const M = index.audioDucking;
  assert.ok(M && Object.keys(M).length > 0);
});

test('audioFadeCurveHandle namespace exports module API', () => {
  const M = index.audioFadeCurveHandle;
  assert.ok(M && Object.keys(M).length > 0);
});

test('audioMeter namespace exports module API', () => {
  const M = index.audioMeter;
  assert.ok(M && Object.keys(M).length > 0);
});

test('audioReverbMix namespace exports module API', () => {
  const M = index.audioReverbMix;
  assert.ok(M && Object.keys(M).length > 0);
});

test('exportRange namespace exports module API', () => {
  const M = index.exportRange;
  assert.ok(M && Object.keys(M).length > 0);
});

test('historyPanel namespace exports module API', () => {
  const M = index.historyPanel;
  assert.ok(M && Object.keys(M).length > 0);
});

test('markerChapter namespace exports module API', () => {
  const M = index.markerChapter;
  assert.ok(M && Object.keys(M).length > 0);
});

test('sharpenDetail namespace exports module API', () => {
  const M = index.sharpenDetail;
  assert.ok(M && Object.keys(M).length > 0);
});

test('subtitleBgboxPadding namespace exports module API', () => {
  const M = index.subtitleBgboxPadding;
  assert.ok(M && Object.keys(M).length > 0);
});

test('subtitleKaraokeHighlight namespace exports module API', () => {
  const M = index.subtitleKaraokeHighlight;
  assert.ok(M && Object.keys(M).length > 0);
});

test('textBgRoundedPadding namespace exports module API', () => {
  const M = index.textBgRoundedPadding;
  assert.ok(M && Object.keys(M).length > 0);
});

test('timelineFindClip namespace exports module API', () => {
  const M = index.timelineFindClip;
  assert.ok(M && Object.keys(M).length > 0);
});

test('timelineGapClose namespace exports module API', () => {
  const M = index.timelineGapClose;
  assert.ok(M && Object.keys(M).length > 0);
});

test('trackHeightCollapse namespace exports module API', () => {
  const M = index.trackHeightCollapse;
  assert.ok(M && Object.keys(M).length > 0);
});

test('prepArchive namespace exports module API', () => {
  const M = index.prepArchive;
  assert.ok(M && Object.keys(M).length > 0);
});

test('prepAudioMix namespace exports module API', () => {
  const M = index.prepAudioMix;
  assert.ok(M && Object.keys(M).length > 0);
});

test('prepAutosave namespace exports module API', () => {
  const M = index.prepAutosave;
  assert.ok(M && Object.keys(M).length > 0);
});

test('prepBatchExport namespace exports module API', () => {
  const M = index.prepBatchExport;
  assert.ok(M && Object.keys(M).length > 0);
});

test('prepColorLut namespace exports module API', () => {
  const M = index.prepColorLut;
  assert.ok(M && Object.keys(M).length > 0);
});

test('prepColorSpace namespace exports module API', () => {
  const M = index.prepColorSpace;
  assert.ok(M && Object.keys(M).length > 0);
});

test('prepCrossfade namespace exports module API', () => {
  const M = index.prepCrossfade;
  assert.ok(M && Object.keys(M).length > 0);
});

test('prepDucking namespace exports module API', () => {
  const M = index.prepDucking;
  assert.ok(M && Object.keys(M).length > 0);
});

test('prepExportPreset namespace exports module API', () => {
  const M = index.prepExportPreset;
  assert.ok(M && Object.keys(M).length > 0);
});

test('prepExportRecovery namespace exports module API', () => {
  const M = index.prepExportRecovery;
  assert.ok(M && Object.keys(M).length > 0);
});

test('prepFontGlyph namespace exports module API', () => {
  const M = index.prepFontGlyph;
  assert.ok(M && Object.keys(M).length > 0);
});

test('prepFrameRate namespace exports module API', () => {
  const M = index.prepFrameRate;
  assert.ok(M && Object.keys(M).length > 0);
});

test('prepFrameRate2 namespace exports module API', () => {
  const M = index.prepFrameRate2;
  assert.ok(M && Object.keys(M).length > 0);
});

test('prepLegalRange namespace exports module API', () => {
  const M = index.prepLegalRange;
  assert.ok(M && Object.keys(M).length > 0);
});

test('prepOutName namespace exports module API', () => {
  const M = index.prepOutName;
  assert.ok(M && Object.keys(M).length > 0);
});

test('prepPitchPreserve namespace exports module API', () => {
  const M = index.prepPitchPreserve;
  assert.ok(M && Object.keys(M).length > 0);
});

test('prepProxySync namespace exports module API', () => {
  const M = index.prepProxySync;
  assert.ok(M && Object.keys(M).length > 0);
});

test('prepRank namespace exports module API', () => {
  const M = index.prepRank;
  assert.ok(M && Object.keys(M).length > 0);
});

test('prepReviewAnchor namespace exports module API', () => {
  const M = index.prepReviewAnchor;
  assert.ok(M && Object.keys(M).length > 0);
});

test('prepSpeaker namespace exports module API', () => {
  const M = index.prepSpeaker;
  assert.ok(M && Object.keys(M).length > 0);
});

test('prepSpeed namespace exports module API', () => {
  const M = index.prepSpeed;
  assert.ok(M && Object.keys(M).length > 0);
});

test('prepStoryboard namespace exports module API', () => {
  const M = index.prepStoryboard;
  assert.ok(M && Object.keys(M).length > 0);
});

test('prepSubTrans namespace exports module API', () => {
  const M = index.prepSubTrans;
  assert.ok(M && Object.keys(M).length > 0);
});

test('prepTextOverlay namespace exports module API', () => {
  const M = index.prepTextOverlay;
  assert.ok(M && Object.keys(M).length > 0);
});

test('prepTimecode namespace exports module API', () => {
  const M = index.prepTimecode;
  assert.ok(M && Object.keys(M).length > 0);
});

test('previewFullscreenTheater namespace toggles theater and restores fullscreen mode', () => {
  const M = index.previewFullscreenTheater;
  const initial = M.createPreviewFullscreenState();
  const theater = M.togglePreviewFullscreenTheater(initial);
  assert.equal(theater.mode, 'theater');
  const full = M.enterPreviewFullscreen(theater);
  assert.equal(full.mode, 'fullscreen');
  const back = M.handlePreviewFullscreenEscape(full);
  assert.equal(back.mode, 'theater');
});

test('timelineAbLoopRange namespace loops playback from B back to A', () => {
  const M = index.timelineAbLoopRange;
  let state = M.createTimelineAbLoopState({ projectDurationMs: 10000 });
  state = M.setAbLoopRange(state, 2000, 5000);
  state = M.setAbLoopEnabled(state, true);
  const looped = M.applyAbLoopPlayhead(state, 5200);
  assert.equal(looped.playheadMs, 2000);
  assert.equal(looped.loopCount, 1);
  const atB = M.applyAbLoopPlayhead(state, 5000);
  assert.equal(atB.playheadMs, 5000);
  assert.equal(atB.loopCount, 0);
});

test('trackHeightCollapseModel namespace collapses and restores track height', () => {
  const M = index.trackHeightCollapseModel;
  let state = M.createTrackLayoutState([{ id: 'v1', kind: 'video', height: 100 }]);
  state = M.collapseTrackLayout(state, 'v1');
  assert.equal(M.getTrackLayoutTrack(state, 'v1').height, M.DEFAULT_COLLAPSED_HEIGHT);
  state = M.expandTrackLayout(state, 'v1');
  assert.equal(M.getTrackLayoutTrack(state, 'v1').height, 100);
  assert.equal(M.getTrackLayoutTrack(state, 'v1').collapsed, false);
});

test('mediaPoolSearchFilterSort namespace searches and filters media pool items', () => {
  const M = index.mediaPoolSearchFilterSort;
  let state = M.createMediaPoolState();
  state = M.setMediaPoolQuery(state, 'beta');
  const items = [
    { id: 'a', name: 'Alpha.mp4', kind: 'video' },
    { id: 'b', name: 'Beta.mp4', kind: 'video' },
  ];
  assert.deepEqual(M.queryMediaPoolItems(items, state).map((item) => item.id), ['b']);
});

test('multicamAngleSwitch namespace switches angles and records a cut', () => {
  const M = index.multicamAngleSwitch;
  const group = M.createMulticamAngleGroup({
    id: 'g1',
    angles: [{ id: 'cam1', offset: 0 }, { id: 'cam2', offset: 0.5 }],
  });
  let state = M.createMulticamAngleState(group, { duration: 10, playing: true });
  const result = M.switchMulticamAngle(state, 'cam2', { at: 2, playing: true });
  assert.equal(result.status, 'applied');
  assert.equal(result.cut.toAngleId, 'cam2');
  assert.equal(result.state.videoAngleId, 'cam2');
});

test('clipDuplicatePasteOffset namespace duplicates a clip after its source', () => {
  const M = index.clipDuplicatePasteOffset;
  const timeline = {
    tracks: [{ id: 'v1', clips: [{ id: 'a', start: 0, duration: 4 }] }],
  };
  const result = M.duplicateClipOnTrack(timeline, 'a');
  assert.equal(result.ok, true);
  assert.equal(result.added.length, 1);
  assert.equal(result.added[0].start, 4);
});

test('audioSyncOffsetNudge namespace nudges audio offset and clamps bounds', () => {
  const M = index.audioSyncOffsetNudge;
  let state = M.createOffsetNudgeState({ offsetMs: 0, fps: 30, stepMs: 10 });
  state = M.nudgeOffset(state, 10, 1);
  assert.equal(state.offsetMs, 10);
  assert.equal(M.getNudgeView(state).label, '+10 ms');
  const clamped = M.setOffset(state, 5000);
  assert.equal(clamped.offsetMs, 2000);
});

test('timelineZoomPresetFit namespace fits project and selects presets', () => {
  const M = index.timelineZoomPresetFit;
  let state = M.createZoomState({ projectDurationSec: 120, viewportWidthPx: 1000 });
  assert.equal(state.presetId, 'all');
  state = M.applyZoomPreset(state, '10s', 30);
  assert.equal(state.presetId, '10s');
  const fitted = M.fitZoomStateRange(state, { startSec: 30, endSec: 40 });
  assert.equal(fitted.presetId, 'custom');
  const all = M.executeZoomCommand(fitted, { type: 'fitAll' });
  assert.equal(all.ok, true);
  assert.equal(all.state.presetId, 'all');
  assert.equal(all.state.scrollPx, 0);
});

test('workspaceLayoutPreset namespace switches built-in and user presets', () => {
  const M = index.workspaceLayoutPreset;
  const layout = M.createLayoutPreset('edit');
  const library = M.saveUserPreset(M.createPresetLibrary(), '내 편집', layout);
  assert.equal(library.order[library.order.length - 1], 'user:1');
  const state = { library, layout };
  const switched = M.switchPreset(state, 'builtin:color');
  assert.equal(switched.library.activePresetId, 'builtin:color');
  assert.equal(switched.layout.panels.color.visible, true);
  const resized = M.planWindowResize(switched.layout, { width: 1280, height: 720 });
  assert.equal(resized.center.width > 0, true);
});

test('importCodecSupport namespace evaluates media and summarizes batches', () => {
  const M = index.importCodecSupport;
  const verdict = M.evaluateMediaSupport({ container: 'mp4', videoCodec: 'h264', audioCodec: 'aac' });
  assert.equal(verdict.status, 'ready');
  const summary = M.summarizeImportBatch([
    { id: 'a', container: 'mp4', videoCodec: 'h264', audioCodec: 'aac' },
    { id: 'b', container: 'mp4', videoCodec: 'av1', audioCodec: 'aac', width: 3840, height: 2160 },
  ]);
  assert.equal(summary.total, 2);
  assert.equal(summary.readyCount, 1);
  assert.equal(summary.proxyCount, 1);
});

test('stillFrameExport namespace plans a still frame and media pool clip', () => {
  const M = index.stillFrameExport;
  const plan = M.createStillFrameExportPlan({
    projectName: 'Demo', fps: 30, frame: 45,
    sourceWidth: 1920, sourceHeight: 1080, addToMediaPool: true,
  });
  assert.equal(plan.format, 'png');
  assert.equal(plan.mediaPool.enabled, true);
  assert.equal(plan.mediaPool.clip.type, 'still');
});

test('missingFontSubstitute namespace detects missing fonts and plans substitution', () => {
  const M = index.missingFontSubstitute;
  const detected = M.detectMissingFonts({
    projectFonts: ['Missing Sans'], installedFonts: ['Arial'],
  });
  assert.equal(detected.missing.length, 1);
  const plan = M.buildSubstitutionPlan({
    projectFonts: ['Missing Sans'], installedFonts: ['Arial'],
  });
  assert.equal(plan.status, 'ok');
});

test('projectCloseUnsavedDialog namespace opens unsaved dialog for dirty project', () => {
  const M = index.projectCloseUnsavedDialog;
  const initial = M.createProjectCloseState({ dirty: true });
  const requested = M.requestProjectClose(initial, { intent: 'close' });
  assert.equal(requested.phase, M.CLOSE_PHASES.UNSAVED);
  const model = M.buildCloseDialogModel(requested);
  assert.equal(model.visible, true);
});

test('mediaImportProgressCancel namespace tracks progress and cancel plan', () => {
  const M = index.mediaImportProgressCancel;
  const state = M.createImportState([
    { id: 'a', path: '/media/clip-a.mov', sizeBytes: 1000 },
    { id: 'b', path: '/media/clip-b.mp4', sizeBytes: 3000 },
  ]);
  const started = M.startFileImport(state, 'a');
  const progress = M.computeImportProgress(started);
  assert.equal(progress.totalFiles, 2);
  const canceled = M.requestImportCancel(started);
  assert.equal(canceled.cancelRequested, true);
});

test('exportCompleteReveal namespace assesses successful export completion', () => {
  const M = index.exportCompleteReveal;
  const result = M.assessExportCompletion({
    exportId: 'exp-1', outcome: 'success', outputPath: '/out/final.mp4',
    file: { exists: true, sizeBytes: 1572864, durationSec: 65.4 },
  });
  assert.equal(result.status, 'completed');
  const actions = Object.fromEntries(result.actions.map((a) => [a.id, a]));
  assert.equal(actions.openFile.available, true);
  assert.equal(actions.revealFolder.available, true);
});

test('textClipInlineEdit namespace edits a timeline text clip inline', () => {
  const M = index.textClipInlineEdit;
  const controller = M.createTextClipInlineEdit();
  const started = controller.onClipDoubleClick({ clipId: 'txt-1', text: 'hello', kind: 'text' });
  assert.equal(started.ok, true);
  assert.equal(controller.getState().phase, 'editing');
  controller.insertText('!');
  const committed = controller.commit();
  assert.equal(committed.action, 'commit');
  assert.equal(committed.changed, true);
  assert.equal(controller.getState().phase, 'idle');
});

test('sceneCutReview namespace reviews scene cuts and applies approved plan', () => {
  const M = index.sceneCutReview;
  const state = M.createSceneCutReviewState({
    duration: 20,
    candidates: [
      { id: 'b', time: 5, confidence: 0.9 },
      { id: 'd', time: 12, confidence: 0.8 },
      { id: 'e', time: 15, confidence: 0.3 },
    ],
  }, { fps: 30, minSceneLength: 2, threshold: 0.5 });
  const applied = M.applySceneCutReview(state, { sourceClipId: 'clip-1', fps: 30 });
  assert.equal(applied.ok, true);
  assert.deepEqual(applied.state.applied.cutTimes, [5, 12]);
  const view = M.getSceneCutReviewView(applied.state);
  assert.equal(view.counts.approved, 2);
});

test('transcriptTextEditRipple namespace selects tokens, plans and applies ripple delete', () => {
  const M = index.transcriptTextEditRipple;
  let state = M.createTranscriptEditState({
    sentences: [
      { id: 's1', text: 'hello world', start: 0, end: 2000, words: [
        { id: 'w1', text: 'hello', start: 0, end: 1000 },
        { id: 'w2', text: 'world', start: 1000, end: 2000 },
      ] },
    ],
    clips: [
      { id: 'c1', trackId: 'v1', start: 0, end: 2000 },
      { id: 'c2', trackId: 'v1', start: 2000, end: 3000 },
    ],
  });
  state = M.selectTranscriptRange(state, 'w1', 'w1');
  const plan = M.planTranscriptDelete(state);
  assert.equal(plan.ok, true);
  const applied = M.applyTranscriptDelete(state);
  assert.equal(applied.ok, true);
  assert.equal(applied.state.duration, 2000);
  const view = M.buildTranscriptEditView(applied.state);
  assert.ok(Array.isArray(view.iconActions));
  const undone = M.undoTranscriptDelete(applied.state);
  assert.equal(undone.ok, true);
});

test('audioStemExport namespace plans per-role stem export and hands off queue items', () => {
  const M = index.audioStemExport;
  let state = M.createStemExportState({
    projectName: 'demo',
    timelineDurationMs: 120000,
    tracks: [
      { id: 'a1', name: '대사 마이크', volumeDb: -2, pan: -0.2 },
      { id: 'a2', name: '배경 음악', volumeDb: -6, pan: 0.1 },
    ],
    assignments: { dialogue: ['a1'], music: ['a2'] },
  });
  state = M.setStemExportTiming(state, { startOffsetMs: 250, tailMs: 1200 });
  const plan = M.buildStemExportPlan(state);
  assert.equal(plan.readyCount, 2);
  const queueItems = M.toStemExportQueueItems(plan);
  assert.equal(queueItems.length, 2);
  assert.equal(queueItems[0].outputFileName, 'demo_dialogue.wav');
  const ui = M.getStemExportUi(state);
  assert.equal(ui.toolbar[0].icon, M.STEM_EXPORT_UI_ICONS.exportAction);
  const undone = M.undoStemExportState(state);
  assert.equal(undone.timing.tailMs, 0);
});

test('backgroundRemove namespace plans subject separation, queue lifecycle, apply and undo', () => {
  const M = index.backgroundRemove;
  let state = M.createBackgroundRemoveState({
    clips: [
      { id: 'c1', trackId: 'v1', start: 0, duration: 120, sourceId: 'asset-a', sourceIn: 10, sourceOut: 130 },
    ],
    selectedClipId: 'c1',
  });
  state = M.setBackgroundRemoveRange(state, { start: 5, end: 45 });
  state = M.setBackgroundRemoveParams(state, { mode: 'person', feather: 0.04 });
  state = M.setBackgroundRemoveBackground(state, { type: 'solid', color: '#202020' });
  state = M.enqueueBackgroundRemoveJob(state);
  state = M.startBackgroundRemoveJob(state, 'bg-job-1');
  state = M.completeBackgroundRemoveJob(state, 'bg-job-1', { frames: 120 });
  const applied = M.applyBackgroundRemove(state, { jobId: 'bg-job-1' });
  assert.equal(applied.ok, true);
  assert.equal(applied.state.clips[0].backgroundRemove.background.color, '#202020');
  const view = M.buildBackgroundRemoveView(applied.state);
  assert.equal(view.kind, M.BACKGROUND_REMOVE_VIEW_KIND);
  assert.ok(Array.isArray(view.iconActions));
  const undone = M.undoBackgroundRemove(applied.state);
  assert.equal(undone.ok, true);
  assert.equal(undone.state.clips[0].backgroundRemove, null);
});

test('timelineHealthWarning namespace builds icon-centric warnings and gates export', () => {
  const M = index.timelineHealthWarning;
  let state = M.createTimelineHealthWarningState({
    warnings: [
      { type: 'gap', trackId: 'v1', start: 1000, end: 1600, clipId: 'c-gap' },
      { type: 'offline-media', trackId: 'v2', start: 7000, end: 8000, clipId: 'c-offline', sourcePath: 'media/a.mov' },
    ],
  });
  const view = M.buildTimelineHealthWarningView(state);
  assert.equal(view.kind, M.TIMELINE_HEALTH_WARNING_VIEW_KIND);
  assert.ok(Array.isArray(view.rows));
  assert.equal(view.rows.length, 2);
  const blocked = M.evaluateTimelineHealthExport(state);
  assert.equal(blocked.canExport, false);
  const offlineId = state.warnings.find((w) => w.type === 'offline-media').id;
  state = M.ignoreWarning(state, offlineId);
  assert.equal(M.evaluateTimelineHealthExport(state).canExport, true);
  const requested = M.requestPlayheadMove(state, state.warnings[0].id);
  assert.equal(requested.playheadRequest.position, 1000);
});

test('timelineTrackHeaderContextMenu namespace builds track header menu and emits actions', () => {
  const M = index.timelineTrackHeaderContextMenu;
  const tracks = [
    { id: 't1', kind: 'video', name: 'Video 1', height: 72, clips: [{ id: 'c1' }] },
    { id: 't2', kind: 'audio', name: 'Audio 1', height: 48, clips: [{ id: 'c2' }] },
    { id: 't3', kind: 'video', name: 'Video 2', height: 72, clips: [] },
  ];
  const model = M.queryTrackHeaderMenu({ tracks, trackId: 't2' });
  assert.equal(model.kind, M.TRACK_HEADER_MENU_VIEW_KIND);
  assert.ok(model.items.some((item) => item.id === 'toggleSolo'));
  assert.ok(model.items.some((item) => item.id === 'toggleMute'));
  let state = M.openTrackHeaderMenu({ tracks, trackId: 't2', x: 120, y: 64 });
  const view = M.buildTrackHeaderMenuView(state);
  assert.equal(view.iconOnly, true);
  assert.ok(Array.isArray(view.groups));
  const moved = M.handleTrackHeaderMenuKey(state, 'ArrowDown');
  assert.equal(moved.handled, true);
  state = moved.state;
  const executed = M.executeTrackHeaderMenuAction(state, 'rename');
  assert.equal(executed.action.type, 'track.rename');
  assert.equal(executed.action.trackId, 't2');
  assert.equal(executed.state.open, false);
});

test('aiEditPlanPreview namespace approves steps and returns executable order', () => {
  const M = index.aiEditPlanPreview;
  let plan = M.createEditPlan({
    planId: 'plan-1',
    title: '쇼츠 자동 편집',
    steps: [
      { id: 'trim-1', type: 'trim', clipId: 'clip-a', params: { start: 10, end: 40 } },
      { id: 'fx-1', type: 'effect', clipId: 'clip-b', params: { preset: 'warm' }, dependsOn: ['trim-1'] },
    ],
  });
  plan = M.approveEditPlanStep(plan, 'fx-1');
  plan = M.approveEditPlanStep(plan, 'trim-1');
  assert.deepEqual(M.getExecutableEditPlanStepIds(plan), ['trim-1', 'fx-1']);
  const view = M.buildEditPlanView(plan);
  assert.equal(view.kind, M.AI_EDIT_PLAN_VIEW_KIND);
  assert.ok(Array.isArray(view.steps));
  assert.equal(view.executableStepIds.length, 2);
  const request = M.createEditPlanCheckpointRequest(plan, { now: 2000 });
  assert.equal(request.type, M.AI_EDIT_PLAN_CHECKPOINT_ACTION_TYPE);
  assert.equal(request.stepCount, 2);
});

test('aspectRatioIconPopup namespace provides icon menu popup + aspect switching', () => {
  const M = index.aspectRatioIconPopup;
  assert.deepEqual(M.listAspectPresets().map((p) => p.id), ['16:9', '9:16', '1:1', '4:5', '21:9', '2.39:1']);
  let state = M.createAspectState({ aspect: '16:9' });
  state = M.selectAspect(state, '9:16');
  assert.equal(state.width, 1080); assert.equal(state.height, 1920);
  const model = M.buildAspectPopupModel(state);
  assert.equal(model.items.length, 6);
  assert.equal(model.selectedId, '9:16');
  assert.equal(model.frame.cssAspectRatio, '1080 / 1920');
  const recipe = M.runAspectRecipe(state, { type: 'setAspect', aspect: '21:9', mode: 'fill', previous: true });
  assert.equal(recipe.state.aspect, '21:9');
  assert.equal(M.revertAspectSnapshot(M.deserializeAspectSnapshot(recipe.snapshot)).aspect, '9:16');
  assert.equal(recipe.exportSettings.aspect, '21:9');
});
