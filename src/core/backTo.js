import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

/**
 * "← Lists"-style links. Navigating to the parent pushed a new history entry, so the phone's
 * Back then went to the page you had just left — a loop. `useBackTo()(parent)` steps back
 * when the previous entry IS that parent, and otherwise goes there in place (replace), so
 * Back afterwards leaves to wherever you were before.
 *
 * <NavLog /> (in App, inside the router) remembers which path sits at each history position;
 * kept in sessionStorage so it survives a reload.
 */
const KEY = 'daybook.navlog';
const read = () => { try { return JSON.parse(sessionStorage.getItem(KEY) || '{}'); } catch { return {}; } };

export function NavLog() {
  const loc = useLocation();
  useEffect(() => {
    const idx = window.history.state?.idx;
    if (!Number.isInteger(idx)) return;
    const log = read();
    log[idx] = loc.pathname;
    // Forget positions past this one: they're gone once a new entry is pushed here.
    Object.keys(log).forEach((k) => { if (Number(k) > idx) delete log[k]; });
    try { sessionStorage.setItem(KEY, JSON.stringify(log)); } catch { /* ignore */ }
  }, [loc]);
  return null;
}

export function useBackTo() {
  const nav = useNavigate();
  return (parent) => {
    const idx = window.history.state?.idx;
    if (Number.isInteger(idx) && idx > 0 && read()[idx - 1] === parent) nav(-1);
    else nav(parent, { replace: true });
  };
}
