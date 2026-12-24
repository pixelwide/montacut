import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const OUT = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(OUT, '..', '..');
const LABEL = process.argv[2] || 'after';
const DIST = process.env.MONTACUT_DIST_DIR || path.join(ROOT, 'dist/web');
const BIN =
  process.env.MONTACUT_BIN ||
  path.resolve(ROOT, '..', 'montacut_desktop');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const MEDIA =
  process.env.MONTA_DRAG_MEDIA_ROOT ||
  path.join(os.homedir(), 'cb-work/monta-statusbar/evidence/media');
const RUN = path.join(OUT, `run-${LABEL}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256 = (file) =>
  execFileSync('shasum', ['-a', '256', file], { encoding: 'utf8' }).split(' ')[0];

fs.rmSync(RUN, { recursive: true, force: true });
for (const d of ['store', 'cache', 'out', 'chrome']) {
  fs.mkdirSync(path.join(RUN, d), { recursive: true });
}
const projectPath = path.join(RUN, 'project.json');
fs.copyFileSync(path.join(OUT, 'project-main.json'), projectPath);

function startServer() {
  return new Promise((resolve, reject) => {
    const child = spawn(
      BIN,
      [
        '--headless-server',
        '--project',
        projectPath,
        '--media-root',
        MEDIA,
        '--store-dir',
        path.join(RUN, 'store'),
        '--out-dir',
        path.join(RUN, 'out'),
        '--cache-dir',
        path.join(RUN, 'cache'),
        '--dist-dir',
        DIST,
        '--surface',
        'embedded',
      ],
      {
        cwd: ROOT,
        env: { ...process.env, PATH: `/opt/homebrew/bin:${process.env.PATH || ''}` },
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    );
    let out = '';
    const timer = setTimeout(() => reject(new Error('server timeout\n' + out)), 30000);
    const check = () => {
      const m = out.match(/MONTACUT_HEADLESS_SERVER_READY (http:\/\/[^\s]+)/);
      if (m) {
        clearTimeout(timer);
        resolve({ child, base: m[1].replace(/\/$/, '') });
      }
    };
    child.stdout.on('data', (d) => {
      out += d.toString();
      check();
    });
    child.stderr.on('data', (d) => {
      out += d.toString();
      check();
    });
    child.on('exit', (code) => reject(new Error(`server exit ${code}\n${out}`)));
  });
}

async function waitJson(url, tries = 80) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url);
      if (r.ok) return await r.json();
    } catch {}
    await sleep(150);
  }
  throw new Error('waitJson timeout ' + url);
}

class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.ready = new Promise((res, rej) => {
      this.ws.onopen = res;
      this.ws.onerror = rej;
    });
    this.ws.onmessage = (m) => {
      const msg = JSON.parse(m.data);
      if (!msg.id) return;
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      msg.error ? p.reject(new Error(JSON.stringify(msg.error))) : p.resolve(msg.result);
    };
  }
  async send(method, params = {}) {
    await this.ready;
    const id = ++this.id;
    return await new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
}

const server = await startServer();
const port = 9700 + Math.floor(Math.random() * 200);
const chrome = spawn(
  CHROME,
  [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--no-first-run',
    '--no-default-browser-check',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${path.join(RUN, 'chrome')}`,
    '--window-size=1480,920',
    'about:blank',
  ],
  { stdio: ['ignore', 'pipe', 'pipe'] }
);

const evidence = {
  generatedAt: new Date().toISOString(),
  label: LABEL,
  build: {
    binary: BIN.startsWith(os.homedir()) ? `~${BIN.slice(os.homedir().length)}` : BIN,
    binarySha256: sha256(BIN),
    distIndex: path.relative(ROOT, path.join(DIST, 'index.html')),
    distIndexSha256: sha256(path.join(DIST, 'index.html')),
  },
  steps: {},
  checks: {},
};

const getBootstrap = async () =>
  await (await fetch(`${server.base}/api/bootstrap`, { cache: 'no-store' })).json();
const clipMap = (boot) =>
  Object.fromEntries(
    boot.project.timeline.clips.map((c) => [
      c.clip_id,
      {
        track_id: c.track_id,
        start: c.tl_range.start.num,
        end: c.tl_range.end.num,
        enabled: c.enabled !== false,
      },
    ])
  );

