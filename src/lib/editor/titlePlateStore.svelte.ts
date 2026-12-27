import {
  fetchTitlePlateState,
  postTitlePlateAction,
} from './api';
import {
  DEFAULT_PLATE,
  TITLE_PLATE_TEMPLATE_ID,
  normalizeTitlePlate,
} from '../../modules/montacut-titleplate.mjs';

export const POSITION_PRESETS: Record<string, { x: number; y: number; ko: string; en: string; ja: string }> = {
  center: { x: 0.5, y: 0.44, ko: '중앙', en: 'Center', ja: '中央' },
  upper: { x: 0.5, y: 0.28, ko: '상단', en: 'Upper', ja: '上段' },
  lower: { x: 0.5, y: 0.66, ko: '하단', en: 'Lower', ja: '下段' },
  left: { x: 0.32, y: 0.44, ko: '좌측', en: 'Left', ja: '左' },
  right: { x: 0.68, y: 0.44, ko: '우측', en: 'Right', ja: '右' },
};

export const COLOR_SWATCHES = [
  { hex: '#ffffff', ko: '화이트', en: 'White', ja: 'ホワイト' },
  { hex: '#fff7e6', ko: '아이보리', en: 'Ivory', ja: 'アイボリー' },
  { hex: '#ffd08a', ko: '샴페인', en: 'Champagne', ja: 'シャンパン' },
  { hex: '#ffd6e0', ko: '블러시', en: 'Blush', ja: 'ブラッシュ' },
  { hex: '#dbeafe', ko: '스카이', en: 'Sky', ja: 'スカイ' },
  { hex: '#d1fae5', ko: '민트', en: 'Mint', ja: 'ミント' },
];

function defaultForm() {
  return {
    id: '',
    templateId: TITLE_PLATE_TEMPLATE_ID,
    name: '웨딩 타이틀',
    enabled: true,
    language: 'ko' as string,
    groomName: '민준',
    brideName: '서연',
    date: '2027-05-22',
    fontSizePx: 72,
    color: '#ffffff',
    positionPreset: 'lower',
    posX: 0.5,
    posY: 0.66,
    scrimAlpha: 160,
    scrimPaddingPx: 18,
    scrimRadiusPx: 16,
    startFrame: 0,
    durationFrames: 150,
    fadeInFrames: 15,
    fadeOutFrames: 15,
    moveFromYPx: 24,
    moveOutYPx: 0,
    easing: 'ease_out_quad',
    copyStatus: 'not_run',
    cutState: '',
    approval: '',
    subtitleCopy: '',
  };
}

function matchPreset(x: number, y: number): string {
  for (const [key, p] of Object.entries(POSITION_PRESETS)) {
    if (Math.abs(p.x - x) < 0.005 && Math.abs(p.y - y) < 0.005) return key;
  }
  return '';
}

class TitlePlateStore {
  plates = $state<Array<Record<string, any>>>([]);
  templates = $state<Array<Record<string, any>>>([]);
  activeId = $state<string | null>(null);
  selectedId = $state<string>('');
  layerEnabled = $state(false);
  busy = $state(false);
  editing = $state(false);
  loaded = $state(false);
  statusMessage = $state('');
  searchQuery = $state('');
  previewFrame = $state(0);
  previewDataUrl = $state('');
  previewFont = $state<Record<string, any> | null>(null);
  previewTick = $state(0);
  mutationTick = $state(0);
  validation = $state<Record<string, any> | null>(null);
  measuredContrast = $state<{ ratio: number; ok: boolean; backgroundHex: string; scrimAlpha: number; samples: number } | null>(null);
  previewMeta = $state<Record<string, any> | null>(null);
  form = $state(defaultForm());
  selectedSync = $state<Record<string, any> | null>(null);
  selectedProduction = $state<Record<string, any> | null>(null);
  selectedContrastBg = $state('#000000');
  canvas = $state({ width: 1920, height: 1080, fpsNum: 30, fpsDen: 1 });
  playheadFrame = $state(0);
  onChanged: (() => void) | null = null;

  private requestEpoch = 0;
  private previewSeq = 0;
  private previewTimer: ReturnType<typeof setTimeout> | null = null;
  private lastProjectId: string | null = null;

