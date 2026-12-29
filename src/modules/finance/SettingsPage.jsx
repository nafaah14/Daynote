import { useMemo, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ChevronRight, Store, Tags, ListChecks, UserRound, ArrowLeftRight, CreditCard, Bell, Plus, X, Search } from 'lucide-react';
import { Card, Button, Field, Input, Select, Toggle, OptionRow } from '../../core/ui/components';
import { PICKABLE, merchantKey } from './categories';
import { ruleKeyOf } from './match';
import { DEFAULT_RATES, scopeOf, cardName } from './money';
import { useFinance, saveSettings, refresh, setRule } from './store';
import CategoriesSettings from './SettingsCats';
import PlacesSettings from './SettingsPlaces';
import './finance.css';

const RATE_CURRENCIES = ['USD', 'GBP', 'EUR', 'INR'];

const SECTIONS = [
  { id: 'places', label: 'Places and people', hint: 'Combine, rename, take apart', icon: Store, Body: PlacesSettings },
  { id: 'categories', label: 'Categories', hint: 'Rename, add, group, combine', icon: Tags, Body: CategoriesSettings },
  { id: 'rules', label: 'Merchant rules', hint: 'A place that always goes in one category', icon: ListChecks, Body: Rules },
  { id: 'names', label: 'Your names', hint: 'Which transfers are your own', icon: UserRound, Body: Names },
  { id: 'rates', label: 'Exchange rates', hint: 'In general, and per card or bank', icon: ArrowLeftRight, Body: Rates },
  { id: 'cards', label: 'Cards in your SMS', hint: 'Which bank each card is from', icon: CreditCard, Body: Cards },
  { id: 'alerts', label: 'Checks and alerts', hint: 'Large amounts, limit notifications', icon: Bell, Body: Alerts },
];

/**
 * Finance settings, a screen of its own (/finance/settings?s=section): the sections down the side
 * on a computer; on a phone a list of them, each opening with Back to the list.
 */
export default function FinanceSettingsPage() {
  const fin = useFinance();
  const nav = useNavigate();
  const loc = useLocation();
  const [params] = useSearchParams();
  const open = SECTIONS.find((s) => s.id === params.get('s'));
  const section = open || SECTIONS[0];
  // On a phone opening a section is a step Back undoes; beside the list it just swaps.
  const pick = (id) => {
    const wide = window.matchMedia('(min-width: 900px)').matches;
    nav(`/finance/settings?s=${id}`, { replace: wide, state: wide ? loc.state : { fromList: true } });
  };
  const back = () => {
    const wide = window.matchMedia('(min-width: 900px)').matches;
    if (!wide && open) return loc.state?.fromList || loc.state?.fromFinance ? nav(-1) : nav('/finance/settings', { replace: true });
    return loc.state?.fromFinance ? nav(-1) : nav('/finance');
  };

  return (
    <div className={`page fin-page fin-set-page ${open ? 'is-open' : ''}`}>
      <button type="button" className="back" onClick={back}><ArrowLeft size={15} /> Back</button>
      <h1 className="page-title serif">Finance settings</h1>
      <div className="fin-set-cols">
        <nav className="fin-set-nav" aria-label="Finance settings">
          {SECTIONS.map((s) => (
            <button key={s.id} type="button" className={section.id === s.id ? 'is-on' : ''} aria-current={section.id === s.id ? 'page' : undefined} onClick={() => pick(s.id)}>
              <s.icon size={17} />
              <span>{s.label}<small>{s.hint}</small></span>
              <ChevronRight size={15} className="fin-set-go" />
            </button>
          ))}
        </nav>
        <section className="fin-set-body" aria-label={section.label}>
          <h2 className="fin-set-title serif">{section.label}</h2>
          <section.Body key={section.id} fin={fin} />
        </section>
      </div>
    </div>
  );
}

