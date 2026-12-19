import test from "node:test";
import assert from "node:assert/strict";

import {
  STILL_FRAME_EXPORT_VERSION,
  EXPORT_FORMATS,
  RESOLUTION_MODES,
  COLOR_SPACES,
  QUALITY_MIN,
  QUALITY_MAX,
  DEFAULT_JPEG_QUALITY,
  DEFAULT_BACKGROUND_COLOR,
  DEFAULT_STILL_DURATION_SECONDS,
  validateProjectName,
  validateFps,
  validateFormat,
  getFormatMeta,
  validateQuality,
  parseTimecode,
  formatTimecode,
  resolveFramePosition,
  validateResolutionMode,
  resolveResolution,
  validateColorSpace,
  normalizeHexColor,
  getColorAndAlphaGuidance,
  createStillFileName,
  createMediaPoolImportPlan,
  getPlatformAdapter,
  listMacOnlyFeatures,
  joinOutputPath,
  createStillFrameExportState,
  createStillFrameExportPlan,
  getStillFrameExportView,
  executeStillFrameExportCommand,
  runStillFrameExportRecipe,
} from '../src/modules/still-frame-export.mjs';

const BASE_INPUT = {
  projectName: "내 프로젝트",
  fps: 30,
  frame: 45, // 00:00:01:15
  sourceWidth: 3840,
  sourceHeight: 2160,
  timelineWidth: 1920,
  timelineHeight: 1080,
};

test("constants expose expected defaults", () => {
  assert.equal(STILL_FRAME_EXPORT_VERSION, 1);
  assert.deepEqual(Object.values(EXPORT_FORMATS), ["png", "jpeg"]);
  assert.equal(QUALITY_MIN, 1);
  assert.equal(QUALITY_MAX, 100);
  assert.equal(DEFAULT_JPEG_QUALITY, 90);
  assert.equal(DEFAULT_BACKGROUND_COLOR, "#000000");
  assert.equal(DEFAULT_STILL_DURATION_SECONDS, 5);
  assert.deepEqual(Object.values(RESOLUTION_MODES), ["original", "timeline", "half"]);
  assert.deepEqual(Object.values(COLOR_SPACES), ["srgb", "display-p3", "source"]);
});

test("project name validation trims, sanitizes and rejects empty input", () => {
  const ok = validateProjectName("  내 프로젝트  ");
  assert.equal(ok.projectName, "내 프로젝트");
  assert.equal(ok.safeProjectName, "내_프로젝트");
  assert.equal(validateProjectName("A/B:C*D?E").safeProjectName, "A-B-C-D-E");
  assert.equal(validateProjectName("../../etc/passwd").safeProjectName, "etc-passwd");

  assert.throws(() => validateProjectName(""), RangeError);
  assert.throws(() => validateProjectName("   "), RangeError);
  assert.throws(() => validateProjectName("..."), RangeError);
  assert.throws(() => validateProjectName("///"), RangeError);
  assert.throws(() => validateProjectName(123), TypeError);
  assert.throws(() => validateProjectName(null), TypeError);
});

test("fps validation accepts integers 1..240 and rejects invalid values", () => {
  assert.equal(validateFps(24), 24);
  assert.equal(validateFps(240), 240);
  assert.throws(() => validateFps(0), RangeError);
  assert.throws(() => validateFps(-30), RangeError);
  assert.throws(() => validateFps(29.97), RangeError);
  assert.throws(() => validateFps(241), RangeError);
  assert.throws(() => validateFps("30"), TypeError);
  assert.throws(() => validateFps(NaN), TypeError);
});

test("format validation normalizes aliases and rejects unknown formats", () => {
  assert.equal(validateFormat("png"), "png");
  assert.equal(validateFormat(" PNG "), "png");
  assert.equal(validateFormat("jpeg"), "jpeg");
  assert.equal(validateFormat("JPG"), "jpeg");
  assert.equal(getFormatMeta("jpg").extension, ".jpg");
  assert.equal(getFormatMeta("png").mimeType, "image/png");

  assert.throws(() => validateFormat("webp"), RangeError);
  assert.throws(() => validateFormat(""), RangeError);
  assert.throws(() => validateFormat(12), TypeError);
});

