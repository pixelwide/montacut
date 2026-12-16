/**
 * Fuzz runner: deterministic run loop, failure replay, shrink and JSON report.
 */

import { createRng } from './rng.mjs';
import {
  BASE_PROJECT_REL,
  checkInvariants,
  cloneProject,
  loadBaseProject,
  uniqueViolationKinds,
} from './model.mjs';
import { applyCommand } from './commands.mjs';
import { createGeneratorState, generateCommand, makeFaultCommand } from './generator.mjs';
import { shrinkCommands } from './shrink.mjs';

export const REPORT_SCHEMA_VERSION = 1;
export const HARNESS_NAME = 'montacut-ir-command-fuzz';
export const FAULT_KINDS = ['overlap', 'lock', 'length', 'reference'];

function runSeedFor(seed, runIndex, runs) {
  return runs === 1 ? seed : `${seed}:run:${runIndex}`;
}

/**
 * Replay a command sequence from a base project.
 * Invalid commands are rejected and leave state unchanged; accepted commands
 * are checked against invariants after every step.
 */
export function replayCommands(baseProject, commands) {
  let project = cloneProject(baseProject);
  for (let i = 0; i < commands.length; i += 1) {
    const previous = project;
    const result = applyCommand(project, commands[i]);
    if (!result.accepted) continue;
    project = result.project;
    const inv = checkInvariants(project, {
      before: previous,
      command: commands[i],
      directClipIds: result.directClipIds,
    });
    if (!inv.ok) {
      return {
        ok: false,
        failingIndex: i,
        violations: inv.violations,
        project,
        commands: commands.slice(0, i + 1),
      };
    }
  }
  return {
    ok: true,
    failingIndex: null,
    violations: [],
    project,
    commands,
  };
}

function makeShrinkPredicate(originalViolations) {
  const originalKinds = new Set(originalViolations.map((v) => v.kind));
  if (originalKinds.size === 0) return (result) => result.ok === false;
  return (result) =>
    result !== null &&
    result !== undefined &&
    result.ok === false &&
    result.violations.some((v) => originalKinds.has(v.kind));
}

/**
 * Run seeded fuzz campaigns against the IR command model.
 *
 * @param {object} [options]
 * @param {number|string} [options.seed=20261215]
 * @param {number} [options.steps=80]
 * @param {number} [options.runs=5]
 * @param {string|null} [options.fault=null] inject one CorruptState command per run
 * @param {boolean} [options.shrink=true]
 * @param {object} [options.baseProject] decoded IR project override
 */
