<script lang="ts">
  import { modalA11y } from '../../lib/editor/modalA11y';
  import {
    DEFAULT_STORAGE_SETTINGS,
    normalizeStorageSettings,
    type StorageSettings,
  } from '../../lib/editor/storageSettings';

  import type { Language } from '../../lib/i18n';
  interface Props { open: boolean; language?: Language; onClose: () => void; }
  let { open, language = 'ko', onClose }: Props = $props();
  const tr = (ko: string, en: string, ja: string) => (language === 'ja' ? ja : language === 'en' ? en : ko);
  const KEY = 'montacut-storage-settings';
  let settings = $state<StorageSettings>({ ...DEFAULT_STORAGE_SETTINGS });
  let savedNote = $state('');

  $effect(() => {
    if (open) {
      try { settings = normalizeStorageSettings(JSON.parse(localStorage.getItem(KEY) ?? 'null')); }
      catch { settings = { ...DEFAULT_STORAGE_SETTINGS }; }
      savedNote = '';
    }
  });

  function save() {
    settings = normalizeStorageSettings(settings);
    localStorage.setItem(KEY, JSON.stringify(settings));
    savedNote = tr('저장됨. 원본 자동 삭제는 어떤 설정에서도 하지 않습니다.', 'Saved. Originals are never deleted automatically under any setting.', '保存済み。元データはどの設定でも自動削除しません。');
  }
</script>

{#if open}
  <div class="backdrop" role="presentation">
    <div class="modal" role="dialog" aria-modal="true" aria-labelledby="storage-title"
      use:modalA11y={{ onEscape: onClose }} data-testid="storage-settings-modal">
      <header><h3 id="storage-title">{tr('파일 관리 설정', 'Storage settings', 'ファイル管理設定')}</h3>
        <button type="button" onclick={onClose}>{tr('닫기', 'Close', '閉じる')}</button></header>
      <label class="row"><input type="checkbox" bind:checked={settings.autoManage} /> {tr('자동 관리 켜기', 'Enable auto management', '自動管理をオン')}</label>
      <label>{tr('활성 폴더 (내부 SSD)', 'Active folder (internal SSD)', 'アクティブフォルダ (内蔵 SSD)')}
        <input type="text" bind:value={settings.activeDir} placeholder={tr('활성 프로젝트·프록시·캐시', 'Active projects · proxies · cache', 'アクティブプロジェクト・プロキシ・キャッシュ')} /></label>
      <label>{tr('아카이브 폴더 (외장 디스크)', 'Archive folder (external disk)', 'アーカイブフォルダ (外付けディスク)')}
        <input type="text" bind:value={settings.archiveDir} placeholder={tr('원본·종료 프로젝트', 'Originals · finished projects', '元データ・完了プロジェクト')} /></label>
      <label>{tr('프록시·캐시 위치', 'Proxy / cache location', 'プロキシ・キャッシュ位置')}
        <input type="text" bind:value={settings.proxyCacheDir} placeholder={tr('비우면 활성 폴더 사용', 'Leave empty to use the active folder', '空欄ならアクティブフォルダを使用')} /></label>
      <div class="grid">
        <label>{tr('미사용 기준 (일)', 'Unused threshold (days)', '未使用基準 (日)')}
          <input type="number" min="1" bind:value={settings.unusedDays} /></label>
        <label>{tr('여유 경고 기준 (GiB)', 'Low-space warning (GiB)', '空き容量警告基準 (GiB)')}
          <input type="number" min="1" bind:value={settings.lowSpaceWarnGiB} /></label>
      </div>
      <label class="row"><input type="checkbox" bind:checked={settings.confirmBeforeMove} /> {tr('이동 전 확인', 'Confirm before moving', '移動前に確認')}</label>
      <p class="note">{tr('이동은 복사 → 해시 검증 → 경로 전환 순서로만 하며, 원본 자동 삭제는 하지 않습니다. 재개 시 아카이브에서 활성 폴더로 복귀합니다.', 'Moves only run copy → hash verify → path switch, and never delete originals automatically. Resuming restores from the archive to the active folder.', '移動はコピー → ハッシュ検証 → パス切替の順のみで、元データを自動削除しません。再開時はアーカイブからアクティブフォルダへ戻します。')}</p>
      {#if savedNote}<p class="saved">{savedNote}</p>{/if}
      <button type="button" class="primary" onclick={save}>{tr('저장', 'Save', '保存')}</button>
    </div>
  </div>
{/if}

<style>
  .backdrop { position: fixed; inset: 0; background: rgba(6,9,15,.76); display: grid; place-items: center; z-index: 70; }
  .modal { width: min(520px, 94vw); background: #141925; border: 1px solid #3b4c6b; border-radius: 10px; padding: 16px; color: #e2e8f0; display: grid; gap: 10px; font-size: 12px; }
  header { display: flex; justify-content: space-between; align-items: center; }
  h3 { margin: 0; font-size: 15px; }
  label { display: grid; gap: 4px; color: #94a3b8; }
  label.row { display: flex; align-items: center; gap: 6px; color: #e2e8f0; }
  input[type='text'], input[type='number'] { background: #090d14; color: #e2e8f0; border: 1px solid #2f3d56; border-radius: 4px; padding: 5px 7px; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  .note { color: #94a3b8; margin: 0; line-height: 1.5; }
  .saved { color: var(--mc-ok, #57c98a); margin: 0; }
  .primary { background: var(--mc-tungsten-amber, #f2a33c); color: var(--mc-neutral-950, #0a0c0f); border: 1px solid var(--mc-tungsten-amber, #f2a33c); border-radius: 6px; padding: 7px; cursor: pointer; }
  button { background: #232d40; color: #e2e8f0; border: 1px solid #475569; border-radius: 6px; padding: 4px 10px; cursor: pointer; }
</style>
