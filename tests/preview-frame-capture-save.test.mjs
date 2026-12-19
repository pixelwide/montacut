import test from "node:test";
import assert from "node:assert/strict";

import {
  PREVIEW_FRAME_CAPTURE_SAVE_VERSION,
  CAPTURE_STATE_KIND,
  CAPTURE_PLAN_KIND,
  CAPTURE_FORMATS,
  SUPPORTED_CAPTURE_FORMATS,
  CAPTURE_QUALITY_MIN,
  CAPTURE_QUALITY_MAX,
  DEFAULT_CAPTURE_FORMAT,
  DEFAULT_CAPTURE_QUALITY,
  CAPTURE_SCALE_MODES,
  CAPTURE_SCALE_FACTORS,
  CAPTURE_SCALE_MIN,
  CAPTURE_SCALE_MAX,
  CAPTURE_ORIENTATIONS,
  CAPTURE_ORIENTATION_LABELS,
  CAPTURE_CONFLICT_POLICIES,
  DEFAULT_OVERLAY_TOGGLES,
  DEFAULT_CAPTURE_FPS,
  DEFAULT_CAPTURE_CANVAS,
  CAPTURE_PLATFORM_ADAPTERS,
  MAC_ONLY_CAPTURE_FEATURES,
  normalizeCaptureFormat,
  getCaptureFormatMeta,
  validateCaptureQuality,
  resolveCaptureFormatOptions,
  validateCaptureProjectName,
  validateCaptureFps,
  formatCaptureTimecode,
  parseCaptureTimecode,
  resolveCapturePosition,
  resolveOverwriteConfirmation,
  createCaptureFileName,
  normalizeCaptureScale,
  resolveOutputSize,
  resolveOverlayDecision,
  createCaptureSaveState,
  getCaptureSavePlan,
  createCaptureSavePlan,
  getCaptureSaveView,
  executeCaptureSaveCommand,
  runCaptureSaveRecipe,
  serializeCaptureSaveState,
  deserializeCaptureSaveState,
  getCapturePlatformAdapter,
  listMacOnlyCaptureFeatures,
  joinCapturePath,
} from "../src/modules/preview-frame-capture-save.mjs";

const BASE_INPUT = {
  projectName: "내 프로젝트",
  fps: 30,
  frame: 45, // 00:00:01:15
  canvas: { width: 1920, height: 1080 },
};

test("constants expose expected frozen defaults", () => {
  assert.equal(PREVIEW_FRAME_CAPTURE_SAVE_VERSION, 1);
  assert.equal(CAPTURE_STATE_KIND, "preview-frame-capture-save-state");
  assert.equal(CAPTURE_PLAN_KIND, "preview-frame-capture-save-plan");
  assert.deepEqual(Object.values(CAPTURE_FORMATS), ["png", "jpg"]);
  assert.deepEqual([...SUPPORTED_CAPTURE_FORMATS], ["png", "jpg"]);
  assert.equal(CAPTURE_QUALITY_MIN, 1);
  assert.equal(CAPTURE_QUALITY_MAX, 100);
  assert.equal(DEFAULT_CAPTURE_FORMAT, "png");
  assert.equal(DEFAULT_CAPTURE_QUALITY, 90);
  assert.deepEqual(Object.values(CAPTURE_SCALE_MODES), ["full", "half", "quarter"]);
  assert.deepEqual({ ...CAPTURE_SCALE_FACTORS }, { full: 1, half: 0.5, quarter: 0.25 });
  assert.equal(CAPTURE_SCALE_MIN, 0.25);
  assert.equal(CAPTURE_SCALE_MAX, 2);
  assert.deepEqual([...CAPTURE_ORIENTATIONS], ["landscape", "portrait", "square"]);
  assert.deepEqual({ ...CAPTURE_ORIENTATION_LABELS }, {
    landscape: "가로",
    portrait: "세로",
    square: "정사각",
  });
  assert.deepEqual([...CAPTURE_CONFLICT_POLICIES], ["sequence", "overwrite"]);
  assert.deepEqual({ ...DEFAULT_OVERLAY_TOGGLES }, { guides: false, safeArea: false });
  assert.equal(DEFAULT_CAPTURE_FPS, 30);
  assert.deepEqual({ ...DEFAULT_CAPTURE_CANVAS }, { width: 1920, height: 1080 });
  assert.ok(Object.isFrozen(CAPTURE_FORMATS));
  assert.ok(Object.isFrozen(DEFAULT_OVERLAY_TOGGLES));
  assert.ok(Object.isFrozen(DEFAULT_CAPTURE_CANVAS));
  assert.ok(Object.isFrozen(CAPTURE_PLATFORM_ADAPTERS));
});

test("format normalization handles aliases and rejects invalid formats", () => {
  assert.equal(normalizeCaptureFormat(undefined), "png");
  assert.equal(normalizeCaptureFormat(null), "png");
  assert.equal(normalizeCaptureFormat("png"), "png");
  assert.equal(normalizeCaptureFormat("PNG"), "png");
  assert.equal(normalizeCaptureFormat(".PNG"), "png");
  assert.equal(normalizeCaptureFormat("jpg"), "jpg");
  assert.equal(normalizeCaptureFormat("JPEG"), "jpg");
  assert.equal(normalizeCaptureFormat(".jpeg"), "jpg");
  assert.throws(() => normalizeCaptureFormat("webp"), RangeError);
  assert.throws(() => normalizeCaptureFormat(123), TypeError);
});

