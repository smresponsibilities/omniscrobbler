import { mount } from 'svelte';
import '../../ui/theme.css';
import App from './App.svelte';
import { watchTheme } from '../../ui/appearance';

const stopTheme = watchTheme(document.documentElement);
window.addEventListener('pagehide', stopTheme, { once: true });

const app = mount(App, {
  target: document.getElementById('app')!,
});

export default app;
