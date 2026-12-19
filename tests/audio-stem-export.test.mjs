import test from "node:test";
import assert from "node:assert/strict";
import * as stem from "../src/modules/audio-stem-export/index.mjs";

const {
  STEM_EXPORT_BLOCK_CODES,
  STEM_EXPORT_DEFAULT_FILENAME_RULE,
  STEM_EXPORT_DEFAULT_OUTPUT_DIR,
  STEM_EXPORT_DEFAULT_TIMING,
  STEM_EXPORT_ERROR_CODES,
  STEM_EXPORT_MAC_ONLY,
  STEM_EXPORT_PLATFORM,
  STEM_EXPORT_ROLE_LIST,
  STEM_EXPORT_ROLE_META,
  STEM_EXPORT_ROLES,
  STEM_EXPORT_SCHEMA,
  STEM_EXPORT_UI_ICONS,
  STEM_EXPORT_VERSION,
  STEM_EXPORT_WARNING_CODES,
  StemExportError,
  addStemExportTrack,
  analyzeStemExportAssignments,
  applyStemExportRecipe,
  assignStemExportTrack,
  buildStemExportPlan,
  canUndoStemExport,
  clearStemExportUndo,
  createStemExportLoudnessHandoff,
  createStemExportPathAdapter,
  createStemExportState,
  defineStemExportGroup,
  describeStemExportOperations,
  deserializeStemExportState,
  executeStemExportCommand,
  getStemExportPlatformInfo,
  getStemExportUi,
  isStemExportError,
  normalizeStemExportPath,
  removeStemExportGroup,
  removeStemExportTrack,
  renderStemExportFilename,
  resolveStemExportFilenames,
  restoreStemExportSnapshot,
  runStemExportRecipe,
  serializeStemExportState,
  setStemExportExistingFiles,
  setStemExportFilenameRule,
  setStemExportFormat,
  setStemExportGroupMix,
  setStemExportGroupMuted,
  setStemExportGroupSolo,
  setStemExportLoudness,
  setStemExportProjectName,
  setStemExportTimelineDuration,
  setStemExportTiming,
  setStemExportTrackGroups,
  takeStemExportSnapshot,
  toStemExportQueueItems,
  unassignStemExportTrack,
  undoStemExportState,
  updateStemExportGroup,
  updateStemExportTrack,
} = stem;

const TRACKS = () => [
  { id: "a1", name: "대사 마이크", volumeDb: -2, pan: -0.2 },
  { id: "a2", name: "배경 음악", volumeDb: -6, pan: 0.1 },
  { id: "a3", name: "효과음", volumeDb: -3, pan: 0 },
];

const BASE_OPTIONS = () => ({
  projectName: "demo",
  timelineDurationMs: 120000,
  tracks: TRACKS(),
  assignments: { dialogue: ["a1"], music: ["a2"], effects: ["a3"] },
});

const makeState = (extra = {}) => createStemExportState({ ...BASE_OPTIONS(), ...extra });

/* ------------------------------------------------------------------ */
/* Constants, platform boundary, export name collision                */
/* ------------------------------------------------------------------ */

test("기본 상수: 역할 3종과 맥 기준 플랫폼 경계", () => {
  assert.equal(STEM_EXPORT_VERSION, 1);
  assert.equal(STEM_EXPORT_SCHEMA, "monta.audioStemExport.v1");
  assert.deepEqual([...STEM_EXPORT_ROLE_LIST], ["dialogue", "music", "effects"]);
  assert.equal(STEM_EXPORT_ROLE_META.dialogue.label, "대사");
  assert.equal(STEM_EXPORT_ROLE_META.music.label, "음악");
  assert.equal(STEM_EXPORT_ROLE_META.effects.label, "효과음");
  assert.equal(STEM_EXPORT_PLATFORM.target, "darwin");
  assert.equal(STEM_EXPORT_PLATFORM.pathStyle, "posix");
  assert.equal(STEM_EXPORT_PLATFORM.pathSeparator, "/");
  assert.deepEqual([...STEM_EXPORT_PLATFORM.buildTargets], ["darwin"]);
  assert.equal(STEM_EXPORT_PLATFORM.windowsLinuxBuildTest, false);
  assert.ok(STEM_EXPORT_MAC_ONLY.length >= 3);
  assert.ok(STEM_EXPORT_MAC_ONLY.some((line) => line.includes("APFS")));
  assert.ok(STEM_EXPORT_MAC_ONLY.some((line) => line.includes("darwin")));
  const info = getStemExportPlatformInfo();
  assert.equal(info.target, "darwin");
  assert.deepEqual(info.macOnly, STEM_EXPORT_MAC_ONLY);
});

test("플랫폼 경계: POSIX 기본, win32는 교체 어댑터 뒤에만 존재", () => {
  assert.equal(normalizeStemExportPath("/Users/tester/Movies//MontaCut/./Stems/"), "/Users/tester/Movies/MontaCut/Stems");
  assert.equal(normalizeStemExportPath("renders\\sub\\out.wav"), "renders/sub/out.wav");
  assert.equal(normalizeStemExportPath("/a/../b"), "/b");
  assert.equal(normalizeStemExportPath("C:\\Movies\\proj\\..\\out.wav", { pathStyle: "win32" }), "C:/Movies/out.wav");
  const posix = createStemExportPathAdapter("posix");
  assert.equal(posix.join("~/Movies//MontaCut/Stems/", "demo_dialogue.wav"), "~/Movies/MontaCut/Stems/demo_dialogue.wav");
  assert.equal(posix.basename("/Users/tester/Movies/demo_dialogue.wav"), "demo_dialogue.wav");
  assert.throws(() => createStemExportPathAdapter("plan9"), RangeError);
});

test("export 이름 충돌 확인: 모든 공개 export는 고유하며 모듈 접두사를 가진다", () => {
  const names = Object.keys(stem);
  assert.ok(names.length > 40);
  assert.equal(new Set(names).size, names.length);
  for (const name of names) {
    assert.match(name, /StemExport|STEM_EXPORT_|stemExport/, `unexpected unprefixed export: ${name}`);
  }
  const commonSiblingNames = ["createState", "applyCommand", "serializeState", "VERSION", "STATES", "applyRecipe", "getUi"];
  for (const siblingName of commonSiblingNames) {
    assert.equal(names.includes(siblingName), false, `collides with sibling export ${siblingName}`);
  }
});