test("format meta and format options carry extension/mime/quality rules", () => {
  const png = getCaptureFormatMeta("png");
  assert.equal(png.extension, ".png");
  assert.equal(png.mimeType, "image/png");
  assert.equal(png.lossy, false);
  assert.equal(png.qualityApplicable, false);

  const jpg = getCaptureFormatMeta("jpeg");
  assert.equal(jpg.format, "jpg");
  assert.equal(jpg.extension, ".jpg");
  assert.equal(jpg.mimeType, "image/jpeg");
  assert.equal(jpg.lossy, true);
  assert.equal(jpg.qualityApplicable, true);

  const pngOpts = resolveCaptureFormatOptions({ format: "png", quality: 80 });
  assert.equal(pngOpts.quality, null);
  assert.equal(pngOpts.qualityApplied, null);

  const jpgOpts = resolveCaptureFormatOptions({ format: "jpg" });
  assert.equal(jpgOpts.quality, 90);
  assert.equal(jpgOpts.qualityApplied, 90);
  assert.ok(Object.isFrozen(jpgOpts));
});

test("quality validation accepts JPG 1..100 integers and nullifies PNG quality", () => {
  assert.equal(validateCaptureQuality("jpg", undefined), DEFAULT_CAPTURE_QUALITY);
  assert.equal(validateCaptureQuality("jpg", null), DEFAULT_CAPTURE_QUALITY);
  assert.equal(validateCaptureQuality("jpg", 1), 1);
  assert.equal(validateCaptureQuality("jpg", 100), 100);
  assert.equal(validateCaptureQuality("jpg", 72), 72);

  assert.equal(validateCaptureQuality("png", undefined), null);
  assert.equal(validateCaptureQuality("png", 80), null);
  assert.equal(validateCaptureQuality("jpeg", 85), 85);

  assert.throws(() => validateCaptureQuality("jpg", 0), RangeError);
  assert.throws(() => validateCaptureQuality("jpg", 101), RangeError);
  assert.throws(() => validateCaptureQuality("jpg", 50.5), RangeError);
  assert.throws(() => validateCaptureQuality("jpg", "80"), TypeError);
  assert.throws(() => validateCaptureQuality("jpg", Number.NaN), TypeError);
  // Invalid numeric quality is rejected even for PNG so bad params surface early.
  assert.throws(() => validateCaptureQuality("png", 0), RangeError);
  assert.throws(() => validateCaptureQuality("png", 101), RangeError);
});

test("project name sanitizes to filename-safe text", () => {
  assert.equal(validateCaptureProjectName("내 프로젝트"), "내_프로젝트");
  assert.equal(validateCaptureProjectName("  a/b:c*?  "), "a-b-c");
  assert.equal(validateCaptureProjectName("my..clip__v2"), "my..clip_v2");
  assert.equal(validateCaptureProjectName("../../etc/passwd"), "etc-passwd");
  assert.throws(() => validateCaptureProjectName("   "), RangeError);
  assert.throws(() => validateCaptureProjectName("///"), RangeError);
  assert.throws(() => validateCaptureProjectName(42), TypeError);
});

test("fps validation accepts integer 1..240 only", () => {
  assert.equal(validateCaptureFps(24), 24);
  assert.equal(validateCaptureFps(30), 30);
  assert.equal(validateCaptureFps(60), 60);
  assert.equal(validateCaptureFps(240), 240);
  assert.throws(() => validateCaptureFps(0), RangeError);
  assert.throws(() => validateCaptureFps(241), RangeError);
  assert.throws(() => validateCaptureFps(29.97), RangeError);
  assert.throws(() => validateCaptureFps("30"), TypeError);
  assert.throws(() => validateCaptureFps(Number.NaN), TypeError);
});

test("timecode formatting and parsing round-trip across fps", () => {
  assert.equal(formatCaptureTimecode(0, 30), "00:00:00:00");
  assert.equal(formatCaptureTimecode(45, 30), "00:00:01:15");
  assert.equal(formatCaptureTimecode(45, 30, "-"), "00-00-01-15");
  assert.equal(formatCaptureTimecode(30 * 3600 + 30 * 61 + 7, 30), "01:01:01:07");
  assert.equal(formatCaptureTimecode(24 * 60 * 60, 24), "01:00:00:00");

  assert.equal(parseCaptureTimecode("00:00:01:15", 30), 45);
  assert.equal(parseCaptureTimecode("00-00-01-15", 30), 45);
  assert.equal(parseCaptureTimecode("01:01:01:07", 30), 30 * 3600 + 30 * 61 + 7);
  assert.equal(parseCaptureTimecode("01:00:00:00", 24), 24 * 60 * 60);

  assert.throws(() => parseCaptureTimecode("00:00:01:30", 30), RangeError);
  assert.throws(() => parseCaptureTimecode("00:60:00:00", 30), RangeError);
  assert.throws(() => parseCaptureTimecode("00:00:60:00", 30), RangeError);
  assert.throws(() => parseCaptureTimecode("00:00:01", 30), RangeError);
  assert.throws(() => parseCaptureTimecode("00:00-01:15", 30), RangeError);
  assert.throws(() => parseCaptureTimecode(45, 30), TypeError);
  assert.throws(() => formatCaptureTimecode(-1, 30), RangeError);
  assert.throws(() => formatCaptureTimecode(1.5, 30), RangeError);
});

test("position resolution accepts frame or timecode and rejects conflicts", () => {
  const fromFrame = resolveCapturePosition({ frame: 45, fps: 30 });
  assert.equal(fromFrame.frame, 45);
  assert.equal(fromFrame.timecode, "00:00:01:15");
  assert.equal(fromFrame.fileNameTimecode, "00-00-01-15");
  assert.ok(Object.isFrozen(fromFrame));

  const fromTimecode = resolveCapturePosition({ timecode: "00:00:01:15", fps: 30 });
  assert.equal(fromTimecode.frame, 45);

  const both = resolveCapturePosition({ frame: 45, timecode: "00:00:01:15", fps: 30 });
  assert.equal(both.frame, 45);

  const empty = resolveCapturePosition({});
  assert.equal(empty.frame, 0);
  assert.equal(empty.fps, DEFAULT_CAPTURE_FPS);
  assert.equal(empty.timecode, "00:00:00:00");

  assert.throws(
    () => resolveCapturePosition({ frame: 45, timecode: "00:00:01:16", fps: 30 }),
    RangeError,
  );
  assert.throws(() => resolveCapturePosition({ frame: -1, fps: 30 }), RangeError);
});