test("quality validation enforces integer 1..100", () => {
  assert.equal(validateQuality(1), 1);
  assert.equal(validateQuality(100), 100);
  assert.throws(() => validateQuality(0), RangeError);
  assert.throws(() => validateQuality(101), RangeError);
  assert.throws(() => validateQuality(90.5), RangeError);
  assert.throws(() => validateQuality("90"), TypeError);
});

test("timecode parsing and formatting round-trip", () => {
  assert.equal(parseTimecode("00:00:01:15", 30), 45);
  assert.equal(formatTimecode(45, 30), "00:00:01:15");
  assert.equal(formatTimecode(45, 30, { separator: "-" }), "00-00-01-15");
  assert.equal(formatTimecode(30 * 3600 * 2 + 30 * 5 + 7, 30), "02:00:05:07");
  assert.equal(parseTimecode("02:00:05:07", 30), 30 * 3600 * 2 + 30 * 5 + 7);

  assert.throws(() => parseTimecode("-00:00:01:00", 30), RangeError);
  assert.throws(() => parseTimecode("00:00:60:00", 30), RangeError);
  assert.throws(() => parseTimecode("00:00:01:30", 30), RangeError);
  assert.throws(() => parseTimecode("bad", 30), RangeError);
  assert.throws(() => parseTimecode(123, 30), TypeError);
  assert.throws(() => formatTimecode(-1, 30), RangeError);
  assert.throws(() => formatTimecode(1, 30, { separator: "_" }), RangeError);
});

test("position resolution accepts frame or timecode and rejects mismatch", () => {
  const fromFrame = resolveFramePosition({ frame: 45, fps: 30 });
  assert.equal(fromFrame.timecode, "00:00:01:15");
  assert.equal(fromFrame.fileTimecode, "00-00-01-15");

  const fromTimecode = resolveFramePosition({ timecode: "00:00:01:15", fps: 30 });
  assert.equal(fromTimecode.frame, 45);

  assert.throws(() => resolveFramePosition({ fps: 30 }), TypeError);
  assert.throws(
    () => resolveFramePosition({ frame: 45, timecode: "00:00:01:16", fps: 30 }),
    RangeError,
  );
  assert.throws(() => resolveFramePosition({ frame: -1, fps: 30 }), RangeError);
});

test("filename uses project_timecode pattern with PNG extension", () => {
  const result = createStillFileName({
    projectName: "내 프로젝트",
    frame: 45,
    fps: 30,
    format: "png",
  });
  assert.equal(result.fileName, "내_프로젝트_00-00-01-15.png");
  assert.equal(result.baseName, "내_프로젝트_00-00-01-15");
  assert.equal(result.sequence, 1);
  assert.equal(result.format, "png");
});

test("filename accepts timecode input and jpg alias", () => {
  const result = createStillFileName({
    projectName: "Travel",
    timecode: "00:00:02:10",
    fps: 30,
    format: "jpg",
  });
  assert.equal(result.fileName, "Travel_00-00-02-10.jpg");
  assert.equal(result.format, "jpeg");
  assert.equal(result.frame, 70);
});

test("duplicate filenames get incrementing sequence numbers", () => {
  const existing = ["내_프로젝트_00-00-01-15.png", "내_프로젝트_00-00-01-15_2.png"];
  const result = createStillFileName({
    projectName: "내 프로젝트",
    frame: 45,
    fps: 30,
    format: "png",
    existingFileNames: existing,
  });
  assert.equal(result.fileName, "내_프로젝트_00-00-01-15_3.png");
  assert.equal(result.sequence, 3);
  assert.deepEqual(existing, [
    "내_프로젝트_00-00-01-15.png",
    "내_프로젝트_00-00-01-15_2.png",
  ]);
});

test("duplicate detection is case-insensitive, NFC-normalized and ignores paths", () => {
  const result = createStillFileName({
    projectName: "Clip",
    frame: 0,
    fps: 30,
    format: "png",
    existingFileNames: ["/tmp/export/CLIP_00-00-00-00.PNG"],
  });
  assert.equal(result.fileName, "Clip_00-00-00-00_2.png");

  const decomposed = "Clip_00-00-00-00.png".normalize("NFD");
  const normalized = createStillFileName({
    projectName: "Clip",
    frame: 0,
    fps: 30,
    format: "png",
    existingFileNames: [decomposed],
  });
  assert.equal(normalized.fileName, "Clip_00-00-00-00_2.png");
});

