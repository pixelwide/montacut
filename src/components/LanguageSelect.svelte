<script lang="ts">
  import type { Language } from '../lib/i18n';

  interface Props {
    onSelect: (language: Language) => void;
    detectedLanguage?: Language;
  }

  let { onSelect, detectedLanguage = 'ko' }: Props = $props();

  const options: ReadonlyArray<{ id: Language; label: string; sub: string }> = [
    { id: 'ko', label: '한국어', sub: 'Korean · 韓国語' },
    { id: 'en', label: 'English', sub: '영어 · 英語' },
    { id: 'ja', label: '日本語', sub: 'Japanese · 日本語' },
  ];
</script>

<main class="language-screen" data-testid="language-select-screen" data-detected={detectedLanguage}>
  <section class="language-card" aria-labelledby="language-select-title">
    <p class="eyebrow">MONTACUT · LANGUAGE / 언어 / 言語</p>
    <h1 id="language-select-title">언어를 선택하세요<br /><span>Choose your language · 言語を選択</span></h1>
    <p class="lede">
      앱에서 사용할 언어를 선택합니다. 선택한 언어는 이 기기에 저장되며 언제든 오른쪽 위 버튼으로 바꿀 수 있습니다.<br />
      Choose the language for the app. Your choice is saved on this device and can be changed anytime from the top-right button.<br />
      アプリで使用する言語を選択します。選択した言語はこの端末に保存され、右上のボタンからいつでも変更できます。
    </p>
    <p class="detected-note" data-testid="language-detected-note">
      {#if detectedLanguage === 'ko'}
        기기 언어 감지: 한국어
      {:else if detectedLanguage === 'en'}
        Device language detected: English
      {:else}
        端末の言語を検出: 日本語
      {/if}
    </p>
    <div class="language-options" role="group" aria-label="언어 선택 / Language selection / 言語選択">
      {#each options as option (option.id)}
        <button
          type="button"
          class="language-option"
          class:detected={detectedLanguage === option.id}
          data-testid={`language-option-${option.id}`}
          data-detected={detectedLanguage === option.id ? 'true' : 'false'}
          lang={option.id}
          onclick={() => onSelect(option.id)}
        >
          <strong>{option.label}</strong>
          <span>{option.sub}</span>
          {#if detectedLanguage === option.id}
            <em class="detected-badge">기기 언어 · Device · 端末</em>
          {/if}
        </button>
      {/each}
    </div>
  </section>
</main>

<style>
  .language-screen {
    min-height: 100vh;
    display: grid;
    place-items: center;
    padding: 24px;
    background:
      radial-gradient(circle at 20% 15%, rgba(242, 163, 60, 0.12), transparent 42%),
      var(--mc-neutral-950, #0a0c0f);
    color: var(--mc-text, #e9edf2);
  }
  .language-card {
    width: min(720px, 100%);
    padding: 36px 34px 32px;
    background: var(--mc-neutral-900, #101317);
    border: 1px solid var(--mc-border, #2e3641);
    border-radius: 14px;
    box-shadow: 0 24px 60px rgba(0, 0, 0, 0.45);
  }
  .eyebrow {
    margin: 0 0 14px;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11px;
    letter-spacing: 0.12em;
    color: var(--mc-tungsten-amber, #f2a33c);
  }
  h1 {
    margin: 0;
    font-size: clamp(28px, 5vw, 40px);
    line-height: 1.15;
    letter-spacing: -0.03em;
    color: var(--mc-text, #e9edf2);
  }
  h1 span {
    color: var(--mc-text-muted, #9aa5b1);
    font-weight: 500;
    font-size: 0.55em;
  }
  .lede {
    margin: 18px 0 12px;
    color: var(--mc-text-muted, #9aa5b1);
    font-size: 13px;
    line-height: 1.75;
  }
  .detected-note {
    margin: 0 0 16px;
    color: var(--mc-tungsten-amber, #f2a33c);
    font-size: 12px;
  }
  .language-options {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 12px;
  }
  .language-option {
    display: grid;
    gap: 4px;
    justify-items: start;
    padding: 16px 18px;
    background: var(--mc-neutral-850, #15191e);
    color: var(--mc-text, #e9edf2);
    border: 1px solid var(--mc-border-strong, #3d4856);
    border-radius: 9px;
    cursor: pointer;
    text-align: left;
    font: inherit;
  }
  .language-option.detected {
    border-color: var(--mc-tungsten-amber, #f2a33c);
    background: var(--mc-tungsten-amber-soft, rgba(242, 163, 60, 0.14));
  }
  .language-option:hover,
  .language-option:focus-visible {
    border-color: var(--mc-tungsten-amber, #f2a33c);
    background: var(--mc-neutral-800, #1b2027);
  }
  .language-option strong {
    font-size: 17px;
    color: var(--mc-text, #e9edf2);
  }
  .language-option span {
    font-size: 11px;
    color: var(--mc-text-muted, #9aa5b1);
  }
  .detected-badge {
    font-style: normal;
    font-size: 10px;
    color: var(--mc-tungsten-amber, #f2a33c);
  }
  @media (max-width: 620px) {
    .language-card {
      padding: 28px 20px 24px;
    }
    .language-options {
      grid-template-columns: 1fr;
    }
  }
</style>
