import type { TelemetryRecord } from './types';

export interface FiveStageMark {
  t0_input: number;
  t1_ipc_send: number;
  t4_ipc_recv: number;
  t5_paint_done: number;
  engine_core_ms: number;
}

export function computeFiveStageMetrics(m: FiveStageMark) {
  const total_ms = Math.max(0, m.t5_paint_done - m.t0_input);
  const ui_input_to_ipc_ms = Math.max(0, m.t1_ipc_send - m.t0_input);
  const ipc_wall = Math.max(0, m.t4_ipc_recv - m.t1_ipc_send);
  const ipc_roundtrip_ms = Math.max(0, ipc_wall - m.engine_core_ms);
  const surface_paint_ms = Math.max(0, m.t5_paint_done - m.t4_ipc_recv);
  const ui_overhead_ms = Math.max(0, total_ms - m.engine_core_ms);
  return {
    total_ms,
    ui_input_to_ipc_ms,
    ipc_roundtrip_ms,
    engine_core_ms: m.engine_core_ms,
    surface_paint_ms,
    ui_overhead_ms,
  };
}

export class TelemetryCollector {
  private buffer: TelemetryRecord[] = [];
  private seqCounter = 1;
  private comboId: string;
  private surfaceMode: string;
  private timelineRenderer: string;
  private currentFilename = 'startup.jsonl';

  constructor(comboId: string, surfaceMode: string, timelineRenderer: string) {
    this.comboId = comboId;
    this.surfaceMode = surfaceMode;
    this.timelineRenderer = timelineRenderer;
  }

  setTargetFile(scenarioId: string, loadId: string, cacheState: string, runIdx: number) {
    this.currentFilename = `${scenarioId}_${loadId}_${cacheState}_run${runIdx}.jsonl`;
  }

  pendingCount(): number {
    return this.buffer.length;
  }

  push(
    params: Omit<TelemetryRecord, 'schema' | 'combo_id' | 'surface_mode' | 'timeline_renderer' | 'seq'>,
  ) {
    const rec: TelemetryRecord = {
      schema: 'u06.telemetry.v1',
      combo_id: this.comboId,
      surface_mode: this.surfaceMode,
      timeline_renderer: this.timelineRenderer,
      seq: this.seqCounter++,
      ...params,
    };
    this.buffer.push(rec);
  }

  async flush(): Promise<void> {
    if (this.buffer.length === 0) return;
    const batch = this.buffer.splice(0, this.buffer.length);
    const resp = await fetch('/api/telemetry', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        filename: this.currentFilename,
        records: batch,
      }),
    });
    if (!resp.ok) {
      throw new Error(`telemetry flush failed: ${resp.status}`);
    }
  }
}

export function nextPaintFrame(timeoutMs = 50): Promise<number> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (ts: number) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(ts);
    };
    const timer = setTimeout(() => finish(performance.now()), timeoutMs);
    requestAnimationFrame((ts) => finish(ts));
  });
}