test("different extensions do not collide", () => {
  const result = createStillFileName({
    projectName: "Clip",
    frame: 0,
    fps: 30,
    format: "jpeg",
    existingFileNames: ["Clip_00-00-00-00.png"],
  });
  assert.equal(result.fileName, "Clip_00-00-00-00.jpg");
  assert.equal(result.sequence, 1);
});

test("resolution modes compute original, timeline and half dimensions", () => {
  assert.deepEqual(resolveResolution({ ...BASE_INPUT, mode: "original" }), {
    mode: "original",
    width: 3840,
    height: 2160,
    label: "원본",
  });
  assert.deepEqual(resolveResolution({ ...BASE_INPUT, mode: "timeline" }), {
    mode: "timeline",
    width: 1920,
    height: 1080,
    label: "타임라인",
  });
  assert.deepEqual(resolveResolution({ ...BASE_INPUT, mode: "half" }), {
    mode: "half",
    width: 1920,
    height: 1080,
    label: "절반",
  });
  assert.equal(resolveResolution({ sourceWidth: 101, sourceHeight: 51, mode: "half" }).width, 50);
  assert.equal(resolveResolution({ sourceWidth: 101, sourceHeight: 51, mode: "half" }).height, 25);
});

test("resolution validation rejects unknown modes and missing/invalid dimensions", () => {
  assert.throws(() => validateResolutionMode("quarter"), RangeError);
  assert.throws(() => resolveResolution({ mode: "original" }), TypeError);
  assert.throws(() => resolveResolution({ mode: "timeline", timelineWidth: 1920 }), TypeError);
  assert.throws(
    () => resolveResolution({ mode: "original", sourceWidth: 0, sourceHeight: 10 }),
    RangeError,
  );
  assert.throws(
    () => resolveResolution({ mode: "original", sourceWidth: 10.5, sourceHeight: 10 }),
    RangeError,
  );
});

test("color/alpha guidance preserves transparency for PNG and flattens for JPEG", () => {
  const png = getColorAndAlphaGuidance({
    format: "png",
    transparentBackground: true,
    colorSpace: "srgb",
  });
  assert.equal(png.canPreserveTransparency, true);
  assert.equal(png.alphaMode, "preserve");
  assert.equal(png.backgroundColor, null);
  assert.equal(png.colorSpaceLabel, "sRGB");
  assert.ok(png.notes.some((n) => n.includes("PNG")));

  const pngFlatten = getColorAndAlphaGuidance({
    format: "png",
    transparentBackground: false,
    backgroundColor: "#fff",
  });
  assert.equal(pngFlatten.canPreserveTransparency, false);
  assert.equal(pngFlatten.alphaMode, "flatten");
  assert.equal(pngFlatten.backgroundColor, "#ffffff");

  const jpeg = getColorAndAlphaGuidance({
    format: "jpeg",
    transparentBackground: true,
    backgroundColor: "#112233",
  });
  assert.equal(jpeg.supportsTransparency, false);
  assert.equal(jpeg.canPreserveTransparency, false);
  assert.equal(jpeg.alphaMode, "flatten");
  assert.equal(jpeg.backgroundColor, "#112233");
  assert.ok(jpeg.notes.some((n) => n.includes("JPEG")));
});

test("color space validation and guidance notes cover P3 and source", () => {
  assert.equal(validateColorSpace("SRGB"), "srgb");
  assert.throws(() => validateColorSpace("rec2020"), RangeError);
  assert.throws(() => normalizeHexColor("black"), RangeError);
  assert.equal(normalizeHexColor("#AbC"), "#aabbcc");

  const p3Jpeg = getColorAndAlphaGuidance({ format: "jpeg", colorSpace: "display-p3" });
  assert.equal(p3Jpeg.colorSpaceLabel, "Display P3");
  assert.ok(p3Jpeg.notes.some((n) => n.includes("sRGB")));

  const source = getColorAndAlphaGuidance({ format: "png", colorSpace: "source" });
  assert.equal(source.colorSpaceLabel, "소스 색공간");
});

