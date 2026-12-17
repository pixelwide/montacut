#!/usr/bin/env node
// 합성 샘플 JSON 생성기 (실제 미디어 파일을 읽지 않는다)
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildExpectedCacheKey } from "./cache.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const samplesDir = path.resolve(here, "samples");

const clone = (value) => JSON.parse(JSON.stringify(value));

function withCache(target, project, kind = "clip", previousKey = null) {
  const key = buildExpectedCacheKey(target, project, kind);
  target.cache = {
    key,
    previousKey: previousKey === null ? clone(key) : previousKey,
  };
  return target;
}

function effect(id, type, params = {}, extra = {}) {
  return { id, type, enabled: true, bypass: false, params, ...extra };
}

function baseProject(overrides = {}) {
  return {
    width: 1920,
    height: 1080,
    proxy: false,
    timelineStart: 0,
    timelineEnd: 12,
    ...overrides,
  };
}

const samples = {};

// 1. 정상 스택
{
  const project = baseProject({ timelineEnd: 6 });
  const clip = {
    id: "clip-1",
    name: "A롤 정상 스택",
    start: 0,
    end: 6,
    sourceHash: "sha256:clip1-v1",
    resolution: { width: 1920, height: 1080 },
    proxy: false,
    effects: [
      effect("e1", "transform", { scale: 1.0, x: 0, y: 0 }),
      effect("e2", "crop", { x: 0, y: 0, width: 1920, height: 1080 }),
      effect("e3", "noiseReduce", { strength: 0.3 }),
      effect("e4", "chromaKey", { color: "#00ff00", tolerance: 0.2 }),
      effect("e5", "colorCorrect", { exposure: 0.1, contrast: 1.05 }),
      effect("e6", "lut", { name: "film-log", intensity: 0.8 }),
      effect("e7", "sharpen", { amount: 0.4 }),
      effect("e8", "overlay", { asset: "logo.png", opacity: 0.9 }),
    ],
  };
  withCache(clip, project);
  samples["sample-01-normal"] = {
    schemaVersion: 1,
    id: "sample-01-normal",
    title: "정상 스택",
    project,
    clips: [clip],
    adjustmentLayers: [],
    change: { type: "none" },
  };
}

// 2. 순서 위반
{
  const project = baseProject({ timelineEnd: 5 });
  const clip = {
    id: "clip-1",
    name: "순서 위반 스택",
    start: 0,
    end: 5,
    sourceHash: "sha256:clip1-v1",
    resolution: { width: 1920, height: 1080 },
    proxy: false,
    effects: [
      effect("e1", "lut", { name: "teal-orange", intensity: 1.0 }),
      effect("e2", "colorCorrect", { exposure: 0.2 }),
      effect("e3", "crop", { x: 10, y: 10, width: 1000, height: 500 }),
      effect("e4", "transform", { scale: 1.2 }),
      effect("e5", "sharpen", { amount: 0.6 }),
      effect("e6", "noiseReduce", { strength: 0.4 }),
    ],
  };
  withCache(clip, project);
  samples["sample-02-order-violation"] = {
    schemaVersion: 1,
    id: "sample-02-order-violation",
    title: "효과 순서 위반",
    project,
    clips: [clip],
    adjustmentLayers: [],
    change: { type: "none" },
  };
}

// 3. 파라미터만 변경
{
  const project = baseProject({ timelineEnd: 10 });
  const clip1 = {
    id: "clip-1",
    name: "색보정 대상 클립",
    start: 0,
    end: 5,
    sourceHash: "sha256:clip1-v1",
    resolution: { width: 1920, height: 1080 },
    proxy: false,
    effects: [
      effect("e1", "transform", { scale: 1.0 }),
      effect("e2", "colorCorrect", { exposure: 0.3, contrast: 1.0 }),
      effect("e3", "lut", { name: "film", intensity: 0.5 }),
      effect("e4", "sharpen", { amount: 0.2 }),
    ],
  };
  const clip1CurrentKey = buildExpectedCacheKey(clip1, project, "clip");
  const clip1PreviousKey = clone(clip1CurrentKey);
  clip1PreviousKey.parameters.e2 = { exposure: 0.1, contrast: 1.0 };
  clip1.cache = { key: clip1CurrentKey, previousKey: clip1PreviousKey };

  const clip2 = {
    id: "clip-2",
    name: "영향 없는 클립",
    start: 5,
    end: 10,
    sourceHash: "sha256:clip2-v1",
    resolution: { width: 1920, height: 1080 },
    proxy: false,
    effects: [
      effect("e1", "colorCorrect", { exposure: 0.0 }),
      effect("e2", "lut", { name: "film", intensity: 0.5 }),
    ],
  };
  withCache(clip2, project);
  samples["sample-03-param-change"] = {
    schemaVersion: 1,
    id: "sample-03-param-change",
    title: "파라미터만 변경",
    project,
    clips: [clip1, clip2],
    adjustmentLayers: [],
    change: {
      type: "parameter",
      clipId: "clip-1",
      effectId: "e2",
      param: "exposure",
      from: 0.1,
      to: 0.3,
    },
  };
}

