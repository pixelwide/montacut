// 몬타컷 자동 프록시 설정·우선순위·상태 표시 순수 모듈 (DOM 의존 없음)
export const SCHEMA_VERSION = 1;
export const STORAGE_KEY = 'montacut-proxy-settings-v1';

export const PROXY_RESOLUTIONS = Object.freeze([
  Object.freeze({ id: '1/2', label: '1/2 해상도', description: '원본 대비 50% (1920×1080 → 960×540)', labelEn: '1/2 resolution', descriptionEn: '50% of source (1920×1080 → 960×540)', labelJa: '1/2 解像度', descriptionJa: '元の50% (1920×1080 → 960×540)' }),
  Object.freeze({ id: '1/4', label: '1/4 해상도', description: '원본 대비 25% (1920×1080 → 480×270)', labelEn: '1/4 resolution', descriptionEn: '25% of source (1920×1080 → 480×270)', labelJa: '1/4 解像度', descriptionJa: '元の25% (1920×1080 → 480×270)' }),
  Object.freeze({ id: '960p', label: '960p', description: '높이 960px 상한 (고화질 프록시)', labelEn: '960p', descriptionEn: 'Max height 960px (high-quality proxy)', labelJa: '960p', descriptionJa: '高さ960px上限（高画質プロキシ）' }),
  Object.freeze({ id: '540p', label: '540p', description: '높이 540px 상한 (1920×1080 → 960×540)', labelEn: '540p', descriptionEn: 'Max height 540px (1920×1080 → 960×540)', labelJa: '540p', descriptionJa: '高さ540px上限 (1920×1080 → 960×540)' }),
]);

export const PROXY_TIMINGS = Object.freeze([
  Object.freeze({ id: 'immediate', label: '가져오기 즉시', description: '편집 중에도 백그라운드로 생성', labelEn: 'On import', descriptionEn: 'Generate in the background while editing', labelJa: '取り込み直後', descriptionJa: '編集中もバックグラウンドで生成' }),
  Object.freeze({ id: 'idle', label: '유휴 시', description: '재생·편집이 멈춘 뒤 몰아서 생성', labelEn: 'When idle', descriptionEn: 'Generate in batches after playback and editing stop', labelJa: 'アイドル時', descriptionJa: '再生・編集が止まってからまとめて生成' }),
  Object.freeze({ id: 'manual', label: '수동', description: '‘지금 생성’을 누를 때만 생성', labelEn: 'Manual', descriptionEn: 'Generate only when “Generate now” is pressed', labelJa: '手動', descriptionJa: '「今すぐ生成」を押した時のみ生成' }),
]);

export const DEFAULT_PROXY_SETTINGS = Object.freeze({
  auto_generate: true,
  resolution: '540p',
  generate_timing: 'immediate',
  cache_dir: '',
  cache_limit_mb: 4096,
});

/** @type {Set<string>} */
const RESOLUTION_IDS = new Set(PROXY_RESOLUTIONS.map((r) => String(r.id)));
/** @type {Set<string>} */
const TIMING_IDS = new Set(PROXY_TIMINGS.map((t) => String(t.id)));
/** @param {any} v */
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** @param {any} raw */
export function normalizeProxySettings(raw) {
  const s = isObj(raw) ? raw : {};
  const resolution = typeof s.resolution === 'string' && RESOLUTION_IDS.has(s.resolution.trim())
    ? s.resolution.trim()
    : DEFAULT_PROXY_SETTINGS.resolution;
  const timingRaw = typeof s.generate_timing === 'string' ? s.generate_timing.trim().toLowerCase() : '';
  const generate_timing = TIMING_IDS.has(timingRaw) ? timingRaw : DEFAULT_PROXY_SETTINGS.generate_timing;
  const limitRaw = Number(s.cache_limit_mb);
  const cache_limit_mb = Number.isFinite(limitRaw)
    ? Math.max(64, Math.min(1_048_576, Math.round(limitRaw)))
    : DEFAULT_PROXY_SETTINGS.cache_limit_mb;
  return {
    auto_generate: s.auto_generate === undefined ? true : Boolean(s.auto_generate),
    resolution,
    generate_timing,
    cache_dir: typeof s.cache_dir === 'string' ? s.cache_dir.trim() : '',
    cache_limit_mb,
  };
}

