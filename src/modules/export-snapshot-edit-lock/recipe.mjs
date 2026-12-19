// export-snapshot-edit-lock/recipe.mjs
// AI/CLI가 API·레시피로 같은 상태를 조회·전이할 수 있게 하는 순수 연산 계층.
// 모든 연산은 state.mjs / diff.mjs / platform.mjs 의 순수 함수를 그대로 호출한다.

import {
  EXPORT_SNAPSHOT_ERROR_CODES,
  EXPORT_SNAPSHOT_STATUSES,
} from './constants.mjs';
import { failExportSnapshot } from './errors.mjs';
import { summarizeExportSnapshotDiff } from './diff.mjs';
import { getExportSnapshotPlatformInfo } from './platform.mjs';
import { isExportSnapshotPlainObject } from './project-shape.mjs';
import {
  assertExportSnapshotState,
  cancelExportSnapshot,
  completeExportSnapshot,
  createExportSnapshotState,
  deserializeExportSnapshotState,
  dismissExportSnapshot,
  noteExportSnapshotEdit,
  queryExportSnapshotState,
  serializeExportSnapshotState,
  startExportSnapshot,
} from './state.mjs';

function opDescriptor(op, summary, from, to, params) {
  return Object.freeze({
    op,
    summary,
    from: Object.freeze([...from]),
    to,
    params: Object.freeze([...params]),
  });
}

export const EXPORT_SNAPSHOT_OPERATIONS = Object.freeze([
  opDescriptor(
    'start',
    '내보내기 시작 시점의 프로젝트 스냅샷을 고정하고 렌더 상태로 전이',
    ['idle', 'completed', 'cancelled'],
    'rendering',
    ['project', 'exportId?', 'now?', 'format?', 'outputPath?', 'options?', 'pathStyle?', 'encoderProfile?', 'shortcutProfile?'],
  ),
  opDescriptor(
    'edit',
    '렌더 중 편집 발생을 기록하고 스냅샷 대비 차이를 갱신(스냅샷은 불변)',
    ['rendering'],
    'rendering',
    ['project', 'now?', 'description?'],
  ),
  opDescriptor(
    'complete',
    '렌더 완료 후 현재 프로젝트와 스냅샷의 차이 요약을 확정',
    ['rendering'],
    'completed',
    ['currentProject?', 'now?', 'ok?', 'outputPath?'],
  ),
  opDescriptor(
    'cancel',
    '내보내기 취소 및 시작 시점 스냅샷 폐기',
    ['rendering'],
    'cancelled',
    ['now?', 'reason?'],
  ),
  opDescriptor(
    'dismiss',
    '완료/취소 결과를 닫고 대기 상태로 복귀(스냅샷 정리)',
    ['idle', 'completed', 'cancelled'],
    'idle',
    ['now?'],
  ),
  opDescriptor(
    'query',
    '현재 상태·안내 문구·차이 요약 조회(상태 변경 없음)',
    EXPORT_SNAPSHOT_STATUSES,
    'unchanged',
    ['now?', 'currentProject?'],
  ),
]);

export function describeExportSnapshotOperations() {
  return EXPORT_SNAPSHOT_OPERATIONS.map((operation) => ({
    ...operation,
    from: [...operation.from],
    params: [...operation.params],
  }));
}