test("file name generation uses project + timecode and appends sequence on collision", () => {
  const first = createCaptureFileName({
    projectName: "내 프로젝트",
    fps: 30,
    frame: 45,
    format: "png",
  });
  assert.equal(first.fileName, "내_프로젝트_00-00-01-15.png");
  assert.equal(first.baseName, "내_프로젝트_00-00-01-15");
  assert.equal(first.sequence, 1);
  assert.equal(first.format, "png");
  assert.equal(first.quality, null);
  assert.equal(first.extension, ".png");
  assert.equal(first.mimeType, "image/png");
  assert.equal(first.collided, false);
  assert.equal(first.overwriteRequired, false);
  assert.ok(Object.isFrozen(first));
  assert.ok(Object.isFrozen(first.position));

  const second = createCaptureFileName({
    projectName: "내 프로젝트",
    fps: 30,
    frame: 45,
    existingFileNames: ["내_프로젝트_00-00-01-15.png"],
  });
  assert.equal(second.fileName, "내_프로젝트_00-00-01-15_2.png");
  assert.equal(second.sequence, 2);
  assert.equal(second.collided, true);
  assert.equal(second.matchedFileName, "내_프로젝트_00-00-01-15.png");

  const third = createCaptureFileName({
    projectName: "내 프로젝트",
    fps: 30,
    frame: 45,
    existingFileNames: [
      "내_프로젝트_00-00-01-15.png",
      "내_프로젝트_00-00-01-15_2.png",
    ],
  });
  assert.equal(third.fileName, "내_프로젝트_00-00-01-15_3.png");
  assert.equal(third.sequence, 3);

  // Sequence only skips the colliding chain; unrelated sequence file does not bump.
  const unrelated = createCaptureFileName({
    projectName: "내 프로젝트",
    fps: 30,
    frame: 45,
    existingFileNames: ["내_프로젝트_00-00-01-15_5.png"],
  });
  assert.equal(unrelated.fileName, "내_프로젝트_00-00-01-15.png");
  assert.equal(unrelated.sequence, 1);
});

test("file name collision comparison is case-insensitive, NFC-normalized, basename-only", () => {
  const upper = createCaptureFileName({
    projectName: "my clip",
    fps: 30,
    frame: 0,
    existingFileNames: ["MY_CLIP_00-00-00-00.PNG"],
  });
  assert.equal(upper.fileName, "my_clip_00-00-00-00_2.png");

  const nfd = "내_프로젝트_00-00-01-15.png".normalize("NFD");
  const normalized = createCaptureFileName({
    projectName: "내 프로젝트",
    fps: 30,
    frame: 45,
    existingFileNames: [nfd],
  });
  assert.equal(normalized.fileName, "내_프로젝트_00-00-01-15_2.png");

  const pathOnly = createCaptureFileName({
    projectName: "clip",
    fps: 30,
    frame: 0,
    existingFileNames: ["/tmp/captures/clip_00-00-00-00.jpg"],
    format: "jpg",
  });
  assert.equal(pathOnly.fileName, "clip_00-00-00-00_2.jpg");
});

test("file name generation supports timecode input and JPG quality", () => {
  const file = createCaptureFileName({
    projectName: "Recipe",
    fps: 30,
    timecode: "00:00:01:15",
    format: "jpeg",
    quality: 77,
  });
  assert.equal(file.fileName, "Recipe_00-00-01-15.jpg");
  assert.equal(file.format, "jpg");
  assert.equal(file.quality, 77);
  assert.equal(file.extension, ".jpg");
  assert.equal(file.mimeType, "image/jpeg");
  assert.throws(
    () => createCaptureFileName({ projectName: "x", fps: 30, frame: 0, quality: 0 }),
    RangeError,
  );
});

test("overwrite conflict policy keeps base name and requires confirmation", () => {
  const overwrite = createCaptureFileName({
    projectName: "clip",
    fps: 30,
    frame: 0,
    conflictPolicy: "overwrite",
    existingFileNames: ["/tmp/clip_00-00-00-00.png"],
  });
  assert.equal(overwrite.fileName, "clip_00-00-00-00.png");
  assert.equal(overwrite.sequence, 1);
  assert.equal(overwrite.collided, true);
  assert.equal(overwrite.overwriteRequired, true);
  assert.equal(overwrite.matchedFileName, "/tmp/clip_00-00-00-00.png");

  const overwriteNew = createCaptureFileName({
    projectName: "clip",
    fps: 30,
    frame: 0,
    conflictPolicy: "overwrite",
    existingFileNames: [],
  });
  assert.equal(overwriteNew.overwriteRequired, false);
  assert.equal(overwriteNew.collided, false);

  assert.throws(
    () =>
      createCaptureFileName({
        projectName: "clip",
        fps: 30,
        frame: 0,
        conflictPolicy: "rename",
      }),
    RangeError,
  );
});

test("overwrite confirmation helper reports existence", () => {
  const hit = resolveOverwriteConfirmation({
    fileName: "clip_00-00-00-00.png",
    existingFileNames: ["CLIP_00-00-00-00.PNG"],
  });
  assert.equal(hit.exists, true);
  assert.equal(hit.requiresConfirmation, true);
  assert.equal(hit.matchedFileName, "CLIP_00-00-00-00.PNG");
  assert.ok(Object.isFrozen(hit));

  const miss = resolveOverwriteConfirmation({
    fileName: "clip_00-00-00-00.png",
    existingFileNames: ["other.png"],
  });
  assert.equal(miss.exists, false);
  assert.equal(miss.requiresConfirmation, false);
  assert.equal(miss.matchedFileName, null);

  assert.throws(() => resolveOverwriteConfirmation({ fileName: "", existingFileNames: [] }), RangeError);
  assert.throws(() => resolveOverwriteConfirmation({ fileName: "a.png", existingFileNames: "a.png" }), TypeError);
});

