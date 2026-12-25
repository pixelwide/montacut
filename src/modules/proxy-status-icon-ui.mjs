// 몬타컷 프록시 사용 상태 아이콘 표시 순수 모듈 (DOM 의존 없음)
// 프록시 사용 중 / 원본 / 생성 중 / 없음 4상태를 서로 다른 선형 아이콘과 툴팁으로 파생한다.

export const PROXY_ICON_STATES = Object.freeze({
  PROXY: 'proxy',
  ORIGINAL: 'original',
  GENERATING: 'generating',
  NONE: 'none',
});

export const PROXY_ICON_META = Object.freeze({
  proxy: Object.freeze({
    state: 'proxy',
    icon: 'proxy-use',
    label: '프록시 사용 중',
    shortLabel: '프록시',
    ariaLabel: '프록시 사용 중',
    tooltip: '프록시 사용 중 · 편집·미리보기는 프록시로 재생하고 출력은 원본을 사용합니다.',
    tone: 'proxy',
  }),
  original: Object.freeze({
    state: 'original',
    icon: 'proxy-original',
    label: '원본',
    shortLabel: '원본',
    ariaLabel: '원본 사용 중',
    tooltip: '원본 사용 중 · 프록시 없이 원본 파일로 재생합니다.',
    tone: 'original',
  }),
  generating: Object.freeze({
    state: 'generating',
    icon: 'proxy-generating',
    label: '생성 중',
    shortLabel: '생성 중',
    ariaLabel: '프록시 생성 중',
    tooltip: '프록시 생성 중 · 완료 전까지 원본으로 재생합니다.',
    tone: 'generating',
  }),
  none: Object.freeze({
    state: 'none',
    icon: 'proxy-none',
    label: '없음',
    shortLabel: '없음',
    ariaLabel: '프록시 없음',
    tooltip: '프록시 없음 · 원본으로 재생합니다.',
    tone: 'none',
  }),
});

/** @param {any} language @param {string} ko @param {string} en @param {string} ja */
const pickLang = (language, ko, en, ja) => (language === 'ja' ? ja : language === 'en' ? en : ko);

/** @param {any} value */
const clampProgress = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
};

/** @param {any} asset */
const isVideoAsset = (asset) => asset?.media_kind === 'video';

/**
 * 프록시 상태 문자열을 4상태 아이콘 표시로 변환한다.
 * @param {any} entry
 * @param {{ useProxy?: boolean, progress?: number, language?: string }} [options]
 */