/* ------------------------------------------------------------------ */
/* State creation, groups, tracks, assignments                        */
/* ------------------------------------------------------------------ */

test("상태 생성: 기본 스템 그룹 3종, 기본 타이밍·파일명 규칙, 불변 객체", () => {
  const state = createStemExportState({ projectName: "demo" });
  assert.equal(state.version, STEM_EXPORT_VERSION);
  assert.equal(state.schema, STEM_EXPORT_SCHEMA);
  assert.equal(state.projectName, "demo");
  assert.equal(state.format, "wav");
  assert.equal(state.outputDir, STEM_EXPORT_DEFAULT_OUTPUT_DIR);
  assert.deepEqual(state.timing, { ...STEM_EXPORT_DEFAULT_TIMING });
  assert.deepEqual(state.filenameRule, { ...STEM_EXPORT_DEFAULT_FILENAME_RULE });
  assert.deepEqual(state.groups.map((g) => g.id), ["dialogue", "music", "effects"]);
  assert.deepEqual(state.groups.map((g) => g.role), ["dialogue", "music", "effects"]);
  assert.equal(state.groups[0].icon, "mic");
  assert.equal(state.groups[1].icon, "music");
  assert.equal(state.groups[2].icon, "sparkles");
  assert.equal(state.groups.every((g) => g.inheritVolume && g.inheritPan), true);
  assert.equal(state.groups.every((g) => !g.muted && !g.solo), true);
  assert.equal(state.undo, null);
  assert.equal(Object.isFrozen(state), true);
  assert.equal(Object.isFrozen(state.groups), true);
  assert.equal(Object.isFrozen(state.groups[0].trackIds), true);
});

test("상태 생성: 트랙·그룹·배정 옵션과 별칭(track_id/export_enabled)", () => {
  const state = createStemExportState({
    projectName: "aliases",
    tracks: [{ track_id: "a1", name: "Mic", export_enabled: true }, { id: "a2", export_enabled: false }],
    assignments: [{ trackId: "a1", groupId: "dialogue" }, { track_id: "a2", group_id: "music" }],
  });
  assert.deepEqual(state.tracks.map((t) => t.id), ["a1", "a2"]);
  assert.equal(state.tracks[1].exportEnabled, false);
  assert.deepEqual(state.groups[0].trackIds, ["a1"]);
  assert.deepEqual(state.groups[1].trackIds, ["a2"]);
});

test("그룹 정의·수정·삭제: 커스텀 그룹, 중복/미지원 역할 거부", () => {
  let state = makeState();
  state = defineStemExportGroup(state, {
    id: "dialogue-alt",
    role: "dialogue",
    name: "대사 B",
    icon: "mic-2",
    color: "#22c55e",
    inheritVolume: false,
    volumeDb: -3.5,
    pan: 0.25,
  });
  const group = state.groups.find((g) => g.id === "dialogue-alt");
  assert.equal(group.role, "dialogue");
  assert.equal(group.name, "대사 B");
  assert.equal(group.inheritVolume, false);
  assert.equal(group.volumeDb, -3.5);
  assert.equal(group.pan, 0.25);

  assert.throws(
    () => defineStemExportGroup(state, { id: "dialogue-alt", role: "music" }),
    (error) => isStemExportError(error) && error.code === STEM_EXPORT_ERROR_CODES.DUPLICATE_GROUP_ID,
  );
  assert.throws(
    () => defineStemExportGroup(state, { id: "unknown", role: "ambience" }),
    (error) => isStemExportError(error) && error.code === STEM_EXPORT_ERROR_CODES.UNKNOWN_ROLE,
  );
  assert.throws(
    () => defineStemExportGroup(state, { id: "bad/id", role: "music" }),
    (error) => isStemExportError(error) && error.code === STEM_EXPORT_ERROR_CODES.INVALID_GROUP,
  );

  state = updateStemExportGroup(state, "dialogue-alt", { name: "대사 C", muted: true });
  assert.equal(state.groups.find((g) => g.id === "dialogue-alt").name, "대사 C");
  assert.equal(state.groups.find((g) => g.id === "dialogue-alt").muted, true);
  assert.throws(
    () => updateStemExportGroup(state, "dialogue-alt", { id: "renamed" }),
    (error) => isStemExportError(error) && error.code === STEM_EXPORT_ERROR_CODES.INVALID_GROUP_PATCH,
  );
  assert.throws(
    () => updateStemExportGroup(state, "dialogue-alt", { bogus: true }),
    (error) => isStemExportError(error) && error.code === STEM_EXPORT_ERROR_CODES.INVALID_GROUP_PATCH,
  );

  state = removeStemExportGroup(state, "dialogue-alt");
  assert.equal(state.groups.some((g) => g.id === "dialogue-alt"), false);
  assert.throws(
    () => removeStemExportGroup(state, "dialogue-alt"),
    (error) => isStemExportError(error) && error.code === STEM_EXPORT_ERROR_CODES.GROUP_NOT_FOUND,
  );
});

test("트랙 추가·수정·삭제: 중복 id 거부, 삭제 시 배정 정리", () => {
  let state = makeState();
  state = addStemExportTrack(state, { id: "a4", name: "리버브 리턴", volumeDb: -4, pan: 0.5 });
  assert.equal(state.tracks.length, 4);
  assert.throws(
    () => addStemExportTrack(state, { id: "a4" }),
    (error) => isStemExportError(error) && error.code === STEM_EXPORT_ERROR_CODES.DUPLICATE_TRACK_ID,
  );
  state = updateStemExportTrack(state, "a4", { muted: true, exportEnabled: false });
  const updated = state.tracks.find((t) => t.id === "a4");
  assert.equal(updated.muted, true);
  assert.equal(updated.exportEnabled, false);
  assert.throws(() => updateStemExportTrack(state, "a4", { pan: 2 }), RangeError);
  assert.throws(() => updateStemExportTrack(state, "a4", { volumeDb: "loud" }), TypeError);

  state = assignStemExportTrack(state, "a4", "effects");
  assert.deepEqual(state.groups.find((g) => g.id === "effects").trackIds, ["a3", "a4"]);
  state = removeStemExportTrack(state, "a4");
  assert.equal(state.tracks.some((t) => t.id === "a4"), false);
  assert.deepEqual(state.groups.find((g) => g.id === "effects").trackIds, ["a3"]);
});

