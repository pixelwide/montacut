// 프리셋 버전 비교·구버전 파라미터 이름 매핑 (의존성 없는 순수 모듈)

/**
 * "1", "1.2", "1.2.3", "v1.2.3" 형태를 [major, minor, patch]로 파싱한다.
 * 형식이 어긋나면 null.
 */
export function parseVersion(version) {
  if (typeof version !== "string") return null;
  const cleaned = version.trim().replace(/^v/i, "");
  if (cleaned === "") return null;
  const parts = cleaned.split(".");
  if (parts.length > 3) return null;
  const numbers = [];
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return null;
    numbers.push(Number(part));
  }
  while (numbers.length < 3) numbers.push(0);
  return numbers;
}

export function isValidVersion(version) {
  return parseVersion(version) !== null;
}

/** a < b -> -1, a === b -> 0, a > b -> 1. 파싱 불가면 null. */
export function compareVersions(a, b) {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  if (!pa || !pb) return null;
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] < pb[i]) return -1;
    if (pa[i] > pb[i]) return 1;
  }
  return 0;
}

function migrationMatches(migration, currentVersion) {
  if (typeof migration.fromVersion !== "string") return false;
  const pattern = migration.fromVersion.trim();
  if (pattern === currentVersion) return true;
  // "1.x" 또는 "1" 형태의 주 버전 와일드카드 지원
  const wildcard = /^v?(\d+)(?:\.x)?$/i.exec(pattern);
  if (wildcard) {
    const parsedCurrent = parseVersion(currentVersion);
    return parsedCurrent !== null && parsedCurrent[0] === Number(wildcard[1]);
  }
  const parsedPattern = parseVersion(pattern);
  const parsedCurrent = parseVersion(currentVersion);
  if (parsedPattern && parsedCurrent) {
    return compareVersions(pattern, currentVersion) === 0;
  }
  return false;
}

/**
 * fromVersion에서 preset.version까지 적용할 마이그레이션 단계를 찾는다.
 * 반환: { ok, reason, steps: [{ fromVersion, toVersion, renames }] }
 * reason: "same" | "migrated" | "too-new" | "missing" | "invalid-version" | "cycle"
 */
export function resolveMigrations(preset, fromVersion) {
  const targetVersion = preset?.version ?? "1.0.0";
  const migrations = Array.isArray(preset?.migrations) ? preset.migrations : [];

  if (!isValidVersion(fromVersion)) {
    return { ok: false, reason: "invalid-version", steps: [] };
  }
  if (!isValidVersion(targetVersion)) {
    return { ok: false, reason: "invalid-version", steps: [] };
  }
  if (compareVersions(fromVersion, targetVersion) === 0) {
    return { ok: true, reason: "same", steps: [] };
  }
  if (compareVersions(fromVersion, targetVersion) > 0) {
    return { ok: false, reason: "too-new", steps: [] };
  }

  const steps = [];
  const visited = new Set();
  let current = fromVersion;

  for (let i = 0; i < 32; i += 1) {
    if (visited.has(current)) {
      return { ok: false, reason: "cycle", steps };
    }
    visited.add(current);

    const candidates = migrations.filter(
      (m) => m !== null && typeof m === "object" && migrationMatches(m, current)
    );
    if (candidates.length === 0) {
      return { ok: false, reason: "missing", steps };
    }
    // 정확히 일치하는 fromVersion을 우선한다.
    const exact = candidates.find((m) => m.fromVersion === current);
    const migration = exact ?? candidates[0];
    const renames =
      migration.renames && typeof migration.renames === "object" && !Array.isArray(migration.renames)
        ? migration.renames
        : {};
    const nextVersion =
      typeof migration.toVersion === "string" && migration.toVersion !== ""
        ? migration.toVersion
        : targetVersion;

    if (!isValidVersion(nextVersion)) {
      return { ok: false, reason: "invalid-version", steps };
    }

    steps.push({
      fromVersion: current,
      toVersion: nextVersion,
      renames: { ...renames }
    });

    if (compareVersions(nextVersion, targetVersion) === 0) {
      return { ok: true, reason: "migrated", steps };
    }
    if (compareVersions(nextVersion, targetVersion) > 0) {
      return { ok: false, reason: "missing", steps };
    }
    if (compareVersions(nextVersion, current) <= 0) {
      return { ok: false, reason: "cycle", steps };
    }
    current = nextVersion;
  }

  return { ok: false, reason: "cycle", steps };
}

/**
 * 파라미터 키에 이름 변경 매핑 하나를 적용한다.
 * 같은 대상 키로 두 파라미터가 충돌하면 conflicts에 기록하고,
 * 현재 버전 이름(키 자체가 대상 이름)을 우선 보존한다.
 */
export function migrateParamKeys(params, renames) {
  const result = {};
  const applied = [];
  const conflicts = [];
  const sourceByTarget = new Map();

  for (const key of Object.keys(params)) {
    const target = Object.prototype.hasOwnProperty.call(renames, key) ? renames[key] : key;
    const value = params[key];

    if (!Object.prototype.hasOwnProperty.call(result, target)) {
      result[target] = value;
      sourceByTarget.set(target, key);
      if (target !== key) {
        applied.push({ from: key, to: target });
      }
      continue;
    }

    conflicts.push({
      from: key,
      to: target,
      existingFrom: sourceByTarget.get(target),
      existingValue: result[target],
      value
    });

    // 현재 버전의 정식 이름이면 기존 매핑 값을 대체한다.
    if (key === target) {
      result[target] = value;
      sourceByTarget.set(target, key);
    }
  }

  return { params: result, applied, conflicts };
}

/**
 * 여러 마이그레이션 단계를 순서대로 적용한다.
 */
export function migrateParamsThroughSteps(params, steps) {
  let current = { ...params };
  const applied = [];
  const conflicts = [];

  for (const step of steps) {
    const migrated = migrateParamKeys(current, step.renames ?? {});
    current = migrated.params;
    for (const item of migrated.applied) {
      applied.push({ ...item, fromVersion: step.fromVersion, toVersion: step.toVersion });
    }
    for (const item of migrated.conflicts) {
      conflicts.push({ ...item, fromVersion: step.fromVersion, toVersion: step.toVersion });
    }
  }

  return { params: current, applied, conflicts };
}
