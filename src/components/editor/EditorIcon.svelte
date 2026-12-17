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
    | 'set-out';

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
  {/if}
</svg>

<style>
  svg {
    display: block;
    flex: none;
  }
</style>