test("트랙 배정: 중복 배정 허용 + 경고, 미배정 경고, 빈 그룹 경고", () => {
  let state = makeState();
  state = assignStemExportTrack(state, "a1", "music"); // a1 is now in dialogue + music
  state = unassignStemExportTrack(state, "a3", "effects"); // a3 unassigned, effects empty
  const analysis = analyzeStemExportAssignments(state);
  assert.deepEqual(analysis.duplicateAssignments.map((d) => d.trackId), ["a1"]);
  assert.deepEqual(analysis.duplicateAssignments[0].groupIds, ["dialogue", "music"]);
  assert.deepEqual(analysis.unassignedTracks.map((u) => u.trackId), ["a3"]);
  assert.deepEqual(analysis.emptyGroups.map((g) => g.groupId), ["effects"]);
  assert.equal(analysis.duplicateTrackCount, 1);
  assert.equal(analysis.unassignedTrackCount, 1);
  assert.equal(analysis.assignedTrackCount, 2);
  const codes = analysis.warnings.map((w) => w.code);
  assert.ok(codes.includes(STEM_EXPORT_WARNING_CODES.DUPLICATE_ASSIGNMENT));
  assert.ok(codes.includes(STEM_EXPORT_WARNING_CODES.UNASSIGNED_TRACK));
  assert.ok(codes.includes(STEM_EXPORT_WARNING_CODES.EMPTY_GROUP));
  assert.equal(analysis.warnings.every((w) => w.severity === "warning"), true);

  const plan = buildStemExportPlan(state);
  assert.ok(plan.warnings.some((w) => w.code === "DUPLICATE_ASSIGNMENT" && w.trackId === "a1"));
  assert.ok(plan.warnings.some((w) => w.code === "UNASSIGNED_TRACK" && w.trackId === "a3"));
  const musicStem = plan.stems.find((s) => s.groupId === "music");
  assert.ok(musicStem.warnings.some((w) => w.code === "DUPLICATE_ASSIGNMENT"));
  assert.equal(musicStem.status, "ready"); // duplicate assignment is a warning, not a blocker
});

test("트랙 그룹 일괄 설정과 idempotent 동작", () => {
  let state = makeState();
  state = setStemExportTrackGroups(state, "a1", ["music", "effects"]);
  assert.deepEqual(state.groups.find((g) => g.id === "dialogue").trackIds, []);
  assert.deepEqual(state.groups.find((g) => g.id === "music").trackIds, ["a2", "a1"]);
  assert.deepEqual(state.groups.find((g) => g.id === "effects").trackIds, ["a3", "a1"]);
  assert.throws(
    () => setStemExportTrackGroups(state, "a1", ["missing"]),
    (error) => isStemExportError(error) && error.code === STEM_EXPORT_ERROR_CODES.GROUP_NOT_FOUND,
  );

  const same = assignStemExportTrack(state, "a1", "music");
  assert.deepEqual(same, state);
  const sameUnassign = unassignStemExportTrack(state, "a1", "dialogue");
  assert.deepEqual(sameUnassign, state);
});

/* ------------------------------------------------------------------ */
/* Group mute/solo and volume/pan inheritance                         */
/* ------------------------------------------------------------------ */

test("그룹 음소거·솔로: 솔로 활성 시 솔로 그룹만 ready, 음소거는 항상 차단", () => {
  let state = makeState();
  state = setStemExportGroupMuted(state, "effects", true);
  let plan = buildStemExportPlan(state);
  const effects = plan.stems.find((s) => s.groupId === "effects");
  assert.equal(effects.included, false);
  assert.deepEqual(effects.blockedReasons.map((r) => r.code), [STEM_EXPORT_BLOCK_CODES.GROUP_MUTED]);
  assert.equal(plan.readyCount, 2);

  state = setStemExportGroupSolo(state, "music", true);
  plan = buildStemExportPlan(state);
  assert.equal(plan.soloActive, true);
  const dialogue = plan.stems.find((s) => s.groupId === "dialogue");
  const music = plan.stems.find((s) => s.groupId === "music");
  assert.equal(dialogue.included, false);
  assert.deepEqual(dialogue.blockedReasons.map((r) => r.code), [STEM_EXPORT_BLOCK_CODES.NOT_SOLO]);
  assert.equal(music.included, true);
  assert.equal(plan.queueItems.length, 1);
  assert.equal(plan.queueItems[0].id, "stem-music");

  state = setStemExportGroupSolo(state, "effects", true); // solo + muted
  plan = buildStemExportPlan(state);
  const soloMuted = plan.stems.find((s) => s.groupId === "effects");
  assert.deepEqual(soloMuted.blockedReasons.map((r) => r.code), [STEM_EXPORT_BLOCK_CODES.GROUP_MUTED]);
  assert.equal(soloMuted.included, false);
  assert.throws(() => setStemExportGroupMuted(state, "music", "yes"), TypeError);
  assert.throws(
    () => setStemExportGroupMuted(state, "missing", true),
    (error) => isStemExportError(error) && error.code === STEM_EXPORT_ERROR_CODES.GROUP_NOT_FOUND,
  );
});

test("볼륨·팬 승계 여부: 승계 시 트랙 값, 해제 시 그룹 오버라이드", () => {
  let state = makeState();
  let plan = buildStemExportPlan(state);
  const dialogueInherit = plan.stems.find((s) => s.groupId === "dialogue").includedTracks[0];
  assert.equal(dialogueInherit.effectiveVolumeDb, -2);
  assert.equal(dialogueInherit.effectivePan, -0.2);
  assert.equal(dialogueInherit.volumeSource, "track");
  assert.equal(dialogueInherit.panSource, "track");

  state = setStemExportGroupMix(state, "dialogue", {
    inheritVolume: false,
    volumeDb: -7.5,
    inheritPan: false,
    pan: 0.4,
  });
  plan = buildStemExportPlan(state);
  const dialogueOverride = plan.stems.find((s) => s.groupId === "dialogue");
  assert.equal(dialogueOverride.inheritVolume, false);
  assert.equal(dialogueOverride.inheritPan, false);
  assert.equal(dialogueOverride.volumeDb, -7.5);
  assert.equal(dialogueOverride.pan, 0.4);
  assert.equal(dialogueOverride.includedTracks[0].effectiveVolumeDb, -7.5);
  assert.equal(dialogueOverride.includedTracks[0].effectivePan, 0.4);
  assert.equal(dialogueOverride.includedTracks[0].volumeSource, "group");
  assert.equal(dialogueOverride.includedTracks[0].panSource, "group");

  assert.throws(() => setStemExportGroupMix(state, "dialogue", { volumeDb: 100 }), RangeError);
  assert.throws(() => setStemExportGroupMix(state, "dialogue", { pan: -2 }), RangeError);
  assert.throws(
    () => setStemExportGroupMix(state, "dialogue", { bogus: 1 }),
    (error) => isStemExportError(error) && error.code === STEM_EXPORT_ERROR_CODES.INVALID_GROUP_PATCH,
  );
});