/** @param {any} raw */
export function serializeProxySettings(raw) {
  return JSON.stringify(normalizeProxySettings(raw));
}

/** @param {any} text */
export function deserializeProxySettings(text) {
  if (typeof text !== 'string' || text.trim() === '') return { ...DEFAULT_PROXY_SETTINGS };
  try {
    return normalizeProxySettings(JSON.parse(text));
  } catch {
    return { ...DEFAULT_PROXY_SETTINGS };
  }
}

/** @param {any} current @param {any} baseline */
export function proxySettingsDirty(current, baseline) {
  const currentSerialized = typeof current === 'string' ? current : serializeProxySettings(current);
  const baselineSerialized = typeof baseline === 'string' ? baseline : serializeProxySettings(baseline);
  return currentSerialized !== baselineSerialized;
}

/** Mirrors the server's proxy dimension math for UI previews. */
/** @param {any} srcWidth @param {any} srcHeight @param {any} [resolution] */
export function computeProxyTargetSize(srcWidth, srcHeight, resolution = '540p') {
  const sw = Math.max(2, Number(srcWidth) || 2);
  const sh = Math.max(2, Number(srcHeight) || 2);
  const preset = RESOLUTION_IDS.has(resolution) ? resolution : '540p';
  let scale;
  if (preset === '1/2') scale = 0.5;
  else if (preset === '1/4') scale = 0.25;
  else if (preset === '960p') scale = Math.min(1, 960 / sh);
  else scale = Math.min(1, 540 / sh);
  /** @param {any} v */
  const even = (v) => {
    const r = Math.max(2, Math.round(v));
    return r - (r % 2);
  };
  return { width: even(sw * scale), height: even(sh * scale), scale, resolution: preset };
}

/** @param {any} project @param {any} trackIds @param {any} frame */
function overlapsAt(project, trackIds, frame) {
  let count = 0;
  for (const c of project?.timeline?.clips ?? []) {
    if (!trackIds.has(c.track_id)) continue;
    const start = c.tl_range?.start?.num ?? 0;
    const end = c.tl_range?.end?.num ?? start;
    if (frame >= start && frame < end) count += 1;
  }
  return count;
}

/**
 * Deterministic proxy generation order: clips under/near the playhead first,
 * with heavier overlap sections prioritized ahead of far-away clips.
 */
/** @param {any} project @param {any} [playhead] @param {any} [pendingIds] */
export function planProxyPriority(project, playhead = 0, pendingIds = null) {
  /** @type {Set<string>} */
  const trackIds = new Set(
    (project?.timeline?.tracks ?? [])
      .filter((/** @type {any} */ t) => (t.kind === 'video_primary' || t.kind === 'video_overlay') && !t.muted)
      .map((/** @type {any} */ t) => String(t.track_id)),
  );
  const pending = pendingIds ? new Set(pendingIds) : null;
  const rows = [];
  for (const asset of project?.assets ?? []) {
    if (asset.media_kind !== 'video') continue;
    if (pending && !pending.has(asset.asset_id)) continue;
    let best = { tier: 2, distance: Number.MAX_SAFE_INTEGER, overlap: 0 };
    for (const clip of project?.timeline?.clips ?? []) {
      if (clip.asset_id !== asset.asset_id || !trackIds.has(clip.track_id)) continue;
      const start = clip.tl_range?.start?.num ?? 0;
      const end = clip.tl_range?.end?.num ?? start;
      const active = playhead >= start && playhead < end;
      const distance = active ? 0 : playhead < start ? start - playhead : playhead - end;
      const tier = active ? 0 : distance <= 450 ? 1 : 2;
      const overlap = overlapsAt(project, trackIds, active ? playhead : start);
      const candidate = { tier, distance, overlap };
      if (
        candidate.tier < best.tier ||
        (candidate.tier === best.tier && candidate.distance < best.distance) ||
        (candidate.tier === best.tier &&
          candidate.distance === best.distance &&
          candidate.overlap > best.overlap)
      ) {
        best = candidate;
      }
    }
    rows.push({
      assetId: asset.asset_id,
      tier: best.tier,
      distance: best.distance,
      overlap: best.overlap,
    });
  }
  rows.sort(
    (a, b) =>
      a.tier - b.tier ||
      a.distance - b.distance ||
      b.overlap - a.overlap ||
      a.assetId.localeCompare(b.assetId),
  );
  return rows.map((r) => r.assetId);
}

