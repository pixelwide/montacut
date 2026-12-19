import { round6, compareId } from "./constants.mjs";
import { REASON_CODES } from "./reason-codes.mjs";
import { jaccardSimilarity } from "./ranking.mjs";
import { intervalsOverlap } from "./locks.mjs";

export function collectRequiredTags(target) {
  const seen = new Set();
  const tags = [];
  for (const segment of target?.segments ?? []) {
    for (const tag of segment.requiredTags ?? []) {
      if (!seen.has(tag)) {
        seen.add(tag);
        tags.push(tag);
      }
    }
  }
  return tags;
}

function resolvePlanItems(plan, clipsById) {
  const items = [];
  const unresolvedClipIds = [];
  const rawItems = Array.isArray(plan?.items) ? plan.items : [];
  for (const raw of rawItems) {
    const clip = clipsById.get(raw?.clipId);
    if (!clip) {
      unresolvedClipIds.push(raw?.clipId ?? null);
      continue;
    }
    const startMs = raw.startMs ?? raw.timelineStartMs;
    const endMs = raw.endMs ?? raw.timelineEndMs;
    const validInterval = Number.isFinite(startMs) && Number.isFinite(endMs);
    items.push({
      clipId: clip.id,
      clip,
      startMs: validInterval ? startMs : null,
      endMs: validInterval ? endMs : null,
      durationMs: validInterval ? Math.max(0, endMs - startMs) : 0,
    });
  }
  return { items, unresolvedClipIds };
}

export function computePlanMetrics(plan, { clipsById, target, locks = [] }) {
  const { items, unresolvedClipIds } = resolvePlanItems(plan, clipsById);

  const totalDurationMs = items.reduce((sum, item) => sum + item.durationMs, 0);
  const targetDurationMs = target?.targetDurationMs ?? 0;
  const durationErrorMs = totalDurationMs - targetDurationMs;
  const absDurationErrorMs = Math.abs(durationErrorMs);

  const requiredTags = collectRequiredTags(target);
  const coveredTags = requiredTags.filter((tag) =>
    items.some((item) => (item.clip.tags ?? []).includes(tag))
  );
  const missingTags = requiredTags.filter((tag) => !coveredTags.includes(tag));
  const tagCoverage = requiredTags.length === 0 ? 1 : coveredTags.length / requiredTags.length;

  let duplicateClipIdCount = 0;
  const seenClipIds = new Set();
  for (const item of items) {
    if (seenClipIds.has(item.clipId)) duplicateClipIdCount += 1;
    else seenClipIds.add(item.clipId);
  }

  let adjacentSamePlaceCount = 0;
  let adjacentPersonOverlapCount = 0;
  for (let i = 1; i < items.length; i += 1) {
    const prev = items[i - 1];
    const curr = items[i];
    if (prev.clip.place && prev.clip.place === curr.clip.place) {
      adjacentSamePlaceCount += 1;
    }
    if (jaccardSimilarity(prev.clip.people ?? [], curr.clip.people ?? []) > 0) {
      adjacentPersonOverlapCount += 1;
    }
  }

  const duplicationCount =
    duplicateClipIdCount + adjacentSamePlaceCount + adjacentPersonOverlapCount;

  const lockViolations = [];
  for (const lock of locks ?? []) {
    const lockItems = items.filter((item) => item.clipId === lock.clipId);
    if (lockItems.length === 0) {
      lockViolations.push({
        lockId: lock.id,
        clipId: lock.clipId,
        code: "LOCK_VIOLATION_MISSING",
        message: REASON_CODES.LOCK_VIOLATION_MISSING.message,
      });
    } else {
      const preserved = lockItems.some(
        (item) => item.startMs === lock.startMs && item.endMs === lock.endMs
      );
      if (!preserved) {
        lockViolations.push({
          lockId: lock.id,
          clipId: lock.clipId,
          code: "LOCK_VIOLATION_MOVED",
          message: REASON_CODES.LOCK_VIOLATION_MOVED.message,
        });
      }
    }

    for (const item of items) {
      const isPreservedLockItem =
        item.clipId === lock.clipId &&
        item.startMs === lock.startMs &&
        item.endMs === lock.endMs;
      if (isPreservedLockItem) continue;
      if (
        item.startMs !== null &&
        item.endMs !== null &&
        intervalsOverlap(item.startMs, item.endMs, lock.startMs, lock.endMs)
      ) {
        lockViolations.push({
          lockId: lock.id,
          clipId: item.clipId,
          code: "LOCK_VIOLATION_OVERLAP",
          message: REASON_CODES.LOCK_VIOLATION_OVERLAP.message,
        });
      }
    }
  }

  return {
    planName: plan?.name ?? null,
    itemCount: items.length,
    unresolvedClipIds,
    totalDurationMs,
    durationErrorMs,
    absDurationErrorMs,
    tagCoverage: round6(tagCoverage),
    coveredTags,
    missingTags,
    duplication: {
      duplicateClipIdCount,
      adjacentSamePlaceCount,
      adjacentPersonOverlapCount,
      duplicationCount,
    },
    lockViolations,
    lockViolationCount: lockViolations.length,
  };
}

