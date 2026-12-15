import { mount } from 'svelte';
import AppSpike from './AppSpike.svelte';

const target = document.getElementById('app');
if (!target) {
  throw new Error('#app element not found');
}

mount(AppSpike, { target });
