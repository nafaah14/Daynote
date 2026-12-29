import { createContext, useContext, useEffect, useMemo, useState, useCallback } from 'react';

/**
 * App configuration. Deliberately NOT records.
 *
 * Theme, the bottom bar, notification preferences — these are how you want
 * the app arranged, not things you track. Keeping them out of the record
 * envelope is what stops "settings" from polluting your data.
 *
 * localStorage now; a single cloud document later. Same seam as the repo.
 */
const KEY = 'daybook.settings.v1';

export const DEFAULTS = {
  theme: 'light',                 // light | dark | paper | midnight | sand | system
  nav: null,                      // ordered [moduleId] for the bottom bar; null = sensible default
  drawer: null,                   // ordered [moduleId] for the side drawer; null = registry order
  navSize: 6,                     // 4, 5 or 6 — how many shortcuts the bottom bar holds
  notifications: {
    enabled: false,               // subscribed on this device
    prefs: {},                    // { [categoryId]: boolean }
  },
  brief: { enabled: true, from: 5, until: 12 }, // morning brief: on, and the hours it may open
  briefSeen: null,                // YYYY-MM-DD the brief last opened, so it shows once a day
  // Dashboard cards (v1.4): which ones show, the football leagues to follow, your team.
  // teams: [{ id, league, name, logo }] — the clubs whose matches the Football card shows (up to 3).
  dash: { weather: true, football: true, quote: true, teams: [] },
};

/** Settings that follow your login (SettingsSync); the rest stay on this device. */
export const SHARED_KEYS = ['theme', 'nav', 'navSize', 'drawer', 'brief', 'briefSeen', 'dash'];
const THEMES = ['light', 'dark', 'paper', 'midnight', 'sand', 'system'];
export const DARK_THEMES = ['dark', 'midnight'];
const isValidBrief = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * A stored value is never trusted just because it parsed as JSON. `nav`
 * specifically gets consumed with .map/.includes/.filter in three different
 * places (Settings, AppShell, the launcher) — if it's ever anything but an
 * array of strings, each of those throws with nothing to catch it. Validating
 * once here, at the boundary where outside data enters the app, closes the
 * whole class rather than defending it at every call site.
 */
const isValidNav = (v) => Array.isArray(v) && v.every((x) => typeof x === 'string');
/** Reminders and Tasks became one page, To do (v1.54). */
const JOINED = { reminders: 'todo', tasks: 'todo' };
const dedupeNav = (v) => [...new Set(v.map((id) => JOINED[id] || id))];
const isValidNavSize = (v) => v === 4 || v === 5 || v === 6;
const isValidDash = (v) => !!v && typeof v === 'object' && !Array.isArray(v)
  && (v.leagues === undefined || (Array.isArray(v.leagues) && v.leagues.every((x) => typeof x === 'string')))
  && (v.team === undefined || typeof v.team === 'string')
  && (v.teams === undefined || (Array.isArray(v.teams) && v.teams.every((t) => t && typeof t.id === 'string' && typeof t.league === 'string')));
const cleanDash = (v) => ({ ...DEFAULTS.dash, ...(isValidDash(v) ? v : {}) });

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || '{}');
    return {
      ...DEFAULTS, ...saved,
      nav: isValidNav(saved.nav) ? dedupeNav(saved.nav) : null,
      drawer: isValidNav(saved.drawer) ? dedupeNav(saved.drawer) : null,
      navSize: isValidNavSize(saved.navSize) ? saved.navSize : DEFAULTS.navSize,
      notifications: { ...DEFAULTS.notifications, ...(saved.notifications || {}) },
      brief: { ...DEFAULTS.brief, ...(isValidBrief(saved.brief) ? saved.brief : {}) },
      dash: cleanDash(saved.dash),
    };
  } catch { return { ...DEFAULTS }; }
}

const SettingsCtx = createContext(null);

/** Resolve 'system' to an actual theme, following OS changes live. */
function useResolvedTheme(theme) {
  const [systemDark, setSystemDark] = useState(
    () => window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false
  );
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const on = (e) => setSystemDark(e.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return theme === 'system' ? (systemDark ? 'dark' : 'light') : theme;
}

export function SettingsProvider({ children }) {
  const [settings, setSettings] = useState(load);
  const resolvedTheme = useResolvedTheme(settings.theme);

  useEffect(() => {
    localStorage.setItem(KEY, JSON.stringify(settings));
  }, [settings]);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', resolvedTheme);
    // Light or dark, whatever the theme — styles that only differ by that use [data-tone].
    document.documentElement.setAttribute('data-tone', DARK_THEMES.includes(resolvedTheme) ? 'dark' : 'light');
  }, [resolvedTheme]);

  const api = useMemo(() => ({
    ...settings,
    resolvedTheme,

    set(patch) { setSettings((s) => ({ ...s, ...patch })); },

    /** The synced copy coming in from another device — checked like a load. */
    applyShared(v = {}) {
      setSettings((s) => ({
        ...s,
        ...(THEMES.includes(v.theme) ? { theme: v.theme } : {}),
        ...('nav' in v ? { nav: isValidNav(v.nav) ? dedupeNav(v.nav) : null } : {}),
        ...(isValidNavSize(v.navSize) ? { navSize: v.navSize } : {}),
        ...('drawer' in v ? { drawer: isValidNav(v.drawer) ? dedupeNav(v.drawer) : null } : {}),
        ...(isValidBrief(v.brief) ? { brief: { ...DEFAULTS.brief, ...v.brief } } : {}),
        ...(typeof v.briefSeen === 'string' || v.briefSeen === null ? { briefSeen: v.briefSeen } : {}),
        ...(isValidDash(v.dash) ? { dash: cleanDash(v.dash) } : {}),
      }));
    },

    setTheme(theme) { setSettings((s) => ({ ...s, theme })); },

    // Same guard on the way OUT, so nothing written by the app itself can
    // ever reintroduce the bad shape this file just protected against on load.
    setNav(ids) { setSettings((s) => ({ ...s, nav: isValidNav(ids) ? dedupeNav(ids) : null })); },

    /**
     * 4 or 6 only — always an even split around the assistant button. Shrinking
     * trims any excess from the current nav list immediately, so the bar can
     * never end up with more chosen modules than slots to hold them.
     */
    setNavSize(n) {
      if (!isValidNavSize(n)) return;
      setSettings((s) => ({
        ...s, navSize: n,
        nav: Array.isArray(s.nav) ? s.nav.slice(0, n) : s.nav,
      }));
    },

    setNotifications(patch) {
      setSettings((s) => ({ ...s, notifications: { ...s.notifications, ...patch } }));
    },

    toggleNotifyPref(id, on) {
      setSettings((s) => ({
        ...s,
        notifications: { ...s.notifications, prefs: { ...s.notifications.prefs, [id]: on } },
      }));
    },

    // helper with a sensible default (missing key = shown)
    notifyEnabled: (id) => settings.notifications.prefs[id] !== false,
  }), [settings, resolvedTheme]);

  return <SettingsCtx.Provider value={api}>{children}</SettingsCtx.Provider>;
}

export const useSettings = () => {
  const ctx = useContext(SettingsCtx);
  if (!ctx) throw new Error('useSettings must be used inside SettingsProvider');
  return ctx;
};
