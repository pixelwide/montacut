<script lang="ts">
  import type { Language } from '../../lib/i18n';
  import {
    COLOR_SWATCHES,
    POSITION_PRESETS,
    titlePlateStore,
  } from '../../lib/editor/titlePlateStore.svelte';
  import EditorIcon from './EditorIcon.svelte';

  interface Props {
    language?: Language;
  }

  let { language = 'ko' }: Props = $props();
  const tr = (ko: string, en: string, ja: string) =>
    language === 'ja' ? ja : language === 'en' ? en : ko;

  const positionItems = [
    { id: 'center', icon: 'align-middle' },
    { id: 'upper', icon: 'align-top' },
    { id: 'lower', icon: 'align-bottom' },
    { id: 'left', icon: 'align-left' },
    { id: 'right', icon: 'align-right' },
  ] as const;

  const validationBadges = $derived.by(() => {
    const v = titlePlateStore.validation;
    if (!v) return [] as Array<{ id: string; ok: boolean; icon: 'check' | 'review'; label: string; tip: string }>;
    const errors = Array.isArray(v.errors) ? v.errors : [];
    const warnings = Array.isArray(v.warnings) ? v.warnings : [];
    const safeOk = !errors.some((e: any) => e.code === 'TITLEPLATE_SAFE_ZONE');
    const measured = titlePlateStore.measuredContrast;
    const contrastOk = measured ? measured.ok : false;
    const badges: Array<{ id: string; ok: boolean; icon: 'check' | 'review'; label: string; tip: string }> = [];
    badges.push({
      id: 'safe',
      ok: safeOk,
      icon: safeOk ? 'check' : 'review',
      label: safeOk
        ? tr('세이프존 15% 통과', 'Safe zone 15% OK', 'セーフゾーン15% 合格')
        : tr('세이프존 15% 확인 필요', 'Check 15% safe zone', 'セーフゾーン15% 要確認'),
      tip: safeOk
        ? tr('타이틀이 15% 세이프존 안에 있습니다.', 'Title sits inside the 15% safe zone.', 'タイトルは15%セーフゾーン内にあります。')
        : tr('타이틀이 15% 세이프존을 벗어났습니다. 위치나 글자 크기를 조정하세요.', 'Title leaves the 15% safe zone. Adjust position or size.', 'タイトルが15%セーフゾーンを外れています。位置や文字サイズを調整してください。'),
    });
    badges.push({
      id: 'contrast',
      ok: contrastOk,
      icon: contrastOk ? 'check' : 'review',
      label: measured
        ? `${tr('배경 대비', 'Contrast', '背景コントラスト')} ${measured.ratio.toFixed(1)}:1 ${measured.ok ? tr('통과', 'OK', '合格') : tr('보완 필요', 'Needs work', '要改善')}`
        : tr('배경 대비 미측정', 'Contrast not measured', '背景コントラスト未測定'),
      tip: measured
        ? `${tr('실제 미리보기 배경에 스크림을 합성한 최악 대비', 'Worst-case contrast over the composited preview background with scrim', '実際のプレビュー背景にスクリムを合成した最悪コントラスト')} ${measured.ratio.toFixed(2)}:1 (${measured.backgroundHex}, scrim ${measured.scrimAlpha})`
        : tr('미리보기 프레임에서 배경을 측정하면 실제 대비가 표시됩니다.', 'Actual contrast appears once the preview frame background is measured.', 'プレビューフレームの背景を測定すると実際のコントラストが表示されます。'),
    });
    return badges;
  });

  $effect(() => {
    titlePlateStore.formSignature();
    titlePlateStore.schedulePreview(120);
  });
</script>

<section
  class="tp-inspector"
  data-testid="titleplate-inspector"
  aria-label={tr('타이틀 템플릿 속성', 'Title template properties', 'タイトルテンプレート属性')}
