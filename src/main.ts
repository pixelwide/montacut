import { mount } from 'svelte';
import './app.css';
import App from './App.svelte';

export function start(platform: 'web' | 'toss' | 'android' | 'ios') {
  document.documentElement.dataset.platform = platform;
  mount(App, { target: document.getElementById('app')! });
}
