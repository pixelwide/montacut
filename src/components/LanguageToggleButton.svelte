<script lang="ts">
  import { LANGUAGE_LABELS, nextLanguage, type Language } from '../lib/i18n';

  interface Props {
    language: Language;
    onToggle: () => void;
    testId?: string;
  }

  let { language, onToggle, testId = 'language-toggle-btn' }: Props = $props();

  const next = $derived(nextLanguage(language));
  const NEXT_LABELS: Record<Language, Record<Language, string>> = {
    ko: { ko: '한국어', en: 'English', ja: '日本語' },
    en: { ko: 'Korean', en: 'English', ja: 'Japanese' },
    ja: { ko: '韓国語', en: 'English', ja: '日本語' },
  };
  const nextLabel = $derived(NEXT_LABELS[language][next] ?? LANGUAGE_LABELS[next]);
  const code = $derived(language.toUpperCase());
  const ariaLabel = $derived(
    language === 'ko'
      ? `언어: 한국어 · 클릭하여 ${nextLabel}로 전환`
      : language === 'ja'
        ? `言語: 日本語 · クリックで${nextLabel}に切替`
        : `Language: English · Click to switch to ${nextLabel}`
  );
</script>

<button
  type="button"
  class="language-toggle"
  data-testid={testId}
  data-language={language}
  data-next-language={next}
  aria-label={ariaLabel}
  title={ariaLabel}
  onclick={onToggle}
>
  <span class="code">{code}</span>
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