/* ------------------------------------------------------------------ */
/* Timing: start offset + reverb tail                                 */
/* ------------------------------------------------------------------ */

test("시작 오프셋·꼬리 길이: 부분 갱신과 계획 타임라인 계산", () => {
  let state = makeState();
  state = setStemExportTiming(state, { startOffsetMs: 250 });
  state = setStemExportTiming(state, { tailMs: 1500 });
  assert.deepEqual(state.timing, { startOffsetMs: 250, tailMs: 1500 });
  let plan = buildStemExportPlan(state);
  assert.deepEqual(plan.timing, {
    startOffsetMs: 250,
    tailMs: 1500,
    startMs: 250,
    endMs: 121750,
    durationMs: 121500,
  });
  assert.equal(plan.stems.every((s) => s.timing.tailMs === 1500), true);

  state = setStemExportTiming(state, { startOffsetMs: -500, tailMs: 0 });
  plan = buildStemExportPlan(state);
  assert.equal(plan.timing.startMs, -500);
  assert.equal(plan.timing.endMs, 119500);
  assert.equal(plan.timing.durationMs, 120000);

  assert.throws(() => setStemExportTiming(state, { tailMs: -1 }), RangeError);
  assert.throws(() => setStemExportTiming(state, { startOffsetMs: 700000 }), RangeError);
  assert.throws(() => setStemExportTiming(state, { tailMs: "1s" }), TypeError);
  assert.throws(
    () => setStemExportTiming(state, { bogus: 1 }),
    (error) => isStemExportError(error) && error.code === STEM_EXPORT_ERROR_CODES.INVALID_TIMING,
  );

  state = setStemExportTimelineDuration(state, null);
  plan = buildStemExportPlan(state);
  assert.deepEqual(plan.timing, {
    startOffsetMs: -500,
    tailMs: 0,
    startMs: null,
    endMs: null,
    durationMs: null,
  });
});

/* ------------------------------------------------------------------ */
/* Filename rules and collisions                                      */
/* ------------------------------------------------------------------ */

test("파일명 규칙: 템플릿 토큰, 확장자, 금지 문자·예약어 정리", () => {
  let state = createStemExportState({
    projectName: "Sunday / Cut",
    tracks: TRACKS(),
    assignments: { dialogue: ["a1"], music: ["a2"] },
  });
  assert.equal(
    renderStemExportFilename(state, state.groups[0], 1),
    "Sunday-Cut_dialogue.wav",
  );

  state = setStemExportFilenameRule(state, { template: "{project}_{role}_{name}_{index}" });
  state = updateStemExportGroup(state, "dialogue", { name: "Main Mic" });
  assert.equal(
    renderStemExportFilename(state, state.groups[0], 1),
    "Sunday-Cut_dialogue_Main-Mic_1.wav",
  );

  state = setStemExportFormat(state, "mp3");
  assert.equal(
    renderStemExportFilename(state, state.groups[0], 1),
    "Sunday-Cut_dialogue_Main-Mic_1.mp3",
  );

  state = setStemExportProjectName(state, "con");
  state = setStemExportFilenameRule(state, { template: "{project}" });
  assert.equal(renderStemExportFilename(state, state.groups[0], 1), "con_.mp3");

  assert.throws(
    () => setStemExportFilenameRule(state, { template: "{project}_{unknown}" }),
    (error) => isStemExportError(error) && error.code === STEM_EXPORT_ERROR_CODES.INVALID_FILENAME_RULE,
  );
  assert.throws(() => setStemExportFilenameRule(state, { collisionPolicy: "rename" }), (error) =>
    isStemExportError(error) && error.code === STEM_EXPORT_ERROR_CODES.INVALID_FILENAME_RULE,
  );
  assert.throws(() => setStemExportFormat(state, "flac"), (error) =>
    isStemExportError(error) && error.code === STEM_EXPORT_ERROR_CODES.INVALID_FORMAT,
  );
});

test("파일명 충돌: suffix 정책은 기존 파일/배치 중복을 -2, -3으로 번호 부여", () => {
  let state = makeState({ existingFiles: ["demo_dialogue.wav"] });
  state = setStemExportFilenameRule(state, { template: "{project}_{role}" });
  state = defineStemExportGroup(state, { id: "dialogue-2", role: "dialogue", name: "대사 2" });
  state = assignStemExportTrack(state, "a3", "dialogue-2");
  state = unassignStemExportTrack(state, "a3", "effects");

  const resolved = resolveStemExportFilenames(state, { groupIds: ["dialogue", "music", "dialogue-2"] });
  const byGroup = Object.fromEntries(resolved.items.map((item) => [item.groupId, item]));
  assert.equal(byGroup.dialogue.status, "renumbered");
  assert.equal(byGroup.dialogue.reason, "EXISTS");
  assert.equal(byGroup.dialogue.filename, "demo_dialogue.wav");
  assert.equal(byGroup.dialogue.resolved, "demo_dialogue-2.wav");
  assert.equal(byGroup.music.status, "ok");
  assert.equal(byGroup.music.resolved, "demo_music.wav");
  assert.equal(byGroup["dialogue-2"].status, "renumbered");
  assert.equal(byGroup["dialogue-2"].reason, "EXISTS");
  assert.equal(byGroup["dialogue-2"].resolved, "demo_dialogue-3.wav");
  assert.equal(resolved.collisionCount, 2);

  const plan = buildStemExportPlan(state);
  const dialogueStem = plan.stems.find((s) => s.groupId === "dialogue");
  assert.equal(dialogueStem.collision.status, "renumbered");
  assert.equal(dialogueStem.filename, "demo_dialogue-2.wav");
  assert.ok(plan.warnings.some((w) => w.code === STEM_EXPORT_WARNING_CODES.FILENAME_RENUMBERED));

  // 배치 내 중복(BATCH_DUPLICATE): 기존 파일이 없고 두 그룹이 같은 템플릿 결과를 낼 때
  let batch = createStemExportState({
    projectName: "demo",
    tracks: TRACKS(),
    groups: [
      { id: "d1", role: "dialogue" },
      { id: "d2", role: "dialogue" },
    ],
    assignments: { d1: ["a1"], d2: ["a2"] },
    filenameRule: { template: "{project}_{role}" },
  });
  const batchResolved = resolveStemExportFilenames(batch, { groupIds: ["d1", "d2"] });
  assert.equal(batchResolved.items[0].status, "ok");
  assert.equal(batchResolved.items[0].resolved, "demo_dialogue.wav");
  assert.equal(batchResolved.items[1].status, "renumbered");
  assert.equal(batchResolved.items[1].reason, "BATCH_DUPLICATE");
  assert.equal(batchResolved.items[1].resolved, "demo_dialogue-2.wav");
  assert.equal(batchResolved.collisionCount, 1);
});

