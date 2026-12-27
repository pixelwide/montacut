import test from 'node:test';
import assert from 'node:assert/strict';
import { createMvBeatPunchLayer, planMvBeatPunch, sampleMvBeatPunch } from '../src/modules/mv-beat-punch.mjs';
import { effectStackVideoFilters } from '../src/modules/effect-stack.mjs';

const input = {
  fps: 30, clipStartFrame: 100, clipEndFrame: 500,
  beats: [
    { beat_id: 'a', frame: 100, energy: 0.9, is_downbeat: true },
    { beat_id: 'b', frame: 145, energy: 0.8 },
    { beat_id: 'c', frame: 190, energy: 0.95, is_downbeat: true },
    { beat_id: 'd', frame: 280, energy: 0.2 },
    { beat_id: 'e', frame: 370, energy: 0.9, is_downbeat: true },
  ],
  energyCurve: [{ frame: 100, energy: 0.9 }, { frame: 280, energy: 0.2 }, { frame: 370, energy: 0.9 }],
};

test('MV beat punch plan is deterministic and keeps events within selected range', () => {
    const a = planMvBeatPunch({ ...input, startFrame: 130, endFrame: 400 });
    const b = planMvBeatPunch({ ...input, startFrame: 130, endFrame: 400 });
    assert.deepEqual(a, b);
    assert.ok(a.events.every((event) => event.timelineFrame >= 130 && event.timelineFrame < 400));
    assert.ok(a.events.every((event) => event.frame === event.timelineFrame - 100));
});

test('MV beat punch plan respects protected ranges, spacing and energy adaptation', () => {
    const plan = planMvBeatPunch({ ...input, protectedRanges: [{ startFrame: 180, endFrame: 220 }] });
    assert.equal(plan.events.some((event) => event.beatId === 'c'), false);
    assert.ok(plan.events.every((event, i, events) => i === 0 || event.timelineFrame - events[i - 1].timelineFrame >= 15));
    const adaptive = planMvBeatPunch({ ...input, energyAdaptive: true, frequency: 1 });
    const loud = adaptive.events.find((event) => event.beatId === 'a');
    assert.ok(loud.peakScale > 1);
    assert.equal(sampleMvBeatPunch(adaptive, loud.frame), loud.peakScale);
    assert.equal(sampleMvBeatPunch(adaptive, 1000), 1);
});

test('MV beat punch produces a persisted non-destructive layer and render filter', () => {
    const plan = planMvBeatPunch({ ...input, frequency: 1 });
    const layer = createMvBeatPunchLayer(plan);
    assert.equal(layer.type, 'mvBeatPunch');
    assert.equal(layer.enabled, true);
    assert.match(effectStackVideoFilters([layer], { fps: 30, width: 1280, height: 720 })[0], /zoompan=/);
    assert.deepEqual(effectStackVideoFilters([{ ...layer, enabled: false }]), []);
});