test("media pool import plan is disabled by default and builds a still clip when enabled", () => {
  const disabled = createMediaPoolImportPlan({ enabled: false });
  assert.deepEqual(disabled, { enabled: false, clip: null });

  const enabled = createMediaPoolImportPlan({
    enabled: true,
    fileName: "Clip_00-00-00-00.png",
    filePath: "/tmp/Clip_00-00-00-00.png",
    frame: 0,
    fps: 30,
    width: 1920,
    height: 1080,
  });
  assert.equal(enabled.enabled, true);
  assert.equal(enabled.clip.type, "still");
  assert.equal(enabled.clip.durationSeconds, 5);
  assert.equal(enabled.clip.durationFrames, 150);

  const custom = createMediaPoolImportPlan({
    enabled: true,
    fileName: "Clip.png",
    filePath: "/tmp/Clip.png",
    frame: 0,
    fps: 24,
    width: 100,
    height: 100,
    durationSeconds: 2.5,
  });
  assert.equal(custom.clip.durationFrames, 60);
  assert.throws(
    () =>
      createMediaPoolImportPlan({
        enabled: true,
        fileName: "Clip.png",
        filePath: "/tmp/Clip.png",
        frame: 0,
        fps: 24,
        width: 100,
        height: 100,
        durationSeconds: 0,
      }),
    RangeError,
  );
});

test("mac platform adapter isolates platform defaults and lists mac-only features", () => {
  const adapter = getPlatformAdapter();
  assert.equal(adapter.id, "mac");
  assert.equal(adapter.macOnly, true);
  assert.equal(adapter.pathSeparator, "/");
  assert.equal(adapter.shortcuts.exportStillFrame, "Cmd+Shift+S");
  assert.equal(adapter.encoder.png, "imageio-png");

  const features = listMacOnlyFeatures();
  assert.ok(features.some((f) => f.includes("~/Movies/MontaCut/Stills")));
  assert.ok(features.some((f) => f.includes("Cmd+Shift+S")));

  assert.equal(joinOutputPath("/tmp/exports/", "a.png"), "/tmp/exports/a.png");
  assert.equal(joinOutputPath("~/Movies", "a.png"), "~/Movies/a.png");
  assert.throws(() => joinOutputPath("", "a.png"), RangeError);
  assert.throws(() => joinOutputPath("/tmp", "../a.png"), RangeError);
  assert.throws(() => getPlatformAdapter("windows"), RangeError);
});

test("createStillFrameExportPlan builds a complete frozen plan without mutating input", () => {
  const input = {
    ...BASE_INPUT,
    format: "jpeg",
    quality: 80,
    resolutionMode: "half",
    colorSpace: "srgb",
    backgroundColor: "#111",
    addToMediaPool: true,
    existingFileNames: ["내_프로젝트_00-00-01-15.jpg"],
  };
  const snapshot = JSON.parse(JSON.stringify(input));
  const plan = createStillFrameExportPlan(input);

  assert.equal(plan.kind, "still-frame-export-plan");
  assert.equal(plan.version, 1);
  assert.equal(plan.fileName, "내_프로젝트_00-00-01-15_2.jpg");
  assert.equal(plan.sequence, 2);
  assert.equal(plan.format, "jpeg");
  assert.equal(plan.formatLabel, "JPEG");
  assert.equal(plan.quality, 80);
  assert.deepEqual(plan.resolution, {
    mode: "half",
    width: 1920,
    height: 1080,
    label: "절반",
  });
  assert.equal(plan.position.timecode, "00:00:01:15");
  assert.equal(plan.outputPath, "~/Movies/MontaCut/Stills/내_프로젝트_00-00-01-15_2.jpg");
  assert.equal(plan.encoder.id, "imageio-jpeg");
  assert.equal(plan.colorAndAlpha.canPreserveTransparency, false);
  assert.equal(plan.colorAndAlpha.backgroundColor, "#111111");
  assert.equal(plan.mediaPool.enabled, true);
  assert.equal(plan.mediaPool.clip.filePath, plan.outputPath);
  assert.equal(plan.mediaPool.clip.durationFrames, 150);
  assert.equal(plan.platform.shortcut, "Cmd+Shift+S");

  assert.ok(Object.isFrozen(plan));
  assert.ok(Object.isFrozen(plan.position));
  assert.ok(Object.isFrozen(plan.colorAndAlpha));
  assert.ok(Object.isFrozen(plan.mediaPool.clip));
  assert.deepEqual(input, snapshot);
});

