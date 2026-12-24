import { useMemo, useState } from 'react';
import { Search, ReceiptText, X, RotateCcw, Trash2, Pencil, Users, Eye, EyeOff } from 'lucide-react';
import { Card, EmptyState, Sheet, Button, Field, Input, Select, Toggle, OptionRow } from '../../core/ui/components';
import { Section, Cards, ItemCard } from '../../core/ui/kit';
import { Picker } from '../../core/ui/picker';
import { CAT, PICKABLE, pickableFor, GROUPS, groupOf, autoCategory, displayName, words, merchantKey, resolveCat } from './categories';
import {
  catOf, isOwn, mvrOf, countedOf, inPeriod, isYear, fmt, scopeOf, scopeLabel, rateFor, counts, isPassed, leftOutWhy,
} from './money';
import { setRule, refresh, restore, saveSettings, setPassOk, ensureCash } from './store';
import { CASH, OUTSIDE, isWithdrawal, keyOf, otherOf, nowParts } from './balance';
import { CatBadge, Amount } from './ui';
import { dayLabel, shortDay } from './money';
import { OWN_WHY } from './review';
import { PlaceSheet } from './Edit';
import SplitSheet from './SplitSheet';
import { paysForOf } from './split';

/**
 * The month's (or year's) transactions, newest first, a section per day with the day's spending.
 * Filters: words (merchant, person, note, account), category, account, place, one day. What the
 * Summary doesn't count can be hidden (kept on this device). Deleted ones are kept and listed at the
 * foot to restore.
 */
