import test from "node:test";
import assert from "node:assert/strict";
import {
  parseVersion,
  isValidVersion,
  compareVersions,
  resolveMigrations,
  migrateParamKeys,
  migrateParamsThroughSteps
} from "./version.mjs";

const preset = {
  version: "2.0.0",
  migrations: [
    { fromVersion: "1.0.0", toVersion: "2.0.0", renames: { blurRadius: "radius", strength: "intensity" } }
  ]
};

test("버전: parseVersion은 다양한 표기를 정규화한다", () => {
  assert.deepEqual(parseVersion("1"), [1, 0, 0]);
  assert.deepEqual(parseVersion("1.2"), [1, 2, 0]);
  assert.deepEqual(parseVersion("v1.2.3"), [1, 2, 3]);
  assert.deepEqual(parseVersion(" 2.0.0 "), [2, 0, 0]);
});

test("버전: parseVersion은 잘못된 형식에 null", () => {
  assert.equal(parseVersion("abc"), null);
  assert.equal(parseVersion("1.2.3.4"), null);
  assert.equal(parseVersion(""), null);
  assert.equal(parseVersion(null), null);
});

test("버전: isValidVersion", () => {
  assert.equal(isValidVersion("1.0.0"), true);
  assert.equal(isValidVersion("1.x"), false);
});

test("버전: compareVersions 순서 비교", () => {
  assert.equal(compareVersions("1.0.0", "2.0.0"), -1);
  assert.equal(compareVersions("2.0.0", "2.0.0"), 0);
  assert.equal(compareVersions("2.1.0", "2.0.9"), 1);
  assert.equal(compareVersions("1", "1.0.0"), 0);
  assert.equal(compareVersions("bad", "1.0.0"), null);
});

test("마이그레이션: 같은 버전은 매핑 없이 통과", () => {
  const r = resolveMigrations(preset, "2.0.0");
  assert.equal(r.ok, true);
  assert.equal(r.reason, "same");
  assert.equal(r.steps.length, 0);
});

test("마이그레이션: 1.0.0 → 2.0.0 단일 단계", () => {
  const r = resolveMigrations(preset, "1.0.0");
  assert.equal(r.ok, true);
  assert.equal(r.reason, "migrated");
  assert.equal(r.steps.length, 1);
  assert.deepEqual(r.steps[0].renames, { blurRadius: "radius", strength: "intensity" });
});

test("마이그레이션: 체인 1.0.0 → 1.5.0 → 2.0.0", () => {
  const chained = {
    version: "2.0.0",
    migrations: [
      { fromVersion: "1.0.0", toVersion: "1.5.0", renames: { blurRadius: "radiusPx" } },
      { fromVersion: "1.5.0", toVersion: "2.0.0", renames: { radiusPx: "radius" } }
    ]
  };
  const r = resolveMigrations(chained, "1.0.0");
  assert.equal(r.ok, true);
  assert.equal(r.steps.length, 2);
  const migrated = migrateParamsThroughSteps({ blurRadius: 12 }, r.steps);
  assert.deepEqual(migrated.params, { radius: 12 });
  assert.equal(migrated.applied.length, 2);
  assert.equal(migrated.applied[0].from, "blurRadius");
  assert.equal(migrated.applied[1].to, "radius");
});

test("마이그레이션: 주 버전 와일드카드 1.x 매핑", () => {
  const wildcard = {
    version: "2.0.0",
    migrations: [
      { fromVersion: "1.x", toVersion: "2.0.0", renames: { old: "new" } }
    ]
  };
  const r = resolveMigrations(wildcard, "1.4.2");
  assert.equal(r.ok, true);
  assert.equal(r.steps.length, 1);
});

test("마이그레이션: 매핑 경로가 없으면 missing", () => {
  const r = resolveMigrations(preset, "0.9.0");
  assert.equal(r.ok, false);
  assert.equal(r.reason, "missing");
});

test("마이그레이션: 소스가 프리셋보다 최신이면 too-new", () => {
  const r = resolveMigrations(preset, "3.0.0");
  assert.equal(r.ok, false);
  assert.equal(r.reason, "too-new");
});

test("마이그레이션: 잘못된 버전 형식은 invalid-version", () => {
  const r = resolveMigrations(preset, "1.x.y");
  assert.equal(r.ok, false);
  assert.equal(r.reason, "invalid-version");
});

test("마이그레이션: 순환 매핑은 cycle", () => {
  const cyclic = {
    version: "3.0.0",
    migrations: [
      { fromVersion: "1.0.0", toVersion: "2.0.0", renames: {} },
      { fromVersion: "2.0.0", toVersion: "1.0.0", renames: {} }
    ]
  };
  const r = resolveMigrations(cyclic, "1.0.0");
  assert.equal(r.ok, false);
  assert.equal(r.reason, "cycle");
});

test("키 매핑: 구버전 이름을 현재 이름으로 바꾸고 기록한다", () => {
  const r = migrateParamKeys(
    { blurRadius: 20, strength: 0.8, quality: "high" },
    { blurRadius: "radius", strength: "intensity" }
  );
  assert.deepEqual(r.params, { radius: 20, intensity: 0.8, quality: "high" });
  assert.deepEqual(r.applied, [
    { from: "blurRadius", to: "radius" },
    { from: "strength", to: "intensity" }
  ]);
  assert.equal(r.conflicts.length, 0);
});

test("키 매핑: 구버전 이름과 현재 이름이 동시에 있으면 충돌하고 현재 이름을 우선한다", () => {
  const r = migrateParamKeys({ blurRadius: 20, radius: 30 }, { blurRadius: "radius" });
  assert.equal(r.conflicts.length, 1);
  assert.equal(r.conflicts[0].existingFrom, "blurRadius");
  assert.equal(r.conflicts[0].from, "radius");
  assert.equal(r.conflicts[0].to, "radius");
  assert.equal(r.params.radius, 30);
});

test("키 매핑: 매핑에 없는 키는 그대로 둔다", () => {
  const r = migrateParamKeys({ radius: 10, label: "x" }, { blurRadius: "radius" });
  assert.deepEqual(r.params, { radius: 10, label: "x" });
  assert.equal(r.applied.length, 0);
});