test("PNG plan reports null quality and preserves transparency", () => {
  const plan = createStillFrameExportPlan({
    ...BASE_INPUT,
    format: "png",
    transparentBackground: true,
  });
  assert.equal(plan.quality, null);
  assert.equal(plan.colorAndAlpha.canPreserveTransparency, true);
  assert.equal(plan.colorAndAlpha.alphaMode, "preserve");
  assert.equal(plan.colorAndAlpha.backgroundColor, null);
  assert.equal(plan.mediaPool.enabled, false);
  assert.equal(plan.mediaPool.clip, null);
});

test("createStillFrameExportPlan rejects invalid input", () => {
  assert.throws(() => createStillFrameExportPlan({ ...BASE_INPUT, projectName: "" }), RangeError);
  assert.throws(() => createStillFrameExportPlan({ ...BASE_INPUT, format: "bmp" }), RangeError);
  assert.throws(() => createStillFrameExportPlan({ ...BASE_INPUT, frame: -5 }), RangeError);
  assert.throws(() => createStillFrameExportPlan({ ...BASE_INPUT, quality: 0 }), RangeError);
  assert.throws(
    () =>
      createStillFrameExportPlan({
        ...BASE_INPUT,
        resolutionMode: "timeline",
        timelineWidth: undefined,
        timelineHeight: undefined,
      }),
    TypeError,
  );
  assert.throws(
    () =>
      createStillFrameExportPlan({
        ...BASE_INPUT,
        resolutionMode: "timeline",
        timelineWidth: null,
      }),
    TypeError,
  );
  assert.throws(() => createStillFrameExportPlan(null), TypeError);
});

test("view exposes camera icon button labels and toggle state", () => {
  const pngView = getStillFrameExportView({ ...BASE_INPUT, format: "png" });
  assert.equal(pngView.icon, "camera");
  assert.equal(pngView.label, "프레임 저장");
  assert.equal(pngView.formatLabel, "PNG");
  assert.equal(pngView.qualityLabel, null);
  assert.equal(pngView.transparencyLabel, "투명 배경 유지");
  assert.equal(pngView.toggles.transparentBackground.available, true);
  assert.equal(pngView.toggles.transparentBackground.enabled, true);
  assert.equal(pngView.toggles.addToMediaPool.enabled, false);

  const jpegView = getStillFrameExportView({
    ...BASE_INPUT,
    format: "jpeg",
    quality: 75,
    addToMediaPool: true,
  });
  assert.equal(jpegView.qualityLabel, "75");
  assert.equal(jpegView.transparencyLabel, "배경 합성");
  assert.equal(jpegView.mediaPoolLabel, "미디어 풀에 스틸 추가");
  assert.equal(jpegView.toggles.transparentBackground.available, false);
  assert.equal(jpegView.toggles.addToMediaPool.enabled, true);
  assert.ok(Object.isFrozen(pngView.toggles));
});

test("commands update state immutably and feed into the same plan calculation", () => {
  const initial = createStillFrameExportState(BASE_INPUT);
  assert.ok(Object.isFrozen(initial));
  assert.equal(initial.kind, "still-frame-export-state");

  let state = initial;
  state = executeStillFrameExportCommand(state, { type: "setProjectName", projectName: "New Name" });
  state = executeStillFrameExportCommand(state, { type: "setFormat", format: "jpeg" });
  state = executeStillFrameExportCommand(state, { type: "setQuality", quality: 65 });
  state = executeStillFrameExportCommand(state, { type: "setResolution", mode: "timeline" });
  state = executeStillFrameExportCommand(state, { type: "setPosition", frame: 90 });
  state = executeStillFrameExportCommand(state, {
    type: "setBackgroundColor",
    backgroundColor: "#abc",
  });
  state = executeStillFrameExportCommand(state, { type: "setTransparentBackground", enabled: false });
  state = executeStillFrameExportCommand(state, { type: "setColorSpace", colorSpace: "display-p3" });
  state = executeStillFrameExportCommand(state, { type: "setOutputDir", outputDir: "/exports" });
  state = executeStillFrameExportCommand(state, {
    type: "setExistingFileNames",
    existingFileNames: ["New_Name_00-00-03-00.jpg"],
  });
  state = executeStillFrameExportCommand(state, { type: "setAddToMediaPool", enabled: true });
  state = executeStillFrameExportCommand(state, {
    type: "setMediaPoolStillDuration",
    durationSeconds: 2,
  });

  assert.equal(initial.projectName, "내 프로젝트");
  assert.equal(initial.frame, 45);
  assert.equal(initial.format, "png");

  const plan = createStillFrameExportPlan(state);
  assert.equal(plan.fileName, "New_Name_00-00-03-00_2.jpg");
  assert.equal(plan.quality, 65);
  assert.equal(plan.resolution.mode, "timeline");
  assert.equal(plan.position.frame, 90);
  assert.equal(plan.position.timecode, "00:00:03:00");
  assert.equal(plan.colorAndAlpha.backgroundColor, "#aabbcc");
  assert.equal(plan.colorAndAlpha.colorSpace, "display-p3");
  assert.equal(plan.outputPath, "/exports/New_Name_00-00-03-00_2.jpg");
  assert.equal(plan.mediaPool.clip.durationFrames, 60);

  const directPlan = createStillFrameExportPlan({
    projectName: "New Name",
    fps: 30,
    frame: 90,
    sourceWidth: 3840,
    sourceHeight: 2160,
    timelineWidth: 1920,
    timelineHeight: 1080,
    format: "jpeg",
    quality: 65,
    resolutionMode: "timeline",
    backgroundColor: "#abc",
    transparentBackground: false,
    colorSpace: "display-p3",
    outputDir: "/exports",
    existingFileNames: ["New_Name_00-00-03-00.jpg"],
    addToMediaPool: true,
    mediaPoolStillDurationSeconds: 2,
  });
  assert.deepEqual(plan, directPlan);
});

