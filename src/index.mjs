// Batch AS integration entry point (built on batch AR).
// Modules are exposed under per-module namespaces for collision safety and
// consistency with earlier batches.
export * as soundAlignLowConfidenceQueue from './modules/monta-sound-align-low-confidence-queue.mjs';
export * as exportHistory from './modules/monta-export-history-ui-prep.mjs';
export * as timelineSearchJump from './modules/monta-timeline-search-jump-ui-prep.mjs';
export * as subtitleFontSizeBulk from './modules/monta-subtitle-font-size-bulk-ui-prep.mjs';
export * as previewPlaybackSpeedStep from './modules/monta-preview-playback-speed-step-ui-prep.mjs';
export * as soundAlignBatchProgress from './modules/monta-sound-align-batch-progress-ui-prep.mjs';
export * as exportQueuePauseResume from './modules/monta-export-queue-pause-resume-ui-prep.mjs';
export * as mediaImportDuplicateChoice from './modules/monta-media-import-duplicate-choice-ui-prep.mjs';
export * as clipOpacityKeyframe from './modules/monta-clip-opacity-keyframe-ui-prep.mjs';
export * as clipCropAspectLock from './modules/monta-clip-crop-aspect-lock-ui-prep.mjs';
export * as previewAdaptiveQuality from './modules/monta-preview-adaptive-quality-ui-prep.mjs';
export * as timelineDragEdgeAutoscroll from './modules/monta-timeline-drag-edge-autoscroll-ui-prep.mjs';
export * as exportSizeBitrateEstimate from './modules/monta-export-size-bitrate-estimate-ui-prep.mjs';
export * as clipZoomPanKeyframe from './modules/monta-clip-zoom-pan-keyframe-ui-prep.mjs';
export * as colorWheelLgg from './modules/monta-color-wheel-lgg-ui-prep.mjs';
export * as clipBlendMode from './modules/monta-clip-blend-mode-ui-prep.mjs';
export * as audioChannelSwapMono from './modules/monta-audio-channel-swap-mono-ui-prep.mjs';
export * as exportSubtitleSidecar from './modules/monta-export-subtitle-sidecar-ui-prep.mjs';
export * as clipSpeedRamp from './modules/monta-clip-speed-ramp-ui-prep.mjs';
export * as projectBackupRestore from './modules/monta-project-backup-restore-ui-prep.mjs';
export * as recentProjects from './modules/monta-recent-projects-ui-prep.mjs';
export * as importFailureRetry from './modules/monta-import-failure-retry-ui-prep.mjs';
export * as saveConflictRecovery from './modules/monta-save-conflict-recovery-ui-prep.mjs';
export * as soundAlignPreviewRange from './modules/monta-sound-align-preview-range-ui-prep.mjs';
export * as exportVerifyOpen from './modules/monta-export-verify-open-ui-prep.mjs';
export * as renderCancelCleanup from './modules/monta-render-cancel-cleanup-ui-prep.mjs';
export * as playbackDropResume from './modules/monta-playback-drop-resume-ui-prep.mjs';
export * as sessionRestoreView from './modules/monta-session-restore-view-ui-prep.mjs';
export * as exportPreflightMissingMedia from './modules/monta-export-preflight-missing-media-ui-prep.mjs';
export * as timelineBatchTrimGap from './modules/monta-timeline-batch-trim-gap-ui-prep.mjs';
export * as exportAudioOnlyFormat from './modules/monta-export-audio-only-format-ui-prep.mjs';
export * as mediaPoolUnusedCleanup from './modules/monta-media-pool-unused-cleanup-ui-prep.mjs';
export * as timelineGapFindNav from './modules/monta-timeline-gap-find-nav-ui-prep.mjs';
export * as projectCanvasResizeReframe from './modules/monta-project-canvas-resize-reframe-ui-prep.mjs';
export * as aspectRatioIconPopup from './modules/monta-aspect-ratio-icon-popup-ui-prep.mjs';
export * as timelineMarkers from './lib/editor/timelineMarkers.js';
export * as fftAnalysis from './modules/fft-analysis.mjs';
export * as timelineClipDurationBadgeGap from './modules/monta-timeline-clip-duration-badge-gap-ui-prep.mjs';
export * as playbackDeleteClip from './modules/monta-playback-delete-clip-ui-prep.mjs';
export * as importLargeFileProgress from './modules/monta-import-large-file-progress-ui-prep.mjs';
export * as timelineScrollFollowPlayhead from './modules/monta-timeline-scroll-follow-playhead-ui-prep.mjs';
export * as autosaveRecoveryPrompt from './modules/monta-autosave-recovery-prompt-ui-prep.mjs';
export * as soundAlignOverlapTrack from './modules/monta-sound-align-overlap-track-ui-prep.mjs';
export * as textStylePresetApply from './modules/monta-text-style-preset-apply-ui-prep.mjs';
export * as renderFrameDropReport from './modules/monta-render-frame-drop-report-ui-prep.mjs';
export * as clipSpeedPitchKeep from './modules/monta-clip-speed-pitch-keep-ui-prep.mjs';
export * as subtitleImportOffset from './modules/monta-subtitle-import-offset-ui-prep.mjs';
export * as projectNotesPanel from './modules/monta-project-notes-panel-ui-prep.mjs';
export * as renderFailRetry from './modules/monta-render-fail-retry-ui-prep.mjs';
export * as soundAlignBatchUndo from './modules/monta-sound-align-batch-undo-ui-prep.mjs';
export * as soundAlignUndo from './modules/monta-sound-align-undo-ui-prep.mjs';
export * as importDuplicate from './modules/monta-import-duplicate-ui-prep.mjs';
export * as soundAlignLowConfidenceReview from './modules/monta-sound-align-low-confidence-review-ui-prep.mjs';
export * as timelineSplitAtPlayheadBatch from './modules/monta-timeline-split-at-playhead-batch-ui-prep.mjs';
export * as exportDiskSpacePreflight from './modules/monta-export-disk-space-preflight-ui-prep.mjs';
export * as clipVolumeKeyframe from './modules/monta-clip-volume-keyframe-ui-prep.mjs';
export * as aiRecipePatchApply from './modules/monta-ai-recipe-patch-apply-ui-prep.mjs';
export * as mediaPoolSmartCollection from './modules/monta-media-pool-smart-collection-ui-prep.mjs';
export * as projectTemplateSaveApply from './modules/monta-project-template-save-apply-ui-prep.mjs';
export * as autobackupRestorePoint from './modules/monta-autobackup-restore-point-ui-prep.mjs';
export * as audioFadeCurve from './modules/monta-audio-fade-curve-ui-prep.mjs';
export * as subtitleStyleBatch from './modules/monta-subtitle-style-batch-ui-prep.mjs';
export * as projectSaveConflict from './modules/monta-project-save-conflict-ui-prep.mjs';
export * as iconToolbar from './modules/icon-toolbar/index.js';
export * as panelDensity from './modules/panel-density/index.js';
export * as emptyProjectImportCta from './modules/empty-project-import-cta/index.mjs';
export * as frameStepTimecodeJump from './modules/frame-step-timecode-jump/index.mjs';
export * as previewPlaybackSpeed from './modules/preview-playback-speed/index.mjs';
export * as timelineClipDragMove from './modules/monta-timeline-clip-drag-move.mjs';
export * as sourceMonitorInoutInsert from './modules/monta-source-monitor-inout-insert.mjs';
export * as projectMediaRelativePath from './modules/project-media-relative-path.mjs';
export * as exportSnapshotEditLock from './modules/export-snapshot-edit-lock/index.mjs';
export * as clipSpeedRipplePush from './modules/clip-speed-ripple-push.mjs';
export * as soundAlignAbPreview from './modules/monta-sound-align-ab-preview-ui-prep.mjs';
export * as recentProjectRecoveryBanner from './modules/recent-project-recovery-banner/index.mjs';
export * as clipRename from './modules/clip-rename.mjs';
// Batch AX integration: remaining completed modules not present in A~AW.
export * as adjustmentLayer from './modules/adjustment-layer-ui.mjs';
export * as aiCandidateReview from './modules/ai-candidate-review-ui.mjs';
export * as aiCursor from './modules/ai-cursor-plan.mjs';
export * as aiLiveView from './modules/ai-live-view-plan.mjs';
export * as multiMouseEdit from './modules/multi-mouse-edit.mjs';
export * as anchorPoint from './modules/anchor-point-ui.mjs';
export * as audioChannelMapping from './modules/audio-channel-mapping-ui.mjs';
export * as audioCompressorRatio from './modules/audio-compressor-ratio-ui.mjs';
export * as audioDeesser from './modules/audio-deesser-ui.mjs';
export * as audioEqDynamics from './modules/audio-eq-dynamics-ui.mjs';
export * as audioMixerPanel from './modules/audio-mixer-panel.mjs';
export * as audioNoiseGate from './modules/audio-noise-gate-ui.mjs';
export * as autoReframe from './modules/auto-reframe-ui.mjs';
export * as beatSync from './modules/beat-sync.mjs';
export * as beatEdit from './modules/beat-edit.mjs';
export * as blendOpacity2 from './modules/blend-opacity-ui.mjs';
export * as blurStrength from './modules/blur-strength-ui.mjs';
export * as chromaKey from './modules/chroma-key-plan.mjs';
export * as clipAlignDistribute from './modules/clip-align-distribute-ui.mjs';
export * as clipDuplicateArray from './modules/clip-duplicate-array-ui.mjs';
export * as clipGainEnvelope from './modules/clip-gain-envelope-ui.mjs';
export * as clipLinkGroup from './modules/clip-link-group-ui.mjs';
export * as clipMetadataTag from './modules/clip-metadata-tag-ui.mjs';
export * as clipPosterFrame from './modules/clip-poster-frame-ui.mjs';
export * as clipSelection from './modules/clip-selection.mjs';
export * as clipSlipSlideTrim from './modules/monta-clip-slip-slide-trim-ui-prep.mjs';
export * as clipSlipSlide from './modules/slip-slide-ui.mjs';
export * as clipSplitMerge from './modules/clip-split-merge-ui.mjs';
export * as clipTrimRipple from './modules/clip-trim-ripple.mjs';
export * as clipReplace from './modules/clip-replace.mjs';
export * as colorGrade from './modules/color-grade-plan.mjs';
export * as colorHslSelective from './modules/color-hsl-selective-ui.mjs';
export * as colorPanel from './modules/color-panel-ui.mjs';
export * as colorPreset from './modules/color-preset-plan.mjs';
export * as colorTemperatureTint from './modules/color-temperature-tint-ui.mjs';
export * as commandPalette from './modules/command-palette-ui.mjs';
export * as cropSafeareaOverlay from './modules/crop-safearea-overlay-ui.mjs';
export * as cropTransform from './modules/crop-transform-ui.mjs';
export * as denoise from './modules/denoise-ui.mjs';
export * as detachAudio from './modules/detach-audio-ui.mjs';
export * as effectStackPanel from './modules/effect-stack-panel-ui.mjs';
export * as effectStack from './modules/effect-stack.mjs';
export * as effectRegistry from './modules/effect-registry.mjs';
export * as effectPack from './modules/effect-pack.mjs';
export * as lutCube from './modules/lut-cube.mjs';
export * as exportQueue from './modules/export-queue-ui.mjs';
export * as frameExtract from './modules/frame-extract-ui.mjs';
export * as freezeReverse from './modules/freeze-reverse-ui.mjs';
export * as gifExport from './modules/gif-export.mjs';
export * as inspectorProperty from './modules/inspector-property-ui.mjs';
export * as jlCut from './modules/jl-cut-ui.mjs';
export * as keyframeCopyPaste from './modules/keyframe-copy-paste-ui.mjs';
export * as keyframeEdit from './modules/keyframe-edit-ui.mjs';
export * as lensCorrection from './modules/lens-correction-ui.mjs';
export * as loudnessNormalize from './modules/loudness-normalize-ui.mjs';
export * as magneticSnap from './modules/magnetic-snap.mjs';
export * as maskEdit from './modules/mask-edit-ui.mjs';
export * as mediaBinSortFilter from './modules/media-bin-sort-filter-ui.mjs';
export * as mediaImportQueue from './modules/media-import-queue-ui.mjs';
export * as mediaRelink from './modules/media-relink-ui.mjs';
export * as motionTracking from './modules/motion-tracking-ui.mjs';
export * as multicamSwitch from './modules/multicam-switch-ui.mjs';
export * as nestedCompound from './modules/nested-compound-ui.mjs';
export * as outputFormat from './modules/output-format-settings.mjs';
export * as pasteAttributes from './modules/paste-attributes-ui.mjs';
export * as playheadPreviewControl from './modules/playhead-preview-control.mjs';
export * as previewPlaybackQuality from './modules/playback-quality-ui.mjs';
export * as privacyBlurTrack from './modules/privacy-blur-track-ui.mjs';
export * as projectMediaConsolidate from './modules/project-media-consolidate-ui.mjs';
export * as projectSnapshot from './modules/project-snapshot-ui.mjs';
export * as rangeLiftExtract from './modules/range-lift-extract-ui.mjs';
export * as rangeSelectEdit from './modules/monta-range-select-edit.mjs';
export * as renderCacheRange from './modules/render-cache-range-ui.mjs';
export * as safeAreaGuide from './modules/safe-area-guide-ui.mjs';
export * as safeMarginGuides from './modules/monta-safe-margin-guides-ui.mjs';
export * as sceneDetectSplit from './modules/scene-detect-split-ui.mjs';
export * as scopeHistogram from './modules/scope-histogram-ui.mjs';
export * as shortcutKeymap from './modules/shortcut-keymap-ui.mjs';
export * as silenceTrim from './modules/silence-trim-ui.mjs';
export * as speedRamp from './modules/speed-ramp-ui.mjs';
export * as splitPipLayout from './modules/split-pip-layout-ui.mjs';
export * as stabilizer from './modules/monta-stabilizer-ui-prep.mjs';
export * as stabilizer2 from './modules/monta-stabilizer-ui-prep2.mjs';
export * as sticker from './modules/sticker-plan.mjs';
export * as styleLook from './modules/style-look-plan.mjs';
export * as subtitleEdit from './modules/subtitle-edit-ui.mjs';
export * as subtitleLinebreak from './modules/subtitle-linebreak-ui.mjs';
export * as subtitleSpeakerLabel from './modules/monta-subtitle-speaker-label-ui.mjs';
export * as subtitleStylePreset from './modules/subtitle-style-preset-ui.mjs';
export * as subtitleTimingShift from './modules/subtitle-timing-shift-ui.mjs';
export * as templateLibrary from './modules/template-library-ui.mjs';
export * as textCounterRoll from './modules/monta-text-counter-roll-ui.mjs';
export * as textEdit from './modules/text-edit-session.mjs';
export * as textGradientFill from './modules/text-gradient-fill-ui.mjs';
export * as textKerningLeading from './modules/text-kerning-leading-ui.mjs';
export * as textShadowOutline from './modules/text-shadow-outline-ui.mjs';
export * as textTypingAnim from './modules/text-typing-anim-ui.mjs';
export * as timelineLoopPlayback from './modules/loop-playback-ui.mjs';
export * as timelineMinimap from './modules/timeline-minimap-ui.mjs';
export * as timelineRulerGrid from './modules/timeline-ruler-grid-ui.mjs';
export * as timelineThumbWave from './modules/timeline-thumb-wave-layout.mjs';
export * as timelineZoomScroll from './modules/timeline-zoom-scroll.mjs';
export * as trackHeaderControl from './modules/track-header-control.mjs';
export * as trackHeader from './modules/track-header-ui.mjs';
export * as trackLockMuteSoloBulk from './modules/track-lock-mute-solo-bulk-ui.mjs';
export * as trackNameColorBulk from './modules/track-name-color-bulk-ui.mjs';
export * as transitionDurationDrag from './modules/transition-duration-drag-ui.mjs';
export * as transitionPlan from './modules/transition-plan.mjs';
export * as transitionUi from './modules/transition-ui.mjs';
export * as voiceoverRecord from './modules/voiceover-record-ui.mjs';
export * as workspaceDock2 from './modules/workspace-dock-ui.mjs';
export * as timelineThumbWave2 from './modules/monta-timeline-thumb-wave-ui-prep2.mjs';