export function applyExportSnapshotCommand(state, command) {
  const s = assertExportSnapshotState(state);
  if (!isExportSnapshotPlainObject(command)) {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_COMMAND, 'command must be a plain object');
  }
  const op = command.op;
  if (typeof op !== 'string' || !EXPORT_SNAPSHOT_OPERATIONS.some((operation) => operation.op === op)) {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.UNKNOWN_OP, `unknown op: ${String(op)}`);
  }
  switch (op) {
    case 'start':
      return startExportSnapshot(s, {
        project: command.project,
        exportId: command.exportId,
        now: command.now,
        format: command.format,
        outputPath: command.outputPath,
        options: command.options,
        pathStyle: command.pathStyle,
        encoderProfile: command.encoderProfile,
        shortcutProfile: command.shortcutProfile,
      });
    case 'edit':
      return noteExportSnapshotEdit(s, {
        project: command.project,
        now: command.now,
        description: command.description,
      });
    case 'complete':
      return completeExportSnapshot(s, {
        currentProject: command.currentProject,
        now: command.now,
        ok: command.ok,
        outputPath: command.outputPath,
      });
    case 'cancel':
      return cancelExportSnapshot(s, { now: command.now, reason: command.reason });
    case 'dismiss':
      return dismissExportSnapshot(s, { now: command.now });
    case 'query':
      return s;
    default:
      failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.UNKNOWN_OP, `unknown op: ${String(op)}`);
  }
}

export function applyExportSnapshotRecipe(state, commands) {
  const s = assertExportSnapshotState(state);
  if (!Array.isArray(commands)) {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_RECIPE, 'commands must be an array');
  }
  return commands.reduce((acc, command) => applyExportSnapshotCommand(acc, command), s);
}

function resolveRecipeState(input) {
  if (input === undefined || input === null) return createExportSnapshotState();
  if (typeof input === 'string') return deserializeExportSnapshotState(input);
  return assertExportSnapshotState(input);
}

export function runExportSnapshotRecipe(recipe = {}) {
  if (!isExportSnapshotPlainObject(recipe)) {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_RECIPE, 'recipe must be a plain object');
  }
  const action = recipe.action;
  if (typeof action !== 'string' || !action.trim()) {
    failExportSnapshot(EXPORT_SNAPSHOT_ERROR_CODES.INVALID_RECIPE, 'recipe.action is required');
  }
  switch (action) {
    case 'start':
      return startExportSnapshot(resolveRecipeState(recipe.state), {
        project: recipe.project,
        exportId: recipe.exportId,
        now: recipe.now,
        format: recipe.format,
        outputPath: recipe.outputPath,
        options: recipe.options,
        pathStyle: recipe.pathStyle,
        encoderProfile: recipe.encoderProfile,
        shortcutProfile: recipe.shortcutProfile,
      });
    case 'edit':
      return noteExportSnapshotEdit(resolveRecipeState(recipe.state), {
        project: recipe.project ?? recipe.currentProject,
        now: recipe.now,
        description: recipe.description,
      });
    case 'complete':
      return completeExportSnapshot(resolveRecipeState(recipe.state), {
        currentProject: recipe.currentProject ?? recipe.project,
        now: recipe.now,
        ok: recipe.ok,
        outputPath: recipe.outputPath,
      });
    case 'cancel':
      return cancelExportSnapshot(resolveRecipeState(recipe.state), {
        now: recipe.now,
        reason: recipe.reason,
      });
    case 'dismiss':
      return dismissExportSnapshot(resolveRecipeState(recipe.state), { now: recipe.now });
    case 'command':
      return applyExportSnapshotCommand(resolveRecipeState(recipe.state), recipe.command);
    case 'recipe':
      return applyExportSnapshotRecipe(resolveRecipeState(recipe.state), recipe.commands);
    case 'query':
      return queryExportSnapshotState(resolveRecipeState(recipe.state), {
        now: recipe.now,
        currentProject: recipe.currentProject,
      });
    case 'serialize':
      return serializeExportSnapshotState(resolveRecipeState(recipe.state));
    case 'deserialize':
      return deserializeExportSnapshotState(recipe.json);
    case 'diff':
      return summarizeExportSnapshotDiff(
        recipe.snapshotProject ?? recipe.before,
        recipe.currentProject ?? recipe.after,
      );
    case 'operations':
      return describeExportSnapshotOperations();
    case 'platform':
      return getExportSnapshotPlatformInfo();
    default:
      failExportSnapshot(
        EXPORT_SNAPSHOT_ERROR_CODES.UNKNOWN_RECIPE_ACTION,
        `unknown recipe action: ${String(action)}`,
      );
  }
}