test("파일명 충돌: 대소문자·유니코드(NFC/NFD) 기본 비구분, caseSensitive로 해제", () => {
  const nfc = "café_dialogue.wav";
  const nfd = "cafe\u0301_dialogue.wav";
  let state = createStemExportState({
    projectName: "café",
    tracks: TRACKS(),
    assignments: { dialogue: ["a1"] },
    existingFiles: [nfc.toUpperCase()],
  });
  let resolved = resolveStemExportFilenames(state, { groupIds: ["dialogue"] });
  assert.equal(resolved.items[0].status, "renumbered");
  assert.equal(resolved.items[0].reason, "EXISTS");

  state = setStemExportExistingFiles(state, [nfd]);
  resolved = resolveStemExportFilenames(state, { groupIds: ["dialogue"] });
  assert.equal(resolved.items[0].status, "renumbered");

  state = setStemExportFilenameRule(state, { caseSensitive: true });
  state = setStemExportExistingFiles(state, [nfc.toUpperCase()]);
  resolved = resolveStemExportFilenames(state, { groupIds: ["dialogue"] });
  assert.equal(resolved.items[0].status, "ok");
  assert.equal(resolved.items[0].resolved, nfc);
});

test("파일명 충돌: overwrite/cancel 정책과 접미사 한도 초과 차단", () => {
  let state = makeState({ existingFiles: ["demo_dialogue.wav"] });
  state = setStemExportFilenameRule(state, { collisionPolicy: "overwrite" });
  let plan = buildStemExportPlan(state);
  let dialogue = plan.stems.find((s) => s.groupId === "dialogue");
  assert.equal(dialogue.included, true);
  assert.equal(dialogue.collision.status, "overwrite");
  assert.equal(dialogue.collision.reason, "EXISTS");
  assert.ok(plan.warnings.some((w) => w.code === STEM_EXPORT_WARNING_CODES.FILENAME_OVERWRITE));

  state = setStemExportFilenameRule(state, { collisionPolicy: "cancel" });
  plan = buildStemExportPlan(state);
  dialogue = plan.stems.find((s) => s.groupId === "dialogue");
  assert.equal(dialogue.included, false);
  assert.equal(dialogue.filename, null);
  assert.equal(dialogue.collision.status, "cancelled");
  assert.ok(dialogue.blockedReasons.some((r) => r.code === STEM_EXPORT_BLOCK_CODES.FILENAME_COLLISION));

  state = setStemExportFilenameRule(state, {
    collisionPolicy: "suffix",
    suffixStart: 2,
    maxSuffix: 2,
  });
  state = setStemExportExistingFiles(state, ["demo_dialogue.wav", "demo_dialogue-2.wav"]);
  plan = buildStemExportPlan(state);
  dialogue = plan.stems.find((s) => s.groupId === "dialogue");
  assert.equal(dialogue.included, false);
  assert.equal(dialogue.collision.status, "error");
  assert.equal(dialogue.collision.reason, "SUFFIX_LIMIT");
  assert.ok(dialogue.blockedReasons.some((r) => r.code === STEM_EXPORT_BLOCK_CODES.FILENAME_COLLISION));
});

test("파일명 충돌: 음소거/솔로 제외 그룹은 이름을 점유하지 않는다", () => {
  let state = createStemExportState({
    projectName: "demo",
    tracks: TRACKS(),
    groups: [
      { id: "d1", role: "dialogue", name: "대사 1", muted: true },
      { id: "d2", role: "dialogue", name: "대사 2" },
    ],
    assignments: { d1: ["a1"], d2: ["a2"] },
  });
  state = setStemExportFilenameRule(state, { template: "{project}_{role}" });
  const plan = buildStemExportPlan(state);
  const d1 = plan.stems.find((s) => s.groupId === "d1");
  const d2 = plan.stems.find((s) => s.groupId === "d2");
  assert.equal(d1.included, false);
  assert.equal(d2.included, true);
  assert.equal(d2.collision.status, "ok");
  assert.equal(d2.filename, "demo_dialogue.wav");
});

/* ------------------------------------------------------------------ */
/* Plan, UI model, queue/loudness handoff                             */
/* ------------------------------------------------------------------ */

test("내보내기 계획: 포함 트랙, 제외 트랙 사유, 차단 사유, 큐 항목", () => {
  let state = makeState();
  state = updateStemExportTrack(state, "a2", { muted: true });
  state = updateStemExportTrack(state, "a3", { exportEnabled: false });
  state = setStemExportTiming(state, { startOffsetMs: 100, tailMs: 500 });
  const plan = buildStemExportPlan(state);

  const dialogue = plan.stems.find((s) => s.groupId === "dialogue");
  assert.equal(dialogue.status, "ready");
  assert.deepEqual(dialogue.includedTracks.map((t) => t.trackId), ["a1"]);
  assert.equal(dialogue.timing.tailMs, 500);

  const music = plan.stems.find((s) => s.groupId === "music");
  assert.equal(music.status, "blocked");
  assert.deepEqual(music.blockedReasons.map((r) => r.code), [STEM_EXPORT_BLOCK_CODES.NO_AUDIBLE_TRACKS]);
  assert.deepEqual(music.excludedTracks[0].reasons, [STEM_EXPORT_WARNING_CODES.TRACK_MUTED]);

  const effects = plan.stems.find((s) => s.groupId === "effects");
  assert.deepEqual(effects.blockedReasons.map((r) => r.code), [STEM_EXPORT_BLOCK_CODES.NO_AUDIBLE_TRACKS]);
  assert.deepEqual(effects.excludedTracks[0].reasons, [STEM_EXPORT_WARNING_CODES.TRACK_EXPORT_DISABLED]);

  assert.equal(plan.readyCount, 1);
  assert.equal(plan.blockedCount, 2);
  assert.equal(plan.canExport, true);
  assert.deepEqual(plan.queueItems, [
    {
      id: "stem-dialogue",
      presetName: "stem:dialogue",
      outputFileName: "demo_dialogue.wav",
      weight: 1,
    },
  ]);
  assert.equal(Object.isFrozen(plan), true);
});

