import { useState, useEffect, useRef, useCallback, Fragment } from 'react';
import { NavLink, useNavigate, useLocation } from 'react-router-dom';
import { Search, Settings as Cog, CloudOff, RefreshCw, X, Menu } from 'lucide-react';
import { dueLabel } from '../dates';
import { useRepo } from '../db/repo';
import { useSettings } from '../settings/settings';
import { integrated, modules, defaultNav } from '../../registry';
import { EmptyState } from '../ui/components';
import { NotifyBell, NotifyPanel } from '../notify/NotifyPanel';
import { useSwipeNav } from './useSwipeNav';
import Sidebar from './Sidebar';
import { collectEvents, pruneEvents } from '../notify/notify';
import MorningBrief from '../brief/MorningBrief';
import AlarmHost from '../alarm/AlarmHost';
import { briefDue, ymd, OPEN_BRIEF } from '../brief/brief';
import './shell.css';

/* -------------------------------- search ------------------------------- */

function SearchOverlay({ open, onClose }) {
  const repo = useRepo();
  const nav = useNavigate();
  const [q, setQ] = useState('');

  const term = q.trim().toLowerCase();
  const results = term.length < 2
    ? []
    : integrated.flatMap((m) => (m.search ? m.search({ repo }, term) : [])).slice(0, 25);

  const go = (to) => { onClose(); setQ(''); nav(to); };

  if (!open) return null;

  /**
   * Anchored to the TOP of the screen, not the bottom.
   *
   * As a bottom sheet the input sat just above the keyboard and the results
   * rendered underneath it — you had to dismiss the keyboard to read your own
   * search. Pinning the field to the top means results fill the space between
   * it and the keyboard, staying visible while you type.
   */
  return (
    <div className="search-overlay" role="dialog" aria-modal="true" aria-label="Search">
      <div className="search-bar">
        <Search size={17} style={{ color: 'var(--muted)', flex: 'none' }} />
        <input
          className="search-input"
          placeholder="Search everything"
          value={q}
          autoFocus
          onChange={(e) => setQ(e.target.value)}
          aria-label="Search everything"
        />
        <button className="icon-btn" onClick={() => { setQ(''); onClose(); }} aria-label="Close search">
          <X size={18} />
        </button>
      </div>
      <div className="search-scroll">
        {term.length >= 2 && results.length === 0 && (
          <EmptyState title="No matches" body="Try a shorter word." />
        )}
        {term.length < 2 && (
          <p className="search-hint">Type at least two letters.</p>
        )}
        {results.map((r) => (
          <button key={r.id} className="search-hit" onClick={() => go(r.to)}>
            <span>{r.title}</span>
            <span className="eyebrow">{r.sub}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/* ------------------------------ page crumb ----------------------------- */

/** The module the page belongs to, for the top bar's title. */
function currentModule(pathname) {
  if (pathname.startsWith('/settings')) return { title: 'Settings', icon: Cog, accent: 'var(--muted)' };
  return modules.find((m) => (m.routes || []).some((r) => r.path !== '/' && pathname.startsWith(r.path.replace(/\/:.*$/, ''))));
}

/** A swipe in from the left edge opens the sidebar on a phone. */
function useEdgeSwipe(onOpen, enabled) {
  useEffect(() => {
    if (!enabled) return undefined;
    let start = null;
    const down = (e) => {
      const t = e.touches[0];
      start = t.clientX < 22 ? { x: t.clientX, y: t.clientY } : null;
    };
    const move = (e) => {
      if (!start) return;
      const t = e.touches[0];
      if (t.clientX - start.x > 56 && Math.abs(t.clientY - start.y) < 40) { start = null; onOpen(); }
    };
    window.addEventListener('touchstart', down, { passive: true });
    window.addEventListener('touchmove', move, { passive: true });
    return () => {
      window.removeEventListener('touchstart', down);
      window.removeEventListener('touchmove', move);
    };
  }, [onOpen, enabled]);
}

/* --------------------------------- shell ------------------------------- */

export default function AppShell({ children }) {
  const [searching, setSearching] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [notifying, setNotifying] = useState(false);
  const [briefing, setBriefing] = useState(false);
  const settings = useSettings();
  const repo = useRepo();
  const nav = useNavigate();

  /**
   * Ask every module what's worth notifying about — on open, and periodically
   * while the app stays open.
   *
   * The repo object is rebuilt whenever records change, so the interval has to
   * read it through a ref. Depending on [repo.loading] alone captured the repo
   * from app-start and never refreshed it, which meant any reminder created
   * after launch was invisible to this loop for the life of the session.
   */
  const repoRef = useRef(repo);
  repoRef.current = repo;

  useEffect(() => {
    if (repo.loading) return;
    const run = () => {
      const r = repoRef.current;
      if (!r || r.loading) return;
      collectEvents(r, modules);
      pruneEvents(r);
    };
    run();
    const t = setInterval(run, 30_000);
    // fire immediately when you come back to the app, rather than waiting
    const onVisible = () => document.visibilityState === 'visible' && run();
    document.addEventListener('visibilitychange', onVisible);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', onVisible); };
  }, [repo.loading]);

  /**
   * The morning brief: the first time the app is opened (or brought back)
   * each morning. A short delay lets the event sweep above run first, and
   * cloud records land, so the summary isn't built from a half-loaded repo.
   */
  // "Seen today" is a synced setting, so it's once a day across your devices.
  const briefPrefs = useRef(settings);
  briefPrefs.current = settings;
  useEffect(() => {
    if (repo.loading) return;
    const check = () => {
      const s = briefPrefs.current;
      if (!briefDue(s.brief, new Date(), s.briefSeen)) return;
      s.set({ briefSeen: ymd(new Date()) });
      setBriefing(true);
    };
    const t = setTimeout(check, 1500);
    const onVisible = () => document.visibilityState === 'visible' && setTimeout(check, 800);
    const onAsk = () => { setNotifying(false); setBriefing(true); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener(OPEN_BRIEF, onAsk);
    return () => {
      clearTimeout(t);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener(OPEN_BRIEF, onAsk);
    };
  }, [repo.loading]);

  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') { e.preventDefault(); setSearching(true); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // The bottom bar: your chosen modules, split evenly around the raised
  // assistant button.
  const navSize = settings.navSize;
  const chosen = (settings.nav ?? defaultNav).slice(0, navSize);
  const byId = (id) => modules.find((m) => m.id === id);
  const navItems = chosen.map(byId).filter(Boolean)
    .map((m) => ({ to: m.routes[0].path, title: m.navTitle || m.title, icon: m.icon }));

  /**
   * The raised assistant button floats over the middle of this bar (see
   * AssistantLauncher in App.jsx) — this spacer reserves it breathing room.
   *
   * Fixed at half of navSize (2 for a 4-slot bar, 3 for 6), NOT half of
   * however many tabs happen to be chosen right now — otherwise picking an
   * odd number of modules put an uneven number on each side of the
   * assistant, throwing the whole bar off-centre.
   */
  const spacerAt = navSize / 2;

  /**
   * The visual bar always renders exactly navSize slots, padding with
   * invisible placeholders if fewer modules are chosen — a saved nav list
   * from before this setting existed (or just not having filled every slot
   * yet) would otherwise still split unevenly, since spacerAt is fixed but
   * there'd be fewer real tabs than slots to either side of it. Swipe
   * navigation uses the unpadded `navItems` below, so it only ever visits
   * real tabs.
   */
  const paddedNavItems = [
    ...navItems,
    ...Array.from({ length: Math.max(0, navSize - navItems.length) }, (_, i) => ({ empty: i })),
  ];

  // Swipe moves along the same list the bottom bar shows, so the gesture and
  // the tabs can never disagree about what comes next.
  const contentRef = useRef(null);
  const loc = useLocation();
  const idx = navItems.findIndex((n) =>
    n.end ? loc.pathname === n.to : loc.pathname.startsWith(n.to)
  );

  const goBy = useCallback((step) => {
    if (idx === -1) return;
    const next = idx + step;
    if (next < 0 || next >= navItems.length) return;
    nav(navItems[next].to);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idx, navItems, nav]);

  useSwipeNav(contentRef, {
    onPrev: () => goBy(-1),
    onNext: () => goBy(1),
    enabled: !searching && !menuOpen && !notifying && !briefing,
  });

  const openMenu = useCallback(() => setMenuOpen(true), []);
  const closeMenu = useCallback(() => setMenuOpen(false), []);
  useEdgeSwipe(openMenu, !searching && !notifying && !briefing);
  const here = currentModule(loc.pathname);
  const HereIcon = here?.icon;

  return (
    <div className="shell">
      <Sidebar open={menuOpen} onClose={closeMenu} onSearch={() => setSearching(true)} />

      <header className="topbar">
        <div className="topbar-title">
          <button type="button" className="icon-btn menu-btn" onClick={openMenu} aria-label="Open menu" aria-expanded={menuOpen}>
            <Menu size={20} />
          </button>
          {here ? (
            <span className="crumb" style={{ '--crumb-accent': here.accent || 'var(--muted)' }}>
              {HereIcon && <span className="crumb-icon"><HereIcon size={15} strokeWidth={2} /></span>}
              <span className="crumb-title serif">{here.title}</span>
            </span>
          ) : (
            <span className="wordmark serif">Daybook</span>
          )}
        </div>
        <div className="topbar-actions">
          {repo.cloud && repo.syncMode === 'manual' && (
            <button
              className="icon-btn"
              onClick={() => repo.syncNow()}
              disabled={repo.syncing}
              aria-label="Sync now"
              title={repo.lastSyncedAt ? `Last synced ${dueLabel(repo.lastSyncedAt)}` : 'Never synced'}
            >
              <RefreshCw size={17} className={repo.syncing ? 'spin' : ''} />
            </button>
          )}
          <NotifyBell onClick={() => setNotifying(true)} />
          <button className="icon-btn" onClick={() => setSearching(true)} aria-label="Search"><Search size={18} /></button>

        </div>
      </header>

      {repo.signedOut && (
        <NavLink to="/settings?tab=cloud" className="sync-banner" role="status">
          <CloudOff size={15} />
          <span>You're signed out on this device — tap to sign in again and keep syncing.</span>
        </NavLink>
      )}

      {repo.syncError && (
        <div className="sync-banner" role="status">
          <CloudOff size={15} />
          <span>Not saving to the cloud — {repo.syncError}</span>
        </div>
      )}

      <main className="content" ref={contentRef}>{children}</main>

      <nav className="tabbar" aria-label="Sections">
        {paddedNavItems.map((n, i) => (
          <Fragment key={n.empty !== undefined ? `empty-${n.empty}` : n.to}>
            {i === spacerAt && <span className="tab-spacer" aria-hidden="true" />}
            {n.empty !== undefined ? (
              <span className="tab tab-empty" aria-hidden="true" />
            ) : (
              <NavLink to={n.to} end={n.end} className={({ isActive }) => `tab ${isActive ? 'is-active' : ''}`}>
                <n.icon size={19} strokeWidth={1.7} />
                <span className="tab-label">{n.title}</span>
              </NavLink>
            )}
          </Fragment>
        ))}
      </nav>

      <NotifyPanel open={notifying} onClose={() => setNotifying(false)} />
      <MorningBrief open={briefing} onClose={() => setBriefing(false)} modules={modules} />
      <AlarmHost modules={modules} />
      <SearchOverlay open={searching} onClose={() => setSearching(false)} />
    </div>
  );
}
