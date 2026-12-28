import { useEffect, useState } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { ChevronDown, Search, Settings as Cog, Trash2, X, Cloud, CloudOff, HardDrive, Sparkles, MonitorDown } from 'lucide-react';
import { openAssistant } from '../assistant';
import { useRepo } from '../db/repo';
import { useInstall } from '../pwa/install';
import { dueLabel } from '../dates';
import { navGroups } from '../../registry';
import './sidebar.css';

/**
 * The app list: a left sidebar with the modules in groups (registry.js NAV_GROUPS).
 *
 * Wide screens (≥ 1000 px) keep it open beside the page and drop the bottom bar. On a
 * phone it slides in from the left over the page — from the menu button in the top bar,
 * or a swipe in from the left edge — and closes on a tap outside, Escape, or picking an
 * app. It never pushes a history entry, so Back never fights a navigation (the reason the
 * old right-edge drawer skipped history too).
 *
 * Which groups are folded is per device (localStorage).
 */
const FOLD_KEY = 'daybook.sidebar.folded';
const loadFolded = () => {
  try { return JSON.parse(localStorage.getItem(FOLD_KEY) || '[]'); } catch { return []; }
};

function SyncStatus() {
  const repo = useRepo();
  let icon = HardDrive;
  let tone = 'muted';
  let text = 'On this device only';
  if (repo.signedOut) { icon = CloudOff; tone = 'warn'; text = 'Signed out — sign in to sync'; }
  else if (repo.syncError) { icon = CloudOff; tone = 'warn'; text = 'Not syncing'; }
  else if (repo.cloud) {
    icon = Cloud; tone = 'ok';
    text = repo.syncing ? 'Syncing…' : repo.lastSyncedAt ? `Synced ${dueLabel(repo.lastSyncedAt)}` : 'Synced';
  }
  const Icon = icon;
  return (
    <NavLink to="/settings?tab=cloud" className={`side-status is-${tone}`}>
      <Icon size={14} />
      <span>{text}</span>
    </NavLink>
  );
}

/** Stays until Daybook is installed, also after a no to the browser's own offer. */
function InstallItem({ onClose }) {
  const nav = useNavigate();
  const { state, install } = useInstall();
  if (state === 'app' || state === 'installed') return null;
  const go = async () => {
    onClose();
    if (!(await install())) nav('/settings?tab=about');
  };
  return (
    <button type="button" className="side-item side-install" onClick={go}>
      <span className="side-icon"><MonitorDown size={16} strokeWidth={1.9} /></span>
      <span className="side-label">Install app</span>
    </button>
  );
}

export default function Sidebar({ open, onClose, onSearch }) {
  const [folded, setFolded] = useState(loadFolded);
  const groups = navGroups();

  const toggle = (id) => {
    const next = folded.includes(id) ? folded.filter((g) => g !== id) : [...folded, id];
    setFolded(next);
    try { localStorage.setItem(FOLD_KEY, JSON.stringify(next)); } catch { /* per device only */ }
  };

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const item = ({ to, title, icon: Icon, accent, end }) => (
    <NavLink
      key={to}
      to={to}
      end={end}
      onClick={onClose}
      className={({ isActive }) => `side-item ${isActive ? 'is-active' : ''}`}
      style={{ '--item-accent': accent || 'var(--side-muted)' }}
    >
      <span className="side-icon"><Icon size={16} strokeWidth={1.9} /></span>
      <span className="side-label">{title}</span>
    </NavLink>
  );

  return (
    <>
      <div className={`side-scrim ${open ? 'is-open' : ''}`} onClick={onClose} aria-hidden="true" />
      <aside className={`sidebar ${open ? 'is-open' : ''}`} aria-label="Apps">
        <div className="side-head">
          <span className="side-mark" aria-hidden="true">D</span>
          <span className="side-word serif">Daybook</span>
          <button type="button" className="side-close" onClick={onClose} aria-label="Close menu"><X size={18} /></button>
        </div>

        <button type="button" className="side-search" onClick={() => { onClose(); onSearch(); }}>
          <Search size={15} />
          <span>Search everything</span>
          <kbd>Ctrl K</kbd>
        </button>
        <button type="button" className="side-ask" onClick={() => { onClose(); openAssistant(); }}>
          <span className="side-ask-icon"><Sparkles size={15} strokeWidth={2} /></span>
          <span>Ask Daybook</span>
        </button>

        <nav className="side-scroll">
          {groups.map((g) => {
            const isFolded = folded.includes(g.id);
            return (
              <section key={g.id} className={`side-group ${isFolded ? 'is-folded' : ''}`}>
                <button type="button" className="side-group-head" onClick={() => toggle(g.id)} aria-expanded={!isFolded}>
                  <span>{g.label}</span>
                  <ChevronDown size={14} className="side-chev" />
                </button>
                {!isFolded && (
                  <div className="side-items">
                    {g.modules.map((m) => item({ to: m.routes[0].path, title: m.title, icon: m.icon, accent: m.accent }))}
                  </div>
                )}
              </section>
            );
          })}
        </nav>

        <div className="side-foot">
          <InstallItem onClose={onClose} />
          {item({ to: '/trash', title: 'Trash', icon: Trash2 })}
          {item({ to: '/settings', title: 'Settings', icon: Cog })}
          <SyncStatus />
        </div>
      </aside>
    </>
  );
}