// Batch AY integration: completed modules not present in A~AX.
export * as audioDucking from './modules/monta-audio-ducking-ui-prep.mjs';
export * as audioFadeCurveHandle from './modules/audio-fade-curve-handle-ui.mjs';
export * as audioMeter from './modules/audio-meter-ui.mjs';
export * as audioReverbMix from './modules/audio-reverb-mix-ui.mjs';
export * as exportRange from './modules/export-range-ui.mjs';
export * as historyPanel from './modules/history-panel.mjs';
export * as markerChapter from './modules/marker-chapter-ui.mjs';
export * as sharpenDetail from './modules/sharpen-detail-ui.mjs';
export * as subtitleBgboxPadding from './modules/subtitle-bgbox-padding-ui.mjs';
export * as subtitleKaraokeHighlight from './modules/subtitle-karaoke-highlight-ui.mjs';
export * as textBgRoundedPadding from './modules/text-bg-rounded-padding-ui.mjs';
export * as timelineFindClip from './modules/timeline-find-clip-ui.mjs';
export * as timelineGapClose from './modules/timeline-gap-close-ui.mjs';
export * as trackHeightCollapse from './modules/track-height-collapse-ui.mjs';
export * as prepArchive from './modules/monta-prep-archive/scripts/archive/index.mjs';
export * as prepAudioMix from './modules/monta-prep-audiomix/scripts/audio/mix-plan.mjs';
export * as prepAutosave from './modules/monta-prep-autosave/scripts/autosave/index.mjs';
export * as prepBatchExport from './modules/monta-prep-batchexport/scripts/export/graph-validator-index.mjs';
export * as prepColorLut from './modules/monta-prep-colorlut/scripts/color/lut-index.mjs';
export * as prepColorSpace from './modules/monta-prep-colorspace/scripts/color/index.mjs';
export * as prepCrossfade from './modules/monta-prep-crossfade/scripts/audio/crossfade-check.mjs';
export * as prepDucking from './modules/monta-prep-ducking/scripts/audio/ducking-plan.mjs';
export * as prepExportPreset from './modules/monta-prep-exportpreset/scripts/export/preset-index.mjs';
export * as prepExportRecovery from './modules/monta-prep-exportrecovery/scripts/export/recovery-index.mjs';
export * as prepFontGlyph from './modules/monta-prep-fontglyph/scripts/subtitle/glyphcheck.mjs';
export * as prepFrameRate from './modules/monta-prep-framerate/scripts/framerate/index.mjs';
export * as prepFrameRate2 from './modules/monta-prep-framerate2/scripts/framerate/framerate-check.mjs';
export * as prepLegalRange from './modules/monta-prep-legalrange/scripts/color/legal-range.mjs';
export * as prepOutName from './modules/monta-prep-outname/scripts/export/index.mjs';
export * as prepPitchPreserve from './modules/monta-prep-pitchpreserve/scripts/audio/index.mjs';
export * as prepProxySync from './modules/monta-prep-proxysync/scripts/proxy-sync/index.mjs';
export * as prepRank from './modules/monta-prep-rank/scripts/rank/index.mjs';
export * as prepReviewAnchor from './modules/monta-prep-reviewanchor/scripts/review/index.mjs';
export * as prepSpeaker from './modules/monta-prep-speaker/scripts/speaker/index.mjs';
export * as prepSpeed from './modules/monta-prep-speed/scripts/speed/index.mjs';
export * as prepStoryboard from './modules/monta-prep-storyboard/scripts/storyboard/index.mjs';
export * as prepSubTrans from './modules/monta-prep-subtrans/scripts/subtitle/index.mjs';
export * as prepTextOverlay from './modules/monta-prep-textoverlay/scripts/text-overlay/index.mjs';
export * as prepTimecode from './modules/monta-prep-timecode/scripts/edl/timecode-index.mjs';