test("output size computes landscape, portrait and square canvas sizes", () => {
  const landscape = resolveOutputSize({ canvas: { width: 1920, height: 1080 } });
  assert.equal(landscape.width, 1920);
  assert.equal(landscape.height, 1080);
  assert.equal(landscape.orientation, "landscape");
  assert.equal(landscape.orientationLabel, "가로");
  assert.equal(landscape.aspect.ratio, "16:9");
  assert.equal(landscape.scale.mode, "full");
  assert.equal(landscape.scale.requested, 1);
  assert.equal(landscape.scale.effective, 1);
  assert.equal(landscape.maxEdge.applied, false);
  assert.equal(landscape.pixelCount, 1920 * 1080);
  assert.ok(Object.isFrozen(landscape));

  const portrait = resolveOutputSize({ canvasWidth: 1080, canvasHeight: 1920 });
  assert.equal(portrait.width, 1080);
  assert.equal(portrait.height, 1920);
  assert.equal(portrait.orientation, "portrait");
  assert.equal(portrait.orientationLabel, "세로");
  assert.equal(portrait.aspect.ratio, "9:16");

  const square = resolveOutputSize({ width: 1080, height: 1080 });
  assert.equal(square.width, 1080);
  assert.equal(square.height, 1080);
  assert.equal(square.orientation, "square");
  assert.equal(square.orientationLabel, "정사각");
  assert.equal(square.aspect.ratio, "1:1");
  assert.equal(square.aspect.decimal, 1);
});

test("output size applies scale modes and custom scales", () => {
  const half = resolveOutputSize({ canvas: { width: 1920, height: 1080 }, scale: "half" });
  assert.equal(half.width, 960);
  assert.equal(half.height, 540);
  assert.equal(half.scale.mode, "half");
  assert.equal(half.scale.effective, 0.5);

  const quarter = resolveOutputSize({ canvas: { width: 1080, height: 1920 }, scale: "quarter" });
  assert.equal(quarter.width, 270);
  assert.equal(quarter.height, 480);
  assert.equal(quarter.scale.mode, "quarter");

  const custom = resolveOutputSize({ canvas: { width: 1920, height: 1080 }, scale: 0.75 });
  assert.equal(custom.width, 1440);
  assert.equal(custom.height, 810);
  assert.equal(custom.scale.mode, "custom");
  assert.equal(custom.scale.effective, 0.75);

  const squareHalf = resolveOutputSize({ canvas: { width: 1080, height: 1080 }, scale: "half" });
  assert.equal(squareHalf.width, 540);
  assert.equal(squareHalf.height, 540);

  assert.equal(normalizeCaptureScale(undefined).value, 1);
  assert.equal(normalizeCaptureScale("HALF").value, 0.5);
  assert.equal(normalizeCaptureScale(1.5).mode, "custom");
  assert.throws(() => normalizeCaptureScale(0.1), RangeError);
  assert.throws(() => normalizeCaptureScale(3), RangeError);
  assert.throws(() => normalizeCaptureScale("bogus"), RangeError);
  assert.throws(() => normalizeCaptureScale(true), TypeError);
});

test("output size caps the long edge while preserving aspect ratio", () => {
  const landscape = resolveOutputSize({
    canvas: { width: 3840, height: 2160 },
    maxEdge: 1280,
  });
  assert.equal(landscape.width, 1280);
  assert.equal(landscape.height, 720);
  assert.equal(landscape.maxEdge.limit, 1280);
  assert.equal(landscape.maxEdge.applied, true);
  assert.equal(landscape.scale.effective, 0.333333);

  const portrait = resolveOutputSize({
    canvas: { width: 1080, height: 1920 },
    maxEdge: 1080,
  });
  assert.equal(portrait.width, 608);
  assert.equal(portrait.height, 1080);
  assert.equal(portrait.maxEdge.applied, true);

  const square = resolveOutputSize({
    canvas: { width: 1080, height: 1080 },
    maxEdge: 512,
  });
  assert.equal(square.width, 512);
  assert.equal(square.height, 512);
  assert.equal(square.maxEdge.applied, true);

  const notCapped = resolveOutputSize({
    canvas: { width: 1920, height: 1080 },
    maxEdge: 4000,
  });
  assert.equal(notCapped.width, 1920);
  assert.equal(notCapped.height, 1080);
  assert.equal(notCapped.maxEdge.applied, false);

  const scaleThenCap = resolveOutputSize({
    canvas: { width: 1920, height: 1080 },
    scale: "half",
    maxEdge: 600,
  });
  assert.equal(scaleThenCap.width, 600);
  assert.equal(scaleThenCap.height, 338);
  assert.equal(scaleThenCap.maxEdge.applied, true);
});

test("output size validates canvas, orientation and limits", () => {
  const labeled = resolveOutputSize({
    canvas: { width: 1080, height: 1920 },
    orientation: "portrait",
  });
  assert.equal(labeled.orientation, "portrait");

  assert.throws(
    () => resolveOutputSize({ canvas: { width: 1080, height: 1920 }, orientation: "landscape" }),
    RangeError,
  );
  assert.throws(
    () => resolveOutputSize({ canvas: { width: 1080, height: 1920 }, orientation: "diagonal" }),
    RangeError,
  );
  assert.throws(() => resolveOutputSize({ canvas: { width: 0, height: 1080 } }), RangeError);
  assert.throws(() => resolveOutputSize({ canvas: { width: 1920, height: -1 } }), RangeError);
  assert.throws(() => resolveOutputSize({ canvas: { width: 1920.5, height: 1080 } }), RangeError);
  assert.throws(() => resolveOutputSize({ canvas: { width: "1920", height: 1080 } }), TypeError);
  assert.throws(() => resolveOutputSize({ canvas: { width: 1920 } }), TypeError);
  assert.throws(
    () => resolveOutputSize({ canvas: { width: 1920, height: 1080 }, maxEdge: 0 }),
    RangeError,
  );
  assert.throws(
    () => resolveOutputSize({ canvas: { width: 1920, height: 1080 }, maxEdge: 10.5 }),
    RangeError,
  );
});

