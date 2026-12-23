<script lang="ts">
  import type { Language } from '../lib/i18n';

  interface Props {
    language: Language;
    onToggle: () => void;
    testId?: string;
  }

  let { language, onToggle, testId = 'language-toggle-btn' }: Props = $props();

  const nextLabel = $derived(language === 'ko' ? 'English' : '한국어');
  const ariaLabel = $derived(
    language === 'ko'
      ? '언어: 한국어 · 클릭하여 English로 전환'
      : 'Language: English · Click to switch to 한국어'
  );
</script>

<button
  type="button"
  class="language-toggle"
  data-testid={testId}
  data-language={language}
  aria-label={ariaLabel}
  title={ariaLabel}
  onclick={onToggle}
>
  <span class="code">{language === 'ko' ? 'KO' : 'EN'}</span>
  <span class="sr-only"> → {nextLabel}</span>
</button>

<style>
  .language-toggle {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 24px;
    min-width: 28px;
    padding: 0 6px;
    background: #1a2334;
    color: #cbd5e1;
    border: 1px solid #334155;
    border-radius: 5px;
    cursor: pointer;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.04em;
  }
  .language-toggle:hover,
  .language-toggle:focus-visible {
    color: #f8fafc;
    border-color: #84cc16;
    background: #223047;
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
