<script lang="ts">
  import { modalA11y } from '../../lib/editor/modalA11y';
  import { buildShortcutHelpView, getShortcutHelpGroups } from '../../lib/editor/shortcutHelp';
  import type { ActionId, KeyBinding } from '../../lib/editor/keymapPresets';
  import type { HostOs } from '../../lib/editor/hostPlatform';
  import type { Language } from '../../lib/i18n';

  interface Props {
    open: boolean;
    keymap: Partial<Record<ActionId, KeyBinding | null>>;
    hostOs: HostOs;
    language?: Language;
    presetLabel?: string;
    onClose: () => void;
  }

  let { open, keymap, hostOs, language = 'ko', presetLabel = '', onClose }: Props = $props();

  let query = $state('');
  let category = $state<string>('all');

  const view = $derived(buildShortcutHelpView(keymap, hostOs, { query, category, language }));
  const groups = $derived(getShortcutHelpGroups(language));
  const modKey = $derived(hostOs === 'macos' ? 'Cmd' : 'Ctrl');
  const text = $derived(
    language === 'ja'
      ? {
          title: 'ショートカットヘルプ',
          preset: presetLabel ? ` · 現在のプリセット ${presetLabel}` : '',
          close: '閉じる (Esc)',
          searchPlaceholder: '操作やキーを検索 (例: 分割, 削除, undo, Cmd+B)',
          searchLabel: 'ショートカットを検索',
          tabsLabel: 'ショートカット分類',
          all: 'すべて',
          empty: '該当する操作がありません。別の操作名やキーで検索してください。',
        }
      : language === 'en'
      ? {
          title: 'Shortcut Help',
          preset: presetLabel ? ` · Current preset ${presetLabel}` : '',
          close: 'Close (Esc)',
          searchPlaceholder: 'Search actions or keys (e.g. split, delete, undo, Cmd+B)',
          searchLabel: 'Search shortcuts',
          tabsLabel: 'Shortcut categories',
          all: 'All',
          empty: 'No matching actions. Try another action name or key combination.',
        }
      : {
          title: '단축키 도움말',
          preset: presetLabel ? ` · 현재 프리셋 ${presetLabel}` : '',
          close: '닫기 (Esc)',
          searchPlaceholder: '동작·키 검색 (예: 분할, 삭제, undo, Cmd+B)',
          searchLabel: '단축키 검색',
          tabsLabel: '단축키 분류',
          all: '전체',
          empty: '검색 결과가 없습니다. 다른 동작 이름이나 키 조합으로 찾아보세요.',
        }
  );

  $effect(() => {
    if (open) {
      query = '';
      category = 'all';
    }
  });
</script>