test("overlay decision resolves guide and safe-area toggles", () => {
  const clean = resolveOverlayDecision();
  assert.equal(clean.includeGuides, false);
  assert.equal(clean.includeSafeArea, false);
  assert.equal(clean.enabled, false);
  assert.deepEqual([...clean.layers], []);
  assert.equal(clean.captureMode, "clean-frame");
  assert.equal(clean.summary, "오버레이 없음");
  assert.ok(Object.isFrozen(clean));
  assert.ok(Object.isFrozen(clean.layers));

  const guides = resolveOverlayDecision({ includeGuides: true });
  assert.equal(guides.enabled, true);
  assert.deepEqual([...guides.layers], ["guides"]);
  assert.equal(guides.captureMode, "composited-with-overlay");
  assert.equal(guides.includeSafeArea, false);

  const safeArea = resolveOverlayDecision({ safeArea: true });
  assert.deepEqual([...safeArea.layers], ["safeArea"]);
  assert.equal(safeArea.includeGuides, false);

  const both = resolveOverlayDecision({ guides: true, safeArea: true });
  assert.deepEqual([...both.layers], ["guides", "safeArea"]);
  assert.equal(both.enabled, true);
  assert.match(both.summary, /가이드 켜짐/);
  assert.match(both.summary, /안전영역 켜짐/);

  assert.throws(() => resolveOverlayDecision({ includeGuides: "yes" }), TypeError);
  assert.throws(() => resolveOverlayDecision({ includeSafeArea: 1 }), TypeError);
});

test("state creation applies defaults and freezes output", () => {
  const state = createCaptureSaveState();
  assert.equal(state.kind, CAPTURE_STATE_KIND);
  assert.equal(state.version, 1);
  assert.equal(state.projectName, "무제 프로젝트");
  assert.equal(state.fps, 30);
  assert.equal(state.frame, 0);
  assert.equal(state.format, "png");
  assert.equal(state.quality, null);
  assert.deepEqual({ ...state.canvas }, { width: 1920, height: 1080 });
  assert.equal(state.scale, 1);
  assert.equal(state.maxEdge, null);
  assert.equal(state.includeGuides, false);
  assert.equal(state.includeSafeArea, false);
  assert.equal(state.outputDir, "~/Movies/MontaCut/Captures");
  assert.deepEqual([...state.existingFileNames], []);
  assert.equal(state.onConflict, "sequence");
  assert.ok(Object.isFrozen(state));
  assert.ok(Object.isFrozen(state.canvas));
  assert.ok(Object.isFrozen(state.existingFileNames));
});

test("state creation normalizes timecode, format, scale, overlays and conflicts", () => {
  const state = createCaptureSaveState({
    projectName: "  세로 영상  ",
    fps: 24,
    timecode: "00:00:02:05",
    format: "jpeg",
    quality: 82,
    canvas: { width: 1080, height: 1920 },
    scale: "half",
    maxEdge: 1000,
    overlays: { guides: true, safeArea: true },
    outputDir: "/tmp/captures",
    existingFileNames: ["a.png", "b.jpg"],
    onConflict: "overwrite",
  });
  assert.equal(state.projectName, "세로 영상");
  assert.equal(state.frame, 2 * 24 + 5);
  assert.equal(state.format, "jpg");
  assert.equal(state.quality, 82);
  assert.deepEqual({ ...state.canvas }, { width: 1080, height: 1920 });
  assert.equal(state.scale, 0.5);
  assert.equal(state.maxEdge, 1000);
  assert.equal(state.includeGuides, true);
  assert.equal(state.includeSafeArea, true);
  assert.equal(state.outputDir, "/tmp/captures");
  assert.deepEqual([...state.existingFileNames], ["a.png", "b.jpg"]);
  assert.equal(state.onConflict, "overwrite");

  const flatOverrides = createCaptureSaveState({
    overlays: { guides: false, safeArea: true },
    includeGuides: true,
  });
  assert.equal(flatOverrides.includeGuides, true);
  assert.equal(flatOverrides.includeSafeArea, true);
});

test("state creation rejects unknown keys and invalid values", () => {
  assert.throws(() => createCaptureSaveState({ bogus: 1 }), RangeError);
  assert.throws(() => createCaptureSaveState({ kind: "other" }), RangeError);
  assert.throws(() => createCaptureSaveState({ version: 2 }), RangeError);
  assert.throws(() => createCaptureSaveState({ projectName: "" }), RangeError);
  assert.throws(() => createCaptureSaveState({ projectName: 5 }), TypeError);
  assert.throws(() => createCaptureSaveState({ canvas: { width: 0, height: 10 } }), RangeError);
  assert.throws(() => createCaptureSaveState({ overlays: { guides: "on" } }), TypeError);
  assert.throws(() => createCaptureSaveState({ overlays: { safe: true } }), RangeError);
  assert.throws(() => createCaptureSaveState({ outputDir: "  " }), RangeError);
  assert.throws(() => createCaptureSaveState({ existingFileNames: "a.png" }), TypeError);
  assert.throws(() => createCaptureSaveState({ onConflict: "ask" }), RangeError);
  assert.throws(
    () => createCaptureSaveState({ frame: 10, timecode: "00:00:00:00", fps: 30 }),
    RangeError,
  );
});