// Batch BA integration: completed modules not present in A~AZ.
export * as previewFullscreenTheater from './modules/preview-fullscreen-theater.mjs';

// Batch BC integration: completed modules not present in A~BB.
export * as timelineAbLoopRange from './modules/timeline-ab-loop-range.mjs';

// Batch BD integration: completed modules not present in A~BC.
export * as trackHeightCollapseModel from './modules/track-height-collapse.mjs';

// Batch BE integration: completed modules not present in A~BD.
export * as mediaPoolSearchFilterSort from './modules/media-pool-search-filter-sort.mjs';
export * as multicamAngleSwitch from './modules/multicam-angle-switch.mjs';
export * as clipDuplicatePasteOffset from './modules/clip-duplicate-paste-offset.mjs';

// Batch BF integration: completed modules not present in A~BE.
export * as audioSyncOffsetNudge from './modules/audio-sync-offset-nudge.mjs';

// Batch BG integration: completed modules not present in A~BF.
export * as timelineZoomPresetFit from './modules/timeline-zoom-preset-fit.mjs';

// Batch BH integration: completed modules not present in A~BG.
export * as workspaceLayoutPreset from './modules/workspace-layout-preset.mjs';
export * as importCodecSupport from './modules/import-codec-support.mjs';

// Batch BJ integration: completed modules not present in A~BI.
export * as stillFrameExport from './modules/still-frame-export.mjs';
export * as missingFontSubstitute from './modules/missing-font-substitute.mjs';
export * as projectCloseUnsavedDialog from './modules/project-close-unsaved-dialog.mjs';
export * as mediaImportProgressCancel from './modules/media-import-progress-cancel.mjs';
export * as exportCompleteReveal from './modules/export-complete-reveal.mjs';

