<script lang="ts">
  import type { Language } from '../lib/i18n';

  interface Props {
    onSelect: (language: Language) => void;
  }

  let { onSelect }: Props = $props();
</script>

<main class="language-screen" data-testid="language-select-screen">
  <section class="language-card" aria-labelledby="language-select-title">
    <p class="eyebrow">MONTACUT · LANGUAGE / 언어</p>
    <h1 id="language-select-title">언어를 선택하세요<br /><span>Choose your language</span></h1>
    <p class="lede">
      앱에서 사용할 언어를 선택합니다. 선택한 언어는 이 기기에 저장되며 언제든 오른쪽 위 버튼으로 바꿀 수 있습니다.<br />
      Choose the language for the app. Your choice is saved on this device and can be changed anytime from the top-right button.
    </p>
    <div class="language-options" role="group" aria-label="언어 선택 / Language selection">
      <button
        type="button"
        class="language-option"
        data-testid="language-option-ko"
        lang="ko"
        onclick={() => onSelect('ko')}
      >
        <strong>한국어</strong>
        <span>Korean</span>
      </button>
      <button
        type="button"
        class="language-option"
        data-testid="language-option-en"
        lang="en"
        onclick={() => onSelect('en')}
      >
        <strong>English</strong>
        <span>영어</span>
      </button>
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
    width: min(640px, 100%);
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
  }
  .lede {
    margin: 18px 0 28px;
    color: var(--mc-text-muted, #9aa5b1);
    font-size: 13px;
    line-height: 1.75;
  }
  .language-options {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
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
  @media (max-width: 520px) {
    .language-card {
      padding: 28px 20px 24px;
    }
    .language-options {
      grid-template-columns: 1fr;
    }
  }
</style>
