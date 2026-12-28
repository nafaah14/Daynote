import { useState, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Settings as Cog, Palette, LayoutGrid, BellRing, Info, ArrowLeft,
  Sun, Moon, Monitor, BookOpen, Sparkles, Sunset, Check, AlertCircle, Cloud, LogOut, KeyRound,
  Lock, Smartphone, Eye, EyeOff, MonitorDown,
} from 'lucide-react';
import { useRepo } from '../core/db/repo';
import { SYNC_MODES } from '../core/db/config';
import * as cloudApi from '../core/db/cloud';
import { clearLastUid } from '../core/db/mirror';
import { dueLabel } from '../core/dates';
import { useSettings } from '../core/settings/settings';
import { ReorderList } from '../core/ui/extras';
import { integrated, hostedApps, modules, defaultNav } from '../registry';
import {
  Card, SectionLabel, Toggle, OptionRow, Button, Chip, Field, Input, Select,
} from '../core/ui/components';
import { BRIEF_DEFAULTS, OPEN_BRIEF } from '../core/brief/brief';
import { ASSISTANT_SHORTCUT } from '../core/assistant';
import {
  pushSupported, permission, enablePush, disablePush, sendTestNotification,
  SUB_TYPE, subToJSON,
} from '../core/notifications/push';
import { useInstall, installSteps } from '../core/pwa/install';
import './settings-page.css';

const TABS = [
  { id: 'appearance', label: 'Appearance', icon: Palette },
  { id: 'layout', label: 'Layout', icon: LayoutGrid },
  { id: 'notifications', label: 'Notifications', icon: BellRing },
  { id: 'cloud', label: 'Security & devices', icon: Lock },
  { id: 'about', label: 'About', icon: Info },
];

/* ------------------------------ appearance ----------------------------- */

const THEMES = [
  { id: 'light', label: 'Light', icon: Sun },
  { id: 'dark', label: 'Dark', icon: Moon },
  { id: 'system', label: 'System', icon: Monitor },
  { id: 'paper', label: 'Paper', icon: BookOpen },
  { id: 'midnight', label: 'Midnight', icon: Sparkles },
  { id: 'sand', label: 'Sand', icon: Sunset },
];

function Appearance() {
  const s = useSettings();
  return (
    <>
      <SectionLabel>Theme</SectionLabel>
      <div className="theme-grid">
        {THEMES.map((t) => (
          <button
            key={t.id}
            className={`theme-tile ${s.theme === t.id ? 'is-active' : ''}`}
            onClick={() => s.setTheme(t.id)}
          >
            <span className={`swatch swatch-${t.id}`}><t.icon size={15} /></span>
            <span className="theme-name">{t.label}</span>
            {s.theme === t.id && <Check className="theme-check" size={15} />}
          </button>
        ))}
      </div>
      <p className="settings-note">
        System follows your device. Paper is the original ledger cream; Midnight and Sand are new
        in 1.1. The sidebar keeps its own darker frame in every theme.
      </p>
    </>
  );
}

/* -------------------------------- layout ------------------------------- */