>
  <header class="tp-insp-head">
    <div>
      <h4>{tr('타이틀 템플릿', 'Title template', 'タイトルテンプレート')}</h4>
      <span class="tp-insp-sub">{tr('선택한 타이틀 속성', 'Selected title properties', '選択したタイトルの属性')}</span>
    </div>
    <div class="tp-insp-actions">
      <button
        type="button"
        class="tp-icon-btn primary"
        data-testid="titleplate-update-btn"
        title={tr('적용', 'Apply', '適用')}
        aria-label={tr('적용', 'Apply', '適用')}
        disabled={titlePlateStore.busy}
        onclick={() => void titlePlateStore.applySelected()}
      >
        <EditorIcon name="check" size={14} />
      </button>
      <button
        type="button"
        class="tp-icon-btn danger"
        data-testid="titleplate-remove-btn"
        title={tr('삭제', 'Delete', '削除')}
        aria-label={tr('삭제', 'Delete', '削除')}
        disabled={titlePlateStore.busy || !titlePlateStore.selectedId}
        onclick={() => void titlePlateStore.removePlate()}
      >
        <EditorIcon name="trash" size={14} />
      </button>
    </div>
  </header>

  <div class="tp-badges" data-testid="titleplate-validation-badges">
    {#each validationBadges as badge (badge.id)}
      <span
        class="tp-badge"
        class:ok={badge.ok}
        class:warn={!badge.ok}
        data-testid={`titleplate-badge-${badge.id}`}
        data-contrast-measured={badge.id === 'contrast' ? String(Boolean(titlePlateStore.measuredContrast)) : undefined}
        data-contrast-ratio={badge.id === 'contrast' && titlePlateStore.measuredContrast ? titlePlateStore.measuredContrast.ratio.toFixed(2) : undefined}
        title={badge.tip}
      >
        <EditorIcon name={badge.icon} size={12} />
        <span>{badge.label}</span>
      </span>
    {/each}
  </div>

  <div class="tp-core">
    <div class="tp-name-grid">
      <label class="tp-field">
        <span>{tr('신랑', 'Groom', '新郎')}</span>
        <input type="text" data-testid="titleplate-groom" bind:value={titlePlateStore.form.groomName} />
      </label>
      <label class="tp-field">
        <span>{tr('신부', 'Bride', '新婦')}</span>
        <input type="text" data-testid="titleplate-bride" bind:value={titlePlateStore.form.brideName} />
      </label>
    </div>
    <label class="tp-field">
      <span>{tr('날짜', 'Date', '日付')}</span>
      <input type="text" data-testid="titleplate-date" bind:value={titlePlateStore.form.date} />
    </label>

    <div class="tp-field">
      <span>{tr('색상', 'Color', '色')}</span>
      <div class="tp-swatches" role="group" aria-label={tr('색상 스와치', 'Color swatches', '色スウォッチ')}>
        {#each COLOR_SWATCHES as swatch (swatch.hex)}
          <button
            type="button"
            class="tp-swatch"
            class:active={titlePlateStore.form.color.toLowerCase() === swatch.hex.toLowerCase()}
            style={`--swatch:${swatch.hex}`}
            data-testid={`titleplate-color-swatch-${swatch.hex.slice(1)}`}
            title={language === 'ja' ? swatch.ja : language === 'en' ? swatch.en : swatch.ko}
            aria-label={language === 'ja' ? swatch.ja : language === 'en' ? swatch.en : swatch.ko}
            aria-pressed={titlePlateStore.form.color.toLowerCase() === swatch.hex.toLowerCase()}
            onclick={() => titlePlateStore.applyColor(swatch.hex)}
          ></button>
        {/each}
      </div>
    </div>

    <label class="tp-field tp-slider-field">
      <span>
        <span>{tr('글자 크기', 'Font size', '文字サイズ')}</span>
        <strong>{titlePlateStore.form.fontSizePx}px</strong>
      </span>
      <input
        type="range"
        min="24"
        max="160"
        step="2"
        data-testid="titleplate-font-size"
        bind:value={titlePlateStore.form.fontSizePx}
      />
    </label>

    <div class="tp-field">
      <span>{tr('위치', 'Position', '位置')}</span>
      <div class="tp-position-row" data-testid="titleplate-position" role="group" aria-label={tr('위치 프리셋', 'Position presets', '位置プリセット')}>
        {#each positionItems as item (item.id)}
          {@const preset = POSITION_PRESETS[item.id]}
          <button
            type="button"
            class="tp-pos-btn"
            class:active={titlePlateStore.form.positionPreset === item.id}
            data-testid={`titleplate-position-${item.id}`}
            title={language === 'ja' ? preset.ja : language === 'en' ? preset.en : preset.ko}
            aria-label={language === 'ja' ? preset.ja : language === 'en' ? preset.en : preset.ko}
            aria-pressed={titlePlateStore.form.positionPreset === item.id}
            onclick={() => titlePlateStore.applyPositionPreset(item.id)}
          >
            <EditorIcon name={item.icon} size={15} />
          </button>
        {/each}
      </div>
    </div>

    <label class="tp-field tp-slider-field">
      <span>
        <span>{tr('길이', 'Duration', '長さ')}</span>
        <strong>{(Number(titlePlateStore.form.durationFrames) / Math.max(1, titlePlateStore.canvas.fpsNum / titlePlateStore.canvas.fpsDen)).toFixed(1)}s</strong>
      </span>
      <input
        type="range"
        min="30"
        max="300"
        step="15"
        data-testid="titleplate-duration"
        bind:value={titlePlateStore.form.durationFrames}
      />
    </label>
  </div>

  <details class="tp-advanced" data-testid="titleplate-advanced">
    <summary>{tr('고급 설정', 'Advanced', '詳細設定')}</summary>
    <div class="tp-adv-grid">
      <label class="tp-field">
        <span>{tr('타이틀 이름', 'Title name', 'タイトル名')}</span>
        <input type="text" data-testid="titleplate-name" bind:value={titlePlateStore.form.name} />
      </label>
      <label class="tp-field">
        <span>{tr('언어', 'Language', '言語')}</span>
        <select data-testid="titleplate-language" bind:value={titlePlateStore.form.language}>
          <option value="ko">한국어</option>
          <option value="en">English</option>
          <option value="ja">日本語</option>
        </select>
      </label>
      <label class="tp-field tp-slider-field">
        <span><span>{tr('위치 X', 'Position X', '位置 X')}</span><strong>{Number(titlePlateStore.form.posX).toFixed(2)}</strong></span>
        <input type="range" min="0" max="1" step="0.01" data-testid="titleplate-pos-x" bind:value={titlePlateStore.form.posX} oninput={() => (titlePlateStore.form.positionPreset = '')} />
      </label>
      <label class="tp-field tp-slider-field">
        <span><span>{tr('위치 Y', 'Position Y', '位置 Y')}</span><strong>{Number(titlePlateStore.form.posY).toFixed(2)}</strong></span>
        <input type="range" min="0" max="1" step="0.01" data-testid="titleplate-pos-y" bind:value={titlePlateStore.form.posY} oninput={() => (titlePlateStore.form.positionPreset = '')} />
      </label>
      <label class="tp-field tp-slider-field">
        <span><span>{tr('시작 프레임', 'Start frame', '開始フレーム')}</span><strong>{titlePlateStore.form.startFrame}f</strong></span>
        <input type="range" min="0" max="300" step="1" data-testid="titleplate-start-frame" bind:value={titlePlateStore.form.startFrame} />
      </label>
      <label class="tp-field tp-slider-field">
        <span><span>{tr('페이드 인', 'Fade in', 'フェードイン')}</span><strong>{titlePlateStore.form.fadeInFrames}f</strong></span>
        <input type="range" min="0" max="60" step="1" data-testid="titleplate-fade-in" bind:value={titlePlateStore.form.fadeInFrames} />
      </label>
      <label class="tp-field tp-slider-field">
        <span><span>{tr('페이드 아웃', 'Fade out', 'フェードアウト')}</span><strong>{titlePlateStore.form.fadeOutFrames}f</strong></span>
        <input type="range" min="0" max="60" step="1" data-testid="titleplate-fade-out" bind:value={titlePlateStore.form.fadeOutFrames} />
      </label>
      <label class="tp-field tp-slider-field">
        <span><span>{tr('수직 이동 시작', 'Move from Y', '縦移動 開始')}</span><strong>{titlePlateStore.form.moveFromYPx}px</strong></span>
        <input type="range" min="-100" max="100" step="1" data-testid="titleplate-move-from" bind:value={titlePlateStore.form.moveFromYPx} />
      </label>
      <label class="tp-field tp-slider-field">
        <span><span>{tr('수직 이동 종료', 'Move out Y', '縦移動 終了')}</span><strong>{titlePlateStore.form.moveOutYPx}px</strong></span>
        <input type="range" min="-100" max="100" step="1" data-testid="titleplate-move-out" bind:value={titlePlateStore.form.moveOutYPx} />
      </label>
      <label class="tp-field">
        <span>{tr('색상 직접 입력', 'Custom color', '色を直接入力')}</span>
        <div class="tp-color-row">
          <input type="color" data-testid="titleplate-color-picker" bind:value={titlePlateStore.form.color} />
          <input type="text" data-testid="titleplate-color" bind:value={titlePlateStore.form.color} />
        </div>
      </label>
      <label class="tp-field">
        <span>{tr('이징', 'Easing', 'イージング')}</span>
        <select data-testid="titleplate-easing" bind:value={titlePlateStore.form.easing}>
          <option value="ease_out_quad">{tr('부드럽게', 'Ease out', 'スムーズ')}</option>
          <option value="linear">{tr('일정하게', 'Linear', 'リニア')}</option>
        </select>
      </label>
    </div>
  </details>
</section>

<style>
  .tp-inspector {
    display: flex;
    flex-direction: column;
    gap: 5px;
    padding: 7px;
    border: 1px solid #2a374b;
    border-radius: 8px;
    background: #101722;
  }
  .tp-insp-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .tp-insp-head h4 {
    margin: 0;
    font-size: 12px;
    color: #ffd08a;
  }
  .tp-insp-sub {
    display: block;
    color: #94a3b8;
    font-size: 10px;
  }
  .tp-insp-actions {
    display: flex;
    gap: 4px;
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
  .tp-badges {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
  .tp-badge {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    padding: 2px 6px;
    border-radius: 999px;
    font-size: 10px;
    border: 1px solid #2e3b52;
    background: #141d2b;
    color: #94a3b8;
  }
  .tp-badge.ok {
    color: #7ddba6;
    border-color: rgba(87, 201, 138, 0.45);
    background: rgba(87, 201, 138, 0.1);
  }
  .tp-badge.warn {
    color: #ffd08a;
    border-color: rgba(242, 163, 60, 0.45);
    background: rgba(242, 163, 60, 0.1);
  }
  .tp-core {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .tp-name-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 5px;
  }
  .tp-field {
    display: flex;
    flex-direction: column;
    gap: 2px;
    color: #94a3b8;
    font-size: 10px;
    min-width: 0;
  }
  .tp-field > span {
    display: flex;
    justify-content: space-between;
    gap: 6px;
  }
  .tp-field strong {
    color: #cbd5e1;
    font-weight: 600;
  }
  .tp-field input[type='text'],
  .tp-field select {
    background: #141d2b;
    border: 1px solid #2e3b52;
    border-radius: 5px;
    color: #e2e8f0;
    padding: 4px 6px;
    font-size: 11px;
    min-width: 0;
  }
  .tp-field input[type='range'] {
    width: 100%;
    accent-color: #f2a33c;
    margin: 0;
  }
  .tp-swatches {
    display: flex;
    gap: 5px;
    flex-wrap: wrap;
  }
  .tp-swatch {
    width: 22px;
    height: 22px;
    border-radius: 999px;
    border: 2px solid #2e3b52;
    background: var(--swatch, #ffffff);
    cursor: pointer;
    padding: 0;
    box-shadow: inset 0 0 0 1px rgba(15, 23, 42, 0.35);
  }
  .tp-swatch.active {
    border-color: #f2a33c;
    box-shadow: 0 0 0 2px rgba(242, 163, 60, 0.25);
  }
  .tp-position-row {
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 4px;
  }
  .tp-pos-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 24px;
    border-radius: 6px;
    border: 1px solid #33435c;
    background: #172233;
    color: #9aa8bb;
    cursor: pointer;
  }
  .tp-pos-btn:hover {
    color: #e2e8f0;
  }
  .tp-pos-btn.active {
    border-color: rgba(242, 163, 60, 0.8);
    color: #ffd08a;
    background: rgba(242, 163, 60, 0.16);
  }
  .tp-advanced {
    border-top: 1px solid #263042;
    padding-top: 6px;
  }
  .tp-advanced summary {
    cursor: pointer;
    color: #94a3b8;
    font-size: 10px;
    user-select: none;
  }
  .tp-adv-grid {
    display: grid;
    grid-template-columns: 1fr;
    gap: 6px;
    margin-top: 6px;
  }
  .tp-color-row {
    display: flex;
    gap: 4px;
  }
  .tp-color-row input[type='color'] {
    width: 30px;
    padding: 0;
    height: 24px;
    background: transparent;
    border: 1px solid #2e3b52;
    border-radius: 4px;
  }
  .tp-color-row input[type='text'] {
    flex: 1;
    min-width: 0;
  }
</style>
