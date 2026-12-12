import './ui/styles.css';
import './ui/welcome.css';
import { boot } from './ui/app.ts';
import { showWelcome } from './ui/welcome.ts';

showWelcome();

const root = document.getElementById('app');
if (!root) throw new Error('#app missing');
boot(root).catch((e: unknown) => { root.textContent = `TypeForge failed to start: ${e instanceof Error ? e.message : String(e)}`; });

if ('serviceWorker' in navigator && location.protocol !== 'file:' && location.hostname !== 'localhost') {
  window.addEventListener('load', () => { navigator.serviceWorker.register('./sw.js').catch(() => {}); });
}