test("plan assembles filename, path, size, overlay, encoder and platform", () => {
  const plan = createCaptureSavePlan(BASE_INPUT);
  assert.equal(plan.kind, CAPTURE_PLAN_KIND);
  assert.equal(plan.version, 1);
  assert.equal(plan.fileName, "내_프로젝트_00-00-01-15.png");
  assert.equal(plan.outputDir, "~/Movies/MontaCut/Captures");
  assert.equal(plan.outputPath, "~/Movies/MontaCut/Captures/내_프로젝트_00-00-01-15.png");
  assert.equal(plan.format, "png");
  assert.equal(plan.quality, null);
  assert.equal(plan.extension, ".png");
  assert.equal(plan.mimeType, "image/png");
  assert.equal(plan.label, "PNG");
  assert.equal(plan.lossy, false);
  assert.equal(plan.position.frame, 45);
  assert.equal(plan.position.timecode, "00:00:01:15");
  assert.equal(plan.position.fileNameTimecode, "00-00-01-15");
  assert.equal(plan.size.width, 1920);
  assert.equal(plan.size.height, 1080);
  assert.equal(plan.size.orientation, "landscape");
  assert.equal(plan.overlay.captureMode, "clean-frame");
  assert.equal(plan.overwrite.policy, "sequence");
  assert.equal(plan.overwrite.collision, false);
  assert.equal(plan.overwrite.requiresConfirmation, false);
  assert.equal(plan.encoder.id, "imageio-png");
  assert.equal(plan.platform.id, "mac");
  assert.equal(plan.platform.shortcut, "Cmd+Shift+C");
  assert.equal(plan.state.kind, CAPTURE_STATE_KIND);
  assert.ok(Object.isFrozen(plan));
  assert.ok(Object.isFrozen(plan.state));
});

test("plan supports JPG quality, portrait canvas, overlays and half scale", () => {
  const plan = createCaptureSavePlan({
    projectName: "릴스",
    fps: 30,
    frame: 90,
    format: "jpg",
    quality: 86,
    canvas: { width: 1080, height: 1920 },
    scale: "half",
    includeGuides: true,
    includeSafeArea: true,
  });
  assert.equal(plan.fileName, "릴스_00-00-03-00.jpg");
  assert.equal(plan.format, "jpg");
  assert.equal(plan.quality, 86);
  assert.equal(plan.encoder.id, "imageio-jpeg");
  assert.equal(plan.encoder.quality, 86);
  assert.equal(plan.size.width, 540);
  assert.equal(plan.size.height, 960);
  assert.equal(plan.size.orientation, "portrait");
  assert.equal(plan.size.orientationLabel, "세로");
  assert.equal(plan.overlay.enabled, true);
  assert.deepEqual([...plan.overlay.layers], ["guides", "safeArea"]);
  assert.equal(plan.overlay.captureMode, "composited-with-overlay");

  const defaultJpg = createCaptureSavePlan({ ...BASE_INPUT, format: "jpg" });
  assert.equal(defaultJpg.quality, DEFAULT_CAPTURE_QUALITY);
  assert.equal(defaultJpg.extension, ".jpg");

  const square = createCaptureSavePlan({
    ...BASE_INPUT,
    canvas: { width: 1080, height: 1080 },
  });
  assert.equal(square.size.orientation, "square");
  assert.equal(square.size.orientationLabel, "정사각");
});

test("plan sequence collision and overwrite confirmation", () => {
  const sequencePlan = createCaptureSavePlan({
    ...BASE_INPUT,
    existingFileNames: ["내_프로젝트_00-00-01-15.png"],
  });
  assert.equal(sequencePlan.fileName, "내_프로젝트_00-00-01-15_2.png");
  assert.equal(sequencePlan.overwrite.policy, "sequence");
  assert.equal(sequencePlan.overwrite.collision, true);
  assert.equal(sequencePlan.overwrite.matchedFileName, "내_프로젝트_00-00-01-15.png");
  assert.equal(sequencePlan.overwrite.requiresConfirmation, false);

  const overwritePlan = createCaptureSavePlan({
    ...BASE_INPUT,
    onConflict: "overwrite",
    existingFileNames: ["/tmp/내_프로젝트_00-00-01-15.png"],
  });
  assert.equal(overwritePlan.fileName, "내_프로젝트_00-00-01-15.png");
  assert.equal(overwritePlan.overwrite.policy, "overwrite");
  assert.equal(overwritePlan.overwrite.collision, true);
  assert.equal(overwritePlan.overwrite.requiresConfirmation, true);
  assert.equal(overwritePlan.overwrite.matchedFileName, "/tmp/내_프로젝트_00-00-01-15.png");
  assert.equal(overwritePlan.overwrite.fileName, "내_프로젝트_00-00-01-15.png");

  const overwriteNew = createCaptureSavePlan({
    ...BASE_INPUT,
    onConflict: "overwrite",
  });
  assert.equal(overwriteNew.overwrite.requiresConfirmation, false);
});

test("getCaptureSavePlan validates state and platform option", () => {
  const state = createCaptureSaveState(BASE_INPUT);
  const plan = getCaptureSavePlan(state);
  assert.equal(plan.fileName, "내_프로젝트_00-00-01-15.png");
  assert.throws(() => getCaptureSavePlan(state, { platform: "windows" }), RangeError);
  assert.throws(() => getCaptureSavePlan(state, "mac"), TypeError);
  assert.throws(() => getCaptureSavePlan({ ...state, bogus: true }), RangeError);
});

test("view exposes camera icon button and icon-centric toggle state", () => {
  const state = createCaptureSaveState({
    ...BASE_INPUT,
    format: "jpg",
    quality: 80,
    includeSafeArea: true,
    existingFileNames: ["내_프로젝트_00-00-01-15.jpg"],
    onConflict: "overwrite",
  });
  const view = getCaptureSaveView(state);
  assert.equal(view.icon, "camera");
  assert.equal(view.iconButton.icon, "camera");
  assert.equal(view.iconButton.label, "현재 프레임 저장");
  assert.equal(view.fileName, "내_프로젝트_00-00-01-15.jpg");
  assert.equal(view.timecodeLabel, "00:00:01:15");
  assert.equal(view.formatLabel, "JPG");
  assert.equal(view.qualityLabel, "JPG 80");
  assert.equal(view.sizeLabel, "1920×1080");
  assert.equal(view.orientationLabel, "가로");
  assert.deepEqual([...view.formatOptions], ["png", "jpg"]);
  assert.equal(view.toggles.guides.icon, "guides");
  assert.equal(view.toggles.guides.enabled, false);
  assert.equal(view.toggles.safeArea.icon, "safe-area");
  assert.equal(view.toggles.safeArea.enabled, true);
  assert.equal(view.overwrite.requiresConfirmation, true);
  assert.equal(view.saveButton.icon, "save");
  assert.equal(view.saveButton.requiresOverwriteConfirm, true);
  assert.ok(Object.isFrozen(view));
  assert.ok(Object.isFrozen(view.toggles));

  const pngView = getCaptureSaveView(createCaptureSaveState(BASE_INPUT));
  assert.equal(pngView.qualityLabel, "PNG");
  assert.equal(pngView.saveButton.requiresOverwriteConfirm, false);
});

