<script lang="ts">
  import { onDestroy } from 'svelte';
  import { modalA11y } from '../../lib/editor/modalA11y';
  import {
    cleanupProxyCache,
    fetchProxyStatus,
    generateProxies,
    saveProxySettings,
  } from '../../lib/editor/api';
  import { buildAssetDisplayNames } from '../../lib/editor/mediaPreview';
  import type { JsonMediaAsset, ProxySettingsDto, ProxyStatusResp } from '../../lib/editor/types';
  import {
    DEFAULT_PROXY_SETTINGS,
    PROXY_RESOLUTIONS,
    PROXY_TIMINGS,
    STORAGE_KEY,
    deserializeProxySettings,
    formatBytes,
    normalizeProxySettings,
    proxySettingsDirty,
    serializeProxySettings,
    statusLabel,
    summarizeProxyStatus,
  } from '../../modules/monta-auto-proxy-settings.mjs';
  import { deriveProxyAssetDisplay, summarizeProxyIconStatus } from '../../modules/proxy-status-icon-ui.mjs';
  import EditorIcon from './EditorIcon.svelte';
  import type { Language } from '../../lib/i18n';

  interface Props { open: boolean; language?: Language; assets?: JsonMediaAsset[]; onClose: () => void; }
  let { open, language = 'ko', assets = [], onClose }: Props = $props();
  const assetDisplayNames = $derived(buildAssetDisplayNames(assets));
  const tr = (ko: string, en: string, ja: string) => (language === 'ja' ? ja : language === 'en' ? en : ko);

  let status = $state<ProxyStatusResp | null>(null);
  let settings = $state<ProxySettingsDto>({ ...DEFAULT_PROXY_SETTINGS });
  let settingsBaseline = $state<ProxySettingsDto>({ ...DEFAULT_PROXY_SETTINGS });
  let busy = $state(false);
  let note = $state('');
  let error = $state('');
  let pollTimer: ReturnType<typeof setInterval> | null = null;

  const summary = $derived(summarizeProxyStatus(status, language));
  const proxyIcon = $derived(summarizeProxyIconStatus(status, { language }));
  const assetProxyDisplay = (asset: any) => deriveProxyAssetDisplay(asset, { language });

  function applySettings(next: ProxySettingsDto) {
    const normalized = normalizeProxySettings(next) as ProxySettingsDto;
    settings = normalized;
    settingsBaseline = { ...normalized };
  }

  function syncSettingsFromStatus(next: ProxyStatusResp | null, force = false) {
    if (!next?.settings) return;
    if (!force && proxySettingsDirty(settings, settingsBaseline)) return;
    applySettings(next.settings);
  }

  async function refresh() {
    try {
      const next = await fetchProxyStatus();
      status = next;
      syncSettingsFromStatus(next);
    } catch (err) {
      error = err instanceof Error ? err.message : tr('프록시 상태를 불러오지 못했습니다.', 'Could not load proxy status.', 'プロキシ状態を読み込めませんでした。');
    }
  }

  function stopPolling() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  $effect(() => {
    if (!open) {
      stopPolling();
      return;
    }
    error = '';
    note = '';
    try {
      const saved = deserializeProxySettings(localStorage.getItem(STORAGE_KEY) ?? '');
      applySettings(saved as ProxySettingsDto);
    } catch {
      applySettings({ ...DEFAULT_PROXY_SETTINGS });
    }
    void refresh().then(() => {
      if (!status) settings = normalizeProxySettings(settings) as ProxySettingsDto;
    });
    stopPolling();
    pollTimer = setInterval(() => { void refresh(); }, 1000);
    return stopPolling;
  });

  onDestroy(stopPolling);

  async function save() {
    busy = true;
    error = '';
    note = '';
    try {
      const normalized = normalizeProxySettings(settings) as ProxySettingsDto;
      const next = await saveProxySettings(normalized);
      status = next;
      applySettings(normalized);
      localStorage.setItem(STORAGE_KEY, serializeProxySettings(normalized));
      note = tr('저장됨 · 설정은 이 기기와 캐시에 유지됩니다.', 'Saved · settings are kept on this device and cache.', '保存済み · 設定はこの端末とキャッシュに保持されます。');
    } catch (err) {
      error = err instanceof Error ? err.message : tr('프록시 설정 저장 실패', 'Failed to save proxy settings', 'プロキシ設定の保存に失敗');
    } finally {
      busy = false;
    }
  }

  async function generateNow() {
    busy = true;
    error = '';
    note = '';
    try {
      if (proxySettingsDirty(settings, settingsBaseline)) {
        const normalized = normalizeProxySettings(settings) as ProxySettingsDto;
        const saved = await saveProxySettings(normalized);
        status = saved;
        applySettings(normalized);
        localStorage.setItem(STORAGE_KEY, serializeProxySettings(normalized));
      }
      const next = await generateProxies();
      status = next;
      note =
        next.summary.total === 0
          ? tr('프록시 생성 대상이 없습니다 (지원되는 동영상 없음).', 'No proxy targets (no supported videos).', 'プロキシ生成対象がありません（対応動画なし）。')
          : tr('프록시 생성을 시작했습니다. 편집은 계속 가능합니다.', 'Proxy generation started. You can keep editing.', 'プロキシ生成を開始しました。編集は続けられます。');
    } catch (err) {
      error = err instanceof Error ? err.message : tr('프록시 생성 시작 실패', 'Failed to start proxy generation', 'プロキシ生成の開始に失敗');
    } finally {
      busy = false;
    }
  }

  async function cleanup(all: boolean) {
    busy = true;
    error = '';
    note = '';
    try {
      status = await cleanupProxyCache(all);
      note = all ? tr('프록시 캐시를 모두 비웠습니다.', 'Cleared the entire proxy cache.', 'プロキシキャッシュをすべて消去しました。') : tr('캐시 상한에 맞춰 오래된 프록시를 정리했습니다.', 'Removed old proxies to fit the cache limit.', 'キャッシュ上限に合わせて古いプロキシを整理しました。');
    } catch (err) {
      error = err instanceof Error ? err.message : tr('프록시 캐시 정리 실패', 'Failed to clean the proxy cache', 'プロキシキャッシュの整理に失敗');
    } finally {
      busy = false;
    }
  }
