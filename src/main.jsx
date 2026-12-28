import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './core/ui/tokens.css';
import './core/pwa/install'; // hears the browser's install offer, which can come before the app shows
import App from './App';
import { preloadMirror, loadLastUid } from './core/db/mirror';

// The mirror is in IndexedDB (async): read it before the first render so the app still opens
// on last session's data at once. Never wait more than 2 s for it.
const ready = Promise.race([
  preloadMirror(loadLastUid()).catch(() => null),
  new Promise((r) => setTimeout(r, 2000)),
]);

ready.then(() => createRoot(document.getElementById('root')).render(
  <StrictMode><App /></StrictMode>
));
// A screen's code that is gone after a deploy (an older saved page): load the new version, once.
window.addEventListener('vite:preloadError', (e) => {
  if (Date.now() - Number(sessionStorage.getItem('daybook.reloaded') || 0) < 60_000) return;
  sessionStorage.setItem('daybook.reloaded', String(Date.now()));
  e.preventDefault();
  window.location.reload();
});

// PWA: register the service worker for install + notifications.
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}