// Batch BK integration: gudori clip bookmark module not present in A~BJ.
export * as clipBookmark from './modules/clip-bookmark.mjs';

// Batch BL integration: completed modules not present in A~BK.
export * as mediaPoolUnusedIndicator from './modules/media-pool-unused-indicator.mjs';
export * as timelineDropInsertIndicator from './modules/timeline-drop-insert-indicator.mjs';

// Batch BM integration: completed modules not present in A~BL.
export * as clipAttributeResetBatch from './modules/clip-attribute-reset-batch.mjs';
export * as timelineScrubAudioPreview from './modules/timeline-scrub-audio-preview.mjs';

// Batch BN integration: completed modules not present in A~BM.
export * as clipReversePlayback from './modules/clip-reverse-playback.mjs';
export * as timelineMarkerChapter from './modules/timeline-marker-chapter.mjs';
export * as clipFreezeFrameHold from './modules/clip-freeze-frame-hold.mjs';
export * as clipPosterFramePick from './modules/clip-poster-frame-pick.mjs';
export * as clipAudioDetachRelink from './modules/clip-audio-detach-relink.mjs';

// Batch BO integration: completed modules not present in A~BN.
export * as clipGroupUngroup from './modules/clip-group-ungroup.mjs';

// Batch BP integration: completed modules not present in A~BO.
export * as timelineMarqueeSelect from './modules/timeline-marquee-select.mjs';
export * as dragSelectEdit from './modules/monta-drag-select-edit.mjs';

