/**
 * Deterministic delta-debugging shrinker for failing command sequences.
 * Replays from the base project and keeps the failure predicate true while
 * removing chunks and then individual commands until 1-minimal.
 */

export function shrinkCommands(commands, replay, options = {}) {
  const isFailure =
    options.isFailure ??
    ((result) => result !== null && result !== undefined && result.ok === false);

  let current = [...commands];
  let currentResult = replay(current);
  const originalLength = current.length;
  let attempts = 0;
  if (!isFailure(currentResult)) {
    return { commands: current, result: currentResult, attempts, reduced: false };
  }

  const testCandidate = (candidate) => {
    if (candidate.length === current.length) return false;
    attempts += 1;
    const result = replay(candidate);
    if (isFailure(result)) {
      current = candidate;
      currentResult = result;
      return true;
    }
    return false;
  };

  let n = 2;
  while (current.length > 0) {
    let reduced = false;
    const chunkSize = Math.max(1, Math.ceil(current.length / n));
    for (let start = 0; start < current.length; start += chunkSize) {
      const end = Math.min(current.length, start + chunkSize);
      const candidate = [...current.slice(0, start), ...current.slice(end)];
      if (testCandidate(candidate)) {
        reduced = true;
        n = Math.max(2, n - 1);
        break;
      }
    }
    if (reduced) continue;

    if (n >= current.length) {
      // Single-command removal pass (guarantees 1-minimality).
      let removed = false;
      for (let i = 0; i < current.length; i += 1) {
        const candidate = [...current.slice(0, i), ...current.slice(i + 1)];
        if (testCandidate(candidate)) {
          removed = true;
          break;
        }
      }
      if (removed) {
        n = 2;
        continue;
      }
      break;
    }
    n = Math.min(current.length, n * 2);
  }

  return {
    commands: current,
    result: currentResult,
    attempts,
    reduced: current.length < originalLength,
  };
}
