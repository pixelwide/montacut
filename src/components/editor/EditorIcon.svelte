<script lang="ts">
  export type EditorIconName =
    | 'prev-cut'
    | 'step-prev'
    | 'reverse'
    | 'stop'
    | 'play'
    | 'pause'
    | 'forward'
    | 'step-next'
    | 'next-cut'
    | 'set-in'
    | 'set-out'
    | 'undo'
    | 'redo'
    | 'save'
    | 'export'
    | 'more'
    | 'cursor'
    | 'razor'
    | 'snap'
    | 'overlap'
    | 'magnet'
    | 'split'
    | 'trash'
    | 'help'
    | 'zoom-in'
    | 'zoom-out'
    | 'detach'
    | 'focus'
    | 'clip'
    | 'audio'
    | 'effects'
    | 'subtitle'
    | 'marker'
    | 'lock'
    | 'shield'
    | 'volume'
    | 'mute'
    | 'solo';

  interface Props {
    name: EditorIconName;
    size?: number;
  }

  let { name, size = 18 }: Props = $props();
</script>

<svg
  width={size}
  height={size}
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width="2"
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
  focusable="false"
>
  {#if name === 'prev-cut'}
    <path d="M6 5v14" />
    <path d="M18 6l-8 6 8 6V6z" fill="currentColor" stroke="none" />
  {:else if name === 'step-prev'}
    <path d="M15 6l-6 6 6 6" />
    <path d="M20 6v12" stroke-width="1.6" />
  {:else if name === 'reverse'}
    <path d="M11 6l-7 6 7 6V6z" fill="currentColor" stroke="none" />
    <path d="M20 6l-7 6 7 6V6z" fill="currentColor" stroke="none" />
  {:else if name === 'stop'}
    <rect x="6" y="6" width="12" height="12" rx="1.5" fill="currentColor" stroke="none" />
  {:else if name === 'play'}
    <path d="M8 5l11 7-11 7V5z" fill="currentColor" stroke="none" />
  {:else if name === 'pause'}
    <path d="M8 5v14" stroke-width="3" />
    <path d="M16 5v14" stroke-width="3" />
  {:else if name === 'forward'}
    <path d="M4 6l7 6-7 6V6z" fill="currentColor" stroke="none" />
    <path d="M13 6l7 6-7 6V6z" fill="currentColor" stroke="none" />
  {:else if name === 'step-next'}
    <path d="M9 6l6 6-6 6" />
    <path d="M4 6v12" stroke-width="1.6" />
  {:else if name === 'next-cut'}
    <path d="M6 6l8 6-8 6V6z" fill="currentColor" stroke="none" />
    <path d="M18 5v14" />
  {:else if name === 'set-in'}
    <path d="M9 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h4" />
    <path d="M12 8l4 4-4 4" />
  {:else if name === 'set-out'}
    <path d="M15 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4" />
    <path d="M12 8l-4 4 4 4" />
  {:else if name === 'undo'}
    <path d="M9 14L4 9l5-5" />
    <path d="M4 9h10a6 6 0 0 1 0 12h-3" />
  {:else if name === 'redo'}
    <path d="M15 14l5-5-5-5" />
    <path d="M20 9H10a6 6 0 0 0 0 12h3" />
  {:else if name === 'save'}
    <path d="M5 3h11l3 3v15H5z" />
    <path d="M8 3v6h8V3" />
    <path d="M8 21v-7h8v7" />
  {:else if name === 'export'}
    <path d="M12 16V4" />
    <path d="M8 8l4-4 4 4" />
    <path d="M4 16v4h16v-4" />
  {:else if name === 'more'}
    <circle cx="5" cy="12" r="1.6" fill="currentColor" stroke="none" />
    <circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" />
    <circle cx="19" cy="12" r="1.6" fill="currentColor" stroke="none" />
  {:else if name === 'cursor'}
    <path d="M5 3l14 8-6 2-2 6z" fill="currentColor" stroke="none" />
  {:else if name === 'razor'}
    <path d="M7 4l10 16" />
    <path d="M17 4L7 20" />
    <circle cx="6" cy="20" r="2" />
    <circle cx="18" cy="20" r="2" />
  {:else if name === 'snap'}
    <path d="M6 4v8a6 6 0 0 0 12 0V4" />
    <path d="M6 8h4M14 8h4" />
  {:else if name === 'overlap'}
    <rect x="3" y="7" width="11" height="10" rx="2" />
    <rect x="10" y="7" width="11" height="10" rx="2" />
    <path d="M12 7v10" stroke-width="1.5" opacity="0.55" />
  {:else if name === 'magnet'}
    <path d="M6 4v8a6 6 0 0 0 12 0V4h-4v8a2 2 0 0 1-4 0V4z" />
    <path d="M6 7h4M14 7h4" />
  {:else if name === 'split'}
    <path d="M12 3v18" />
    <path d="M4 12h6M14 12h6" />
    <path d="M8 8l4 4-4 4M16 8l-4 4 4 4" />
  {:else if name === 'trash'}
    <path d="M5 7h14" />
    <path d="M9 7V4h6v3" />
    <path d="M7 7l1 13h8l1-13" />
    <path d="M10 11v5M14 11v5" />
  {:else if name === 'help'}
    <circle cx="12" cy="12" r="9" />
    <path d="M9.5 9a2.5 2.5 0 1 1 4 2c-.9.6-1.5 1.1-1.5 2.2" />
    <circle cx="12" cy="17" r="0.8" fill="currentColor" stroke="none" />
  {:else if name === 'zoom-in'}
    <circle cx="11" cy="11" r="6" />
    <path d="M20 20l-4.5-4.5" />
    <path d="M11 8v6M8 11h6" />
  {:else if name === 'zoom-out'}
    <circle cx="11" cy="11" r="6" />
    <path d="M20 20l-4.5-4.5" />
    <path d="M8 11h6" />
  {:else if name === 'detach'}
    <rect x="3" y="5" width="12" height="9" rx="1" />
    <path d="M9 18h8a1 1 0 0 0 1-1v-7" />
  {:else if name === 'focus'}
    <path d="M4 9V5h4M20 9V5h-4M4 15v4h4M20 15v4h-4" />
    <circle cx="12" cy="12" r="2.5" />
  {:else if name === 'clip'}
    <rect x="3" y="6" width="18" height="12" rx="2" />
    <path d="M8 6v12M16 6v12M3 10h18M3 14h18" stroke-width="1.4" />
  {:else if name === 'audio'}
    <path d="M4 10v4h3l4 3V7l-4 3H4z" />
    <path d="M15 9a4 4 0 0 1 0 6M18 6a8 8 0 0 1 0 12" />
  {:else if name === 'effects'}
    <path d="M4 7h10M18 7h2M4 12h2M10 12h10M4 17h6M14 17h6" />
    <circle cx="16" cy="7" r="2" />
    <circle cx="8" cy="12" r="2" />
    <circle cx="12" cy="17" r="2" />
  {:else if name === 'subtitle'}
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="M7 12h4M13 12h4M7 16h10" stroke-width="1.8" />
  {:else if name === 'marker'}
    <path d="M6 3v18" />
    <path d="M6 4h12l-2.5 4L18 12H6" />
  {:else if name === 'lock'}
    <rect x="5" y="10" width="14" height="10" rx="2" />
    <path d="M8 10V7a4 4 0 0 1 8 0v3" />
    <circle cx="12" cy="15" r="1.2" fill="currentColor" stroke="none" />
  {:else if name === 'shield'}
    <path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z" />
    <path d="M9 12l2 2 4-4" />
  {:else if name === 'volume'}
    <path d="M4 10v4h3l4 3V7l-4 3H4z" />
    <path d="M15 9a4 4 0 0 1 0 6M18 6a8 8 0 0 1 0 12" />
  {:else if name === 'mute'}
    <path d="M4 10v4h3l4 3V7l-4 3H4z" />
    <path d="M15 9l5 6M20 9l-5 6" />
  {:else if name === 'solo'}
    <path d="M4 14v-2a8 8 0 0 1 16 0v2" />
    <rect x="3" y="13" width="4" height="7" rx="1.4" fill="currentColor" stroke="none" />
    <rect x="17" y="13" width="4" height="7" rx="1.4" fill="currentColor" stroke="none" />
  {/if}
</svg>

<style>
  svg {
    display: block;
    flex: none;
  }
</style>