// Batch BQ integration: completed modules not present in A~BP.
export * as mediaPoolFolderOrganize from './modules/media-pool-folder-organize.mjs';
export * as previewZoomPan from './modules/preview-zoom-pan.mjs';

// Batch BR integration: completed modules not present in A~BQ.
export * as clipDurationNumericInput from './modules/clip-duration-numeric-input.mjs';
export * as clipColorLabelBatch from './modules/clip-color-label-batch.mjs';
export * as previewSafeAreaGuide from './modules/preview-safe-area-guide.mjs';

// Batch BS integration: completed modules not present in A~BR.
export * as previewFrameCaptureSave from './modules/preview-frame-capture-save.mjs';
export * as audioMeterPeakClip from './modules/audio-meter-peak-clip.mjs';

// Batch BT integration: completed modules not present in A~BS.
export * as subtitleAutoLineSplit from './modules/subtitle-auto-line-split.mjs';

// Batch BW integration: completed modules not present in A~BV.
export * as thumbnailCacheRegen from './modules/thumbnail-cache-regen.mjs';

// Batch CC integration: completed module not present in A~CB.
export * as proxyToggleQuality from './modules/monta-proxy-toggle-quality-ui.mjs';

// Batch CI integration: completed module not present in A~CH.
export * as textClipInlineEdit from './modules/monta-text-clip-inline-edit-ui.mjs';

