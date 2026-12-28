import { useCallback, useSyncExternalStore } from 'react';

/**
 * Installing Daybook as an app. The browser offers it once and, after a no, keeps quiet for a long
 * time; so its offer (`beforeinstallprompt`) is kept here and shown when asked for, from the
 * sidebar and Settings → About. Imported by main.jsx, as the event can come before any screen has loaded.
 *
 * state: 'app' (running as the app) | 'installed' (on this device, open in a tab) | 'ready' (the
 * browser's install window can be opened) | 'steps' (it can't: show where the browser keeps it).
 */
const KEY = 'daybook.installed';
const APP_MODES = '(display-mode: standalone), (display-mode: window-controls-overlay), (display-mode: minimal-ui)';

const saved = () => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } };
const save = (on) => { try { if (on) localStorage.setItem(KEY, '1'); else localStorage.removeItem(KEY); } catch { /* asks again next time */ } };

let offer = null;
const listeners = new Set();
const tell = () => listeners.forEach((f) => f());

export function installState() {
  if (window.navigator.standalone === true || window.matchMedia(APP_MODES).matches) return 'app';
  if (offer) return 'ready';
  return saved() ? 'installed' : 'steps';
}

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  offer = e;
  save(false); // only offered when it isn't installed (or was removed)
  tell();
});
window.addEventListener('appinstalled', () => { offer = null; save(true); tell(); });

const subscribe = (f) => {
  const mode = window.matchMedia(APP_MODES);
  listeners.add(f);
  mode.addEventListener('change', f);
  return () => { listeners.delete(f); mode.removeEventListener('change', f); };
};

/** { state, install }: install() opens the browser's window; false when it has none to open. */
export function useInstall() {
  const state = useSyncExternalStore(subscribe, installState);
  const install = useCallback(async () => {
    const e = offer;
    if (!e) return false;
    offer = null; // an offer opens once; after a no the browser may send another
    try {
      await e.prompt();
      await e.userChoice;
      return true;
    } catch {
      return false;
    } finally {
      tell();
    }
  }, []);
  return { state, install };
}

/** Where this browser keeps its own install option. */
export function installSteps(ua = navigator.userAgent, touch = navigator.maxTouchPoints > 1) {
  if (/iPhone|iPad/.test(ua) || (/Macintosh/.test(ua) && touch)) return 'Tap Share, then Add to Home Screen.';
  if (/Android/.test(ua)) return 'Open the browser’s menu, then tap Add to Home screen or Install app.';
  if (/Edg\//.test(ua)) return 'Open Edge’s ⋯ menu → More tools → Apps → Install this site as an app.';
  if (/Firefox\//.test(ua)) return 'Firefox may not install apps on this computer. Open Daybook in Edge or Chrome to install it.';
  if (/Chrome\//.test(ua)) return 'Open Chrome’s ⋮ menu → Cast, save and share → Install page as app.';
  if (/Macintosh/.test(ua)) return 'In Safari: File → Add to Dock.';
  return 'Look for Install in the browser’s menu.';
}