function Layout() {
  const s = useSettings();

  // Bottom bar: any combination of up to navSize shortcuts — modules, or Ask Daybook.
  const navPool = [ASSISTANT_SHORTCUT, ...integrated.filter((m) => m.id !== 'trash'), ...hostedApps];
  // Shortcuts to modules that no longer exist (removed in 1.1) are skipped, never counted.
  const current = (s.nav ?? defaultNav).filter((id) => navPool.some((m) => m.id === id)).slice(0, s.navSize);
  const inNav = (id) => current.includes(id);
  const byId = (id) => navPool.find((m) => m.id === id);

  const toggleNav = (id) => {
    if (inNav(id)) s.setNav(current.filter((x) => x !== id));
    else if (current.length < s.navSize) s.setNav([...current, id]);
  };

  return (
    <>
      <SectionLabel>Bottom bar size</SectionLabel>
      <Card>
        <OptionRow
          title="Slots"
          hint="How many shortcuts the bottom bar holds on a phone."
          control={
            <div className="segmented" role="radiogroup" aria-label="Bottom bar size">
              {[4, 5, 6].map((n) => (
                <button
                  key={n} type="button" role="radio" aria-checked={s.navSize === n}
                  className={`segment ${s.navSize === n ? 'is-on' : ''}`}
                  onClick={() => s.setNavSize(n)}
                >
                  {n}
                </button>
              ))}
            </div>
          }
        />
      </Card>

      <SectionLabel right={<span className="mono count">{current.length}/{s.navSize}</span>}>
        Bottom bar
      </SectionLabel>
      <Card>
        {current.length > 0 && (
          <>
            <div className="settings-subhead eyebrow">In the bar — drag to reorder</div>
            <ReorderList
              items={current.map(byId).filter(Boolean).map((m) => ({ id: m.id, label: m.title, m }))}
              onReorder={(ids) => s.setNav(ids)}
              renderItem={({ m }) => (
                <OptionRow
                  icon={m.icon}
                  iconColor={m.accent}
                  title={m.title}
                  hint={m.id === ASSISTANT_SHORTCUT.id ? 'Opens the assistant' : m.tier === 'hosted' ? 'App' : 'Module'}
                  control={
                    <Toggle checked onChange={() => toggleNav(m.id)} label={`Remove ${m.title}`} />
                  }
                />
              )}
            />
          </>
        )}

        {navPool.some((m) => !inNav(m.id)) && (
          <>
            <div className="settings-subhead eyebrow">Not in the bar</div>
            <div className="ruled">
              {navPool.filter((m) => !inNav(m.id)).map((m) => (
                <OptionRow
                  key={m.id}
                  icon={m.icon}
                  iconColor={m.accent}
                  title={m.title}
                  hint={current.length >= s.navSize ? 'Bar is full — remove one first' : m.id === ASSISTANT_SHORTCUT.id ? 'Opens the assistant' : (m.tier === 'hosted' ? 'App' : 'Module')}
                  control={
                    <Toggle
                      checked={false}
                      onChange={() => toggleNav(m.id)}
                      label={`Add ${m.title}`}
                    />
                  }
                />
              ))}
            </div>
          </>
        )}
      </Card>
      <p className="settings-note">
        Drag to set their order. Ask Daybook is always in the menu; add it here too if you
        want it one tap away. Everything else is in the menu — the button at the top left, or
        swipe in from the left edge (on a wide screen it stays open). Swiping left and right
        moves along these shortcuts.
      </p>
    </>
  );
}

/* ------------------------------ morning brief ---------------------------- */

const hourLabel = (h) => new Date(2000, 0, 1, h).toLocaleTimeString([], { hour: 'numeric' });

function BriefSettings() {
  const s = useSettings();
  const b = { ...BRIEF_DEFAULTS, ...s.brief };
  const setB = (patch) => s.set({ brief: { ...b, ...patch } });
  return (
    <>
      <SectionLabel>Morning brief</SectionLabel>
      <Card>
        <div className="ruled">
          <OptionRow
            icon={Sun}
            iconColor="var(--gold)"
            title="Show a summary when I open the app"
            hint="Once a day: what's late, due today and in the next two days, plus unread notifications."
            control={<Toggle checked={b.enabled} onChange={(v) => setB({ enabled: v })} label="Morning brief" />}
          />
          {b.enabled && (
            <OptionRow
              title="Between"
              hint="The first time you open Daybook in this window each day."
              control={
                <span className="brief-hours">
                  <Select value={b.from} onChange={(e) => setB({ from: Number(e.target.value) })} aria-label="From">
                    {[3, 4, 5, 6, 7, 8, 9, 10].map((h) => <option key={h} value={h}>{hourLabel(h)}</option>)}
                  </Select>
                  <Select value={b.until} onChange={(e) => setB({ until: Number(e.target.value) })} aria-label="Until">
                    {[10, 11, 12, 13, 14, 16, 18, 24].map((h) => <option key={h} value={h}>{h === 24 ? 'midnight' : hourLabel(h)}</option>)}
                  </Select>
                </span>
              }
            />
          )}
        </div>
      </Card>
      <Button size="sm" variant="outline" onClick={() => window.dispatchEvent(new Event(OPEN_BRIEF))}>Show it now</Button>
    </>
  );
}

/* ----------------------------- notifications --------------------------- */