test("내보내기 계획: 모두 차단되면 canExport=false, 빈 그룹/트랙 없음 경고", () => {
  const state = createStemExportState({ projectName: "empty" });
  const plan = buildStemExportPlan(state);
  assert.equal(plan.readyCount, 0);
  assert.equal(plan.canExport, false);
  assert.equal(plan.stems.every((s) => s.status === "blocked"), true);
  assert.equal(plan.stems.every((s) => s.blockedReasons.some((r) => r.code === "NO_TRACKS")), true);
  assert.equal(plan.queueItems.length, 0);
  assert.ok(plan.warnings.filter((w) => w.code === "EMPTY_GROUP").length === 3);
});

test("내보내기 계획: 라우드니스 설정은 계산 없이 그대로 전달된다", () => {
  let state = makeState({
    loudness: { preset: "youtube", target: { lufs: -14, truePeakCeiling: -1 }, scope: "track" },
  });
  const plan = buildStemExportPlan(state);
  assert.deepEqual(plan.loudness, {
    preset: "youtube",
    target: { lufs: -14, truePeakCeiling: -1 },
    scope: "track",
  });
  assert.equal("gainDb" in plan.loudness, false);
  assert.equal("integratedLufs" in plan.loudness, false);

  state = setStemExportLoudness(state, null);
  assert.equal(buildStemExportPlan(state).loudness, null);
  assert.throws(() => setStemExportLoudness(state, {}), (error) =>
    isStemExportError(error) && error.code === STEM_EXPORT_ERROR_CODES.INVALID_LOUDNESS,
  );
  assert.throws(() => setStemExportLoudness(state, { target: { lufs: 5 } }), RangeError);
});

test("UI 모델: 아이콘 중심 그룹/트랙/툴바/경고/충돌 구조", () => {
  let state = makeState({ existingFiles: ["demo_dialogue.wav"] });
  state = assignStemExportTrack(state, "a1", "music");
  state = setStemExportGroupMuted(state, "effects", true);
  state = setStemExportTiming(state, { tailMs: 800 });
  const ui = getStemExportUi(state);

  assert.equal(ui.header.icon, STEM_EXPORT_UI_ICONS.module);
  assert.equal(ui.header.projectName, "demo");
  assert.equal(ui.groups.length, 3);
  assert.equal(ui.groups.every((g) => typeof g.icon === "string" && g.icon.length > 0), true);
  assert.equal(ui.groups.every((g) => Array.isArray(g.actions) && g.actions.every((a) => a.icon)), true);
  const dialogue = ui.groups.find((g) => g.id === "dialogue");
  assert.equal(dialogue.status, "ready");
  assert.equal(dialogue.statusIcon, STEM_EXPORT_UI_ICONS.ready);
  assert.equal(dialogue.collision.status, "renumbered");
  const effects = ui.groups.find((g) => g.id === "effects");
  assert.equal(effects.status, "blocked");
  assert.equal(effects.blockedCodes.includes("GROUP_MUTED"), true);
  assert.equal(effects.badges.some((b) => b.icon === STEM_EXPORT_UI_ICONS.mute), true);

  assert.equal(ui.tracks.length, 3);
  const mic = ui.tracks.find((t) => t.id === "a1");
  assert.equal(mic.duplicate, true);
  assert.equal(mic.warningIcons.includes(STEM_EXPORT_UI_ICONS.collision), true);

  assert.deepEqual(ui.toolbar.map((a) => a.id), ["export", "undo"]);
  assert.equal(ui.toolbar[0].icon, STEM_EXPORT_UI_ICONS.exportAction);
  assert.equal(ui.toolbar[0].enabled, true);
  assert.equal(ui.toolbar[0].badge, 2);
  assert.equal(ui.toolbar[1].icon, STEM_EXPORT_UI_ICONS.undoAction);
  assert.equal(ui.toolbar[1].enabled, true);

  assert.equal(ui.summary.duplicateAssignments, 1);
  assert.equal(ui.summary.unassignedTracks, 0);
  assert.ok(ui.warnings.every((w) => w.icon));
  assert.equal(ui.collisions.length, 1);
  assert.equal(ui.collisions[0].icon, STEM_EXPORT_UI_ICONS.collision);
  assert.equal(ui.timing.tailMs, 800);
  assert.equal(ui.platform.macOnly, STEM_EXPORT_MAC_ONLY);
  assert.equal(ui.queueItemCount, 2);
});

test("기존 모듈 인계: 출력 큐 항목 형태와 라우드니스 핸드오프", () => {
  let state = makeState({
    loudness: { preset: "broadcast", target: { lufs: -23, truePeakCeiling: -1 }, scope: "track" },
  });
  state = setStemExportGroupSolo(state, "dialogue", true);
  const plan = buildStemExportPlan(state);
  const queueItems = toStemExportQueueItems(plan);
  assert.equal(queueItems.length, 1);
  assert.deepEqual(queueItems[0], {
    id: "stem-dialogue",
    presetName: "stem:dialogue",
    outputFileName: "demo_dialogue.wav",
    weight: 1,
  });
  for (const item of queueItems) {
    assert.equal(typeof item.id, "string");
    assert.ok(item.id.trim().length > 0);
    assert.ok(item.presetName.trim().length > 0);
    assert.ok(item.outputFileName.trim().length > 0);
    assert.ok(item.weight > 0);
  }
  assert.deepEqual(toStemExportQueueItems(state), queueItems);

  const handoff = createStemExportLoudnessHandoff(plan);
  assert.equal(handoff.module, "loudness-normalize-ui");
  assert.equal(handoff.preset, "broadcast");
  assert.equal(handoff.scope, "track");
  assert.deepEqual(handoff.target, { lufs: -23, truePeakCeiling: -1 });
  assert.deepEqual(handoff.stems, [
    {
      groupId: "dialogue",
      role: "dialogue",
      trackIds: ["a1"],
      filename: "demo_dialogue.wav",
    },
  ]);
  assert.equal("gainDb" in handoff, false);

  state = setStemExportLoudness(state, null);
  assert.equal(createStemExportLoudnessHandoff(state), null);
});