/** A change here is saved at once, and the transactions worked out again with it. */
function useApply(fin) {
  const [busy, setBusy] = useState(false);
  const apply = async (patch = {}, rules = fin.rules) => {
    setBusy(true);
    try {
      if (Object.keys(patch).length) saveSettings(fin, patch);
      await refresh(fin, { settings: { ...fin.settings, ...patch }, rules });
    } finally {
      setBusy(false);
    }
  };
  return [busy, apply];
}

function Rules({ fin }) {
  const [busy, apply] = useApply(fin);
  const [q, setQ] = useState('');
  const [draft, setDraft] = useState({ place: '', cat: '' });
  // Places without a rule yet, for a new one.
  const places = useMemo(() => {
    const ruled = new Set(fin.ruleRecs.filter((r) => r.data.amount == null).map((r) => merchantKey(r.title)));
    const by = new Map();
    fin.txns.forEach((t) => { const k = merchantKey(t.title); if (k && !ruled.has(k) && !by.has(k)) by.set(k, t.title); });
    return [...by.values()].sort((a, b) => a.localeCompare(b));
  }, [fin]);
  const list = fin.ruleRecs.filter((r) => r.title.toLowerCase().includes(q.trim().toLowerCase())).sort((a, b) => a.title.localeCompare(b.title));

  const change = (r, cat) => apply({}, setRule(fin, r.title, cat, r.data.amount ?? null));
  const remove = (r) => {
    fin.repo.softDelete(r.id);
    const rules = { ...fin.rules };
    delete rules[ruleKeyOf(r)];
    return apply({}, rules);
  };
  const add = () => {
    const rules = setRule(fin, draft.place, draft.cat);
    setDraft({ place: '', cat: '' });
    return apply({}, rules);
  };

  return (
    <>
      <p className="fin-help">Past transactions from the place (except ones you set one by one) and every later one go in its category. Saved as you change it.</p>
      <Card className="fin-card">
        <div className="fin-rule-add">
          <Select value={draft.place} aria-label="Place for a new rule" onChange={(e) => setDraft((x) => ({ ...x, place: e.target.value }))}>
            <option value="">Pick a place…</option>
            {places.map((p) => <option key={p} value={p}>{p}</option>)}
          </Select>
          <Select value={draft.cat} aria-label="Category for the new rule" onChange={(e) => setDraft((x) => ({ ...x, cat: e.target.value }))}>
            <option value="">Category…</option>
            {PICKABLE.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          </Select>
          <Button variant="outline" disabled={busy || !draft.place || !draft.cat} onClick={add}><Plus size={15} /> Add rule</Button>
        </div>
      </Card>
      {fin.ruleRecs.length > 8 && <Input type="search" autoComplete="off" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search rules" aria-label="Search rules" />}
      <Card className="fin-card">
        {!list.length && <p className="fin-help">No rules yet.</p>}
        <ul className="fin-rules">
          {list.map((r) => (
            <li key={r.id}>
              <span>{r.title}{r.data.amount != null && <span className="fin-help"> · MVR {r.data.amount.toLocaleString('en-US')} only</span>}</span>
              <span className="fin-rule-cat">
                <Select value={r.data.cat} disabled={busy} aria-label={`Category for ${r.title}`} onChange={(e) => change(r, e.target.value)}>
                  {PICKABLE.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                </Select>
              </span>
              <button type="button" disabled={busy} aria-label={`Remove rule for ${r.title}`} onClick={() => remove(r)}><X size={14} /></button>
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}

function Names({ fin }) {
  const s = fin.settings;
  const [busy, apply] = useApply(fin);
  const [draft, setDraft] = useState('');
  const [q, setQ] = useState('');
  const learned = fin.learnedNames.filter((n) => !s.notOwn.includes(n) && !s.ownNames.includes(n));
  const notMine = s.notOwn.filter((n) => n.toLowerCase().includes(q.trim().toLowerCase())).sort((a, b) => a.localeCompare(b));
  const add = () => {
    const n = draft.trim();
    if (!n) return;
    setDraft('');
    apply({ ownNames: [...new Set([...s.ownNames, n])], notOwn: s.notOwn.filter((x) => x !== n) });
  };

  return (
    <>
      <p className="fin-help">Transfers to or from your names are money moved between your accounts: not spending, not money in. Saved as you change it.</p>
      <Card className="fin-card">
        <h3 className="fin-set-h">Yours</h3>
        <span className="fin-chips">
          {s.ownNames.map((n) => (
            <span key={n} className="fin-chip">{n}
              <button type="button" disabled={busy} aria-label={`Remove ${n}`} onClick={() => apply({ ownNames: s.ownNames.filter((x) => x !== n) })}><X size={12} /></button>
            </span>
          ))}
          {learned.map((n) => (
            <span key={n} className="fin-chip" title="Seen on transfers between your accounts">{n}
              <button type="button" disabled={busy} aria-label={`${n} isn't me`} onClick={() => apply({ notOwn: [...s.notOwn, n] })}><X size={12} /></button>
            </span>
          ))}
        </span>
        <div className="fin-cat-add">
          <Input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Another way a bank writes your name" aria-label="Add your name"
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} />
          <Button variant="outline" disabled={busy || !draft.trim()} onClick={add}><Plus size={15} /> Add</Button>
        </div>
      </Card>
      {s.notOwn.length > 0 && (
        <Card className="fin-card">
          <h3 className="fin-set-h">Not yours ({s.notOwn.length})</h3>
          <label className="fin-search">
            <Search size={16} />
            <input type="search" autoComplete="off" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search names" aria-label="Search names that are not yours" />
          </label>
          <ul className="fin-rules fin-set-names">
            {notMine.map((n) => (
              <li key={n}>
                <span>{n}</span>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => apply({ notOwn: s.notOwn.filter((x) => x !== n) })}>It’s me</Button>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}

const positive = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Number(v)]).filter(([, v]) => v > 0));
const asText = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, String(v)]));

function Rates({ fin }) {
  const s = fin.settings;
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const currencies = [...new Set([...RATE_CURRENCIES, ...fin.txns.map((t) => t.data.cur).filter((c) => c && c !== 'MVR')])];
  const [rates, setRates] = useState(() => asText(s.userRates));
  // Per card / bank: the currencies charged on it (USD always), and your rate for each.
  const scoped = useMemo(() => {
    const by = new Map();
    fin.txns.forEach((t) => {
      const sc = scopeOf(t.data);
      if (!sc || !t.data.fx) return;
      by.set(sc, new Set([...(by.get(sc) || ['USD']), t.data.cur]));
    });
    Object.keys(s.rateBy).forEach((sc) => by.set(sc, new Set([...(by.get(sc) || ['USD']), ...Object.keys(s.rateBy[sc])])));
    return [...by.entries()].map(([sc, curs]) => [sc, [...curs]]).sort(([a], [b]) => a.localeCompare(b));
  }, [fin, s.rateBy]);
  const [rateBy, setRateBy] = useState(() => Object.fromEntries(Object.entries(s.rateBy).map(([sc, r]) => [sc, asText(r)])));

  const save = async () => {
    setBusy(true);
    const userRates = positive(rates);
    saveSettings(fin, {
      rates: userRates,
      rateBy: Object.fromEntries(Object.entries(rateBy).map(([sc, r]) => [sc, positive(r)]).filter(([, r]) => Object.keys(r).length)),
    });
    const by = Object.fromEntries(Object.entries(rateBy).map(([sc, r]) => [sc, positive(r)]));
    await refresh(fin, { settings: { ...s, rates: { ...DEFAULT_RATES, ...userRates }, userRates, rateBy: by } });
    setBusy(false);
    setSaved(true);
  };

  return (
    <>
      <p className="fin-help">MVR for 1 unit, until the statement shows what the bank took, and for subscriptions. Empty = the usual rate (USD 15.42).</p>
      <Card className="fin-card">
        <h3 className="fin-set-h">In general</h3>
        <div className="fin-rates">
          {currencies.map((c) => (
            <Field key={c} label={c}>
              <Input inputMode="decimal" value={rates[c] ?? ''} placeholder={String(DEFAULT_RATES[c] ?? '')}
                onChange={(e) => { setSaved(false); setRates((r) => ({ ...r, [c]: e.target.value })); }} />
            </Field>
          ))}
        </div>
      </Card>
      {scoped.length > 0 && (
        <Card className="fin-card">
          <h3 className="fin-set-h">By card or bank</h3>
          <p className="fin-help">Empty = what it was charged last time (shown), else the rate above.</p>
          {scoped.map(([sc, curs]) => (
            <div key={sc} className="fin-scope">
              <span className="fin-scope-name">{cardName(sc, { cards: s.cards })}</span>
              <div className="fin-rates">
                {curs.map((c) => (
                  <Field key={c} label={c} hint={s.learned[sc]?.[c] ? `Charged last: ${s.learned[sc][c]}` : undefined}>
                    <Input inputMode="decimal" value={rateBy[sc]?.[c] ?? ''} placeholder={String(s.learned[sc]?.[c] || rates[c] || DEFAULT_RATES[c] || '')}
                      onChange={(e) => { setSaved(false); setRateBy((r) => ({ ...r, [sc]: { ...(r[sc] || {}), [c]: e.target.value } })); }} />
                  </Field>
                ))}
              </div>
            </div>
          ))}
        </Card>
      )}
      <div className="fin-set-save">
        <span className="fin-help" aria-live="polite">{saved ? 'Saved' : ''}</span>
        <Button variant="primary" disabled={busy} onClick={save}>Save rates</Button>
      </div>
    </>
  );
}

function Cards({ fin }) {
  const [busy, apply] = useApply(fin);
  const cards = fin.settings.cards;
  const numbers = [...new Set(fin.txns.map((t) => t.data.card).filter(Boolean))].sort();
  const banks = [...new Set([...fin.txns.map((t) => t.data.bank).filter(Boolean), 'MIB', 'BML'])].sort();
  const set = (no, bank) => apply({ cards: Object.fromEntries(Object.entries({ ...cards, [no]: bank }).filter(([, b]) => b)) });
  return (
    <>
      <p className="fin-help">So an SMS only joins that bank&apos;s statement. Saved as you change it.</p>
      <Card className="fin-card">
        {!numbers.length && <p className="fin-help">No cards seen in an SMS yet.</p>}
        {numbers.map((no) => (
          <Field key={no} label={`Card ··${no}`}>
            <Select value={cards[no] || ''} disabled={busy} onChange={(e) => set(no, e.target.value)}>
              <option value="">Don&apos;t know</option>
              {banks.map((b) => <option key={b} value={b}>{b}</option>)}
            </Select>
          </Field>
        ))}
      </Card>
    </>
  );
}

function Alerts({ fin }) {
  const s = fin.settings;
  const [over, setOver] = useState(String(s.reviewOver));
  const amount = Math.max(0, Number(over.replace(/,/g, '')) || 0);
  return (
    <>
      <Card className="fin-card">
        <Field label="Ask me to check amounts over (MVR)" hint="Money in or out this big is listed under To check after an import. 0 = never.">
          <Input inputMode="decimal" value={over} onChange={(e) => setOver(e.target.value)} placeholder="5000" />
        </Field>
        <div className="fin-set-save">
          <span className="fin-help" aria-live="polite">{amount === s.reviewOver ? 'Saved' : ''}</span>
          <Button variant="primary" disabled={amount === s.reviewOver} onClick={() => saveSettings(fin, { reviewOver: amount })}>Save</Button>
        </div>
      </Card>
      <Card className="fin-card">
        <OptionRow title="Notify me about limits" hint="Monthly limits are set on the Savings tab."
          control={<Toggle checked={s.limitNotify} onChange={(on) => saveSettings(fin, { limitNotify: on })} label="Notify me about limits" />} />
      </Card>
    </>
  );
}