// 4. 조정 레이어 변경
{
  const project = baseProject({ timelineEnd: 12 });
  const clip1 = {
    id: "clip-1",
    name: "구간 클립 1",
    start: 0,
    end: 4,
    sourceHash: "sha256:c1",
    resolution: { width: 1920, height: 1080 },
    proxy: false,
    effects: [
      effect("e1", "transform", { scale: 1.0 }),
      effect("e2", "colorCorrect", { exposure: 0.0 }),
    ],
  };
  withCache(clip1, project);
  const clip2 = {
    id: "clip-2",
    name: "구간 클립 2",
    start: 4,
    end: 8,
    sourceHash: "sha256:c2",
    resolution: { width: 1920, height: 1080 },
    proxy: false,
    effects: [
      effect("e1", "transform", { scale: 1.0 }),
      effect("e2", "lut", { name: "film", intensity: 0.5 }),
    ],
  };
  withCache(clip2, project);
  const clip3 = {
    id: "clip-3",
    name: "영향 밖 클립",
    start: 8,
    end: 12,
    sourceHash: "sha256:c3",
    resolution: { width: 1920, height: 1080 },
    proxy: false,
    effects: [effect("e1", "transform", { scale: 1.0 })],
  };
  withCache(clip3, project);

  const layer = {
    id: "adj-1",
    name: "구간 색보정 레이어",
    start: 2,
    end: 6,
    enabled: true,
    bypass: false,
    effects: [
      effect("a1", "colorCorrect", { exposure: 0.2, tint: 0.0 }),
      effect("a2", "lut", { name: "global", intensity: 0.3 }),
    ],
  };
  const layerKey = buildExpectedCacheKey(layer, project, "adjustmentLayer");
  const layerPrev = clone(layerKey);
  layerPrev.parameters.a1 = { exposure: 0.1, tint: 0.0 };
  layer.cache = { key: layerKey, previousKey: layerPrev };

  samples["sample-04-adjustment-layer"] = {
    schemaVersion: 1,
    id: "sample-04-adjustment-layer",
    title: "조정 레이어 변경",
    project,
    clips: [clip1, clip2, clip3],
    adjustmentLayers: [layer],
    change: {
      type: "parameter",
      adjustmentLayerId: "adj-1",
      effectId: "a1",
      param: "exposure",
      from: 0.1,
      to: 0.2,
    },
  };
}

// 5. 캐시 키 누락 / 불일치
{
  const project = baseProject({ timelineEnd: 10 });
  const clip1 = {
    id: "clip-1",
    name: "캐시 키 누락 클립",
    start: 0,
    end: 5,
    sourceHash: "sha256:c1",
    resolution: { width: 1920, height: 1080 },
    proxy: false,
    effects: [
      effect("e1", "colorCorrect", { exposure: 0.1 }),
      effect("e2", "lut", { name: "film", intensity: 0.5 }),
    ],
    cache: {
      key: {
        sourceHash: "sha256:c1",
        effectChain: ["colorCorrect:e1", "lut:e2"],
      },
      previousKey: {
        sourceHash: "sha256:c1",
        effectChain: ["colorCorrect:e1", "lut:e2"],
      },
    },
  };
  const clip2 = {
    id: "clip-2",
    name: "캐시 키 해상도 불일치 클립",
    start: 5,
    end: 10,
    sourceHash: "sha256:c2",
    resolution: { width: 1920, height: 1080 },
    proxy: false,
    effects: [effect("e1", "transform", { scale: 1.0 })],
    cache: {
      key: {
        sourceHash: "sha256:c2",
        effectChain: ["transform:e1"],
        parameters: { e1: { scale: 1.0 } },
        resolution: "1280x720",
        proxy: false,
      },
      previousKey: {
        sourceHash: "sha256:c2",
        effectChain: ["transform:e1"],
        parameters: { e1: { scale: 1.0 } },
        resolution: "1280x720",
        proxy: false,
      },
    },
  };
  samples["sample-05-cache-missing"] = {
    schemaVersion: 1,
    id: "sample-05-cache-missing",
    title: "캐시 키 누락",
    project,
    clips: [clip1, clip2],
    adjustmentLayers: [],
    change: { type: "none" },
  };
}

