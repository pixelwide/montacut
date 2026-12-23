<script lang="ts">
  import { modalA11y } from '../../lib/editor/modalA11y';
  import {
    DEFAULT_STORAGE_SETTINGS,
    normalizeStorageSettings,
    type StorageSettings,
  } from '../../lib/editor/storageSettings';

  interface Props { open: boolean; onClose: () => void; }
  let { open, onClose }: Props = $props();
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
    savedNote = '저장됨. 원본 자동 삭제는 어떤 설정에서도 하지 않습니다.';
  }
</script>

{#if open}
  <div class="backdrop" role="presentation">
    <div class="modal" role="dialog" aria-modal="true" aria-labelledby="storage-title"
      use:modalA11y={{ onEscape: onClose }} data-testid="storage-settings-modal">
      <header><h3 id="storage-title">파일 관리 설정</h3>
        <button type="button" onclick={onClose}>닫기</button></header>
      <label class="row"><input type="checkbox" bind:checked={settings.autoManage} /> 자동 관리 켜기</label>
      <label>활성 폴더 (내부 SSD)
        <input type="text" bind:value={settings.activeDir} placeholder="활성 프로젝트·프록시·캐시" /></label>
      <label>아카이브 폴더 (외장 디스크)
        <input type="text" bind:value={settings.archiveDir} placeholder="원본·종료 프로젝트" /></label>
      <label>프록시·캐시 위치
        <input type="text" bind:value={settings.proxyCacheDir} placeholder="비우면 활성 폴더 사용" /></label>
      <div class="grid">
        <label>미사용 기준 (일)
          <input type="number" min="1" bind:value={settings.unusedDays} /></label>
        <label>여유 경고 기준 (GiB)
          <input type="number" min="1" bind:value={settings.lowSpaceWarnGiB} /></label>
      </div>
      <label class="row"><input type="checkbox" bind:checked={settings.confirmBeforeMove} /> 이동 전 확인</label>
      <p class="note">이동은 복사 → 해시 검증 → 경로 전환 순서로만 하며, 원본 자동 삭제는 하지 않습니다. 재개 시 아카이브에서 활성 폴더로 복귀합니다.</p>
      {#if savedNote}<p class="saved">{savedNote}</p>{/if}
      <button type="button" class="primary" onclick={save}>저장</button>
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
