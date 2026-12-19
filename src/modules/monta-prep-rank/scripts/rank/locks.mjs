import { makeFinding, REASON_CODES } from "./reason-codes.mjs";
import { compareId } from "./constants.mjs";

export function intervalsOverlap(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd && bStart < aEnd;
}

function regionLabel(kind) {
  switch (kind) {
    case "before-first-lock":
      return "첫 잠금 앞 빈 구간";
    case "between-locks":
      return "잠금 사이 빈 구간";
    case "after-last-lock":
      return "마지막 잠금 뒤 빈 구간";
    default:
      return "잠금 없음(전체 구간)";
  }
}

export function computeFreeRegions(totalDurationMs, locks = []) {
  const sortedLocks = [...(locks ?? [])].sort(
    (a, b) => a.startMs - b.startMs || compareId(a.id, b.id)
  );
  const regions = [];
  const lockCount = sortedLocks.length;
  let cursor = 0;
  let processedLocks = 0;

  const pushRegion = (startMs, endMs, kind) => {
    if (endMs <= startMs) return;
    regions.push({
      index: regions.length,
      startMs,
      endMs,
      durationMs: endMs - startMs,
      kind,
      label: regionLabel(kind),
      autoFillTarget: true,
    });
  };

  for (const lock of sortedLocks) {
    if (lock.startMs > cursor) {
      const kind = processedLocks === 0 ? "before-first-lock" : "between-locks";
      pushRegion(cursor, lock.startMs, kind);
    }
    cursor = Math.max(cursor, lock.endMs);
    processedLocks += 1;
  }

  if (cursor < totalDurationMs) {
    const kind = lockCount === 0 ? "whole-timeline" : "after-last-lock";
    pushRegion(cursor, totalDurationMs, kind);
  }

  return regions;
}

function result(proposal, allowed, code, conflicts = []) {
  const def = REASON_CODES[code];
  const out = {
    proposalId: proposal?.id ?? null,
    type: proposal?.type ?? null,
    allowed,
    level: def.level,
    code,
    message: def.message,
    conflicts: conflicts.map((lock) => lock.id),
  };
  if (proposal?.clipId !== undefined) out.clipId = proposal.clipId;
  return out;
}

export function validateProposal(proposal, locks = [], totalDurationMs = null) {
  if (!proposal || typeof proposal !== "object" || Array.isArray(proposal)) {
    return result(proposal, false, "ERR_INPUT");
  }

  const lockList = Array.isArray(locks) ? locks : [];
  const targetLock =
    typeof proposal.lockId === "string"
      ? lockList.find((lock) => lock.id === proposal.lockId) ?? null
      : null;

  if (proposal.type === "move") {
    if (!targetLock) {
      return result(proposal, false, "ERR_INPUT");
    }
    const newStart = proposal.newStartMs ?? proposal.startMs ?? targetLock.startMs;
    const newEnd = proposal.newEndMs ?? proposal.endMs ?? targetLock.endMs;
    if (newStart !== targetLock.startMs || newEnd !== targetLock.endMs) {
      return result(proposal, false, "LOCK_MOVE_BLOCKED", [targetLock]);
    }
    return result(proposal, true, "LOCK_PRESERVED", [targetLock]);
  }

  if (proposal.type === "delete") {
    let conflicts = [];
    if (targetLock) {
      conflicts = [targetLock];
    } else if (Number.isFinite(proposal.startMs) && Number.isFinite(proposal.endMs)) {
      conflicts = lockList.filter((lock) =>
        intervalsOverlap(proposal.startMs, proposal.endMs, lock.startMs, lock.endMs)
      );
    }
    if (conflicts.length > 0) {
      return result(proposal, false, "LOCK_DELETE_BLOCKED", conflicts);
    }
    return result(proposal, true, "PROPOSAL_ALLOWED");
  }

  if (Number.isFinite(proposal.startMs) && Number.isFinite(proposal.endMs)) {
    const conflicts = lockList.filter((lock) =>
      intervalsOverlap(proposal.startMs, proposal.endMs, lock.startMs, lock.endMs)
    );
    if (conflicts.length > 0) {
      return result(proposal, false, "LOCK_OVERLAP_BLOCKED", conflicts);
    }
  }

  if (
    totalDurationMs !== null &&
    Number.isFinite(proposal.startMs) &&
    Number.isFinite(proposal.endMs) &&
    (proposal.startMs < 0 || proposal.endMs > totalDurationMs || proposal.endMs <= proposal.startMs)
  ) {
    return result(proposal, false, "ERR_INPUT");
  }

  return result(proposal, true, "PROPOSAL_ALLOWED");
}

export function validateProposals(proposals = [], locks = [], totalDurationMs = null) {
  const list = Array.isArray(proposals) ? proposals : [];
  return list.map((proposal) => validateProposal(proposal, locks, totalDurationMs));
}

export function validateProposalFindings(proposalResults = []) {
  return proposalResults.map((entry) => {
    const detailParts = [];
    if (entry.proposalId) detailParts.push(entry.proposalId);
    if (entry.conflicts.length > 0) detailParts.push(`충돌: ${entry.conflicts.join(", ")}`);
    return makeFinding(entry.code, detailParts.length > 0 ? detailParts.join(" / ") : undefined);
  });
}
