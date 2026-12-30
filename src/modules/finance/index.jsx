import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { PieChart, Upload, Settings2, Smartphone, Plus, ChevronDown } from 'lucide-react';
import { Button } from '../../core/ui/components';
import Overview from './Overview';
import Transactions from './Transactions';
import Subscriptions from './Subscriptions';
import Accounts from './Accounts';
import Reports from './Reports';
import Trips from './Trips';
import Savings from './Savings';
import Owed, { Asks } from './Owed';
import { financeFrom, PAY_ITEM } from './load';
import { useWidgetFigures } from './widget';
import QuickAdd from './QuickAdd';
import ImportPage from './Import';
import FinanceSettingsPage from './SettingsPage';
import ToCheck from './ToCheck';
import { Unsettled } from './Pinned';
import { PhoneReview, usePhoneSms } from './Phone';
import { useFinance, TXN, refresh, saveSettings, resetDecisions, followBank } from './store';
import { thisMonth } from './money';
import { MonthBar } from './ui';
import { refOf } from './ties';
import { shortDay } from './money';
import './finance.css';

/**
 * Finance — your spending from bank statements and transaction SMS, by category; and your
 * subscriptions. Reading and de-duplicating is parse.js + match.js, the figures money.js.
 * Tab, month and filters live in the URL so Back and a reload keep them.
 */
/**
 * Bumped when how transactions are worked out changes: the stored ones are worked out again
 * once. v1.16: own account marking. v1.17: own transfers marked without asking, same amount in
 * and out left out — so the earlier To check answers about them are cleared first (calc < 3).
 * v1.25 (4): money in gets its own kinds (salary, refunds…).
 * v1.33 (5): the other side of your own transfer is found even without your name on it.
 * v1.39 (6): matched by the transfer's own number first; another person's money is never taken.
 */
const CALC = 7;
const OPENED = new Date().toISOString();

const TABS = [
  { id: 'overview', label: 'Summary' },
  { id: 'transactions', label: 'Transactions' },
  { id: 'accounts', label: 'Accounts' },
  // `extra`: under More on a phone.
  { id: 'owed', label: 'Owed', extra: true },
  { id: 'subscriptions', label: 'Subscriptions', extra: true },
  { id: 'reports', label: 'Reports', extra: true },
  { id: 'trips', label: 'Trips', extra: true },
  { id: 'savings', label: 'Savings', extra: true },
];

/** Everything is here: after this session's first sync, never a part-read copy. */
const synced = (repo) => !repo.cloud || (!repo.syncing && repo.lastSyncedAt > OPENED);
/** The records the last look for new bank payments was made on. */
let looked = null;

