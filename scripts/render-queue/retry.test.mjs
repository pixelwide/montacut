import test from "node:test";
import assert from "node:assert/strict";
import { evaluateRetry, DEFAULT_OPTIONS } from "./index.mjs";

const failed = (failures) => ({
  id: "j",
  kind: "preview",
  priority: 1,
  estimatedSeconds: 10,
  dependencies: [],
  deadlineMs: null,
  failures,
  status: "failed",
});

test("retry: 실패 상태가 아니면 재시도 없음", () => {
  const r = evaluateRetry({ ...failed(2), status: "pending" });
  assert.equal(r.required, false);
  assert.equal(r.abandoned, false);
  assert.equal(r.delaySeconds, 0);
});

test("retry: 실패 1회는 기본 백오프 5초", () => {
  const r = evaluateRetry(failed(1));
  assert.equal(r.required, true);
  assert.equal(r.delaySeconds, DEFAULT_OPTIONS.retryBaseSeconds);
  assert.equal(r.capped, false);
  assert.equal(r.nextAttempt, 2);
});

test("retry: 실패 2회는 지수 백오프 10초", () => {
  const r = evaluateRetry(failed(2));
  assert.equal(r.delaySeconds, 10);
  assert.equal(r.capped, false);
});

test("retry: 실패 3회는 상한 15초에 잘림", () => {
  const r = evaluateRetry(failed(3));
  assert.equal(r.delaySeconds, 15);
  assert.equal(r.capped, true);
});

test("retry: 최대 재시도 도달 시 포기", () => {
  const r = evaluateRetry(failed(4));
  assert.equal(r.abandoned, true);
  assert.equal(r.required, false);
  assert.equal(r.nextAttempt, null);
});

test("retry: 커스텀 base/multiplier/cap 적용", () => {
  const opts = {
    retryBaseSeconds: 3,
    retryMultiplier: 3,
    retryCapSeconds: 20,
    maxRetries: 5,
  };
  assert.equal(evaluateRetry(failed(1), opts).delaySeconds, 3);
  assert.equal(evaluateRetry(failed(2), opts).delaySeconds, 9);
  const capped = evaluateRetry(failed(3), opts);
  assert.equal(capped.delaySeconds, 20);
  assert.equal(capped.capped, true);
  assert.equal(evaluateRetry(failed(5), opts).abandoned, true);
});

test("retry: 실패 0회인 failed 상태도 기본 백오프로 재시도", () => {
  const r = evaluateRetry(failed(0));
  assert.equal(r.required, true);
  assert.equal(r.delaySeconds, DEFAULT_OPTIONS.retryBaseSeconds);
  assert.equal(r.nextAttempt, 1);
});

test("retry: maxRetries 0이면 즉시 포기", () => {
  const r = evaluateRetry(failed(0), { maxRetries: 0 });
  assert.equal(r.abandoned, true);
});
