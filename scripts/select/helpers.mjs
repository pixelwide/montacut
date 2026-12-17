import { runSequence } from "./engine.mjs";

export function clip(id, overrides = {}) {
  return {
    id,
    track: "V1",
    start: 0,
    duration: 2,
    locked: false,
    groupId: null,
    ...overrides,
  };
}

export function run(clips, operations, lockedPolicy = "block") {
  return runSequence({ clips, operations, lockedPolicy });
}