  configure(projectId: string, width: number, height: number, fpsNum: number, fpsDen: number) {
    this.canvas = { width: Number(width) || 1920, height: Number(height) || 1080, fpsNum: Number(fpsNum) || 30, fpsDen: Number(fpsDen) || 1 };
    if (projectId !== this.lastProjectId) {
      this.lastProjectId = projectId;
      this.selectedId = '';
      this.selectedSync = null;
      this.selectedProduction = null;
      this.selectedContrastBg = '#000000';
      this.validation = null;
      this.measuredContrast = null;
      this.previewMeta = null;
      this.previewDataUrl = '';
      this.searchQuery = '';
      this.form = defaultForm();
      this.loaded = false;
      void this.refresh(true);
    } else if (!this.loaded) {
      void this.refresh(true);
    }
  }

  setPlayhead(frame: number) {
    const next = Math.max(0, Math.round(Number(frame) || 0));
    if (next === this.playheadFrame) return;
    this.playheadFrame = next;
    this.previewFrame = next;
    if (this.editing) this.schedulePreview(60);
  }

  setEditing(next: boolean) {
    if (this.editing === next) return;
    this.editing = next;
    if (next) this.schedulePreview(0);
  }

  formSignature() {
    const f = this.form;
    return [
      f.id, f.templateId, f.name, f.enabled, f.language, f.groomName, f.brideName, f.date,
      f.fontSizePx, f.color, f.positionPreset, f.posX, f.posY, f.scrimAlpha, f.scrimPaddingPx, f.scrimRadiusPx, f.startFrame, f.durationFrames,
      f.fadeInFrames, f.fadeOutFrames, f.moveFromYPx, f.moveOutYPx, f.easing,
      f.copyStatus, f.cutState, f.approval, f.subtitleCopy, this.selectedContrastBg,
    ].join('|');
  }

  canvasSpec() {
    return { width: this.canvas.width, height: this.canvas.height };
  }

  fpsSpec() {
    return { num: this.canvas.fpsNum, den: this.canvas.fpsDen };
  }

  applyPlateToForm(raw: Record<string, any>) {
    const p = normalizeTitlePlate(raw);
    const posX = Number(p.style.position?.x ?? 0.5);
    const posY = Number(p.style.position?.y ?? 0.66);
    this.form = {
      id: p.id ?? '',
      templateId: p.templateId,
      name: p.name,
      enabled: p.enabled !== false,
      language: p.language,
      groomName: p.fields.groomName ?? '',
      brideName: p.fields.brideName ?? '',
      date: p.fields.date ?? '',
      fontSizePx: Number(p.style.fontSizePx) || 72,
      color: p.style.color ?? '#ffffff',
      positionPreset: matchPreset(posX, posY),
      posX,
      posY,
      scrimAlpha: Number(p.style.backdropScrimAlpha ?? 160),
      scrimPaddingPx: Number(p.style.backdropScrimPaddingPx ?? 18),
      scrimRadiusPx: Number(p.style.backdropScrimRadiusPx ?? 16),
      startFrame: Number(p.animation.startFrame) || 0,
      durationFrames: Number(p.animation.durationFrames) || 150,
      fadeInFrames: Number(p.animation.fadeInFrames) || 0,
      fadeOutFrames: Number(p.animation.fadeOutFrames) || 0,
      moveFromYPx: Number(p.animation.moveFromYPx) || 0,
      moveOutYPx: Number(p.animation.moveOutYPx) || 0,
      easing: p.animation.easing ?? 'ease_out_quad',
      copyStatus: p.hooks?.copyReview?.status ?? 'not_run',
      cutState: p.hooks?.production?.cutState ?? '',
      approval: p.hooks?.production?.approval ?? '',
      subtitleCopy: p.hooks?.production?.subtitleCopy ?? '',
    };
    this.selectedId = p.id ?? '';
    this.selectedSync = p.hooks?.sync ?? null;
    this.selectedProduction = p.hooks?.production ?? null;
    this.selectedContrastBg = p.style?.contrastBackgroundHex ?? '#000000';
  }

