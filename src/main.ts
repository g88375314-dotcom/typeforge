import './ui/styles.css';
import { boot } from './ui/app.ts';

const root = document.getElementById('app');
if (!root) throw new Error('#app missing');
boot(root).catch((e: unknown) => { root.textContent = `TypeForge failed to start: ${e instanceof Error ? e.message : String(e)}`; });
