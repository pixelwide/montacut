<script lang="ts">
  import type { Language } from '../../lib/i18n';
  import { titlePlateStore } from '../../lib/editor/titlePlateStore.svelte';
  import EditorIcon from './EditorIcon.svelte';

  interface Props {
    language?: Language;
    onActivate?: () => void;
  }

  let { language = 'ko', onActivate }: Props = $props();
  const tr = (ko: string, en: string, ja: string) =>
    language === 'ja' ? ja : language === 'en' ? en : ko;

  const filteredPlates = $derived.by(() => {
    const q = titlePlateStore.searchQuery.trim().toLowerCase();
    if (!q) return titlePlateStore.plates;
    return titlePlateStore.plates.filter((p) => {
      const hay = [
        p.name,
        p.fields?.groomName,
        p.fields?.brideName,
        p.fields?.date,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  });

  function pickPlate(p: Record<string, any>) {
    onActivate?.();
    titlePlateStore.selectPlate(p);
  }

  function addPlate() {
    onActivate?.();
    void titlePlateStore.createPlate();
  }

  function activatePlate(id: string) {
    onActivate?.();
    void titlePlateStore.activatePlate(id);
  }
</script>

<section
  class="tp-library"
  data-testid="titleplate-library"
  aria-label={tr('타이틀 템플릿', 'Title template', 'タイトルテンプレート')}
>
  <header class="tp-lib-head">
    <div class="tp-lib-title">
      <span class="tp-lib-icon" aria-hidden="true"><EditorIcon name="template" size={14} /></span>
      <div>
        <h4>{tr('타이틀 템플릿', 'Title template', 'タイトルテンプレート')}</h4>
        <span class="tp-template-name">{tr('웨딩 타이틀 · 클래식', 'Wedding Title · Classic', 'ウェディングタイトル · クラシック')}</span>
      </div>
    </div>
    <button
      type="button"
      class="tp-icon-btn primary"
      data-testid="titleplate-create-btn"
      title={tr('새 타이틀 추가', 'Add title', 'タイトル追加')}
      aria-label={tr('새 타이틀 추가', 'Add title', 'タイトル追加')}
      disabled={titlePlateStore.busy}
      onclick={addPlate}
    >
      <EditorIcon name="plus" size={15} />
    </button>
  </header>

  <label class="tp-search">
    <span class="sr-only">{tr('저장된 타이틀 검색', 'Search saved titles', '保存済みタイトル検索')}</span>
    <input
      type="search"
      data-testid="titleplate-search"
      placeholder={tr('이름 · 신랑 · 신부 · 날짜 검색', 'Name · groom · bride · date', '名前・新郎・新婦・日付')}
      bind:value={titlePlateStore.searchQuery}
    />
  </label>

  <div class="tp-lib-status" data-testid="titleplate-status" role="status">{titlePlateStore.statusMessage}</div>

  <div class="tp-list" data-testid="titleplate-list">
    {#if filteredPlates.length === 0}
      <p class="tp-empty">
        {tr('저장된 타이틀이 없습니다. + 버튼으로 추가하세요.', 'No saved titles. Add one with +.', '保存済みタイトルがありません。+ で追加してください。')}
      </p>
    {/if}
    {#each filteredPlates as p (p.id)}
      <div
        class="tp-item"
        class:active={p.id === titlePlateStore.activeId}
        class:selected={p.id === titlePlateStore.selectedId}
        data-testid={`titleplate-item-${p.id}`}
      >
        <button type="button" class="tp-item-main" onclick={() => pickPlate(p)}>
          <strong>{p.name}</strong>
          <span>{p.fields?.groomName} · {p.fields?.brideName}</span>
          <small>{p.fields?.date}</small>
        </button>
        <div class="tp-item-actions">
          {#if p.id === titlePlateStore.activeId}
            <span class="tp-active-dot" title={tr('적용 중', 'Active', '適用中')} aria-label={tr('적용 중', 'Active', '適用中')}>
              <EditorIcon name="check" size={12} />
            </span>
          {:else}
            <button
              type="button"
              class="tp-icon-btn"
              data-testid={`titleplate-activate-${p.id}`}
              title={tr('적용', 'Apply', '適用')}
              aria-label={tr('적용', 'Apply', '適用')}
              disabled={titlePlateStore.busy}
              onclick={() => activatePlate(p.id)}
            >
              <EditorIcon name="check" size={13} />
            </button>
          {/if}
          <button
            type="button"
            class="tp-icon-btn danger"
            data-testid={`titleplate-remove-${p.id}`}
            title={tr('삭제', 'Delete', '削除')}
            aria-label={tr('삭제', 'Delete', '削除')}
            disabled={titlePlateStore.busy}
            onclick={() => void titlePlateStore.removePlate(p.id)}
          >
            <EditorIcon name="trash" size={13} />
          </button>
        </div>
      </div>
    {/each}
  </div>

  <p class="tp-lib-hint" data-testid="titleplate-shortcut-help">
    {tr(
      '신랑·신부·날짜를 입력하면 중앙 뷰어에 실시간으로 표시됩니다. 15% 세이프존과 어절 단위 줄바꿈을 적용합니다.',
      'Enter names and date to preview live in the center viewer. Applies a 15% safe zone and word-unit wrapping.',
      '新郎・新婦・日付を入力すると中央ビューアーに即時表示されます。15%セーフゾーンと語節単位の改行を適用します。'
    )}
  </p>
</section>

<style>
  .tp-library {
    display: flex;
    flex-direction: column;
    gap: 7px;
    padding: 8px;
    border: 1px solid #263042;
    border-radius: 8px;
    background: #101722;
    min-width: 0;
  }
  .tp-lib-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .tp-lib-title {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }
  .tp-lib-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 24px;
    border-radius: 6px;
    background: rgba(242, 163, 60, 0.14);
    color: #ffd08a;
    flex: none;
  }
  .tp-lib-title h4 {
    margin: 0;
    font-size: 12px;
    color: #e2e8f0;
  }
  .tp-template-name {
    display: block;
    font-size: 10px;
    color: #94a3b8;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .tp-icon-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 26px;
    height: 26px;
    padding: 0;
    border-radius: 6px;
    border: 1px solid #33435c;
    background: #172233;
    color: #dbe7f5;
    cursor: pointer;
    flex: none;
  }
  .tp-icon-btn:hover:not(:disabled) {
    background: #22324a;
    color: #ffffff;
  }
  .tp-icon-btn.primary {
    background: rgba(242, 163, 60, 0.18);
    border-color: rgba(242, 163, 60, 0.7);
    color: #ffd08a;
  }
  .tp-icon-btn.danger {
    border-color: rgba(248, 113, 113, 0.5);
    color: #fecaca;
  }
  .tp-icon-btn:disabled {
    opacity: 0.45;
    cursor: wait;
  }
  .tp-search input {
    width: 100%;
    box-sizing: border-box;
    background: #141d2b;
    border: 1px solid #2e3b52;
    border-radius: 6px;
    color: #e2e8f0;
    padding: 5px 8px;
    font-size: 11px;
  }
  .tp-lib-status {
    min-height: 14px;
    color: #7dd3fc;
    font-size: 10px;
  }
  .tp-list {
    display: flex;
    flex-direction: column;
    gap: 4px;
    max-height: 190px;
    overflow: auto;
  }
  .tp-item {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 6px;
    border: 1px solid #2a374b;
    border-radius: 6px;
    padding: 5px 6px;
    background: #131c2a;
  }
  .tp-item.active {
    border-color: rgba(242, 163, 60, 0.75);
  }
  .tp-item.selected {
    background: #18263a;
  }
  .tp-item-main {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 1px;
    background: transparent;
    border: 0;
    color: inherit;
    text-align: left;
    cursor: pointer;
    min-width: 0;
    flex: 1 1 auto;
  }
  .tp-item-main strong {
    font-size: 11px;
    color: #e2e8f0;
  }
  .tp-item-main span,
  .tp-item-main small {
    color: #94a3b8;
    font-size: 10px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 100%;
  }
  .tp-item-actions {
    display: flex;
    align-items: center;
    gap: 4px;
    flex: none;
  }
  .tp-active-dot {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 22px;
    height: 22px;
    border-radius: 999px;
    color: #7ddba6;
    background: rgba(87, 201, 138, 0.14);
  }
  .tp-empty {
    color: #64748b;
    font-size: 10px;
    margin: 2px 0;
  }
  .tp-lib-hint {
    margin: 0;
    color: #94a3b8;
    font-size: 10px;
    line-height: 1.35;
  }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }
</style>