/* ------------------------------------------------------------------ */
/* Undo snapshots, serialization                                      */
/* ------------------------------------------------------------------ */

test("되돌리기 스냅샷: 자동 undo 1단계와 명시적 스냅샷 복원", () => {
  let state = makeState();
  assert.equal(canUndoStemExport(state), false);
  assert.throws(
    () => undoStemExportState(state),
    (error) => isStemExportError(error) && error.code === STEM_EXPORT_ERROR_CODES.NO_UNDO,
  );

  const before = state;
  state = setStemExportTiming(state, { tailMs: 900 });
  state = setStemExportGroupMuted(state, "music", true);
  assert.equal(canUndoStemExport(state), true);
  const undone = undoStemExportState(state);
  assert.equal(undone.timing.tailMs, 900);
  assert.equal(undone.groups.find((g) => g.id === "music").muted, false);
  assert.equal(undone.undo, null);
  assert.equal(canUndoStemExport(undone), false);
  assert.equal(before.timing.tailMs, 0);

  const snapshot = takeStemExportSnapshot(state);
  assert.equal(snapshot.snapshotVersion, 1);
  assert.equal(Object.isFrozen(snapshot), true);
  const restored = restoreStemExportSnapshot(snapshot);
  assert.deepEqual(restored, { ...state, undo: null });
  assert.equal(restored.undo, null);

  const cleared = clearStemExportUndo(state);
  assert.equal(cleared.undo, null);
  assert.deepEqual(cleared.groups, state.groups);
  assert.throws(
    () => restoreStemExportSnapshot({ snapshotVersion: 99, state }),
    (error) => isStemExportError(error) && error.code === STEM_EXPORT_ERROR_CODES.INVALID_SNAPSHOT,
  );
});

test("직렬화/복원: undo 포함 왕복, 버전/스키마 검증", () => {
  let state = makeState();
  state = setStemExportTiming(state, { startOffsetMs: 50, tailMs: 300 });
  state = setStemExportFilenameRule(state, { template: "{project}-{role}-{index}" });
  const json = serializeStemExportState(state);
  const restored = deserializeStemExportState(json);
  assert.deepEqual(restored, state);
  assert.equal(canUndoStemExport(restored), true);

  assert.throws(
    () => deserializeStemExportState("{not json"),
    (error) => isStemExportError(error) && error.code === STEM_EXPORT_ERROR_CODES.INVALID_STATE,
  );
  assert.throws(
    () => deserializeStemExportState(JSON.stringify({ ...state, version: 2 })),
    (error) => isStemExportError(error) && error.code === STEM_EXPORT_ERROR_CODES.UNSUPPORTED_VERSION,
  );
  assert.throws(
    () => deserializeStemExportState(JSON.stringify({ ...state, schema: "other" })),
    (error) => isStemExportError(error) && error.code === STEM_EXPORT_ERROR_CODES.UNSUPPORTED_VERSION,
  );
});

/* ------------------------------------------------------------------ */
/* AI recipe / MCP pure boundary                                      */
/* ------------------------------------------------------------------ */

test("명령 실행: 그룹/트랙/배정/믹스/타이밍/파일명/포맷/라우드니스/undo", () => {
  let state = makeState();
  state = executeStemExportCommand(state, {
    type: "defineGroup",
    id: "dialogue-b",
    role: "dialogue",
    name: "대사 B",
    inheritVolume: false,
    volumeDb: -5,
  });
  state = executeStemExportCommand(state, { type: "addTrack", id: "a4", name: "리버브" });
  state = executeStemExportCommand(state, { type: "assignTrack", track_id: "a4", group_id: "dialogue-b" });
  state = executeStemExportCommand(state, { type: "setGroupMuted", groupId: "effects", muted: true });
  state = executeStemExportCommand(state, { type: "setGroupSolo", groupId: "dialogue", solo: true });
  state = executeStemExportCommand(state, { type: "setGroupMix", groupId: "music", inheritPan: false, pan: -0.5 });
  state = executeStemExportCommand(state, { type: "setTiming", startOffsetMs: 200, tailMs: 1000 });
  state = executeStemExportCommand(state, { type: "setFilenameRule", template: "{project}_{group}" });
  state = executeStemExportCommand(state, { type: "setFormat", format: "mp3" });
  state = executeStemExportCommand(state, { type: "setProjectName", projectName: "show" });
  state = executeStemExportCommand(state, { type: "setLoudness", loudness: { preset: "podcast" } });
  state = executeStemExportCommand(state, { type: "setExistingFiles", files: ["show_dialogue.mp3"] });
  state = executeStemExportCommand(state, { type: "updateTrack", trackId: "a4", volumeDb: -8 });
  state = executeStemExportCommand(state, { type: "updateGroup", groupId: "dialogue-b", icon: "mic-vocal" });

  assert.equal(state.groups.some((g) => g.id === "dialogue-b"), true);
  assert.equal(state.tracks.find((t) => t.id === "a4").volumeDb, -8);
  assert.equal(state.groups.find((g) => g.id === "dialogue-b").icon, "mic-vocal");
  assert.equal(state.groups.find((g) => g.id === "effects").muted, true);
  assert.equal(state.groups.find((g) => g.id === "dialogue").solo, true);
  assert.equal(state.groups.find((g) => g.id === "music").inheritPan, false);
  assert.equal(state.format, "mp3");
  assert.equal(state.projectName, "show");
  assert.deepEqual(state.timing, { startOffsetMs: 200, tailMs: 1000 });
  assert.equal(state.loudness.preset, "podcast");

  state = executeStemExportCommand(state, { type: "setTrackGroups", trackId: "a4", groupIds: ["music"] });
  assert.equal(state.groups.find((g) => g.id === "dialogue-b").trackIds.includes("a4"), false);
  assert.equal(state.groups.find((g) => g.id === "music").trackIds.includes("a4"), true);
  state = executeStemExportCommand(state, { type: "unassignTrack", trackId: "a4", groupId: "music" });
  assert.equal(state.groups.find((g) => g.id === "music").trackIds.includes("a4"), false);
  state = executeStemExportCommand(state, { type: "removeTrack", trackId: "a4" });
  assert.equal(state.tracks.some((t) => t.id === "a4"), false);
  state = executeStemExportCommand(state, { type: "removeGroup", groupId: "dialogue-b" });
  assert.equal(state.groups.some((g) => g.id === "dialogue-b"), false);

  const beforeUndo = state;
  state = executeStemExportCommand(state, { type: "setTiming", tailMs: 50 });
  state = executeStemExportCommand(state, { type: "undo" });
  assert.deepEqual(state, { ...beforeUndo, undo: null });
  state = executeStemExportCommand(state, { type: "clearUndo" });
  assert.equal(state.undo, null);

  assert.throws(
    () => executeStemExportCommand(state, { type: "nope" }),
    (error) => isStemExportError(error) && error.code === STEM_EXPORT_ERROR_CODES.INVALID_COMMAND,
  );
  assert.throws(
    () => executeStemExportCommand(state, null),
    (error) => isStemExportError(error) && error.code === STEM_EXPORT_ERROR_CODES.INVALID_COMMAND,
  );
});