test("commands update state immutably across all supported command types", () => {
  const base = createCaptureSaveState(BASE_INPUT);
  let state = executeCaptureSaveCommand(base, {
    type: "setProjectName",
    projectName: "새 프로젝트",
  });
  assert.equal(state.projectName, "새 프로젝트");
  assert.equal(base.projectName, "내 프로젝트");

  state = executeCaptureSaveCommand(state, { type: "setFormat", format: "jpg" });
  assert.equal(state.format, "jpg");
  assert.equal(state.quality, 90);

  state = executeCaptureSaveCommand(state, { type: "setQuality", quality: 73 });
  assert.equal(state.quality, 73);

  state = executeCaptureSaveCommand(state, { type: "setFormat", format: "png" });
  assert.equal(state.format, "png");
  assert.equal(state.quality, null);

  state = executeCaptureSaveCommand(state, { type: "setFormat", format: "jpg", quality: 55 });
  assert.equal(state.format, "jpg");
  assert.equal(state.quality, 55);

  state = executeCaptureSaveCommand(state, { type: "setFrame", frame: 60 });
  assert.equal(state.frame, 60);
  assert.equal(createCaptureSavePlan(state).position.timecode, "00:00:02:00");

  state = executeCaptureSaveCommand(state, { type: "setTimecode", timecode: "00:00:04:00" });
  assert.equal(state.frame, 120);

  state = executeCaptureSaveCommand(state, { type: "setFps", fps: 60 });
  assert.equal(state.fps, 60);
  assert.equal(createCaptureSavePlan(state).position.timecode, "00:00:02:00");

  state = executeCaptureSaveCommand(state, {
    type: "setCanvasSize",
    width: 1080,
    height: 1920,
  });
  assert.deepEqual({ ...state.canvas }, { width: 1080, height: 1920 });

  state = executeCaptureSaveCommand(state, {
    type: "setCanvasSize",
    canvas: { width: 1080, height: 1080 },
  });
  assert.deepEqual({ ...state.canvas }, { width: 1080, height: 1080 });

  state = executeCaptureSaveCommand(state, { type: "setScale", scale: "quarter" });
  assert.equal(state.scale, 0.25);

  state = executeCaptureSaveCommand(state, { type: "setMaxEdge", maxEdge: 720 });
  assert.equal(state.maxEdge, 720);
  state = executeCaptureSaveCommand(state, { type: "setMaxEdge", maxEdge: null });
  assert.equal(state.maxEdge, null);

  state = executeCaptureSaveCommand(state, { type: "setIncludeGuides", enabled: true });
  assert.equal(state.includeGuides, true);
  state = executeCaptureSaveCommand(state, { type: "setIncludeSafeArea", enabled: true });
  assert.equal(state.includeSafeArea, true);

  state = executeCaptureSaveCommand(state, {
    type: "setOutputDir",
    outputDir: "~/Pictures/Captures",
  });
  assert.equal(state.outputDir, "~/Pictures/Captures");

  state = executeCaptureSaveCommand(state, {
    type: "setExistingFileNames",
    existingFileNames: ["새_프로젝트_00-00-02-00.jpg"],
  });
  assert.deepEqual([...state.existingFileNames], ["새_프로젝트_00-00-02-00.jpg"]);

  state = executeCaptureSaveCommand(state, { type: "setOnConflict", onConflict: "overwrite" });
  assert.equal(state.onConflict, "overwrite");

  const plan = getCaptureSavePlan(state);
  assert.equal(plan.fileName, "새_프로젝트_00-00-02-00.jpg");
  assert.equal(plan.overwrite.requiresConfirmation, true);
  assert.equal(plan.size.width, 270);
  assert.equal(plan.size.height, 270);
});

test("commands reject unknown types, unknown keys and invalid payloads", () => {
  const state = createCaptureSaveState(BASE_INPUT);
  assert.throws(() => executeCaptureSaveCommand(state, { type: "nope" }), RangeError);
  assert.throws(() => executeCaptureSaveCommand(state, { type: "setFrame", frame: 1, x: 1 }), RangeError);
  assert.throws(() => executeCaptureSaveCommand(state, { type: "setFrame" }), TypeError);
  assert.throws(() => executeCaptureSaveCommand(state, { type: "setIncludeGuides", enabled: "yes" }), TypeError);
  assert.throws(() => executeCaptureSaveCommand(state, { type: 5 }), TypeError);
  assert.throws(() => executeCaptureSaveCommand(state, null), TypeError);
  assert.throws(() => executeCaptureSaveCommand(state, { type: "setOnConflict", onConflict: "skip" }), RangeError);
});