{#if open}
  <div class="help-backdrop" role="presentation" onclick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <div
      class="help-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="shortcut-help-title"
      use:modalA11y={{ onEscape: onClose, initialFocus: 'input[type="search"]' }}
      data-testid="shortcut-help-overlay"
    >
      <header class="help-head">
        <div>
          <h3 id="shortcut-help-title">{text.title}</h3>
          <p class="help-sub">
            {#if language === 'ja'}
              FCP · CapCut 準拠{text.preset}
              · <kbd>B</kbd> カミソリ · <kbd>{modKey}+B</kbd> 分割
              · <kbd>Delete</kbd> リップル削除 · <kbd>Space</kbd> 再生 · <kbd>J/K/L</kbd> シャトル · <kbd>I/O</kbd> 範囲
              · <kbd>Shift+\</kbd> 前後比較
            {:else if language === 'en'}
              FCP · CapCut conventions{text.preset}
              · <kbd>B</kbd> razor · <kbd>{modKey}+B</kbd> split
              · <kbd>Delete</kbd> ripple delete · <kbd>Space</kbd> play · <kbd>J/K/L</kbd> shuttle · <kbd>I/O</kbd> range
              · <kbd>Shift+\</kbd> before/after split
            {:else}
              FCP · CapCut 관습{text.preset}
              · <kbd>B</kbd> 면도날 · <kbd>{modKey}+B</kbd> 분할
              · <kbd>Delete</kbd> 리플 삭제 · <kbd>Space</kbd> 재생 · <kbd>J/K/L</kbd> 셔틀 · <kbd>I/O</kbd> 구간
              · <kbd>Shift+\</kbd> 전후 비교
            {/if}
          </p>
        </div>
        <button type="button" class="close-btn" onclick={onClose} data-testid="shortcut-help-close">{text.close}</button>
      </header>

      <div class="help-controls">
        <input
          type="search"
          class="help-search"
          bind:value={query}
          placeholder={text.searchPlaceholder}
          aria-label={text.searchLabel}
          data-testid="shortcut-help-search"
        />
        <div class="help-tabs" role="tablist" aria-label={text.tabsLabel}>
          <button
            type="button"
            class="tab-btn"
            class:active={category === 'all'}
            role="tab"
            aria-selected={category === 'all'}
            onclick={() => (category = 'all')}
          >
            {text.all}
          </button>
          {#each groups as group (group.id)}
            <button
              type="button"
              class="tab-btn"
              class:active={category === group.id}
              role="tab"
              aria-selected={category === group.id}
              onclick={() => (category = group.id)}
            >
              {group.label}
            </button>
          {/each}
        </div>
      </div>

      <div class="help-meta" role="status">
        {#if language === 'ja'}
          {view.matched} / {view.total} 操作 · 物理キー基準({modKey} 表記) · IME 入力中は Esc で確定を抜けてから使用
        {:else if language === 'en'}
          {view.matched} / {view.total} actions · Physical keys ({modKey} labels) · When an IME is active, press Esc to leave composition first
        {:else}
          {view.matched} / {view.total}개 동작 · 물리 키 기준({modKey} 표기) · 한글 입력 중에는 Esc로 입력을 빠져나온 뒤 사용
        {/if}
      </div>

      <div class="help-list" data-testid="shortcut-help-list">
        {#if view.groups.length === 0}
          <p class="help-empty">{text.empty}</p>
        {:else}
          {#each view.groups as group (group.id)}
            <section class="help-group">
              <h4>{group.label} <span>{group.entries.length}</span></h4>
              <div class="help-grid">
                {#each group.entries as entry (entry.id)}
                  <div class="help-row" data-testid={`shortcut-help-row-${entry.id}`}>
                    <div class="help-row-text">
                      <strong>{entry.label}</strong>
                      <span>{entry.description}</span>
                    </div>
                    <kbd class="help-key">{entry.keys}</kbd>
                  </div>
                {/each}
              </div>
            </section>
          {/each}
        {/if}
      </div>
    </div>
  </div>
{/if}

<style>
  .help-backdrop {
    position: fixed;
    inset: 0;
    z-index: 120;
    background: rgba(6, 9, 15, 0.72);
    display: grid;
    place-items: center;
    padding: 16px;
  }
  .help-overlay {
    width: min(920px, 96vw);
    max-height: 88vh;
    display: flex;
    flex-direction: column;
    gap: 10px;
    background: #111827;
    color: #e2e8f0;
    border: 1px solid #3b4c6b;
    border-radius: 12px;
    padding: 14px 16px;
    box-shadow: 0 18px 50px rgba(0, 0, 0, 0.55);
  }
  .help-head {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 12px;
  }
  .help-head h3 {
    margin: 0 0 4px;
    font-size: 16px;
  }
  .help-sub {
    margin: 0;
    font-size: 11px;
    color: #94a3b8;
    line-height: 1.55;
  }
  .help-sub kbd {
    background: #1e293b;
    border: 1px solid #475569;
    border-radius: 4px;
    padding: 0 4px;
    color: #e2e8f0;
    font-size: 10px;
  }
  .close-btn {
    background: #1f293b;
    color: #e2e8f0;
    border: 1px solid #334155;
    border-radius: 5px;
    padding: 5px 9px;
    font-size: 11px;
    cursor: pointer;
    white-space: nowrap;
  }
  .help-controls {
    display: flex;
    gap: 8px;
    align-items: center;
    flex-wrap: wrap;
  }
  .help-search {
    flex: 1 1 240px;
    min-width: 180px;
    background: #0b111c;
    color: #e2e8f0;
    border: 1px solid #334155;
    border-radius: 6px;
    padding: 6px 8px;
    font-size: 12px;
  }
  .help-tabs {
    display: flex;
    gap: 4px;
    flex-wrap: wrap;
  }
  .tab-btn {
    background: #1a2334;
    color: #cbd5e1;
    border: 1px solid #334155;
    border-radius: 5px;
    padding: 5px 8px;
    font-size: 11px;
    cursor: pointer;
  }
  .tab-btn.active {
    background: var(--mc-tungsten-amber, #f2a33c);
    border-color: var(--mc-tungsten-amber, #f2a33c);
    color: var(--mc-neutral-950, #0a0c0f);
  }
  .help-meta {
    font-size: 10px;
    color: #94a3b8;
  }
  .help-list {
    overflow: auto;
    min-height: 0;
    display: grid;
    gap: 12px;
    padding-right: 4px;
  }
  .help-group h4 {
    margin: 0 0 6px;
    font-size: 11px;
    color: var(--mc-tungsten-amber, #f2a33c);
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
  .help-group h4 span {
    color: #64748b;
    font-weight: 500;
  }
  .help-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
    gap: 4px 10px;
  }
  .help-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    background: #0d131f;
    border: 1px solid #1f2b40;
    border-radius: 6px;
    padding: 6px 8px;
  }
  .help-row-text {
    display: grid;
    gap: 1px;
    min-width: 0;
  }
  .help-row-text strong {
    font-size: 12px;
    color: #e2e8f0;
  }
  .help-row-text span {
    font-size: 10px;
    color: #94a3b8;
    line-height: 1.4;
    overflow-wrap: anywhere;
  }
  .help-key {
    flex: none;
    background: #1e293b;
    border: 1px solid #475569;
    border-radius: 4px;
    padding: 2px 6px;
    color: #f8fafc;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 10px;
    white-space: nowrap;
  }
  .help-empty {
    margin: 18px 0;
    text-align: center;
    font-size: 12px;
    color: #94a3b8;
  }
</style>