test("레시피 실행: 배열/버전 객체, 잘못된 버전·명령 거부", () => {
  const initial = makeState();
  const steps = [
    { type: "setTiming", startOffsetMs: 100, tailMs: 400 },
    { type: "setGroupMuted", groupId: "effects", muted: true },
    { type: "assignTrack", trackId: "a3", groupId: "music" },
  ];
  const byArray = applyStemExportRecipe(initial, steps);
  const byObject = applyStemExportRecipe(initial, { version: 1, steps });
  assert.deepEqual(byArray, byObject);
  assert.equal(byArray.timing.tailMs, 400);
  assert.equal(byArray.groups.find((g) => g.id === "effects").muted, true);
  assert.deepEqual(byArray.groups.find((g) => g.id === "music").trackIds, ["a2", "a3"]);
  assert.equal(initial.timing.tailMs, 0);

  assert.throws(
    () => applyStemExportRecipe(initial, { version: 2, steps }),
    (error) => isStemExportError(error) && error.code === STEM_EXPORT_ERROR_CODES.UNSUPPORTED_VERSION,
  );
  assert.throws(
    () => applyStemExportRecipe(initial, { version: 1, steps: "nope" }),
    (error) => isStemExportError(error) && error.code === STEM_EXPORT_ERROR_CODES.INVALID_RECIPE,
  );
});

test("MCP/레시피 경계: runStemExportRecipe가 UI·계획·직렬화와 같은 결과를 반환", () => {
  let state = makeState();
  state = setStemExportTiming(state, { tailMs: 600 });
  state = setStemExportGroupMuted(state, "effects", true);

  const uiDirect = getStemExportUi(state);
  const uiRecipe = runStemExportRecipe({ action: "query", state });
  assert.deepEqual(uiRecipe, uiDirect);

  const planDirect = buildStemExportPlan(state);
  const planRecipe = runStemExportRecipe({ action: "plan", state: serializeStemExportState(state) });
  assert.deepEqual(planRecipe, planDirect);

  const assignments = runStemExportRecipe({ action: "assignments", state });
  assert.deepEqual(assignments, analyzeStemExportAssignments(state));

  const filenames = runStemExportRecipe({ action: "filenames", state });
  assert.equal(filenames.items.length, 3);

  const serialized = runStemExportRecipe({ action: "serialize", state });
  assert.equal(serialized, serializeStemExportState(state));
  const restored = runStemExportRecipe({ action: "deserialize", state: serialized });
  assert.deepEqual(restored, state);

  const snapshot = runStemExportRecipe({ action: "snapshot", state });
  const restoredSnapshot = runStemExportRecipe({ action: "restore", snapshot });
  assert.deepEqual(restoredSnapshot, { ...state, undo: null });

  const commandResult = runStemExportRecipe({
    action: "command",
    state,
    command: { type: "setGroupSolo", groupId: "music", solo: true },
  });
  assert.equal(commandResult.groups.find((g) => g.id === "music").solo, true);

  const recipeResult = runStemExportRecipe({
    action: "recipe",
    state,
    recipe: { version: 1, steps: [{ type: "setFormat", format: "mp3" }] },
  });
  assert.equal(recipeResult.format, "mp3");

  const created = runStemExportRecipe({
    action: "create",
    options: { projectName: "mcp", tracks: [{ id: "a1" }], assignments: { dialogue: ["a1"] } },
  });
  assert.equal(created.projectName, "mcp");

  const queueItems = runStemExportRecipe({ action: "queueItems", state });
  assert.deepEqual(queueItems, toStemExportQueueItems(planDirect));
  assert.equal(runStemExportRecipe({ action: "loudnessHandoff", state }), null);
  assert.equal(runStemExportRecipe({ action: "loudnessHandoff", state: makeState({ loudness: { preset: "youtube" } }) }).preset, "youtube");

  const ops = describeStemExportOperations();
  assert.equal(ops.moduleId, "audio-stem-export-ui");
  assert.equal(ops.tool, "monta_audio_stem_export");
  assert.ok(ops.actions.some((a) => a.action === "plan"));
  assert.ok(ops.commands.includes("assignTrack"));
  assert.deepEqual(runStemExportRecipe({ action: "operations" }), ops);
  assert.equal(runStemExportRecipe({ action: "platform" }).target, "darwin");

  assert.throws(
    () => runStemExportRecipe({ action: "unknown", state }),
    (error) => isStemExportError(error) && error.code === STEM_EXPORT_ERROR_CODES.INVALID_ACTION,
  );
  assert.throws(() => runStemExportRecipe(null), TypeError);
});

test("오류 계약: StemExportError는 code/details를 보존하고 isStemExportError로 판별", () => {
  try {
    defineStemExportGroup(makeState(), { id: "dialogue", role: "dialogue" });
    assert.fail("expected error");
  } catch (error) {
    assert.equal(error instanceof StemExportError, true);
    assert.equal(isStemExportError(error), true);
    assert.equal(error.code, "DUPLICATE_GROUP_ID");
    assert.equal(error.details.groupId, "dialogue");
    assert.ok(error.message.length > 0);
  }
  assert.equal(isStemExportError(new Error("plain")), false);
  assert.equal(isStemExportError(null), false);
});