// Batch DH integration: completed module not present in A~DG.
export * as effectFavoritesRecent from './modules/effect-favorites-recent-ui.mjs';

// Batch DL integration: completed module not present in A~DK.
export * as sceneCutReview from './modules/scene-cut-review-ui.mjs';

// Batch DP integration: completed module not present in A~DO.
export * as clipReplaceTake from './modules/clip-replace-take-ui.mjs';

// Batch DQ integration: completed module not present in A~DP.
export * as transcriptTextEditRipple from './modules/transcript-text-edit-ripple-ui.mjs';

// Batch DT integration: completed module not present in A~DS.
export * as audioStemExport from './modules/audio-stem-export/index.mjs';

// Batch DU integration: completed module not present in A~DT.
export * as backgroundRemove from './modules/background-remove-ui.mjs';

// Batch DY integration: completed module not present in A~DX.
export * as timelineHealthWarning from './modules/timeline-health-warning-ui.mjs';

// Batch EB integration: completed module not present in A~EA.
export * as timelineTrackHeaderContextMenu from './modules/timeline-track-header-context-menu-ui.mjs';

// Batch EE integration: completed module not present in A~ED.
export * as aiEditPlanPreview from './modules/ai-edit-plan-preview-ui.mjs';

// p65 공통 배치 명령 최소 계약(API/MCP 공통 스키마·호출·저장/복원).
export * as p65BatchCommandContract from './modules/p65-batch-command-contract.mjs';
// Patch-split: preview visual frame resolution module (OG/patch).
export * as previewVisualFrame from './modules/preview-visual-frame.mjs';

// p63 사운드 비주얼라이저(스타일·속도·피크홀드·위치/크기·투명 클립 레시피).
export * as soundVisualizer from './modules/sound-visualizer.mjs';

// FX03 P0-A color/texture primitive schemas and deterministic parameter helpers.
export * as fx03Primitives from './modules/fx03-primitives.mjs';

// FX04 P0-B old-TV/temporal primitive schemas and seeded temporal helpers.
export * as fx04Primitives from './modules/fx04-primitives.mjs';