</script>

{#if open}
  <div class="backdrop" role="presentation">
    <div class="modal" role="dialog" aria-modal="true" aria-labelledby="proxy-title"
      use:modalA11y={{ onEscape: onClose }} data-testid="proxy-settings-modal">
      <header>
        <h3 id="proxy-title">{tr('자동 프록시 설정', 'Auto proxy settings', '自動プロキシ設定')}</h3>
        <button
          type="button"
          class="icon-only"
          aria-label={tr('프록시 설정 닫기', 'Close proxy settings', 'プロキシ設定を閉じる')}
          title={tr('닫기 (Esc)', 'Close (Esc)', '閉じる (Esc)')}
          onclick={onClose}
        >
          <EditorIcon name="clear" size={15} />
        </button>
      </header>

      <div class="status-card" data-testid="proxy-status-summary">
        <strong class="status-headline">
          <span
            class="proxy-modal-icon {proxyIcon.state}"
            data-testid="proxy-modal-status-icon"
            data-proxy-state={proxyIcon.state}
            title={proxyIcon.tooltip}
            aria-label={proxyIcon.ariaLabel}
            role="img"
          >
            <EditorIcon name={proxyIcon.icon} size={16} />
          </span>
          {summary.headline}
        </strong>
        <div class="progress-track" aria-label={tr('프록시 준비 진행률', 'Proxy preparation progress', 'プロキシ準備の進捗')}>
          <div class="progress-fill" style="width:{summary.percent}%"></div>
        </div>
        <span class="muted">
          {tr('캐시', 'Cache', 'キャッシュ')} {summary.cacheUsedLabel} · {status?.resolved_cache_root ?? '—'}
          {#if summary.throttled} · {tr('재생 중 완만 생성', 'gentle generation during playback', '再生中は緩やかに生成')}{/if}
        </span>
      </div>

      <label class="row">
        <input type="checkbox" bind:checked={settings.auto_generate} data-testid="proxy-auto-generate" />
        {tr('자동 프록시 생성 (프록시 없는 클립은 원본으로 바로 편집 시작)', 'Auto-generate proxies (clips without proxies start editing from the original immediately)', 'プロキシ自動生成（プロキシ未作成のクリップは元データで直ちに編集開始）')}
      </label>

      <div class="grid">
        <label>{tr('프록시 해상도', 'Proxy resolution', 'プロキシ解像度')}
          <select bind:value={settings.resolution} data-testid="proxy-resolution">
            {#each PROXY_RESOLUTIONS as option (option.id)}
              <option value={option.id}>{language === 'ja' ? option.labelJa : language === 'en' ? option.labelEn : option.label} · {language === 'ja' ? option.descriptionJa : language === 'en' ? option.descriptionEn : option.description}</option>
            {/each}
          </select>
        </label>
        <label>{tr('생성 시점', 'Generation timing', '生成タイミング')}
          <select bind:value={settings.generate_timing} data-testid="proxy-generate-timing">
            {#each PROXY_TIMINGS as option (option.id)}
              <option value={option.id}>{language === 'ja' ? option.labelJa : language === 'en' ? option.labelEn : option.label} · {language === 'ja' ? option.descriptionJa : language === 'en' ? option.descriptionEn : option.description}</option>
            {/each}
          </select>
        </label>
      </div>

      <label>{tr('캐시 위치 (비우면 프로젝트 캐시 폴더)', 'Cache location (empty uses project cache folder)', 'キャッシュ位置（空欄ならプロジェクトキャッシュフォルダ）')}
        <input type="text" bind:value={settings.cache_dir} placeholder={tr('예: ~/Library/Caches/MontaCut/proxy', 'e.g. ~/Library/Caches/MontaCut/proxy', '例: ~/Library/Caches/MontaCut/proxy')}
          data-testid="proxy-cache-dir" />
      </label>
      <label>{tr('캐시 용량 상한 (MB)', 'Cache size limit (MB)', 'キャッシュ容量上限 (MB)')}
        <input type="number" min="64" step="64" bind:value={settings.cache_limit_mb}
          data-testid="proxy-cache-limit" />
      </label>

      <p class="note">{tr('편집·미리보기는 준비된 프록시를 자동 사용하고, MP4 출력은 항상 원본을 사용합니다. 생성 중에도 편집은 원본으로 계속됩니다.', 'Editing and preview automatically use ready proxies, while MP4 export always uses originals. Editing continues from originals while proxies generate.', '編集・プレビューは準備済みプロキシを自動使用し、MP4 書き出しは常に元データを使用します。生成中も元データで編集を続けられます。')}</p>

      {#if status?.assets?.length}
        <div class="asset-status-list" data-testid="proxy-asset-list">
          {#each status.assets.slice(0, 30) as asset, assetIndex (asset.asset_id)}
            {@const display = assetProxyDisplay(asset)}
            <div class="asset-status-row">
              <span class="asset-id">{assetDisplayNames.get(asset.asset_id) ?? `미디어 ${assetIndex + 1}`}</span>
              <span
                class="proxy-modal-icon {display.state}"
                data-proxy-state={display.state}
                title={display.tooltip}
                aria-label={display.ariaLabel}
                role="img"
              >
                <EditorIcon name={display.icon} size={15} />
                <span class="asset-status-label">{statusLabel(asset.status, language)}</span>
              </span>
              <span class="muted">
                {#if asset.status === 'generating'}
                  {Math.round((asset.progress ?? 0) * 100)}%
                {:else if asset.width && asset.height}
                  {asset.width}×{asset.height}
                {:else if asset.error}
                  {asset.error}
                {:else}
                  —
                {/if}
              </span>
            </div>
          {/each}
        </div>
      {/if}

      {#if error}<p class="error" role="alert">{error}</p>{/if}
      {#if note}<p class="saved">{note}</p>{/if}

      <div class="actions">
        <button type="button" class="primary" onclick={save} disabled={busy} title={tr('프록시 설정 저장', 'Save proxy settings', 'プロキシ設定を保存')} data-testid="proxy-save-btn">
          <EditorIcon name="save" size={14} /> {tr('저장', 'Save', '保存')}
        </button>
        <button type="button" onclick={generateNow} disabled={busy} title={tr('지금 프록시 생성', 'Generate proxies now', '今すぐプロキシ生成')} data-testid="proxy-generate-btn">
          <EditorIcon name="proxy-generating" size={14} /> {tr('지금 생성', 'Generate now', '今すぐ生成')}
        </button>
        <button type="button" onclick={() => cleanup(false)} disabled={busy} title={tr('캐시 상한에 맞춰 오래된 프록시 정리', 'Remove old proxies to fit the cache limit', 'キャッシュ上限に合わせて古いプロキシを整理')} data-testid="proxy-cleanup-btn">
          <EditorIcon name="storage" size={14} /> {tr('캐시 정리', 'Clean cache', 'キャッシュ整理')}
        </button>
        <button type="button" onclick={() => cleanup(true)} disabled={busy} title={tr('프록시 캐시 전체 삭제', 'Delete the entire proxy cache', 'プロキシキャッシュをすべて削除')} data-testid="proxy-clear-btn">
          <EditorIcon name="trash" size={14} /> {tr('전체 삭제', 'Delete all', 'すべて削除')}
        </button>
      </div>
    </div>
  </div>
{/if}

<style>
  .backdrop { position: fixed; inset: 0; background: rgba(6,9,15,.76); display: grid; place-items: center; z-index: 75; }
  .modal { width: min(620px, 94vw); max-height: 90vh; overflow-y: auto; overflow-x: hidden; background: #141925; border: 1px solid #3b4c6b; border-radius: 10px; padding: 16px; color: #e2e8f0; display: grid; gap: 10px; font-size: 12px; }
  header { display: flex; justify-content: space-between; align-items: center; }
  h3 { margin: 0; font-size: 15px; }
  label { display: grid; gap: 4px; color: #94a3b8; }
  label.row { display: flex; align-items: center; gap: 6px; color: #e2e8f0; }
  input[type='text'], input[type='number'], select { background: #090d14; color: #e2e8f0; border: 1px solid #2f3d56; border-radius: 4px; padding: 5px 7px; min-width: 0; max-width: 100%; box-sizing: border-box; }
  .grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 8px; }
  .grid > label { min-width: 0; }
  .status-card { display: grid; gap: 6px; padding: 10px; background: #0d121b; border: 1px solid #2b364a; border-radius: 8px; }
  .progress-track { height: 8px; background: #1e293b; border-radius: 999px; overflow: hidden; }
  .progress-fill { height: 100%; background: linear-gradient(90deg, #f2a33c, #57c98a); transition: width .25s ease; }
  .muted { color: #94a3b8; font-size: 11px; overflow-wrap: anywhere; }
  .note { color: #94a3b8; margin: 0; line-height: 1.5; }
  .saved { color: var(--mc-ok, #57c98a); margin: 0; }
  .error { color: #f87171; margin: 0; }
  .asset-status-list { max-height: 170px; overflow: auto; border: 1px solid #263247; border-radius: 6px; padding: 6px; display: grid; gap: 4px; }
  .asset-status-row { display: grid; grid-template-columns: 1fr 68px 1.2fr; gap: 6px; align-items: center; }
  .asset-id { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; }
  .status-headline { display: inline-flex; align-items: center; gap: 6px; }
  .proxy-modal-icon {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    border-radius: 6px;
    padding: 2px 5px;
    border: 1px solid #2b364a;
    background: #111827;
    color: #94a3b8;
    justify-self: start;
  }
  .proxy-modal-icon.proxy { color: #86efac; border-color: rgba(87, 201, 138, 0.45); background: rgba(87, 201, 138, 0.12); }
  .proxy-modal-icon.generating { color: #fcd34d; border-color: rgba(242, 163, 60, 0.45); background: rgba(242, 163, 60, 0.14); }
  .proxy-modal-icon.original { color: #cbd5e1; }
  .proxy-modal-icon.none { color: #6f7a87; }
  .asset-status-label { font-size: 10px; }
  .asset-status-row { grid-template-columns: 1fr auto 1.2fr; }
  .actions { display: flex; flex-wrap: wrap; gap: 6px; }
  .primary { background: var(--mc-tungsten-amber, #f2a33c); color: var(--mc-neutral-950, #0a0c0f); border: 1px solid var(--mc-tungsten-amber, #f2a33c); border-radius: 6px; padding: 7px 12px; cursor: pointer; }
  button { background: #232d40; color: #e2e8f0; border: 1px solid #475569; border-radius: 6px; padding: 5px 10px; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; gap: 5px; }
  button.icon-only { width: 28px; height: 28px; padding: 0; }
  button:disabled { opacity: .55; cursor: default; }
</style>