function FinanceScreen() {
  const fin = useFinance();
  useWidgetFigures(fin);
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const loc = useLocation();
  // Transaction SMS from the phone: the header button shows how many wait, and opens their review.
  const phone = usePhoneSms();
  const [phoneOpen, setPhoneOpen] = useState(false);
  // ?phone=1 (the launcher's To add widget) opens it, and leaves the address at once like ?add below.
  useEffect(() => {
    if (!params.get('phone')) return;
    const next = new URLSearchParams(params);
    next.delete('phone');
    setParams(next, { replace: true });
    setPhoneOpen(true);
  }, [params, setParams]);
  const [more, setMore] = useState(false);
  const extra = TABS.find((t) => t.extra && t.id === params.get('tab'));
  // Quick add: from the header, or ?add=1 (the phone's ＋ widgets; &how=transfer picks the method), which leaves the address at
  // once: before the sheet takes its Back step, and so a reload doesn't open it again.
  const [adding, setAdding] = useState(null);
  useEffect(() => {
    if (!params.get('add')) return;
    const next = new URLSearchParams(params);
    next.delete('add');
    next.delete('how');
    setParams(next, { replace: true });
    setAdding({ method: params.get('how') || undefined });
  }, [params, setParams]);
  // ?connect=<payment> (from Payments) opens its sheet, and leaves the address at once for the same
  // reason: closing the sheet steps Back, and an address still naming it would open it again.
  const [connecting, setConnecting] = useState('');
  useEffect(() => {
    const id = params.get('connect');
    if (!id) return;
    const next = new URLSearchParams(params);
    next.delete('connect');
    setParams(next, { replace: true });
    setConnecting(id);
  }, [params, setParams]);
  // To check isn't one of the tabs: it opens from the Summary or after an import.
  const tab = params.get('tab') === 'review' || TABS.some((t) => t.id === params.get('tab')) ? params.get('tab') : 'overview';
  const month = /^\d{4}(-\d{2})?$/.test(params.get('m') || '') ? params.get('m') : thisMonth();
  const filters = {
    q: params.get('q') || '', cat: params.get('cat') || '', account: params.get('account') || '',
    place: params.get('place') || '', day: params.get('day') || '', view: params.get('view') || '',
    bill: /^\d{4}-\d{2}-\d{2}$/.test(params.get('bill') || '') ? params.get('bill') : '',
    flow: ['out', 'in'].includes(params.get('flow')) ? params.get('flow') : '',
  };

  // Work the stored transactions out again once after an update that changes how (CALC).
  const recalc = useRef(false);
  useEffect(() => {
    if (recalc.current || !fin.txns.length || (fin.settingsRec?.data?.calc ?? 0) >= CALC) return;
    // Only with everything here: after this session's first sync, never on a part-read copy.
    const { repo } = fin;
    if (repo.cloud && (repo.syncing || !(repo.lastSyncedAt > OPENED))) return;
    recalc.current = true;
    const from = fin.settingsRec?.data?.calc ?? 0;
    (from < 3 ? resetDecisions(fin).then((txns) => refresh(fin, { txns })) : refresh(fin))
      .then(() => saveSettings(fin, { calc: CALC }))
      .catch(() => { recalc.current = false; });
  }, [fin]);

  // Payments follows what's here (payties.js): at once while Finance is open.
  useEffect(() => { if (synced(fin.repo)) followBank(fin).catch(() => {}); }, [fin]);

  // Filters, month and view replace the entry; only Summary → a tab adds one (see pickTab).
  const set = (patch, replace = true, state = loc.state) => {
    const next = new URLSearchParams(params);
    Object.entries(patch).forEach(([k, v]) => (v ? next.set(k, v) : next.delete(k)));
    setParams(next, { replace, state });
  };
  /**
   * Summary → a tab is a step Back undoes; tab → tab replaces it, so Back from any tab lands
   * on the Summary. Tapping Summary from a tab opened that way steps back rather than adding
   * a second Summary to the history.
   */
  const pickTab = (id) => {
    if (id === tab) return;
    const clear = { q: '', cat: '', account: '', place: '', day: '', view: '', flow: '', bill: '', trip: '' };
    if (id === 'overview' && loc.state?.fromSummary) return nav(-1);
    if (tab === 'overview') return set({ ...clear, tab: id }, false, { fromSummary: true });
    set({ ...clear, tab: id === 'overview' ? '' : id });
  };
  /** From the summary into a tab, with filters (a new history entry, so Back returns). */
  const go = (to, f = {}) => {
    const next = new URLSearchParams({ m: f.m || (f.day ? f.day.slice(0, 7) : month) });
    if (to !== 'overview') next.set('tab', to);
    Object.entries(f).forEach(([k, v]) => v && k !== 'm' && next.set(k, v));
    setParams(next, { state: { fromSummary: true } });
  };

  return (
    <div className="page fin-page kit-page">
      <div className="page-head">
        <div>
          <h1 className="page-title serif">Finance</h1>
          <p className="page-sub">What you have, what you spend and what you pay for every month.</p>
        </div>
        <div className="fin-head-actions">
          <Button variant={phone.messages.length ? 'primary' : 'outline'}
            aria-label={`From your phone${phone.messages.length ? `, ${phone.messages.length} waiting` : ''}`}
            title="Transaction SMS from your phone" onClick={() => setPhoneOpen(true)}>
            <Smartphone size={15} /><span className="fin-phone-btn-label">From phone</span>
            {phone.messages.length > 0 && <span className="fin-phone-count">{phone.messages.length}</span>}
          </Button>
          <Button variant="outline" aria-label="Import" title="Import" onClick={() => nav('/finance/import')}><Upload size={15} /><span className="fin-phone-btn-label">Import</span></Button>
          <Button variant="primary" onClick={() => setAdding({})}><Plus size={15} /> Add</Button>
          <Button aria-label="Finance settings" title="Finance settings" onClick={() => nav('/finance/settings', { state: { fromFinance: true } })}><Settings2 size={17} /></Button>
        </div>
      </div>

      {tab !== 'review' && <Unsettled fin={fin} />}
      {tab !== 'review' && <Asks fin={fin} />}

      {tab === 'review' ? <ToCheck fin={fin} onBack={() => pickTab('overview')} /> : (
      <div className="fin-toolbar">
        <div className="segmented fin-tabs" role="tablist" aria-label="Finance">
          {TABS.map((t) => (
            <button key={t.id} type="button" role="tab" aria-selected={tab === t.id}
              className={`segment ${tab === t.id ? 'is-on' : ''} ${t.extra ? 'fin-tab-extra' : ''}`}
              onClick={() => pickTab(t.id)}>
              {t.label}
            </button>
          ))}
          <span className="fin-more-tab">
            <button type="button" className={`segment ${extra ? 'is-on' : ''}`} aria-haspopup="menu" aria-expanded={more}
              onClick={() => setMore((x) => !x)} onBlur={(e) => !e.currentTarget.parentNode.contains(e.relatedTarget) && setMore(false)}>
              {extra ? extra.label : 'More'} <ChevronDown size={13} />
            </button>
            {more && (
              <span className="fin-more-menu" role="menu">
                {TABS.filter((t) => t.extra).map((t) => (
                  <button key={t.id} type="button" role="menuitem" onClick={() => { setMore(false); pickTab(t.id); }}>{t.label}</button>
                ))}
              </span>
            )}
          </span>
        </div>
      </div>
      )}
      {/* Under the tabs, not beside them: the tabs stay the same size on every tab. */}
      {(tab === 'overview' || tab === 'transactions') && (
        <div className="fin-when"><MonthBar value={month} onChange={(m) => set({ m: m === thisMonth() ? '' : m, day: '', bill: '' })} /></div>
      )}

      {tab === 'overview' && <Overview fin={fin} month={month} go={go} />}
      {tab === 'transactions' && <Transactions fin={fin} month={month} filters={filters} setFilters={(f) => set(f)} onAdd={(name) => setAdding({ name })} />}
      {tab === 'accounts' && <Accounts fin={fin} picked={filters.account} onPick={(account) => set({ account })} />}
      {tab === 'subscriptions' && <Subscriptions fin={fin} />}
      {tab === 'reports' && <Reports fin={fin} />}
      {tab === 'savings' && <Savings fin={fin} />}
      {tab === 'owed' && <Owed fin={fin} connect={connecting} onConnect={setConnecting} />}
      {tab === 'trips' && <Trips fin={fin} picked={params.get('trip') || ''} onPick={(trip) => set({ trip })} />}

      {adding && <QuickAdd fin={fin} start={adding} onClose={() => setAdding(null)} />}
      {phoneOpen && (
        <PhoneReview fin={fin} messages={phone.messages} reload={phone.reload}
          onClose={() => setPhoneOpen(false)} onCheck={() => { setPhoneOpen(false); set({ tab: 'review' }, false); }} />
      )}
    </div>
  );
}