// 6. 프록시 전환
{
  const project = baseProject({ timelineEnd: 10, proxy: true });
  const clip1 = {
    id: "clip-1",
    name: "프록시 클립 1",
    start: 0,
    end: 5,
    sourceHash: "sha256:c1",
    resolution: { width: 1920, height: 1080 },
    proxy: true,
    effects: [
      effect("e1", "colorCorrect", { exposure: 0.1 }),
      effect("e2", "lut", { name: "film", intensity: 0.5 }),
    ],
  };
  const key1 = buildExpectedCacheKey(clip1, project, "clip");
  const prev1 = clone(key1);
  prev1.proxy = false;
  clip1.cache = { key: key1, previousKey: prev1 };

  const clip2 = {
    id: "clip-2",
    name: "프록시 클립 2",
    start: 5,
    end: 10,
    sourceHash: "sha256:c2",
    resolution: { width: 1920, height: 1080 },
    proxy: true,
    effects: [effect("e1", "transform", { scale: 1.0 })],
  };
  const key2 = buildExpectedCacheKey(clip2, project, "clip");
  const prev2 = clone(key2);
  prev2.proxy = false;
  clip2.cache = { key: key2, previousKey: prev2 };

  samples["sample-06-proxy-switch"] = {
    schemaVersion: 1,
    id: "sample-06-proxy-switch",
    title: "프록시 전환",
    project,
    clips: [clip1, clip2],
    adjustmentLayers: [],
    change: { type: "proxy", from: false, to: true },
  };
}

// 7. 비활성·우회 효과
{
  const project = baseProject({ timelineEnd: 5 });
  const clip = {
    id: "clip-1",
    name: "비활성·우회 효과 클립",
    start: 0,
    end: 5,
    sourceHash: "sha256:c1",
    resolution: { width: 1920, height: 1080 },
    proxy: false,
    effects: [
      effect("e1", "lut", { name: "film", intensity: 0.5 }),
      effect("e2", "colorCorrect", { exposure: 0.1 }, { enabled: false }),
      effect("e3", "crop", { x: 0, y: 0, width: 100, height: 100 }, { bypass: true }),
      effect("e4", "transform", { scale: 1.1 }),
    ],
  };
  withCache(clip, project);
  samples["sample-07-disabled-effect"] = {
    schemaVersion: 1,
    id: "sample-07-disabled-effect",
    title: "비활성 효과",
    project,
    clips: [clip],
    adjustmentLayers: [],
    change: {
      type: "parameter",
      clipId: "clip-1",
      effectId: "e2",
      param: "exposure",
      from: 0.1,
      to: 0.2,
    },
  };
}

// 8. 빈 스택
{
  const project = baseProject({ timelineEnd: 5 });
  const clip = {
    id: "clip-1",
    name: "빈 스택 클립",
    start: 0,
    end: 5,
    sourceHash: "sha256:c1",
    resolution: { width: 1920, height: 1080 },
    proxy: false,
    effects: [],
  };
  withCache(clip, project);
  samples["sample-08-empty-stack"] = {
    schemaVersion: 1,
    id: "sample-08-empty-stack",
    title: "빈 스택",
    project,
    clips: [clip],
    adjustmentLayers: [],
    change: { type: "none" },
  };
}

// 9. 전체 타임라인 조정 레이어 변경 (전체 재렌더)
{
  const project = baseProject({ timelineEnd: 10 });
  const clip = {
    id: "clip-1",
    name: "전체 타임라인 클립",
    start: 0,
    end: 10,
    sourceHash: "sha256:c1",
    resolution: { width: 1920, height: 1080 },
    proxy: false,
    effects: [effect("e1", "transform", { scale: 1.0 })],
  };
  withCache(clip, project);
  const layer = {
    id: "adj-1",
    name: "전역 색보정 레이어",
    start: 0,
    end: 10,
    enabled: true,
    bypass: false,
    effects: [effect("a1", "colorCorrect", { exposure: 0.2 })],
  };
  const layerKey = buildExpectedCacheKey(layer, project, "adjustmentLayer");
  const layerPrev = clone(layerKey);
  layerPrev.parameters.a1 = { exposure: 0.1 };
  layer.cache = { key: layerKey, previousKey: layerPrev };
  samples["sample-09-full-adjustment"] = {
    schemaVersion: 1,
    id: "sample-09-full-adjustment",
    title: "전역 조정 레이어 변경",
    project,
    clips: [clip],
    adjustmentLayers: [layer],
    change: {
      type: "parameter",
      adjustmentLayerId: "adj-1",
      effectId: "a1",
      param: "exposure",
      from: 0.1,
      to: 0.2,
    },
  };
}

await mkdir(samplesDir, { recursive: true });
for (const [name, sample] of Object.entries(samples)) {
  await writeFile(path.join(samplesDir, `${name}.json`), JSON.stringify(sample, null, 2) + "\n", "utf8");
}
process.stdout.write(`${Object.keys(samples).length}개 합성 샘플을 samples/ 에 생성했습니다.\n`);