export function deriveProxyAssetDisplay(entry, options = {}) {
  const useProxy = options.useProxy !== false;
  const lang = options.language ?? 'ko';
  const status = typeof entry?.status === 'string' ? entry.status.trim().toLowerCase() : 'none';
  const progress = clampProgress(options.progress ?? entry?.progress ?? (status === 'done' ? 1 : 0));
  const percent = Math.round(progress * 100);

  if (!useProxy) {
    return Object.freeze({
      ...PROXY_ICON_META.original,
      state: PROXY_ICON_STATES.ORIGINAL,
      progress,
      progressPercent: null,
      tooltip: pickLang(lang, '프록시 사용 꺼짐 · 원본으로 재생합니다.', 'Proxy use off · playing the original.', 'プロキシ使用オフ · 元データで再生します。'),
      ariaLabel: pickLang(lang, '원본 사용 중 · 프록시 사용 꺼짐', 'Using original · proxy use off', '元データ使用中 · プロキシ使用オフ'),
      showProgress: false,
    });
  }
  if (status === 'done') {
    return Object.freeze({
      ...PROXY_ICON_META.proxy,
      progress: 1,
      progressPercent: 100,
      tooltip: pickLang(lang, PROXY_ICON_META.proxy.tooltip, 'Using proxy · edit/preview play the proxy and export uses the original.', 'プロキシ使用中 · 編集・プレビューはプロキシ、書き出しは元データを使用します。'),
      ariaLabel: pickLang(lang, PROXY_ICON_META.proxy.ariaLabel, 'Using proxy', 'プロキシ使用中'),
      showProgress: false,
    });
  }
  if (status === 'generating' || status === 'pending') {
    const waiting = status === 'pending';
    const base = PROXY_ICON_META.generating;
    const tooltip = waiting
      ? pickLang(lang, `프록시 생성 대기${progress > 0 ? ` ${percent}%` : ''} · 완료 전까지 원본으로 재생합니다.`, `Proxy generation pending${progress > 0 ? ` ${percent}%` : ''} · playing the original until done.`, `プロキシ生成待機${progress > 0 ? ` ${percent}%` : ''} · 完了まで元データで再生します。`)
      : pickLang(lang, `프록시 생성 중 ${percent}% · 완료 전까지 원본으로 재생합니다.`, `Generating proxy ${percent}% · playing the original until done.`, `プロキシ生成中 ${percent}% · 完了まで元データで再生します。`);
    return Object.freeze({
      ...base,
      state: PROXY_ICON_STATES.GENERATING,
      label: waiting ? pickLang(lang, '생성 대기', 'Pending', '生成待機') : pickLang(lang, '생성 중', 'Generating', '生成中'),
      ariaLabel: waiting ? pickLang(lang, '프록시 생성 대기', 'Proxy generation pending', 'プロキシ生成待機') : pickLang(lang, `프록시 생성 중 ${percent}%`, `Generating proxy ${percent}%`, `プロキシ生成中 ${percent}%`),
      progress,
      progressPercent: percent,
      tooltip,
      showProgress: true,
      waiting,
    });
  }
  if (status === 'failed' || status === 'disconnected') {
    const failed = status === 'failed';
    return Object.freeze({
      ...PROXY_ICON_META.original,
      state: PROXY_ICON_STATES.ORIGINAL,
      progress,
      progressPercent: null,
      tooltip: failed
        ? pickLang(lang, '프록시 생성 실패 · 원본으로 재생합니다.', 'Proxy generation failed · playing the original.', 'プロキシ生成失敗 · 元データで再生します。')
        : pickLang(lang, '프록시 연결 끊김 · 원본으로 재생합니다.', 'Proxy disconnected · playing the original.', 'プロキシ接続切断 · 元データで再生します。'),
      ariaLabel: failed ? pickLang(lang, '원본 사용 중 · 프록시 생성 실패', 'Using original · proxy generation failed', '元データ使用中 · プロキシ生成失敗') : pickLang(lang, '원본 사용 중 · 프록시 연결 끊김', 'Using original · proxy disconnected', '元データ使用中 · プロキシ接続切断'),
      showProgress: false,
      fallbackReason: status,
    });
  }
  return Object.freeze({
    ...PROXY_ICON_META.none,
    state: PROXY_ICON_STATES.NONE,
    progress,
    progressPercent: null,
    tooltip: pickLang(lang, PROXY_ICON_META.none.tooltip, 'No proxy · playing the original.', 'プロキシなし · 元データで再生します。'),
    ariaLabel: pickLang(lang, PROXY_ICON_META.none.ariaLabel, 'No proxy', 'プロキシなし'),
    showProgress: false,
  });
}

/**
 * 전체/선택 자산 기준 하단 상태 구간용 프록시 아이콘 표시를 파생한다.
 * @param {any} payload
 * @param {{ project?: any, selectedAssetIds?: string[], useProxy?: boolean, language?: string }} [options]
 */
