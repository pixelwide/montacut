// AI recipe + MCP-style pure function boundary.
// The same pure functions used by the UI are callable by action name.

import {
  STEM_EXPORT_ERROR_CODES,
  STEM_EXPORT_MCP_TOOL,
  STEM_EXPORT_MODULE_ID,
  STEM_EXPORT_ROLES,
  STEM_EXPORT_VERSION,
} from "./constants.mjs";
import { failStemExport } from "./errors.mjs";
import { resolveStemExportFilenames } from "./filename.mjs";
import { getStemExportPlatformInfo } from "./platform.mjs";
import {
  analyzeStemExportAssignments,
  buildStemExportPlan,
  createStemExportLoudnessHandoff,
  getStemExportUi,
  toStemExportQueueItems,
} from "./plan.mjs";
import {
  applyStemExportRecipe,
  createStemExportState,
  deserializeStemExportState,
  executeStemExportCommand,
  restoreStemExportSnapshot,
  serializeStemExportState,
  takeStemExportSnapshot,
  undoStemExportState,
} from "./state.mjs";

const isPlainObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

export const STEM_EXPORT_OPERATIONS = Object.freeze([
  Object.freeze({ action: "create", params: ["options"], description: "새 스템 내보내기 상태 생성" }),
  Object.freeze({ action: "command", params: ["state", "command"], description: "단일 상태 전이 명령 실행" }),
  Object.freeze({ action: "recipe", params: ["state", "recipe"], description: "명령 레시피 순차 실행" }),
  Object.freeze({ action: "plan", params: ["state", "options?"], description: "스템별 포함 트랙·차단 사유·파일명 계획 산출" }),
  Object.freeze({ action: "query", params: ["state", "options?"], description: "UI 모델 조회(plan과 동일 상태)" }),
  Object.freeze({ action: "assignments", params: ["state"], description: "트랙 배정 경고(중복/미배정/빈 그룹) 조회" }),
  Object.freeze({ action: "filenames", params: ["state", "options?"], description: "파일명 규칙·충돌 판정 조회" }),
  Object.freeze({ action: "serialize", params: ["state"], description: "상태 JSON 직렬화" }),
  Object.freeze({ action: "deserialize", params: ["state"], description: "상태 JSON 복원" }),
  Object.freeze({ action: "snapshot", params: ["state"], description: "되돌리기 스냅샷 생성" }),
  Object.freeze({ action: "restore", params: ["snapshot"], description: "되돌리기 스냅샷 복원" }),
  Object.freeze({ action: "undo", params: ["state"], description: "마지막 변경 되돌리기" }),
  Object.freeze({ action: "queueItems", params: ["state|plan", "options?"], description: "기존 export-queue-ui 항목으로 변환" }),
  Object.freeze({ action: "loudnessHandoff", params: ["state|plan", "options?"], description: "기존 loudness-normalize-ui 인계 데이터" }),
  Object.freeze({ action: "operations", params: [], description: "지원 액션 목록" }),
  Object.freeze({ action: "platform", params: [], description: "맥 기준 플랫폼 경계 정보" }),
]);

export const STEM_EXPORT_COMMAND_TYPES = Object.freeze([
  "defineGroup",
  "updateGroup",
  "removeGroup",
  "addTrack",
  "updateTrack",
  "removeTrack",
  "assignTrack",
  "unassignTrack",
  "setTrackGroups",
  "setGroupMuted",
  "setGroupSolo",
  "setGroupMix",
  "setTiming",
  "setFilenameRule",
  "setExistingFiles",
  "setFormat",
  "setProjectName",
  "setTimelineDuration",
  "setOutputDir",
  "setLoudness",
  "undo",
  "clearUndo",
]);

export function describeStemExportOperations() {
  return Object.freeze({
    moduleId: STEM_EXPORT_MODULE_ID,
    tool: STEM_EXPORT_MCP_TOOL,
    version: STEM_EXPORT_VERSION,
    roles: STEM_EXPORT_ROLES,
    actions: STEM_EXPORT_OPERATIONS,
    commands: STEM_EXPORT_COMMAND_TYPES,
  });
}

function isPlanLike(value) {
  return (
    isPlainObject(value) &&
    Array.isArray(value.stems) &&
    Array.isArray(value.queueItems) &&
    typeof value.projectName === "string"
  );
}

function readStateInput(stateInput) {
  if (stateInput === undefined) {
    throw new TypeError("state is required for this action");
  }
  return typeof stateInput === "string"
    ? deserializeStemExportState(stateInput)
    : stateInput;
}

export function runStemExportRecipe(recipe) {
  if (!isPlainObject(recipe)) throw new TypeError("recipe must be an object");
  const action = recipe.action ?? "query";
  switch (action) {
    case "create":
      return createStemExportState(recipe.options ?? recipe.params ?? recipe);
    case "command":
      return executeStemExportCommand(readStateInput(recipe.state), recipe.command);
    case "recipe":
      return applyStemExportRecipe(
        readStateInput(recipe.state),
        recipe.recipe ?? recipe.steps,
      );
    case "plan":
      return buildStemExportPlan(readStateInput(recipe.state), recipe.options ?? {});
    case "query":
    case "ui":
      return getStemExportUi(readStateInput(recipe.state), recipe.options ?? {});
    case "assignments":
      return analyzeStemExportAssignments(readStateInput(recipe.state));
    case "filenames":
      return resolveStemExportFilenames(readStateInput(recipe.state), recipe.options ?? {});
    case "serialize":
      return serializeStemExportState(readStateInput(recipe.state));
    case "deserialize":
      return deserializeStemExportState(recipe.stateJson ?? recipe.json ?? recipe.state);
    case "snapshot":
      return takeStemExportSnapshot(readStateInput(recipe.state));
    case "restore":
      return restoreStemExportSnapshot(recipe.snapshot);
    case "undo":
      return undoStemExportState(readStateInput(recipe.state));
    case "queueItems": {
      const source = recipe.plan ?? readStateInput(recipe.state);
      return toStemExportQueueItems(isPlanLike(source) ? source : source, recipe.options ?? {});
    }
    case "loudnessHandoff": {
      const source = recipe.plan ?? readStateInput(recipe.state);
      return createStemExportLoudnessHandoff(isPlanLike(source) ? source : source, recipe.options ?? {});
    }
    case "operations":
      return describeStemExportOperations();
    case "platform":
      return getStemExportPlatformInfo();
    default:
      failStemExport(
        STEM_EXPORT_ERROR_CODES.INVALID_ACTION,
        `unknown recipe action: ${String(action)}`,
        { action },
      );
  }
}