  buildPlatePayload() {
    const f = this.form;
    return {
      id: this.selectedId || f.id || undefined,
      templateId: f.templateId,
      name: f.name,
      enabled: f.enabled,
      language: f.language,
      fields: {
        groomName: f.groomName,
        brideName: f.brideName,
        date: f.date,
      },
      style: {
        fontSizePx: Number(f.fontSizePx),
        color: f.color,
        contrastBackgroundHex: this.selectedContrastBg,
        position: { x: Number(f.posX), y: Number(f.posY) },
        backdropScrimAlpha: Number(f.scrimAlpha ?? 160),
        backdropScrimPaddingPx: Number(f.scrimPaddingPx ?? 18),
        backdropScrimRadiusPx: Number(f.scrimRadiusPx ?? 16),
      },
      animation: {
        startFrame: Number(f.startFrame),
        durationFrames: Number(f.durationFrames),
        fadeInFrames: Number(f.fadeInFrames),
        fadeOutFrames: Number(f.fadeOutFrames),
        moveFromYPx: Number(f.moveFromYPx),
        moveOutYPx: Number(f.moveOutYPx),
        easing: f.easing,
      },
      hooks: {
        copyReview: {
          enabled: true,
          checker: 'montacut.ko.copy_review.v1',
          status: f.copyStatus,
        },
        sync: this.selectedSync ?? {
          beat: { enabled: false, bpm: null, offsetFrames: 0, markers: [] },
          lyrics: { enabled: false, language: 'ko', highlight: 'syllable', syllables: [] },
        },
        production: {
          ...(this.selectedProduction ?? {}),
          cutState: f.cutState || null,
          approval: f.approval || null,
          subtitleCopy: f.subtitleCopy || null,
        },
      },
    };
  }

  applyState(resp: Record<string, any>, keepSelection = true) {
    const st = resp.state ?? {};
    this.plates = Array.isArray(st.plates) ? st.plates : [];
    this.activeId = resp.activeId ?? st.activeId ?? null;
    this.layerEnabled = Boolean(resp.layerEnabled ?? this.plates.some((p) => p.id === this.activeId));
    if (Array.isArray(resp.templates) && resp.templates.length) this.templates = resp.templates;
    if (keepSelection && this.selectedId) {
      const still = this.plates.find((p) => p.id === this.selectedId);
      if (!still) {
        this.selectedId = this.activeId ?? '';
        if (this.selectedId) {
          const p = this.plates.find((x) => x.id === this.selectedId);
          if (p) this.applyPlateToForm(p);
        }
      }
    }
  }

  async refresh(initial = false) {
    const epoch = ++this.requestEpoch;
    this.busy = true;
    try {
      const resp = await fetchTitlePlateState();
      if (epoch !== this.requestEpoch) return;
      this.applyState(resp);
      this.loaded = true;
      this.statusMessage = '타이틀 템플릿 준비됨';
      if (Array.isArray(resp.templates) && resp.templates.length) this.templates = resp.templates;
      if (initial) {
        if (this.plates.length) {
          const target = this.plates.find((p) => p.id === this.activeId) ?? this.plates[0];
          if (target) this.applyPlateToForm(target);
        } else {
          const defaults = normalizeTitlePlate((DEFAULT_PLATE as any));
          this.applyPlateToForm({
            ...defaults,
            fields: { groomName: '민준', brideName: '서연', date: '2027-05-22' },
          });
          this.selectedId = '';
        }
      } else if (this.plates.length && !this.selectedId) {
        const target = this.plates.find((p) => p.id === this.activeId) ?? this.plates[0];
        if (target) this.applyPlateToForm(target);
      }
      if (this.editing) this.schedulePreview(0);
    } catch {
      this.statusMessage = '타이틀 템플릿을 불러오지 못했습니다';
    } finally {
      if (epoch === this.requestEpoch) this.busy = false;
    }
  }

  selectPlate(p: Record<string, any>) {
    this.applyPlateToForm(p);
    this.statusMessage = '타이틀을 선택했습니다';
    this.schedulePreview(0);
  }

  applyPositionPreset(key: string) {
    const p = POSITION_PRESETS[key];
    if (!p) return;
    this.form.positionPreset = key;
    this.form.posX = p.x;
    this.form.posY = p.y;
    this.schedulePreview(60);
  }

  applyColor(hex: string) {
    this.form.color = hex;
    this.schedulePreview(60);
  }

  setMeasuredContrast(next: { ratio: number; ok: boolean; backgroundHex: string; scrimAlpha: number; samples: number } | null) {
    this.measuredContrast = next;
  }

  schedulePreview(delay = 100) {
    if (this.previewTimer !== null) clearTimeout(this.previewTimer);
    this.previewTimer = setTimeout(() => {
      this.previewTimer = null;
      void this.runPreview();
    }, Math.max(0, delay));
  }