export function summarizeProxyIconStatus(payload, options = {}) {
  const lang = options.language ?? 'ko';
  const project = options.project ?? null;
  const videoAssets = (project?.assets ?? []).filter(isVideoAsset);
  const assets = Array.isArray(payload?.assets) ? payload.assets : [];
  const byId = new Map(assets.map((/** @type {any} */ a) => [String(a?.asset_id ?? ''), a]));
  const selectedIds = (options.selectedAssetIds ?? []).map(String).filter(Boolean);

  if (selectedIds.length > 0) {
    const selectedEntries = selectedIds.map((id) => byId.get(id));
    const selectedDisplays = selectedIds.map((id) => {
      const asset = videoAssets.find((/** @type {any} */ a) => String(a.asset_id) === id);
      if (asset && !byId.has(id)) return deriveProxyAssetDisplay(null, { useProxy: options.useProxy, language: lang });
      return deriveProxyAssetDisplay(byId.get(id), { useProxy: options.useProxy, language: lang });
    });
    const first = selectedDisplays[0];
    if (selectedDisplays.length === 1) return first;
    const generating = selectedDisplays.find((d) => d.state === PROXY_ICON_STATES.GENERATING);
    if (generating) return generating;
    const original = selectedDisplays.find((d) => d.state === PROXY_ICON_STATES.ORIGINAL);
    if (original) return original;
    const none = selectedDisplays.find((d) => d.state === PROXY_ICON_STATES.NONE);
    if (none) return none;
    return deriveProxyAssetDisplay({ status: 'done' }, { useProxy: options.useProxy, language: lang });
  }

  if (!payload || videoAssets.length === 0) {
    return deriveProxyAssetDisplay(null, { useProxy: options.useProxy, language: lang });
  }

  const summary = payload.summary ?? {};
  const total = Number(summary.total) || videoAssets.length || assets.length;
  const ready = Number(summary.ready) || 0;
  const generating = Number(summary.generating) || 0;
  const pending = Number(summary.pending) || 0;
  const failed = Number(summary.failed) || 0;
  const percent = total > 0 ? Math.round((ready / total) * 100) : 0;

  if (generating > 0 || pending > 0) {
    const base = PROXY_ICON_META.generating;
    const waiting = generating === 0 && pending > 0;
    return Object.freeze({
      ...base,
      state: PROXY_ICON_STATES.GENERATING,
      label: waiting ? pickLang(lang, '생성 대기', 'Pending', '生成待機') : pickLang(lang, '생성 중', 'Generating', '生成中'),
      ariaLabel: waiting ? pickLang(lang, `프록시 생성 대기 ${ready}/${total}`, `Proxy generation pending ${ready}/${total}`, `プロキシ生成待機 ${ready}/${total}`) : pickLang(lang, `프록시 생성 중 ${ready}/${total}`, `Generating proxies ${ready}/${total}`, `プロキシ生成中 ${ready}/${total}`),
      progress: total > 0 ? ready / total : 0,
      progressPercent: percent,
      tooltip: waiting
        ? pickLang(lang, `프록시 생성 대기 ${ready}/${total} · 완료 전까지 원본으로 재생합니다.`, `Proxy generation pending ${ready}/${total} · playing the original until done.`, `プロキシ生成待機 ${ready}/${total} · 完了まで元データで再生します。`)
        : pickLang(lang, `프록시 생성 중 ${ready}/${total} (${percent}%) · 완료 전까지 원본으로 재생합니다.`, `Generating proxies ${ready}/${total} (${percent}%) · playing the original until done.`, `プロキシ生成中 ${ready}/${total} (${percent}%) · 完了まで元データで再生します。`),
      showProgress: true,
      waiting,
    });
  }
  if (total > 0 && ready >= total) {
    const base = PROXY_ICON_META.proxy;
    return Object.freeze({
      ...base,
      progress: 1,
      progressPercent: 100,
      tooltip: pickLang(lang, `프록시 사용 중 ${ready}/${total} · 편집·미리보기는 프록시, 출력은 원본입니다.`, `Using proxy ${ready}/${total} · edit/preview use proxies, export uses the original.`, `プロキシ使用中 ${ready}/${total} · 編集・プレビューはプロキシ、書き出しは元データです。`),
      ariaLabel: pickLang(lang, `프록시 사용 중 ${ready}/${total}`, `Using proxy ${ready}/${total}`, `プロキシ使用中 ${ready}/${total}`),
      showProgress: false,
    });
  }
  if (failed > 0) {
    const base = PROXY_ICON_META.original;
    return Object.freeze({
      ...base,
      state: PROXY_ICON_STATES.ORIGINAL,
      progress: total > 0 ? ready / total : 0,
      progressPercent: null,
      tooltip: pickLang(lang, `프록시 준비 ${ready}/${total} · 실패 ${failed}건은 원본으로 재생합니다.`, `Proxies ready ${ready}/${total} · ${failed} failed items play the original.`, `プロキシ準備 ${ready}/${total} · 失敗 ${failed}件は元データで再生します。`),
      ariaLabel: pickLang(lang, `원본 사용 중 · 프록시 실패 ${failed}건`, `Using original · ${failed} proxy failures`, `元データ使用中 · プロキシ失敗 ${failed}件`),
      showProgress: false,
      fallbackReason: 'failed',
    });
  }
  return deriveProxyAssetDisplay(null, { useProxy: options.useProxy, language: lang });
}

export default {
  PROXY_ICON_STATES,
  PROXY_ICON_META,
  deriveProxyAssetDisplay,
  summarizeProxyIconStatus,
};