function Notifications() {
  const s = useSettings();
  const repo = useRepo();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const perm = permission();
  const supported = pushSupported();

  const categories = modules.flatMap((m) =>
    (m.notifications || []).map((c) => ({
      ...c,
      moduleTitle: m.title,
      moduleIcon: m.icon,
      moduleAccent: m.accent,
    }))
  );

  /**
   * Enabling has to SAVE the subscription, not just create it. Without a
   * stored endpoint the scheduled sender has nowhere to deliver, which is
   * exactly how scheduled reminders end up silently doing nothing.
   */
  const enable = async (on) => {
    setError(null); setBusy(true);
    try {
      if (on) {
        const res = await enablePush();
        if (res.subscription) {
          const json = subToJSON(res.subscription);
          const existing = repo.query({ type: SUB_TYPE })
            .find((r) => r.data.endpoint === json.endpoint);
          if (!existing) {
            repo.create(SUB_TYPE, {
              title: 'Push device',
              home: 'hidden',
              data: { ...json, agent: navigator.userAgent.slice(0, 120) },
            });
          }
        }
        s.setNotifications({ enabled: true, local: !!res.local });
      } else {
        await disablePush();
        repo.query({ type: SUB_TYPE }).forEach((r) => repo.softDelete(r.id));
        s.setNotifications({ enabled: false });
      }
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };

  const test = async () => {
    setError(null);
    try { await sendTestNotification(); } catch (e) { setError(e.message); }
  };

  if (!supported) {
    return (
      <Card>
        <div className="notify-blocked">
          <AlertCircle size={18} />
          <p>This browser doesn't support notifications. On iPhone, add Daybook to your Home Screen first, then open it from there.</p>
        </div>
      </Card>
    );
  }

  return (
    <>
      <SectionLabel>Push notifications</SectionLabel>
      <Card>
        <div className="ruled">
          <OptionRow
            icon={BellRing}
            iconColor="var(--toggle-on)"
            title="Enable on this device"
            hint="Subscribe this device to receive alerts based on your choices below."
            control={<Toggle checked={s.notifications.enabled} onChange={enable} label="Enable notifications" />}
          />
          {s.notifications.enabled && (
            <div className="notify-status">
              <span className={`status-dot ${perm === 'granted' ? 'ok' : 'warn'}`} />
              {perm === 'granted' ? 'Subscribed on this device' : 'Waiting for permission'}
              <button className="link-btn" onClick={test} disabled={busy}>Send a test</button>
            </div>
          )}
        </div>
      </Card>
      {error && <p className="settings-error"><AlertCircle size={14} /> {error}</p>}

      <SectionLabel>Choose what to be alerted about</SectionLabel>
      <Card>
        {categories.length === 0 ? (
          <p className="settings-note" style={{ padding: 'var(--sp-4)' }}>No modules offer alerts yet.</p>
        ) : (
          <div className="ruled">
            {categories.map((c) => (
              <OptionRow
                key={c.id}
                icon={c.moduleIcon}
                iconColor={c.moduleAccent}
                title={c.label}
                hint={c.hint}
                control={
                  <Toggle
                    checked={s.notifications.prefs[c.id] ?? c.default ?? true}
                    onChange={(v) => s.toggleNotifyPref(c.id, v)}
                    label={c.label}
                  />
                }
              />
            ))}
          </div>
        )}
      </Card>

      <p className="settings-note">
        Two different things here. <em>While the app is open</em>, anything that comes due
        raises a notification on this device straight away — no server involved. <em>Waking a
        closed phone</em> needs the scheduled sender in <span className="mono">workers/send-reminders</span>,
        which reads your synced reminders every five minutes — so it needs you signed in to cloud
        sync. Either way the in-app bell catches everything the moment you open the app.
      </p>
    </>
  );
}


/* --------------------------- change password ---------------------------- */

function PasswordField({ label, hint, value, onChange, placeholder, autoComplete }) {
  const [show, setShow] = useState(false);
  return (
    <Field label={label} hint={hint}>
      <div className="pw-field-wrap">
        <Input
          type={show ? 'text' : 'password'}
          value={value}
          onChange={onChange}
          placeholder={placeholder}
          autoComplete={autoComplete}
        />
        <button type="button" className="pw-field-toggle" aria-label={show ? 'Hide password' : 'Show password'}
          onClick={() => setShow((s) => !s)}>
          {show ? <EyeOff size={15} /> : <Eye size={15} />}
        </button>
      </div>
    </Field>
  );
}

function ChangePasswordCard() {
  const repo = useRepo();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [note, setNote] = useState(null);

  if (!repo.cloud) return null;

  const save = async () => {
    setError(null); setNote(null);
    if (next.length < 8) { setError('New password must be at least 8 characters.'); return; }
    if (next !== confirm) { setError("New passwords don't match."); return; }
    setBusy(true);
    try {
      await cloudApi.changePassword(current, next);
      setCurrent(''); setNext(''); setConfirm('');
      setNote('Password updated.');
    } catch (e) {
      setError(e.message || 'Could not update password.');
    } finally { setBusy(false); }
  };

  return (
    <>
      <Card>
        <OptionRow icon={Lock} iconColor="var(--gold)" title="Change password" hint="Update your account password." />
        <div style={{ padding: '0 var(--sp-4) var(--sp-4)' }}>
          <PasswordField label="Current password" value={current} onChange={(e) => setCurrent(e.target.value)}
            placeholder="Enter current password" autoComplete="current-password" />
          <PasswordField label="New password" value={next} onChange={(e) => setNext(e.target.value)}
            placeholder="Minimum 8 characters" autoComplete="new-password" />
          <PasswordField label="Confirm new password" value={confirm} onChange={(e) => setConfirm(e.target.value)}
            placeholder="Re-enter new password" autoComplete="new-password" />
          <Button variant="primary" onClick={save} disabled={busy || !current || !next || !confirm}>
            Update password
          </Button>
          {error && <p className="settings-error"><AlertCircle size={14} /> {error}</p>}
          {note && <p className="settings-note" style={{ color: 'var(--in)', fontWeight: 600 }}>{note}</p>}
        </div>
      </Card>
    </>
  );
}

/* ------------------------------ sessions -------------------------------- */

/** Every device signed in to this account. "End" really ends it: its next call to the server
 *  is refused and it signs itself out. */
function SessionsCard() {
  const repo = useRepo();
  const [sessions, setSessions] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState(null);

  const load = () => cloudApi.listSessions().then(setSessions, (e) => setError(e.message));
  useEffect(() => {
    if (!repo.cloud) { setSessions(null); return; }
    load();
  }, [repo.cloud, repo.uid]);

  if (!repo.cloud) return null;

  const end = async (s) => {
    setBusyId(s.id);
    setError(null);
    try {
      if (s.current) {
        await cloudApi.signOut();
        clearLastUid();
        window.location.reload();
        return;
      }
      await cloudApi.endSession(s.id);
      await load();
    } catch (e) { setError(e.message); }
    finally { setBusyId(null); }
  };

  return (
    <>
      <Card>
        <OptionRow icon={Smartphone} title="Signed in devices" hint="End a session you no longer recognise." />
        {sessions === null ? null : sessions.length === 0 ? (
          <div style={{ padding: '0 var(--sp-4) var(--sp-4)' }}>
            <p className="about-line muted">No sessions recorded yet.</p>
          </div>
        ) : (
          <div className="ruled">
            {sessions.map((s) => (
              <div key={s.id} className="session-row">
                <div className="session-row-main">
                  <span className="session-row-label">
                    {s.label}
                    {s.current && <span className="session-badge">This device</span>}
                  </span>
                  <span className="session-row-time mono">
                    Last used {s.lastUsedAt ? new Date(s.lastUsedAt).toLocaleString() : '—'}
                  </span>
                </div>
                <Button size="sm" variant="danger" disabled={busyId === s.id} onClick={() => end(s)}>
                  {s.current ? 'Sign out' : 'End'}
                </Button>
              </div>
            ))}
          </div>
        )}
      </Card>
      {error && <p className="settings-error"><AlertCircle size={14} /> {error}</p>}
      <p className="settings-note">
        Ending a device signs it out the next time it talks to the server — it can't sync or
        save to the cloud again until someone signs in on it. What's already on that device's
        screen stays there until then.
      </p>
    </>
  );
}

/* ------------------------------ cloud sync ----------------------------- */

function CloudSync() {
  const repo = useRepo();
  const nav = useNavigate();
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [note, setNote] = useState(null);

  const connected = repo.cloud;

  const doSignIn = async () => {
    setError(null); setNote(null); setBusy(true);
    try {
      await cloudApi.signIn(email.trim(), pw);
      setPw('');
      setNote('Signed in.');
    } catch (e) {
      setError(e.message || 'Sign-in failed.');
    } finally { setBusy(false); }
  };

  const upload = async () => {
    setError(null); setNote(null); setBusy(true);
    try {
      const n = await repo.uploadLocalToCloud();
      setNote(n === 0 ? 'Nothing on this device to upload.' : `Uploaded ${n} records.`);
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };

  const disconnect = async () => {
    await cloudApi.signOut();
    // Otherwise the next launch would paint this account's cached data for whoever opens
    // the app next.
    clearLastUid();
    window.location.reload();
  };

  return (
    <>
      <ChangePasswordCard />
      <SessionsCard />

      <SectionLabel>Status</SectionLabel>
      <Card>
        <div className="ruled">
          <OptionRow
            icon={Cloud}
            iconColor={connected ? 'var(--in)' : 'var(--muted)'}
            title={connected ? 'Syncing to your account' : 'Saving to this device only'}
            hint={connected
              ? 'Changes appear on every device you sign in on.'
              : 'Data lives in this browser. Clearing site data would lose it.'}
            control={<span className={`status-dot ${connected ? 'ok' : 'warn'}`} />}
          />
        </div>
      </Card>

      {connected && (
        <>
          <SectionLabel>How often to sync</SectionLabel>
          <Card>
            <div className="ruled">
              {SYNC_MODES.map((m) => (
                <OptionRow
                  key={m.id}
                  title={m.label}
                  hint={m.hint}
                  control={
                    <Toggle
                      checked={repo.syncMode === m.id}
                      onChange={() => repo.setSyncMode(m.id)}
                      label={m.label}
                    />
                  }
                />
              ))}
            </div>
          </Card>
          <p className="settings-note">
            This only controls how often other devices' changes are fetched. Your edits always
            upload straight away — and if you're offline, as soon as you're back.
          </p>

          <SectionLabel right={
            <Button size="sm" variant="outline" onClick={() => repo.syncNow()} disabled={repo.syncing}>
              {repo.syncing ? 'Syncing…' : 'Sync now'}
            </Button>
          }>
            Usage
          </SectionLabel>
          <Card>
            <div className="ruled">
              <OptionRow
                title="Last synced"
                hint={repo.lastSyncedAt ? dueLabel(repo.lastSyncedAt) : 'Not yet'}
                control={<span className="mono count">{repo.lastReads ?? '—'} records</span>}
              />
              <OptionRow
                title="Records fetched since setup"
                hint="Only what changed is fetched. Searching and opening the app cost nothing."
                control={<span className="mono count">{repo.totalReads.toLocaleString()}</span>}
              />
              <OptionRow
                title="Records held on this device"
                hint="Kept locally, so search and reload never touch the cloud."
                control={<span className="mono count">{repo.all.length.toLocaleString()}</span>}
              />
            </div>
          </Card>
        </>
      )}

      <SectionLabel>Sign in</SectionLabel>
      <Card>
        <div style={{ padding: 'var(--sp-4)' }}>
          {connected ? (
            <>
              <p className="about-line">Signed in. Records sync automatically.</p>
              <p className="about-line muted mono" style={{ fontSize: 12 }}>{repo.uid}</p>
              <div style={{ display: 'flex', gap: 'var(--sp-2)', marginTop: 'var(--sp-3)', flexWrap: 'wrap' }}>
                <Button size="sm" variant="outline" onClick={upload} disabled={busy}>
                  Upload this device's data
                </Button>
                <Button size="sm" variant="danger" onClick={disconnect}>
                  <LogOut size={14} /> Sign out
                </Button>
              </div>
              <p className="settings-note">
                Upload is a one-time move for whatever you created before signing in.
                Safe to run twice — records keep their IDs, so nothing duplicates.
              </p>
            </>
          ) : (
            <form onSubmit={(e) => { e.preventDefault(); doSignIn(); }}>
              <Field label="Email">
                <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" />
              </Field>
              <Field label="Password">
                <Input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="current-password" />
              </Field>
              <Button variant="primary" size="sm" type="submit" disabled={busy || !email.trim() || !pw}>
                Sign in
              </Button>
              <p className="settings-note">
                Use the same email and password as before. There's no sign-up here — accounts
                are added by the app's owner.
              </p>
            </form>
          )}
        </div>
      </Card>

      {connected && (
        <>
          <SectionLabel>Personal Info</SectionLabel>
          <Card>
            <div style={{ padding: 'var(--sp-4)' }}>
              <p className="about-line muted" style={{ marginBottom: 'var(--sp-3)' }}>
                Passwords, account numbers and other sensitive fields are encrypted with a
                key derived from a PIN you set — never stored in plain text, even here.
              </p>
              <Button size="sm" variant="outline" onClick={() => nav('/personal-info')}>
                <KeyRound size={14} /> Open Personal Info
              </Button>
            </div>
          </Card>
        </>
      )}

      {error && <p className="settings-error"><AlertCircle size={14} /> {error}</p>}
      {note && <p className="settings-note" style={{ color: 'var(--in)', fontWeight: 600 }}>{note}</p>}
    </>
  );
}

/* -------------------------------- about -------------------------------- */

function InstallCard() {
  const { state, install } = useInstall();
  const hint = {
    app: 'Installed. You are using the app.',
    installed: 'Installed on this device. Open it from your apps, or from the address bar.',
    ready: 'Its own window and icon, like any other app.',
    steps: installSteps(),
  }[state];
  return (
    <>
      <Card>
        <OptionRow
          icon={MonitorDown} title="Install Daybook" hint={hint}
          control={state === 'ready' ? <Button size="sm" variant="primary" onClick={install}>Install</Button>
            : state !== 'steps' && <Check size={16} aria-label="Installed" />}
        />
      </Card>
      {state === 'steps' && <p className="settings-note">Already installed? Then the address bar shows a button to open it.</p>}
    </>
  );
}

function About() {
  const repo = useRepo();
  const built = (() => {
    try { return new Date(__BUILD_TIME__); } catch { return null; }
  })();

  return (
    <>
      <Card>
        <div className="about">
          <p className="about-name serif">Daybook <span className="about-version mono">v{__APP_VERSION__}</span></p>
          <p className="about-line">One shell, many modules. Your reminders, lists, notes and apps in one place.</p>
          <p className="about-line muted">
            {repo.cloud ? 'Syncing to your account.' : 'Storing to this device only.'}
          </p>
        </div>
      </Card>

      <SectionLabel>App</SectionLabel>
      <InstallCard />

      <SectionLabel>This build</SectionLabel>
      <Card>
        <div className="ruled">
          <OptionRow
            title="Version"
            hint="Matches the version in the zip filename."
            control={<span className="mono count">v{__APP_VERSION__}</span>}
          />
          <OptionRow
            title="Build"
            hint={built ? built.toLocaleString() : 'unknown'}
            control={<span className="mono count">{__BUILD_ID__}</span>}
          />
          <OptionRow
            title="Modules loaded"
            hint={modules.map((m) => m.id).join(', ')}
            control={<span className="mono count">{modules.length}</span>}
          />
        </div>
      </Card>
      <p className="settings-note">
        If the build time here is older than the code you last deployed, the site is serving a
        previous deploy — a failed build leaves the last successful one live, so a fix can
        appear not to have worked when it simply never went out.
      </p>
    </>
  );
}

/* -------------------------------- page --------------------------------- */

export default function Settings() {
  const nav = useNavigate();
  // ?tab=cloud opens straight on sign-in (the shell's signed-out banner links there).
  const [params] = useSearchParams();
  const want = params.get('tab');
  const known = TABS.some((t) => t.id === want);
  const [tab, setTab] = useState(known ? want : 'appearance');
  // A link to a tab also works when Settings is already open.
  useEffect(() => { if (known) setTab(want); }, [want, known]);
  return (
    <div className="page settings-page">
      <button className="back" onClick={() => nav(-1)}><ArrowLeft size={15} /> Back</button>
      <div className="settings-head">
        <span className="settings-badge"><Cog size={18} /></span>
        <h1 className="page-title serif">Settings</h1>
      </div>

      <div className="tab-scroll" role="tablist" data-no-swipe>
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            className={`pill ${tab === t.id ? 'is-active' : ''}`}
            onClick={() => setTab(t.id)}
          >
            <t.icon size={15} /> {t.label}
          </button>
        ))}
      </div>

      <div className="settings-body">
        {tab === 'appearance' && <Appearance />}
        {tab === 'layout' && <Layout />}
        {tab === 'notifications' && <><BriefSettings /><Notifications /></>}
        {tab === 'cloud' && <CloudSync />}
        {tab === 'about' && <About />}
      </div>
    </div>
  );
}