export default {
  id: 'finance', title: 'Finance', icon: PieChart, accent: 'var(--accent-finance)', tier: 'integrated',
  routes: [
    { path: '/finance', element: <FinanceScreen /> },
    { path: '/finance/import', element: <ImportPage /> },
    { path: '/finance/settings', element: <FinanceSettingsPage /> },
  ],
  renderRef: (record) => <span className="ref-chip">{record.title}</span>,
  search: ({ repo }, q) =>
    repo.query({ type: TXN })
      .filter((t) => t.title.toLowerCase().includes(q) || refOf(t.id).toLowerCase() === q.replace(/^#/, ''))
      .slice(-20)
      .map((t) => ({
        id: t.id, title: t.title,
        sub: `#${refOf(t.id)} · ${shortDay(t.data.date)} · MVR ${t.data.mvr ?? '—'}`,
        to: `/finance?tab=transactions&m=${t.data.date.slice(0, 7)}&q=${encodeURIComponent(t.title)}`,
      })),
  // Rent and the like log themselves under Payments wherever you are in the app.
  raiseEvents: ({ repo }) => {
    if (looked === repo.all || !synced(repo) || !repo.query({ type: PAY_ITEM }).some((i) => i.data.match)) return [];
    looked = repo.all;
    followBank({ repo, ...financeFrom(repo.all) }).catch(() => { looked = null; });
    return [];
  },
  quickActions: [{ id: 'finance-add', label: 'Add a transaction', icon: Plus, to: '/finance?add=1' }, { id: 'finance-import', label: 'Import statement or SMS', icon: Upload, to: '/finance/import' }],
};

