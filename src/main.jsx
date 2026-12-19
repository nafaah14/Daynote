import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './core/ui/tokens.css';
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
// PWA: register the service worker for install + notifications.
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}