try {
  const targets = await waitJson(`http://localhost:${port}/json/list`);
  const page = targets.find((t) => t.type === 'page');
  const cdp = new CDP(page.webSocketDebuggerUrl);
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
    source: "try{localStorage.setItem('montacut.language.v1','ko');}catch(e){}",
  });
  const evalJs = async (expression) => {
    const r = await cdp.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
    return r.result.value;
  };
  const wait = async (expr, ms = 25000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (await evalJs(expr)) return true;
      await sleep(150);
    }
    return false;
  };
  const shot = async (name) => {
    const r = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(OUT, `${LABEL}-${name}.png`), Buffer.from(r.data, 'base64'));
  };
  const click = async (x, y) => {
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x,
      y,
      button: 'left',
      clickCount: 1,
    });
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x,
      y,
      button: 'left',
      clickCount: 1,
    });
    await sleep(450);
  };
  const dragMarquee = async (x1, y1, x2, y2, modifiers = 0, midShot = null) => {
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x: x1,
      y: y1,
      button: 'left',
      clickCount: 1,
      modifiers,
    });
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: (x1 + x2) / 2,
      y: (y1 + y2) / 2,
      button: 'left',
      buttons: 1,
      modifiers,
    });
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: x2,
      y: y2,
      button: 'left',
      buttons: 1,
      modifiers,
    });
    await sleep(180);
    if (midShot) {
      evidence.steps.midDragUi = await uiState();
      await shot(midShot);
    }
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: x2,
      y: y2,
      button: 'left',
      clickCount: 1,
      modifiers,
    });
    await sleep(500);
  };
  const drag = async (x1, y1, x2, y2) => {
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x: x1,
      y: y1,
      button: 'left',
      clickCount: 1,
    });
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: (x1 + x2) / 2,
      y: (y1 + y2) / 2,
      button: 'left',
      buttons: 1,
    });
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: x2,
      y: y2,
      button: 'left',
      buttons: 1,
    });
    await sleep(120);
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: x2,
      y: y2,
      button: 'left',
      clickCount: 1,
    });
    await sleep(700);
  };
  const key = async (code, keyName, modifiers = 0) => {
    await cdp.send('Input.dispatchKeyEvent', {
      type: 'keyDown',
      code,
      key: keyName,
      modifiers,
    });
    await cdp.send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      code,
      key: keyName,
      modifiers,
    });
    await sleep(650);
  };
  const uiState = async () =>
    await evalJs(`(() => {
      const countEl = document.querySelector('[data-testid="status-selected-count"]');
      const sel = [...document.querySelectorAll('.clip-box.selected')].map((el) => el.dataset.clipId);
      const box = document.querySelector('[data-testid="timeline-marquee-box"]');
      const rect = box ? box.getBoundingClientRect() : null;
      return {
        selectedCountText: countEl ? countEl.textContent.trim() : null,
        selectedCountData: countEl ? countEl.dataset.count : null,
        selectedDomIds: sel,
        marqueeBox: rect ? { x:+rect.x.toFixed(1), y:+rect.y.toFixed(1), w:+rect.width.toFixed(1), h:+rect.height.toFixed(1) } : null,
        statusBanner: document.querySelector('[data-testid="status-banner"]')?.textContent?.trim() ?? null,
      };
    })()`);
  const snapshot = async (name) => {
    const boot = await getBootstrap();
    const ui = await uiState();
    evidence.steps[name] = {
      rev: boot.project.current_rev,
      selected_clip_ids: [...boot.view_state.selected_clip_ids],
      clips: clipMap(boot),
      ui,
    };
    return evidence.steps[name];
  };

  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 1480,
    height: 920,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await cdp.send('Page.navigate', { url: server.base + '/' });
  await wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]')`, 30000);
  await wait(
    `document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('로드 완료')`,
    20000
  );
  await sleep(700);
  await snapshot('initial');
  await shot('01-initial');

  const geo = await evalJs(`(() => {
    const rect = (sel) => { const el = document.querySelector(sel); if (!el) return null; const r = el.getBoundingClientRect(); return { x:r.x, y:r.y, w:r.width, h:r.height, right:r.right, bottom:r.bottom }; };
    return {
      v1: rect('.tl-row[data-track-id="trk_v1"]'),
      v2: rect('.tl-row[data-track-id="trk_v2"]'),
      laneV1: rect('.tl-row[data-track-id="trk_v1"] .track-lane'),
      laneV2: rect('.tl-row[data-track-id="trk_v2"] .track-lane'),
      clipVideo: rect('[data-testid="clip-body-clp_video"]'),
    };
  })()`);
  evidence.steps.geometry = geo;

  // 1) Drag-select across two tracks (frame 2..80): hits clp_video + clp_over_a.
  const pxPerFrame = 2;
  const mx1 = geo.laneV2.x + 2 * pxPerFrame;
  const my1 = geo.v2.y + 10;
  const mx2 = geo.laneV2.x + 80 * pxPerFrame;
  const my2 = geo.v1.y + 10;
  await dragMarquee(mx1, my1, mx2, my2, 0, '02-marquee-dragging');
  const selected2 = await snapshot('marqueeSelected');
  await shot('03-marquee-selected');

  // 2) Shift+drag add clp_over_b (frame 100..146).
  const sx1 = geo.laneV1.x + 146 * pxPerFrame;
  const sy1 = geo.v1.y + geo.v1.h / 2;
  const sx2 = geo.laneV1.x + 100 * pxPerFrame;
  const sy2 = geo.v2.y + 6;
  await dragMarquee(sx1, sy1, sx2, sy2, 8);
  const selected3 = await snapshot('shiftAdded');
  await shot('04-shift-added');

  // 3) Empty click clears selection.
  await click(geo.laneV1.x + 146 * pxPerFrame, geo.v1.y + geo.v1.h / 2);
  const cleared = await snapshot('emptyClickCleared');
  await shot('05-empty-cleared');

  // 4) Re-select two clips, then drag-move the multi-selection left by 12 frames.
  await dragMarquee(mx1, my1, mx2, my2, 0);
  const beforeMove = await snapshot('beforeMove');
  const clipRect = await evalJs(`(() => { const r = document.querySelector('[data-testid="clip-body-clp_video"]').getBoundingClientRect(); return { x:r.x, y:r.y, w:r.width, h:r.height }; })()`);
  await drag(
    clipRect.x + clipRect.w / 2,
    clipRect.y + clipRect.h / 2,
    clipRect.x + clipRect.w / 2 - 12 * pxPerFrame,
    clipRect.y + clipRect.h / 2
  );
  const moved = await snapshot('afterMove');
  await shot('06-multi-moved');

  // 5) V toggles both selected clips disabled, V again re-enables both.
  await key('KeyV', 'v');
  const disabled = await snapshot('vDisabled');
  await shot('07-v-disabled');
  await key('KeyV', 'v');
  const reenabled = await snapshot('vReenabled');

  // 6) Backspace deletes both selected clips in one step; Undo/Redo atomic.
  await key('Backspace', 'Backspace');
  const deleted = await snapshot('multiDeleted');
  await shot('08-multi-deleted');
  await click(
    ...(await evalJs(`(() => { const r = document.querySelector('[data-testid="undo-btn"]').getBoundingClientRect(); return [r.x + r.width/2, r.y + r.height/2]; })()`))
  );
  const deleteUndone = await snapshot('deleteUndone');
  await shot('09-delete-undone');
  await click(
    ...(await evalJs(`(() => { const r = document.querySelector('[data-testid="redo-btn"]').getBoundingClientRect(); return [r.x + r.width/2, r.y + r.height/2]; })()`))
  );
  const deleteRedone = await snapshot('deleteRedone');
  await click(
    ...(await evalJs(`(() => { const r = document.querySelector('[data-testid="undo-btn"]').getBoundingClientRect(); return [r.x + r.width/2, r.y + r.height/2]; })()`))
  );
  const restoredForDuplicate = await snapshot('restoredForDuplicate');

  // 7) Cmd+D duplicates both selected clips in one step; Undo/Redo atomic.
  await key('KeyD', 'd', 4);
  const duplicated = await snapshot('duplicated');
  await shot('10-duplicated');
  await click(
    ...(await evalJs(`(() => { const r = document.querySelector('[data-testid="undo-btn"]').getBoundingClientRect(); return [r.x + r.width/2, r.y + r.height/2]; })()`))
  );
  const duplicateUndone = await snapshot('duplicateUndone');
  await click(
    ...(await evalJs(`(() => { const r = document.querySelector('[data-testid="redo-btn"]').getBoundingClientRect(); return [r.x + r.width/2, r.y + r.height/2]; })()`))
  );
  const duplicateRedone = await snapshot('duplicateRedone');

  // 8) API recipe endpoint check: select two clips through /api/selection/edit.
  const apiResp = await (
    await fetch(`${server.base}/api/selection/edit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        operations: [{ op: 'select', clip_ids: ['clp_video', 'clp_over_a'], mode: 'replace' }],
      }),
    })
  ).json();
  evidence.steps.apiSelectionRecipe = {
    ok: apiResp.ok,
    selected_clip_ids: apiResp.selected_clip_ids,
    applied: apiResp.applied,
  };

  const s = evidence.steps;
  const near = (a, b) => Math.abs(a - b) < 1e-6;
  const countOf = (step) => Object.keys(step.clips).length;
  const newCopyIds = Object.keys(duplicated.clips).filter((id) => id.includes('_copy'));
  evidence.checks = {
    marqueeBoxDrawn: Boolean(
      s.midDragUi?.marqueeBox && s.midDragUi.marqueeBox.w > 0 && s.midDragUi.marqueeBox.h > 0
    ),
    marqueeSelectsTwoAcrossTracks: Boolean(
      selected2.selected_clip_ids.length === 2 &&
        selected2.selected_clip_ids.includes('clp_video') &&
        selected2.selected_clip_ids.includes('clp_over_a')
    ),
    statusShowsSelectedCount: Boolean(
      selected2.ui.selectedCountText === '2개 선택' && selected2.ui.selectedCountData === '2'
    ),
    shiftDragAddsToSelection: Boolean(
      selected3.selected_clip_ids.length === 3 &&
        selected3.selected_clip_ids.includes('clp_over_b') &&
        selected3.ui.selectedCountText === '3개 선택'
    ),
    emptyClickClearsSelection: Boolean(
      cleared.selected_clip_ids.length === 0 &&
        cleared.ui.selectedCountText === null
    ),
    multiMoveBothClipsBy12Frames: Boolean(
      beforeMove.clips.clp_video.start === 12 &&
        beforeMove.clips.clp_over_a.start === 24 &&
        moved.clips.clp_video.start === 0 &&
        moved.clips.clp_video.end === 130 &&
        moved.clips.clp_over_a.start === 12 &&
        moved.clips.clp_over_a.end === 72 &&
        moved.rev === beforeMove.rev + 1
    ),
    vKeyDisablesBothSelectedClips: Boolean(
      disabled.clips.clp_video.enabled === false &&
        disabled.clips.clp_over_a.enabled === false &&
        disabled.clips.clp_over_b.enabled === true &&
        disabled.rev === moved.rev + 1
    ),
    vKeyReenablesBothSelectedClips: Boolean(
      reenabled.clips.clp_video.enabled === true &&
        reenabled.clips.clp_over_a.enabled === true
    ),
    multiDeleteRemovesBothInOneStep: Boolean(
      !deleted.clips.clp_video &&
        !deleted.clips.clp_over_a &&
        countOf(deleted) === countOf(reenabled) - 2 &&
        deleted.rev === reenabled.rev + 1
    ),
    multiDeleteUndoRedoAtomic: Boolean(
      Boolean(deleteUndone.clips.clp_video && deleteUndone.clips.clp_over_a) &&
        !deleteRedone.clips.clp_video &&
        !deleteRedone.clips.clp_over_a &&
        Boolean(restoredForDuplicate.clips.clp_video && restoredForDuplicate.clips.clp_over_a)
    ),
    multiDuplicateAddsTwoCopiesInOneStep: Boolean(
      newCopyIds.length === 2 &&
        countOf(duplicated) === countOf(restoredForDuplicate) + 2 &&
        duplicated.rev > restoredForDuplicate.rev &&
        duplicated.selected_clip_ids.length === 2 &&
        duplicated.selected_clip_ids.every((id) => id.includes('_copy'))
    ),
    duplicateCopiesPreserveRelativeLayout: Boolean(
      newCopyIds.length === 2 &&
        newCopyIds.some((id) => id.startsWith('clp_video_copy') && duplicated.clips[id].start === 132 && duplicated.clips[id].end === 262 && duplicated.clips[id].track_id === 'trk_v1') &&
        newCopyIds.some((id) => id.startsWith('clp_over_a_copy') && duplicated.clips[id].start === 144 && duplicated.clips[id].end === 204 && duplicated.clips[id].track_id === 'trk_v2')
    ),
    multiDuplicateUndoRedoAtomic: Boolean(
      countOf(duplicateUndone) === countOf(duplicated) - 2 &&
        newCopyIds.every((id) => !duplicateUndone.clips[id]) &&
        countOf(duplicateRedone) === countOf(duplicated) &&
        newCopyIds.every((id) => Boolean(duplicateRedone.clips[id]))
    ),
    selectionRecipeApiSelectsTwo: Boolean(
      s.apiSelectionRecipe.ok === true &&
        s.apiSelectionRecipe.selected_clip_ids.length === 2 &&
        s.apiSelectionRecipe.selected_clip_ids.includes('clp_video') &&
        s.apiSelectionRecipe.selected_clip_ids.includes('clp_over_a')
    ),
  };
  fs.writeFileSync(path.join(OUT, `${LABEL}.json`), JSON.stringify(evidence, null, 2));
  const passed = Object.values(evidence.checks).filter(Boolean).length;
  console.log(JSON.stringify({ label: LABEL, passed, total: Object.keys(evidence.checks).length, checks: evidence.checks }, null, 2));
} finally {
  try {
    chrome.kill('SIGTERM');
  } catch {}
  try {
    server.child.kill('SIGTERM');
  } catch {}
  await sleep(400);
}
