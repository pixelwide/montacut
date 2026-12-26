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
    | 'solo'
    | 'proxy-use'
    | 'proxy-original'
    | 'proxy-generating'
    | 'proxy-none'
    | 'folder'
    | 'folder-open'
    | 'history'
    | 'keyboard'
    | 'compare'
    | 'split-columns'
    | 'split-rows'
    | 'storage'
    | 'ai'
    | 'record'
    | 'review'
    | 'user-check'
    | 'reference'
    | 'import'
    | 'copy'
    | 'paste'
    | 'clear'
    | 'insert'
    | 'overwrite'
    | 'speed'
    | 'style'
    | 'sound-align'
    | 'replace'
    | 'ripple-delete'
    | 'check'
    | 'safe-area'
    | 'timecode'
    | 'visualizer'
    | 'branch'
    | 'retry'
    | 'promote'
    | 'plus'
    | 'template'
    | 'align-top'
    | 'align-middle'
    | 'align-bottom'
    | 'align-left'
    | 'align-right'
    | 'palette';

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
  stroke-width="1.75"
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
  {:else if name === 'proxy-use'}
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="M10 9.5l5 2.5-5 2.5z" />
    <path d="M7 21h10" />
  {:else if name === 'proxy-original'}
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="M7 5v14M17 5v14M3 9h4M3 15h4M17 9h4M17 15h4" stroke-width="1.4" />
  {:else if name === 'proxy-generating'}
    <path d="M20 12a8 8 0 1 1-2.34-5.66" />
    <path d="M20 4v4h-4" />
    <circle cx="12" cy="12" r="2.5" />
  {:else if name === 'proxy-none'}
    <rect x="3" y="5" width="18" height="14" rx="2" stroke-dasharray="3 3" />
    <path d="M5 19L19 5" />
  {:else if name === 'folder'}
    <path d="M3 7a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z" />
  {:else if name === 'folder-open'}
    <path d="M3 7a1 1 0 0 1 1-1h5l2 2h8a1 1 0 0 1 1 1v2" />
    <path d="M3 9h18l-2 9a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z" />
  {:else if name === 'history'}
    <path d="M3 12a9 9 0 1 0 3-6.7" />
    <path d="M3 4v5h5" />
    <path d="M12 8v4l3 2" />
  {:else if name === 'keyboard'}
    <rect x="3" y="6" width="18" height="12" rx="2" />
    <path d="M7 10h.01M11 10h.01M15 10h.01M8 14h8" />
  {:else if name === 'compare'}
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="M12 5v14" />
    <path d="M7 10l-2 2 2 2M17 10l2 2-2 2" />
  {:else if name === 'split-columns'}
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="M12 5v14" />
  {:else if name === 'split-rows'}
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="M3 12h18" />
  {:else if name === 'storage'}
    <path d="M4 6h16v5H4z" />
    <path d="M4 13h16v5H4z" />
    <circle cx="8" cy="8.5" r="0.8" fill="currentColor" stroke="none" />
    <circle cx="8" cy="15.5" r="0.8" fill="currentColor" stroke="none" />
  {:else if name === 'ai'}
    <path d="M12 3l1.6 4.4L18 9l-4.4 1.6L12 15l-1.6-4.4L6 9l4.4-1.6z" />
    <path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" />
  {:else if name === 'record'}
    <circle cx="12" cy="12" r="7" />
    <circle cx="12" cy="12" r="3" fill="currentColor" stroke="none" />
  {:else if name === 'review'}
    <rect x="4" y="4" width="16" height="16" rx="2" />
    <path d="M8 9h8M8 13h5" />
    <path d="M14 16l2 2 4-4" />
  {:else if name === 'user-check'}
    <circle cx="9" cy="8" r="3" />
    <path d="M3 20a6 6 0 0 1 10-4.5" />
    <path d="M15 18l2 2 4-4" />
  {:else if name === 'reference'}
    <path d="M4 5a2 2 0 0 1 2-2h13v18H6a2 2 0 0 1-2-2z" />
    <path d="M8 7h7M8 11h7" />
  {:else if name === 'import'}
    <path d="M12 3v12" />
    <path d="M7 10l5 5 5-5" />
    <path d="M4 19h16" />
  {:else if name === 'copy'}
    <rect x="8" y="8" width="11" height="12" rx="2" />
    <path d="M5 16V6a2 2 0 0 1 2-2h9" />
  {:else if name === 'paste'}
    <rect x="5" y="5" width="14" height="16" rx="2" />
    <path d="M9 5V3h6v2" />
    <path d="M9 12h6M9 16h4" />
  {:else if name === 'clear'}
    <path d="M6 6l12 12M18 6L6 18" />
  {:else if name === 'insert'}
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="M12 9v6M9 12h6" />
  {:else if name === 'overwrite'}
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="M8 12h8" />
    <path d="M13 9l3 3-3 3" />
  {:else if name === 'speed'}
    <path d="M4 14a8 8 0 1 1 16 0" />
    <path d="M12 14l4-4" />
    <circle cx="12" cy="14" r="1.5" fill="currentColor" stroke="none" />
  {:else if name === 'style'}
    <path d="M12 3l2 4 4 1-3 3 1 4-4-2-4 2 1-4-3-3 4-1z" />
  {:else if name === 'sound-align'}
    <path d="M3 12h2l2-5 3 10 3-8 3 6 2-3h3" />
  {:else if name === 'replace'}
    <path d="M4 8h13l-3-3M20 16H7l3 3" />
  {:else if name === 'ripple-delete'}
    <path d="M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13" />
    <path d="M4 14h5M7 11l-3 3 3 3" />
  {:else if name === 'check'}
    <path d="M5 12l4 4L19 6" />
  {:else if name === 'safe-area'}
    <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
    <rect x="8" y="8" width="8" height="8" rx="1" stroke-dasharray="2 2" />
  {:else if name === 'timecode'}
    <circle cx="12" cy="12" r="8" />
    <path d="M12 7v5l3 2" />
  {:else if name === 'visualizer'}
    <path d="M4 14v4M8 9v9M12 4v14M16 8v10M20 12v6" />
  {:else if name === 'branch'}
    <path d="M6 4v16" />
    <circle cx="6" cy="7" r="2" />
    <circle cx="6" cy="17" r="2" />
    <path d="M6 12h6a4 4 0 0 0 4-4V7" />
    <circle cx="16" cy="5" r="2" />
  {:else if name === 'retry'}
    <path d="M20 12a8 8 0 1 1-2.34-5.66" />
    <path d="M20 4v4h-4" />
  {:else if name === 'promote'}
    <path d="M12 19V5" />
    <path d="M7 10l5-5 5 5" />
  {:else if name === 'plus'}
    <path d="M12 5v14M5 12h14" />
  {:else if name === 'template'}
    <rect x="4" y="4" width="16" height="16" rx="2" />
    <path d="M8 9h8M8 13h8M8 17h5" />
  {:else if name === 'align-top'}
    <path d="M4 5h16" />
    <rect x="7" y="8" width="10" height="4" rx="1" fill="currentColor" stroke="none" />
  {:else if name === 'align-middle'}
    <path d="M4 12h16" />
    <rect x="7" y="8" width="10" height="8" rx="1" fill="currentColor" stroke="none" />
  {:else if name === 'align-bottom'}
    <path d="M4 19h16" />
    <rect x="7" y="12" width="10" height="4" rx="1" fill="currentColor" stroke="none" />
  {:else if name === 'align-left'}
    <path d="M5 4v16" />
    <rect x="8" y="7" width="4" height="10" rx="1" fill="currentColor" stroke="none" />
  {:else if name === 'align-right'}
    <path d="M19 4v16" />
    <rect x="12" y="7" width="4" height="10" rx="1" fill="currentColor" stroke="none" />
  {:else if name === 'palette'}
    <path d="M12 3a9 9 0 1 0 0 18h1.5a2 2 0 0 0 0-4H12a2 2 0 0 1 0-4h4a5 5 0 0 0 0-10z" />
    <circle cx="7.5" cy="10" r="1" fill="currentColor" stroke="none" />
    <circle cx="10" cy="6.5" r="1" fill="currentColor" stroke="none" />
    <circle cx="14.5" cy="7" r="1" fill="currentColor" stroke="none" />
  {/if}
</svg>

<style>
  svg {
    display: block;
    flex: none;
  }
</style>