test("setPosition accepts timecode and clears stale frame", () => {
  let state = createStillFrameExportState(BASE_INPUT);
  state = executeStillFrameExportCommand(state, {
    type: "setPosition",
    timecode: "00:00:02:10",
  });
  const plan = createStillFrameExportPlan(state);
  assert.equal(plan.position.frame, 70);
  assert.equal(plan.position.timecode, "00:00:02:10");

  assert.throws(() => executeStillFrameExportCommand(state, { type: "setPosition" }), TypeError);
});

test("unknown command and invalid command payloads throw", () => {
  const state = createStillFrameExportState(BASE_INPUT);
  assert.throws(() => executeStillFrameExportCommand(state, { type: "nope" }), RangeError);
  assert.throws(() => executeStillFrameExportCommand(state, null), TypeError);
  assert.throws(() => executeStillFrameExportCommand(state, { type: 1 }), TypeError);
  assert.throws(
    () => executeStillFrameExportCommand(state, { type: "setFormat", format: "gif" }),
    RangeError,
  );
  assert.throws(
    () => executeStillFrameExportCommand(state, { type: "setResolution" }),
    TypeError,
  );
});

test("recipe runner executes JSON/object steps and returns the final plan", () => {
  const recipe = {
    version: 1,
    steps: [
      { type: "setProjectName", projectName: "Recipe Clip" },
      { type: "setFormat", format: "jpeg" },
      { type: "setQuality", quality: 88 },
      { type: "setResolution", mode: "half" },
      { type: "setPosition", timecode: "00:00:00:12" },
      { type: "setColorSpace", colorSpace: "srgb" },
      { type: "setAddToMediaPool", enabled: true },
    ],
  };
  const fromObject = runStillFrameExportRecipe(BASE_INPUT, recipe);
  const fromJson = runStillFrameExportRecipe(BASE_INPUT, JSON.stringify(recipe));
  assert.deepEqual(fromObject, fromJson);
  assert.equal(fromObject.fileName, "Recipe_Clip_00-00-00-12.jpg");
  assert.equal(fromObject.quality, 88);
  assert.equal(fromObject.resolution.width, 1920);
  assert.equal(fromObject.position.frame, 12);
  assert.equal(fromObject.mediaPool.enabled, true);
});

test("recipe runner rejects malformed recipes and invalid steps", () => {
  assert.throws(() => runStillFrameExportRecipe(BASE_INPUT, "{bad json"), RangeError);
  assert.throws(() => runStillFrameExportRecipe(BASE_INPUT, { version: 2, steps: [] }), RangeError);
  assert.throws(() => runStillFrameExportRecipe(BASE_INPUT, { version: 1, steps: "x" }), TypeError);
  assert.throws(
    () => runStillFrameExportRecipe(BASE_INPUT, { version: 1, steps: [null] }),
    TypeError,
  );
  assert.throws(
    () => runStillFrameExportRecipe(BASE_INPUT, { version: 1, steps: [{ type: "bogus" }] }),
    RangeError,
  );
});
