import { h, btn } from './dom.ts';

/** Full-screen welcome page shown when the app opens. */
export function showWelcome(): void {
  const overlay = h('div', 'welcome');
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-labelledby', 'welcome-title');

  const card = h('div', 'welcome-card');
  const logo = document.createElement('img');
  logo.src = './logo.svg'; logo.alt = ''; logo.width = 84; logo.height = 84;
  const title = h('h1', 'welcome-title', 'Welcome'); title.id = 'welcome-title';
  const sub = h('p', 'welcome-sub', 'to TypeForge');
  const by = h('p', 'welcome-by', 'Made by Zeeshan Majeed');

  const onKey = (e: KeyboardEvent) => { if (e.key === 'Enter') { e.preventDefault(); close(); } };
  function close(): void {
    document.removeEventListener('keydown', onKey, true);
    overlay.classList.add('out');
    window.setTimeout(() => overlay.remove(), 350);
  }
  const start = btn('Get started', close, 'btn welcome-btn');

  card.append(logo, title, sub, by, start);
  overlay.append(card);
  document.body.append(overlay);
  document.addEventListener('keydown', onKey, true);
  start.focus();
}