test("recipe applies steps identically to command chain (object and JSON string)", () => {
  const recipe = {
    version: 1,
    steps: [
      { type: "setProjectName", projectName: "레시피 클립" },
      { type: "setFormat", format: "jpg", quality: 88 },
      { type: "setTimecode", timecode: "00:00:01:15" },
      { type: "setCanvasSize", canvas: { width: 1080, height: 1920 } },
      { type: "setScale", scale: "half" },
      { type: "setMaxEdge", maxEdge: 900 },
      { type: "setIncludeGuides", enabled: true },
      { type: "setExistingFileNames", existingFileNames: ["레시피_클립_00-00-01-15.jpg"] },
    ],
  };
  const fromRecipe = runCaptureSaveRecipe(BASE_INPUT, recipe);
  let state = createCaptureSaveState(BASE_INPUT);
  for (const step of recipe.steps) state = executeCaptureSaveCommand(state, step);
  const fromChain = getCaptureSavePlan(state);
  assert.deepEqual(fromRecipe, fromChain);
  assert.equal(fromRecipe.fileName, "레시피_클립_00-00-01-15_2.jpg");
  assert.equal(fromRecipe.quality, 88);
  assert.equal(fromRecipe.size.orientation, "portrait");
  assert.equal(fromRecipe.size.height, 900);
  assert.equal(fromRecipe.overlay.includeGuides, true);

  const fromJson = runCaptureSaveRecipe(BASE_INPUT, JSON.stringify(recipe));
  assert.deepEqual(fromJson, fromRecipe);

  const emptyRecipe = runCaptureSaveRecipe(BASE_INPUT, { version: 1, steps: [] });
  assert.deepEqual(emptyRecipe, createCaptureSavePlan(BASE_INPUT));
});

test("recipe rejects invalid JSON, version, steps and unknown step keys", () => {
  assert.throws(() => runCaptureSaveRecipe(BASE_INPUT, "{bad json"), RangeError);
  assert.throws(() => runCaptureSaveRecipe(BASE_INPUT, { version: 2, steps: [] }), RangeError);
  assert.throws(() => runCaptureSaveRecipe(BASE_INPUT, { version: 1 }), TypeError);
  assert.throws(() => runCaptureSaveRecipe(BASE_INPUT, { version: 1, steps: {} }), TypeError);
  assert.throws(() => runCaptureSaveRecipe(BASE_INPUT, { version: 1, steps: [null] }), TypeError);
  assert.throws(
    () => runCaptureSaveRecipe(BASE_INPUT, { version: 1, steps: [{ type: "unknown" }] }),
    /recipe\.steps\[0\]/,
  );
  assert.throws(
    () => runCaptureSaveRecipe(BASE_INPUT, { version: 1, steps: [], extra: true }),
    RangeError,
  );
  assert.throws(() => runCaptureSaveRecipe(BASE_INPUT, 123), TypeError);
});

test("state serialization round-trips exactly and rejects corrupt payloads", () => {
  const state = createCaptureSaveState({
    projectName: "직렬화 테스트",
    fps: 24,
    frame: 77,
    format: "jpg",
    quality: 64,
    canvas: { width: 1080, height: 1350 },
    scale: "half",
    maxEdge: 800,
    includeGuides: true,
    includeSafeArea: true,
    outputDir: "~/Movies/Captures",
    existingFileNames: ["a.png", "b.jpg"],
    onConflict: "overwrite",
  });
  const json = serializeCaptureSaveState(state);
  const parsed = JSON.parse(json);
  assert.equal(parsed.kind, CAPTURE_STATE_KIND);
  assert.equal(parsed.version, 1);
  assert.equal(parsed.projectName, "직렬화 테스트");

  const restored = deserializeCaptureSaveState(json);
  assert.deepEqual(restored, state);
  assert.ok(Object.isFrozen(restored));

  const restoredFromObject = deserializeCaptureSaveState(parsed);
  assert.deepEqual(restoredFromObject, state);

  assert.throws(() => deserializeCaptureSaveState("{bad"), RangeError);
  assert.throws(() => deserializeCaptureSaveState(JSON.stringify({ ...parsed, kind: "x" })), RangeError);
  assert.throws(() => deserializeCaptureSaveState(JSON.stringify({ ...parsed, version: 9 })), RangeError);
  assert.throws(() => deserializeCaptureSaveState(JSON.stringify({ ...parsed, nope: 1 })), RangeError);
  assert.throws(() => deserializeCaptureSaveState("[]"), TypeError);
  assert.throws(() => deserializeCaptureSaveState(42), TypeError);
});

test("platform adapter isolates mac-only defaults and rejects unsupported platforms", () => {
  const mac = getCapturePlatformAdapter();
  assert.equal(mac.id, "mac");
  assert.equal(mac.label, "macOS");
  assert.equal(mac.macOnly, true);
  assert.equal(mac.pathSeparator, "/");
  assert.equal(mac.defaultOutputDir, "~/Movies/MontaCut/Captures");
  assert.equal(mac.encoder.png, "imageio-png");
  assert.equal(mac.encoder.jpg, "imageio-jpeg");
  assert.equal(mac.shortcuts.captureFrame, "Cmd+Shift+C");
  assert.ok(Object.isFrozen(mac));

  assert.throws(() => getCapturePlatformAdapter("windows"), RangeError);
  assert.throws(() => getCapturePlatformAdapter("linux"), RangeError);
  assert.throws(() => getCapturePlatformAdapter(5), TypeError);

  const features = listMacOnlyCaptureFeatures();
  assert.equal(features, MAC_ONLY_CAPTURE_FEATURES);
  assert.equal(features.length, 4);
  assert.ok(features.some((line) => line.includes("defaultOutputDir")));
  assert.ok(features.some((line) => line.includes("captureFrame")));
  assert.ok(features.some((line) => line.includes("imageio-png")));
  assert.ok(Object.isFrozen(features));

  assert.equal(joinCapturePath("~/Movies/Captures", "a.png"), "~/Movies/Captures/a.png");
  assert.equal(joinCapturePath("~/Movies/Captures/", "a.png"), "~/Movies/Captures/a.png");
  assert.equal(joinCapturePath("/", "a.png"), "/a.png");
  assert.equal(joinCapturePath("C:\\Captures", "a.png"), "C:\\Captures/a.png");
  assert.throws(() => joinCapturePath("", "a.png"), RangeError);
  assert.throws(() => joinCapturePath("~/x", "sub/a.png"), RangeError);
  assert.throws(() => joinCapturePath("~/x", "a.png", "windows"), RangeError);
});