  async runPreview() {
    const seq = ++this.previewSeq;
    this.measuredContrast = null;
    try {
      const resp = await postTitlePlateAction({
        action: 'preview',
        plate: this.buildPlatePayload(),
        frame: Number(this.playheadFrame),
        canvas: this.canvasSpec(),
        fps: this.fpsSpec(),
        // Base preview frame is 960x540 max; render the transparent title
        // overlay at the same preview resolution so the shared Rust rasterizer
        // output is not heavily downscaled again by the browser (serif strokes
        // stay visible → preview and MP4 look the same).
        maxWidth: 960,
        maxHeight: 540,
      });
      if (seq !== this.previewSeq) return;
      this.validation = resp.validation ?? null;
      this.previewMeta = {
        frame: resp.frame,
        active: resp.active,
        alpha: resp.alpha,
        offsetYPx: resp.offsetYPx,
        lines: resp.lines,
      };
      this.previewFont = resp.font ?? null;
      this.previewDataUrl = `data:image/png;base64,${resp.pngBase64 ?? ''}`;
      this.previewFrame = Number(resp.frame ?? this.playheadFrame);
      this.previewTick += 1;
    } catch {
      if (seq !== this.previewSeq) return;
      try {
        const v = await postTitlePlateAction({
          action: 'validate',
          plate: this.buildPlatePayload(),
          canvas: this.canvasSpec(),
          fps: this.fpsSpec(),
        });
        if (seq !== this.previewSeq) return;
        this.validation = v.validation ?? null;
      } catch {
        /* keep last validation */
      }
      this.previewDataUrl = '';
    }
  }

  async createPlate() {
    if (this.busy) return;
    this.busy = true;
    try {
      const plate = this.buildPlatePayload() as Record<string, any>;
      delete plate.id;
      const resp = await postTitlePlateAction({
        action: 'create',
        plate,
        source: 'ui',
        canvas: this.canvasSpec(),
        fps: this.fpsSpec(),
      });
      this.applyState(resp);
      if (resp.plate) {
        this.applyPlateToForm(resp.plate);
        this.selectedId = resp.plate.id;
      }
      this.validation = resp.validation ?? null;
      this.mutationTick += 1;
      this.statusMessage = '타이틀을 추가했습니다';
      await this.runPreview();
      this.onChanged?.();
    } catch {
      this.statusMessage = '타이틀을 추가하지 못했습니다';
    } finally {
      this.busy = false;
    }
  }

  async applySelected() {
    if (this.busy) return;
    if (!this.selectedId) {
      await this.createPlate();
      return;
    }
    this.busy = true;
    try {
      const resp = await postTitlePlateAction({
        action: 'update',
        id: this.selectedId,
        plate: { ...this.buildPlatePayload(), id: this.selectedId },
        canvas: this.canvasSpec(),
        fps: this.fpsSpec(),
      });
      this.applyState(resp);
      if (resp.plate) this.applyPlateToForm(resp.plate);
      this.validation = resp.validation ?? null;
      this.mutationTick += 1;
      this.statusMessage = '타이틀을 적용했습니다';
      await this.runPreview();
      this.onChanged?.();
    } catch {
      this.statusMessage = '타이틀을 적용하지 못했습니다';
    } finally {
      this.busy = false;
    }
  }

  async removePlate(id = this.selectedId) {
    if (!id || this.busy) return;
    this.busy = true;
    try {
      const resp = await postTitlePlateAction({ action: 'remove', id });
      this.applyState(resp, false);
      if (this.selectedId === id) {
        const next = this.plates.find((p) => p.id === this.activeId) ?? this.plates[0];
        if (next) this.applyPlateToForm(next);
        else {
          const defaults = normalizeTitlePlate((DEFAULT_PLATE as any));
          this.applyPlateToForm({
            ...defaults,
            fields: { groomName: '민준', brideName: '서연', date: '2027-05-22' },
          });
          this.selectedId = '';
        }
      }
      this.mutationTick += 1;
      this.statusMessage = '타이틀을 삭제했습니다';
      await this.runPreview();
      this.onChanged?.();
    } catch {
      this.statusMessage = '타이틀을 삭제하지 못했습니다';
    } finally {
      this.busy = false;
    }
  }

  async activatePlate(id: string) {
    if (!id || this.busy) return;
    this.busy = true;
    try {
      const resp = await postTitlePlateAction({ action: 'activate', id });
      this.applyState(resp, false);
      const p = this.plates.find((x) => x.id === id);
      if (p) this.applyPlateToForm(p);
      this.mutationTick += 1;
      this.statusMessage = '타이틀을 활성화했습니다';
      await this.runPreview();
      this.onChanged?.();
    } catch {
      this.statusMessage = '타이틀을 활성화하지 못했습니다';
    } finally {
      this.busy = false;
    }
  }
}

export const titlePlateStore = new TitlePlateStore();