export default function Transactions({ fin, month, filters, setFilters, onAdd }) {
  const [open, setOpen] = useState(null);
  const [editPlace, setEditPlace] = useState(null);
  const [showDeleted, setShowDeleted] = useState(false);
  const [splitting, setSplitting] = useState(false);
  const [countedOnly, setCountedOnly] = useState(() => localStorage.getItem(COUNTED_KEY) === '1');
  const toggleCounted = () => {
    try { localStorage.setItem(COUNTED_KEY, countedOnly ? '' : '1'); } catch { /* ignore */ }
    setCountedOnly(!countedOnly);
  };
  // Asking for what isn't counted shows it whatever the switch says.
  const hiding = countedOnly && filters.cat !== 'skip' && filters.cat !== CAT.own.id;
  const { q = '', cat = '', account = '', day = '', place = '' } = filters;
  // The view is in the URL, and the last one picked is kept on this device as the default.
  const view = [filters.view, localStorage.getItem(VIEW_KEY)].find((v) => VIEWS.some((x) => x.id === v)) || 'date';
  const pickView = (id) => {
    try { localStorage.setItem(VIEW_KEY, id); } catch { /* ignore */ }
    setFilters({ view: id });
  };
  const deleted = useMemo(() => fin.deleted.filter((t) => inPeriod(t.data?.date, month)), [fin, month]);

  // The other half of each amount that came in and went straight out (they cancel out).
  const pairs = useMemo(() => {
    const byId = new Map(fin.txns.map((t) => [t.id, t]));
    return new Map(fin.txns.filter((t) => isPassed(t.data)).map((t) => [t.id, byId.get(t.data.passWith)]).filter(([, o]) => o));
  }, [fin]);
  const accounts = useMemo(() => [...new Set(fin.txns.map((t) => t.data.account).filter(Boolean))].sort(), [fin]);
  // The places in the period (or the day), by name; LTD / Limited and joined places are one.
  const places = useMemo(() => {
    const by = new Map();
    fin.txns.forEach((t) => {
      if (day ? t.data.date !== day : !inPeriod(t.data.date, month)) return;
      const k = merchantKey(t.title);
      if (k && !by.has(k)) by.set(k, t.title);
    });
    if (place && !by.has(place)) by.set(place, fin.txns.find((t) => merchantKey(t.title) === place)?.title || place);
    return [...by.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [fin, month, day, place]);
  const rows = useMemo(() => {
    const want = words(q).trim();
    return fin.txns.filter((t) => {
      const d = t.data;
      if (day ? d.date !== day : !inPeriod(d.date, month)) return false;
      // 'skip' = Not counted: between your accounts, cancelled out, or left out by you.
      if (cat === 'skip' ? counts(d) : cat.startsWith('g-') ? groupOf(catOf(d))?.id !== cat : cat && catOf(d) !== cat) return false;
      // Nothing of it counts: own transfers, left out, paid back in full. A part that counts stays.
      if (hiding && !counts(d)) return false;
      if (account && d.account !== account) return false;
      if (place && merchantKey(t.title) !== place) return false;
      if (want && !words(`${t.title} ${d.party} ${d.note} ${d.account} ${d.cur}`).includes(` ${want}`)) return false;
      return true;
    });
  }, [fin, month, q, cat, account, day, place, hiding]);

  // By date (a section per day, newest first), by amount (one list, largest first), or a
  // section per category / place, the biggest spend first.
  const groups = useMemo(() => {
    const val = (t) => mvrOf(t.data, fin.settings).value;
    const counted = (t) => counts(t.data);
    if (view === 'amount') {
      const items = [...rows].sort((a, b) => val(b) - val(a));
      return items.length ? [{ key: 'all', label: null, items, out: 0, in: 0 }] : [];
    }
    const keyOf = {
      date: (t) => t.data.date,
      category: (t) => catOf(t.data),
      place: (t) => merchantKey(t.title) || t.title,
    }[view];
    const by = new Map();
    rows.forEach((t) => {
      const k = keyOf(t);
      const g = by.get(k) || { key: k, items: [], out: 0, in: 0 };
      g.items.push(t);
      if (counted(t)) g[t.data.dir === 'in' ? 'in' : 'out'] += countedOf(t.data, fin.settings).value;
      by.set(k, g);
    });
    const list = [...by.values()];
    list.forEach((g) => {
      g.label = view === 'date' ? dayLabel(g.key) : view === 'category' ? (CAT[g.key]?.label || 'Other') : g.items[0].title;
      g.cat = view === 'category' ? g.key : null;
    });
    if (view !== 'date') list.sort((a, b) => (b.out - a.out) || (b.in - a.in) || a.label.localeCompare(b.label));
    return list;
  }, [rows, fin.settings, view]);

  const filterOn = cat || account || day || q || place;

  // Totals of what is listed (so they follow the filters). Only counted money, as on Summary —
  // except under Not counted, which is all uncounted money by definition.
  const totals = useMemo(() => {
    const s = { out: 0, in: 0 };
    rows.forEach((t) => {
      if (cat !== 'skip' && !counts(t.data)) return;
      s[t.data.dir === 'in' ? 'in' : 'out'] += (cat === 'skip' ? mvrOf : countedOf)(t.data, fin.settings).value;
    });
    return s;
  }, [rows, cat, fin.settings]);

  return (
    <>
      <div className="fin-filters">
        <label className="fin-search">
          <Search size={16} />
          <input autoComplete="off" enterKeyHint="search" value={q} onChange={(e) => setFilters({ q: e.target.value })} placeholder="Search merchant, person, note" aria-label="Search transactions" />
          {q && <button type="button" aria-label="Clear search" onClick={() => setFilters({ q: '' })}><X size={15} /></button>}
        </label>
        <Select value={cat} onChange={(e) => setFilters({ cat: e.target.value })} aria-label="Category">
          <option value="">All categories</option>
          {GROUPS.filter((g) => g.cats.length).map((g) => <option key={g.id} value={g.id}>{`${g.label} (group)`}</option>)}
          {[...PICKABLE, CAT.own].map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          <option value="skip">Not counted</option>
        </Select>
        {accounts.length > 1 && (
          <Select value={account} onChange={(e) => setFilters({ account: e.target.value })} aria-label="Account">
            <option value="">All accounts</option>
            {accounts.map((a) => <option key={a} value={a}>{a}</option>)}
          </Select>
        )}
        {places.length > 1 && (
          <Select value={place} onChange={(e) => setFilters({ place: e.target.value })} aria-label="Place">
            <option value="">All places</option>
            {places.map(([k, name]) => <option key={k} value={k}>{name}</option>)}
          </Select>
        )}
        {/* Picking a day outside the month or year shown moves to its month. */}
        <Input type="date" value={day} max={nowParts().date} placeholder="Any day" aria-label="Day"
          onChange={(e) => { const d = e.target.value; setFilters(d && !inPeriod(d, month) ? { day: d, m: d.slice(0, 7) } : { day: d }); }} />
      </div>
      <div className="segmented fin-view" role="radiogroup" aria-label="Show transactions">
        {VIEWS.map((v) => (
          <button key={v.id} type="button" role="radio" aria-checked={view === v.id}
            className={`segment ${view === v.id ? 'is-on' : ''}`}
            onClick={() => pickView(v.id)}>
            {v.label}
          </button>
        ))}
      </div>
      <div className="fin-split-row">
        {/* Kept in place when there is nothing to clear, so nothing moves. */}
        <Button variant="outline" size="sm" className={`btn btn-outline btn-sm fin-clear ${filterOn ? '' : 'is-off'}`}
          onClick={() => setFilters({ q: '', cat: '', account: '', place: '', day: '' })}><X size={14} /> Clear filters</Button>
        <span className="fin-split-gap" />
        <Button variant="outline" size="sm" aria-pressed={countedOnly} onClick={toggleCounted}
          title={countedOnly ? 'Show what the Summary doesn’t count' : 'Hide what the Summary doesn’t count'}>
          {countedOnly ? <EyeOff size={14} /> : <Eye size={14} />} Counted only
        </Button>
        <Button variant="outline" size="sm" onClick={() => setSplitting(true)}><Users size={14} /> Split or paid back</Button>
      </div>
 
      {/* Tall while searching, so fewer results don't pull the search box down the screen. */}
      <div className={q ? 'fin-results is-searching' : 'fin-results'}>
      {rows.length > 0 && (
        <div className="fin-totals" aria-label="Totals of the transactions listed">
          <div><span>{cat === 'skip' ? 'Out, not counted' : 'Spent'}</span><strong>MVR {fmt(totals.out)}</strong></div>
          <div className="is-in"><span>{cat === 'skip' ? 'In, not counted' : 'Received'}</span><strong>MVR {fmt(totals.in)}</strong></div>
          <div className="is-n"><span>Transactions</span><strong>{rows.length}</strong></div>
        </div>
      )}

      {groups.length === 0 ? (
        <Card>
          <EmptyState icon={ReceiptText} title={filterOn || hiding ? 'Nothing matches' : `No transactions this ${isYear(month) ? 'year' : 'month'}`}
            body={filterOn ? 'Try another word or category.' : hiding ? 'Turn off Counted only to see the rest.' : 'Import a statement or paste SMS, or add one.'}
            action={!filterOn && !hiding && <Button variant="primary" onClick={() => onAdd('')}>Add</Button>} />
        </Card>
      ) : groups.map((g) => {
        const cards = (
          <Cards>
            {g.items.map((t) => <TxnCard key={t.id} t={t} fin={fin} pair={pairs.get(t.id)} showDate={view !== 'date'} onOpen={() => setOpen(t.id)} />)}
          </Cards>
        );
        if (!g.label) return <div key={g.key} className="fin-flat">{cards}</div>;
        const total = g.out > 0 ? `MVR ${fmt(g.out)}` : g.in > 0 ? `+MVR ${fmt(g.in)}` : null;
        return (
          <Section key={g.key} label={g.label} count={view === 'date' ? undefined : g.items.length}
            right={(
              <>
                {total && <span className="fin-day-total">{total}</span>}
                {view === 'place' && (
                  <button type="button" className="icon-btn fin-place-edit" title="Name and category" aria-label={`Name and category of ${g.label}`}
                    onClick={() => setEditPlace(g.key)}>
                    <Pencil size={14} />
                  </button>
                )}
              </>
            )}>
            {cards}
          </Section>
        );
      })}

      {deleted.length > 0 && (
        <Section label="Deleted" count={deleted.length} folded={!showDeleted} onToggle={() => setShowDeleted((x) => !x)}>
          {deleted.length > 1 && (
            <p className="fin-help fin-restore-all">
              Kept until you restore them. <button type="button" className="fin-link" onClick={() => restore(fin, deleted.map((t) => t.id))}>Restore all {deleted.length}</button>
            </p>
          )}
          <Cards>
            {deleted.map((t) => (
              <ItemCard key={t.id} done
                lead={<CatBadge id={catOf(t.data)} />}
                title={t.title}
                meta={`${dayLabel(t.data.date)} · ${t.data.account || ''} · MVR ${fmt(mvrOf(t.data, fin.settings).value)}`}
                actions={(
                  <button type="button" className="icon-btn" title="Restore" aria-label={`Restore ${t.title}`} onClick={() => restore(fin, [t.id])}>
                    <RotateCcw size={16} />
                  </button>
                )}
              />
            ))}
          </Cards>
        </Section>
      )}

      </div>

      {open && <TxnSheet fin={fin} id={open} onClose={() => setOpen(null)} />}
      {splitting && <SplitSheet fin={fin} onClose={() => setSplitting(false)} />}
      {editPlace && <PlaceSheet fin={fin} placeKey={editPlace} onClose={() => setEditPlace(null)} />}
    </>
  );
}

const VIEW_KEY = 'daybook.finance.view';
const COUNTED_KEY = 'daybook.finance.countedOnly';
const VIEWS = [
  { id: 'date', label: 'Date' },
  { id: 'amount', label: 'Amount' },
  { id: 'category', label: 'Category' },
  { id: 'place', label: 'Place' },
];

function TxnCard({ t, fin, pair, onOpen, showDate }) {
  const d = t.data;
  const { value, est } = mvrOf(d, fin.settings);
  const why = leftOutWhy(d);
  const meta = [
    showDate ? shortDay(d.date) : null,
    CAT[catOf(d)]?.label,
    d.account,
    showDate ? null : d.time,
    d.fx ? `${d.cur} ${fmt(d.fx)}` : null,
  ].filter(Boolean).join(' · ');
  return (
    <ItemCard
      lead={<CatBadge id={catOf(d)} />}
      title={t.title}
      meta={(
        <>
          {meta}
          {(d.sources || []).length > 1 && <span className="fin-tag">SMS + statement</span>}
          {why && !isOwn(d) && <span className="fin-tag">{pair ? 'not counted' : why}</span>}
          {!why && d.myMvr != null && <span className="fin-tag">{d.dir === 'out' ? `your share ${fmt(d.myMvr)}` : `${fmt(d.myMvr)} counts`}</span>}
          {pair && (
            <span className="fin-pair">
              {pair.data.dir === 'in' ? 'came in from' : 'went on to'} {pair.title} · {shortDay(pair.data.date)}
            </span>
          )}
        </>
      )}
      onOpen={onOpen}
      actions={<Amount dir={d.dir} value={value} est={est} muted={!!why} />}
    />
  );
}

/**
 * One transaction: its category (and the merchant's rule), own transfer, left out (with its other
 * half — what was paid back, or went straight on), the MVR actually charged for a foreign one
 * (which becomes that card's rate), a note. Delete keeps it under Deleted.
 */
export function TxnSheet({ fin, id, onClose }) {
  const t = fin.txns.find((x) => x.id === id);
  const [cat, setCat] = useState(t ? resolveCat(t.data.cat || 'other') : 'other');
  // What a new category applies to: this one, every payment to here, or only its payments of
  // this amount (rent and the electricity bill both go to STELCO).
  const [applyTo, setApplyTo] = useState('all');
  const [own, setOwn] = useState(t ? isOwn(t.data) : false);
  // Where a move's other end is (balance.js): the one picked, or worked out for a card payment.
  const ctx = fin.settings.accounts;
  const otherNow = t ? t.data.other || otherOf(t.data, ctx) || '' : '';
  const [other, setOther] = useState(otherNow);
  // Who it was from or to, and which way the money went: both can be read wrong.
  const [name, setName] = useState(t && !t.data.unknown ? t.title : '');
  const [dir, setDir] = useState(t?.data.dir);
  // The names already in use, most used first: picking one keeps a place from being added twice.
  const names = useMemo(() => {
    const by = new Map();
    fin.txns.forEach((x) => {
      const key = !x.data.unknown && merchantKey(x.title);
      if (!key) return;
      const g = by.get(key) || { name: x.title, n: 0 };
      g.n++;
      by.set(key, g);
    });
    return [...by.values()].sort((a, b) => b.n - a.n).map((g) => g.name);
  }, [fin]);
  const [skip, setSkipOn] = useState(!!t?.data.skip);
  const [note, setNote] = useState(t?.data.note || '');
  const [mvr, setMvr] = useState(t?.data.mvr != null ? String(t.data.mvr) : '');
  const [keepRate, setKeepRate] = useState(true);
  // The amount it cancels out with (same amount the other way, close by), and whether both
  // stay left out — or were counted (passOk keeps the other's id).
  const partner = t && fin.txns.find((x) => x.id === (t.data.passWith || (typeof t.data.passOk === 'string' ? t.data.passOk : null)));
  const [cancel, setCancel] = useState(() => !!t && isPassed(t.data));
  const [busy, setBusy] = useState(false);
  const [splitting, setSplitting] = useState(false);
  if (!t) return null;
  const d = t.data;
  const { value, est } = mvrOf(d, fin.settings);
  const flipped = dir !== d.dir;
  const renamed = !!name.trim() && (d.unknown || name.trim() !== t.title);
  const catChanged = cat !== resolveCat(d.cat || 'other');
  const turn = (next) => {
    setDir(next);
    // The other way round has its own categories.
    setCat(next === d.dir ? resolveCat(d.cat || 'other') : autoCategory({ ...d, dir: next, title: t.title }, fin.rules));
  };
  const scope = scopeOf(d);
  const typed = Number(String(mvr).replace(/,/g, '')) || null;
  const mvrChanged = d.fx != null && typed != null && Math.abs(typed - (d.mvr ?? -1)) > 0.004;
  const cash = isWithdrawal(d);
  const toCash = own && other === CASH;
  const rateNow = d.fx ? (typed || value) / d.fx : null;

  const save = async () => {
    setBusy(true);
    try {
      // Saving is looking at it: To check stops asking.
      let data = { ...d, note: note.trim(), skip, own: own === !!d.ownAuto && !(own && other !== otherNow) ? null : own, checked: true };
      if (own && (other || d.other)) data.other = other || null;
      else if (!own && d.other) data.other = null;
      if (toCash) await ensureCash(fin, d.date);
      const title = !renamed ? t.title : names.includes(name) ? name : displayName(name.trim());
      if (renamed) data = { ...data, party: name.trim(), unknown: false, cat: d.catSet ? d.cat : autoCategory({ ...data, dir, party: name.trim(), title }, fin.rules) };
      // Turned round: whatever it paid back, or was paid back by, no longer holds.
      if (flipped) data = { ...data, dir, readDir: d.readDir || d.dir, split: null, paysFor: null, passOk: null };
      // Count both halves (each keeps the other's id), or leave both out again.
      const pairChanged = !flipped && partner && cancel !== isPassed(d);
      if (pairChanged) data.passOk = cancel ? false : partner.id;
      if (mvrChanged) {
        data = { ...data, mvr: Math.round(typed * 100) / 100, mvrSet: true };
        if (keepRate && scope) {
          const rateBy = { ...fin.settings.rateBy, [scope]: { ...(fin.settings.rateBy[scope] || {}), [d.cur]: Math.round((typed / d.fx) * 10000) / 10000 } };
          saveSettings(fin, { rateBy });
        }
      }
      if (catChanged && !flipped && applyTo !== 'one' && !(d.unknown && !renamed)) {
        // The merchant's rule decides from now on, for this one and every other.
        const rules = setRule(fin, title, cat, applyTo === 'amount' ? data.mvr : null);
        fin.repo.update(t.id, { title, data: { ...data, cat, catSet: false } });
        const txns = fin.txns.map((x) => (x.id === t.id ? { ...x, title, data: { ...data, cat, catSet: false } } : x));
        await refresh(fin, { rules, txns });
      } else {
        fin.repo.update(t.id, { title, data: catChanged || flipped ? { ...data, cat, catSet: true } : data });
      }
      if (pairChanged) await setPassOk(fin, partner, cancel ? false : t.id);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  const remove = () => {
    fin.repo.softDelete(t.id);
    onClose();
  };

  // Its own sheet in place of this one.
  if (splitting) return <SplitSheet fin={fin} {...(d.dir === 'out' ? { payments: [t.id] } : { payments: paysForOf(d), money: t.id })} onClose={onClose} />;

  return (
    <Sheet open onClose={onClose} title={t.title}
      footer={(
        <>
          <Button variant="danger" onClick={remove}><Trash2 size={15} /> Delete</Button>
          <span style={{ flex: 1 }} />
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save} disabled={busy}>Save</Button>
        </>
      )}>
      <div className="fin-txn-head">
        <Amount dir={dir} value={mvrChanged ? typed : value} est={est && !mvrChanged} />
        {d.fx != null && <span className="fin-txn-fx">{d.cur} {fmt(d.fx)}{rateNow ? ` · rate ${rateNow.toFixed(4)}` : ''}</span>}
        <span className="fin-txn-when">
          {dayLabel(d.date)}{d.time ? ` · ${d.time}` : ''} · {d.account || 'Unknown account'}
          {d.statementDate && d.statementDate !== d.date ? ` · on the statement ${shortDay(d.statementDate)}` : ''}
        </span>
      </div>

      {d.fx != null && (
        <>
          <Field label="MVR charged"
            hint={d.mvr != null && !d.mvrSet ? 'From the statement.' : `Not on a statement yet — ${d.mvrSet ? 'as you typed it' : `worked out at ${rateFor(d.cur, fin.settings, scope)}`}. Type what the bank took.`}>
            <Input inputMode="decimal" value={mvr} onChange={(e) => setMvr(e.target.value)} placeholder={fmt(value)} />
          </Field>
          {mvrChanged && scope && (
            <OptionRow title={`Use this rate for ${scopeLabel(scope)}`}
              hint={`${d.cur} 1 = MVR ${(typed / d.fx).toFixed(4)} for other ${d.cur} charges on it that the statement hasn't shown yet, and its subscriptions.`}
              control={<Toggle checked={keepRate} onChange={setKeepRate} label="Use this rate" />} />
          )}
        </>
      )}

      <div className="segmented fin-txn-dir" role="radiogroup" aria-label="Which way the money went">
        {[['out', 'Money out'], ['in', 'Money in']].map(([id, label]) => (
          <button key={id} type="button" role="radio" aria-checked={dir === id} className={`segment ${dir === id ? 'is-on' : ''}`} onClick={() => turn(id)}>{label}</button>
        ))}
      </div>
      <Field label={dir === 'in' ? 'From' : 'To'} hint={d.unknown ? 'Added from a balance check. When a statement shows it, the two join.' : undefined}>
        <Picker allowNew value={name} onChange={(e) => setName(e.target.value)} placeholder="Not known yet" aria-label={dir === 'in' ? 'From' : 'To'}
          options={[...(name && !names.includes(name) ? [name] : []), ...names].map((n) => ({ value: n, label: n }))} />
      </Field>

      <Field label="Category">
        <Select value={cat} onChange={(e) => {
          const next = e.target.value;
          setCat(next);
          // Rent usually shares its payee with a bill: only that amount by default.
          if (next === 'rent' && d.mvr != null) setApplyTo('amount');
          else if (applyTo === 'amount' && cat === 'rent') setApplyTo('all');
        }}>
          {pickableFor(dir).map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          {!pickableFor(dir).some((c) => c.id === cat) && <option value={cat}>{CAT[cat]?.label}</option>}
        </Select>
      </Field>
      {catChanged && !flipped && !(d.unknown && !name.trim()) && (
        <Field label="Apply to" hint={applyTo === 'amount'
          ? `Past and future payments to ${t.title} of MVR ${fmt(d.mvr)} go in ${CAT[cat]?.label}; other amounts stay as they are.`
          : applyTo === 'all' ? `Past and future transactions from ${t.title} go in ${CAT[cat]?.label} too.` : 'Only this transaction changes.'}>
          <Select value={applyTo} onChange={(e) => setApplyTo(e.target.value)}>
            <option value="one">Just this one</option>
            <option value="all">{`Every ${t.title}`}</option>
            {d.mvr != null && <option value="amount">{`Every ${t.title} of MVR ${fmt(d.mvr)}`}</option>}
          </Select>
        </Field>
      )}
      {cash && (
        <OptionRow title="Put in Cash"
          hint="Cash you take out counts as spent. Turn this on to keep it in your Cash account instead, and add what you buy with it as you go."
          control={<Toggle checked={toCash} onChange={(on) => { setOwn(on); setOther(on ? CASH : ''); }} label="Put in Cash" />} />
      )}
      {!isOwn(d) && (
        <div className="fin-actions">
          <Button variant="outline" onClick={() => setSplitting(true)}>
            <Users size={14} /> {d.dir === 'out' ? (d.split ? `Split · your share ${fmt(d.myMvr)}` : 'Others pay me back') : d.paysFor ? 'Change what it pays back' : 'This pays me back'}
          </Button>
        </div>
      )}
      <OptionRow title="Between my accounts"
        hint={`Money moved to or from yourself: not spending, not money in.${d.ownAuto && d.ownWhy && d.own == null ? ` Marked automatically: ${OWN_WHY[d.ownWhy]?.toLowerCase() || 'your name'}.` : ''}`}
        control={<Toggle checked={own} onChange={setOwn} label="Between my accounts" />} />
      {own && ctx.list.length > 0 && (
        <Field label={d.dir === 'in' ? 'Came from' : 'Went to'}>
          <Select value={other} onChange={(e) => setOther(e.target.value)}>
            <option value="">Matched on its own</option>
            {ctx.list.filter((a) => a.key !== keyOf(d, ctx)).map((a) => <option key={a.key} value={a.key}>{a.name}</option>)}
            {cash && !ctx.byKey.has(CASH) && <option value={CASH}>Cash</option>}
            <option value={OUTSIDE}>An account that isn&apos;t here</option>
          </Select>
        </Field>
      )}
      {partner && !own && (
        <OptionRow title="Cancels out"
          hint={`The same amount ${d.dir === 'in' ? 'went out to' : 'came in from'} ${partner.title} (${dayLabel(partner.data.date)}${partner.data.account ? ` · ${partner.data.account}` : ''}), so neither is spending or money in. Turn off to count both.`}
          control={<Toggle checked={cancel} onChange={setCancel} label="Cancels out" />} />
      )}
      <OptionRow title="Leave out of the summary" hint="Money for someone else, or that you don't want counted: still listed, not counted."
        control={<Toggle checked={skip} onChange={setSkipOn} label="Leave out of the summary" />} />
      <Field label="Note">
        <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Anything to remember — who it was for" />
      </Field>

      {(d.raw || d.sms) && (
        <details className="fin-source">
          <summary>As the bank wrote it</summary>
          {d.raw && <p><strong>Statement</strong> {d.raw}</p>}
          {d.sms && <p><strong>SMS</strong> {d.sms}</p>}
        </details>
      )}
    </Sheet>
  );
}