/** @param {any} bytes */
export function formatBytes(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n < 0) return '0 B';
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

/** @param {any} language @param {string} ko @param {string} en @param {string} ja */
const pickLang = (language, ko, en, ja) => (language === 'ja' ? ja : language === 'en' ? en : ko);

/** @param {any} status @param {any} [language] */
export function statusLabel(status, language = 'ko') {
  switch (status) {
    case 'done': return pickLang(language, '준비됨', 'Ready', '準備完了');
    case 'generating': return pickLang(language, '생성 중', 'Generating', '生成中');
    case 'pending': return pickLang(language, '대기', 'Pending', '待機');
    case 'failed': return pickLang(language, '실패', 'Failed', '失敗');
    case 'none': return pickLang(language, '없음', 'None', 'なし');
    default: return status ? String(status) : pickLang(language, '없음', 'None', 'なし');
  }
}

/** @param {any} payload @param {any} [language] */
export function summarizeProxyStatus(payload, language = 'ko') {
  const summary = payload?.summary ?? {};
  const total = Number(summary.total) || 0;
  const ready = Number(summary.ready) || 0;
  const pending = Number(summary.pending) || 0;
  const generating = Number(summary.generating) || 0;
  const failed = Number(summary.failed) || 0;
  const cacheBytes = Number(summary.cache_bytes) || 0;
  const cacheLimitBytes = Number(summary.cache_limit_bytes) || 0;
  let headline;
  if (total === 0) headline = pickLang(language, '프록시 대상 영상 없음', 'No videos need proxies', 'プロキシ対象の動画なし');
  else if (ready === total) headline = pickLang(language, `프록시 준비 완료 ${ready}/${total}`, `Proxies ready ${ready}/${total}`, `プロキシ準備完了 ${ready}/${total}`);
  else if (generating > 0) headline = pickLang(language, `프록시 생성 중 ${ready}/${total}`, `Generating proxies ${ready}/${total}`, `プロキシ生成中 ${ready}/${total}`);
  else if (failed > 0) headline = pickLang(language, `프록시 준비 ${ready}/${total} · 실패 ${failed}`, `Proxies ready ${ready}/${total} · failed ${failed}`, `プロキシ準備 ${ready}/${total} · 失敗 ${failed}`);
  else headline = pickLang(language, `프록시 대기 ${ready}/${total}`, `Proxies pending ${ready}/${total}`, `プロキシ待機 ${ready}/${total}`);
  return {
    total,
    ready,
    pending,
    generating,
    failed,
    percent: total > 0 ? Math.round((ready / total) * 100) : 0,
    cacheBytes,
    cacheLimitBytes,
    cacheUsedLabel: `${formatBytes(cacheBytes)} / ${formatBytes(cacheLimitBytes)}`,
    headline,
    playing: Boolean(payload?.playing),
    throttled: Boolean(payload?.throttled),
  };
}

export default {
  SCHEMA_VERSION,
  STORAGE_KEY,
  PROXY_RESOLUTIONS,
  PROXY_TIMINGS,
  DEFAULT_PROXY_SETTINGS,
  normalizeProxySettings,
  serializeProxySettings,
  proxySettingsDirty,
  deserializeProxySettings,
  computeProxyTargetSize,
  planProxyPriority,
  formatBytes,
  statusLabel,
  summarizeProxyStatus,
};