function decideBetter(aValue, bValue, direction) {
  if (aValue === bValue) return "동등";
  if (direction === "higher") return aValue > bValue ? "A" : "B";
  return aValue < bValue ? "A" : "B";
}

export function comparePlans(planA, planB, context) {
  const metricsA = computePlanMetrics(planA, context);
  const metricsB = computePlanMetrics(planB, context);

  const rows = [
    {
      key: "tagCoverage",
      label: "태그 커버리지",
      aValue: metricsA.tagCoverage,
      bValue: metricsB.tagCoverage,
      a: `${Math.round(metricsA.tagCoverage * 100)}%`,
      b: `${Math.round(metricsB.tagCoverage * 100)}%`,
      direction: "higher",
      better: decideBetter(metricsA.tagCoverage, metricsB.tagCoverage, "higher"),
    },
    {
      key: "absDurationErrorMs",
      label: "총 길이 오차",
      aValue: metricsA.absDurationErrorMs,
      bValue: metricsB.absDurationErrorMs,
      a: `${metricsA.absDurationErrorMs}ms`,
      b: `${metricsB.absDurationErrorMs}ms`,
      direction: "lower",
      better: decideBetter(metricsA.absDurationErrorMs, metricsB.absDurationErrorMs, "lower"),
    },
    {
      key: "duplicationCount",
      label: "중복도",
      aValue: metricsA.duplication.duplicationCount,
      bValue: metricsB.duplication.duplicationCount,
      a: `${metricsA.duplication.duplicationCount}건`,
      b: `${metricsB.duplication.duplicationCount}건`,
      direction: "lower",
      better: decideBetter(
        metricsA.duplication.duplicationCount,
        metricsB.duplication.duplicationCount,
        "lower"
      ),
    },
    {
      key: "lockViolationCount",
      label: "잠금 위반 수",
      aValue: metricsA.lockViolationCount,
      bValue: metricsB.lockViolationCount,
      a: `${metricsA.lockViolationCount}건`,
      b: `${metricsB.lockViolationCount}건`,
      direction: "lower",
      better: decideBetter(metricsA.lockViolationCount, metricsB.lockViolationCount, "lower"),
    },
  ];

  let aWins = 0;
  let bWins = 0;
  let ties = 0;
  for (const row of rows) {
    if (row.better === "A") aWins += 1;
    else if (row.better === "B") bWins += 1;
    else ties += 1;
  }

  const recommended = aWins > bWins ? "A" : bWins > aWins ? "B" : "동등";

  return {
    rows,
    metricsA,
    metricsB,
    summary: { aWins, bWins, ties, recommended },
  };
}

export function sortClipIds(ids = []) {
  return [...ids].sort(compareId);
}