export function runFuzz(options = {}) {
  const seed = options.seed ?? 20261215;
  const steps = options.steps ?? 80;
  const runs = options.runs ?? 5;
  const fault = options.fault ?? null;
  const doShrink = options.shrink ?? true;
  if (!Number.isInteger(steps) || steps < 0) throw new RangeError('steps must be a non-negative integer');
  if (!Number.isInteger(runs) || runs < 1) throw new RangeError('runs must be a positive integer');
  if (fault !== null && !FAULT_KINDS.includes(fault)) {
    throw new Error(`unknown fault kind: ${fault} (expected ${FAULT_KINDS.join('|')})`);
  }
  const baseProject = options.baseProject ?? loadBaseProject();

  const report = {
    schema_version: REPORT_SCHEMA_VERSION,
    harness: HARNESS_NAME,
    seed,
    steps,
    runs,
    fault,
    base_project: options.baseProjectPath ?? BASE_PROJECT_REL,
    ok: true,
    stats: {
      total_commands: 0,
      accepted: 0,
      rejected: 0,
      by_type: {},
      accepted_by_type: {},
    },
    runs_summary: [],
    failures: [],
  };

  for (let runIndex = 0; runIndex < runs; runIndex += 1) {
    const runSeed = runSeedFor(seed, runIndex, runs);
    const rng = createRng(runSeed);
    const generatorState = createGeneratorState(baseProject);
    let project = cloneProject(baseProject);
    const commands = [];
    let failure = null;
    let runAccepted = 0;
    let runRejected = 0;
    const faultStep = fault !== null && steps > 0 ? rng.int(0, steps - 1) : -1;

    for (let step = 0; step < steps; step += 1) {
      let command;
      if (fault !== null && step === faultStep) {
        command = makeFaultCommand(project, rng, fault);
      } else {
        command = generateCommand(project, rng, generatorState);
      }
      commands.push(command);
      report.stats.by_type[command.type] = (report.stats.by_type[command.type] ?? 0) + 1;

      const previous = project;
      const result = applyCommand(project, command);
      if (result.accepted) {
        project = result.project;
        runAccepted += 1;
        report.stats.accepted += 1;
        report.stats.accepted_by_type[command.type] = (report.stats.accepted_by_type[command.type] ?? 0) + 1;
        const inv = checkInvariants(project, {
          before: previous,
          command,
          directClipIds: result.directClipIds,
        });
        if (!inv.ok) {
          failure = {
            step,
            violations: inv.violations,
          };
          break;
        }
      } else {
        runRejected += 1;
        report.stats.rejected += 1;
      }
    }

    report.stats.total_commands += commands.length;
    const runSummary = {
      run_index: runIndex,
      seed: runSeed,
      commands: commands.length,
      accepted: runAccepted,
      rejected: runRejected,
      failure: failure !== null,
      failure_kinds: failure ? uniqueViolationKinds(failure.violations) : [],
    };
    report.runs_summary.push(runSummary);

    if (failure) {
      report.ok = false;
      const originalReplay = replayCommands(baseProject, commands);
      const originalViolations = originalReplay.violations.length
        ? originalReplay.violations
        : failure.violations;
      let shrunk = {
        commands,
        result: originalReplay,
        attempts: 0,
        reduced: false,
      };
      if (doShrink) {
        shrunk = shrinkCommands(commands, (candidate) => replayCommands(baseProject, candidate), {
          isFailure: makeShrinkPredicate(originalViolations),
        });
      }
      report.failures.push({
        run_index: runIndex,
        seed: runSeed,
        step: failure.step,
        failure_kinds: uniqueViolationKinds(originalViolations),
        original_command_count: commands.length,
        shrunk_command_count: shrunk.commands.length,
        shrink_attempts: shrunk.attempts,
        original_commands: commands,
        shrunk_commands: shrunk.commands,
        violations: originalViolations,
        shrunk_violations: shrunk.result.violations,
        shrunk_replay_ok: shrunk.result.ok,
      });
    }
  }

  return report;
}

export function formatReportText(report) {
  const lines = [];
  if (report.ok) {
    lines.push(
      `IR_FUZZ_OK seed=${report.seed} runs=${report.runs} steps=${report.steps} ` +
        `commands=${report.stats.total_commands} accepted=${report.stats.accepted} rejected=${report.stats.rejected}`
    );
  } else {
    lines.push(
      `IR_FUZZ_FAIL seed=${report.seed} runs=${report.runs} steps=${report.steps} ` +
        `failures=${report.failures.length} commands=${report.stats.total_commands} ` +
        `accepted=${report.stats.accepted} rejected=${report.stats.rejected}`
    );
    for (const failure of report.failures) {
      lines.push(
        `  run=${failure.run_index} step=${failure.step} kinds=${failure.failure_kinds.join(',')} ` +
          `original=${failure.original_command_count} shrunk=${failure.shrunk_command_count}`
      );
      for (const cmd of failure.shrunk_commands) {
        lines.push(`    ${JSON.stringify(cmd)}`);
      }
    }
  }
  const types = Object.entries(report.stats.by_type)
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([type, count]) => `${type}:${count}`)
    .join(' ');
  lines.push(`types: ${types}`);
  return lines.join('\n');
}
