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
    background: var(--mc-neutral-800, #1b2027);
    color: var(--mc-text-muted, #9aa5b1);
    border: 1px solid var(--mc-border-strong, #3d4856);
    border-radius: var(--mc-radius-sm, 6px);
    cursor: pointer;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.04em;
  }
  .language-toggle:hover,
  .language-toggle:focus-visible {
    color: var(--mc-tungsten-amber, #f2a33c);
    border-color: var(--mc-tungsten-amber-border, rgba(242, 163, 60, 0.45));
    background: var(--mc-tungsten-amber-soft, rgba(242, 163, 60, 0.14));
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
