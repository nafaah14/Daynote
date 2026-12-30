import { useMemo, useState } from 'react';
import { Search, ReceiptText, X, RotateCcw, Pencil, Users, Eye, EyeOff, Link2, SlidersHorizontal } from 'lucide-react';
import { Card, EmptyState, Button, Input, Select } from '../../core/ui/components';
import { Section, Cards, ItemCard } from '../../core/ui/kit';
import { CAT, MOVES, CARD_PAY, PICKABLE, GROUPS, groupOf, words, merchantKey } from './categories';
import {
  catOf, isOwn, mvrOf, countedOf, inPeriod, isYear, fmt, counts, leftOutWhy,
} from './money';
import { restore } from './store';
import { nowParts, keyOf, arrivals, isCardKey } from './balance';
import { namer } from './SettleActs';
import { CatBadge, Amount } from './ui';
import { dayLabel, shortDay, monthLabel } from './money';
import { PlaceSheet } from './Edit';
import SplitSheet from './SplitSheet';
import { byRef } from './ties';
import { unsettled } from './settle';
import { TxnSheet, listText } from './Txn';
import { cardStatus } from './cards';
import CardOwed from './CardOwed';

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
  const hiding = countedOnly && !['skip', 'owed', ...MOVES].includes(filters.cat);
  const { q = '', cat = '', account = '', day = '', place = '', flow = '', bill: billOn = '' } = filters;
  // The view is in the URL, and the last one picked is kept on this device as the default.
  const view = [filters.view, localStorage.getItem(VIEW_KEY)].find((v) => VIEWS.some((x) => x.id === v)) || 'date';
  const pickView = (id) => {
    try { localStorage.setItem(VIEW_KEY, id); } catch { /* ignore */ }
    setFilters({ view: id });
  };
  // On a phone the filters are folded under the search; a computer has room for them.
  const [showFilters, setShowFilters] = useState(false);
  const deleted = useMemo(() => fin.deleted.filter((t) => inPeriod(t.data?.date, month)), [fin, month]);

  // Ones waiting for you to settle something (settle.js), marked in the list.
  const waiting = useMemo(() => new Set(unsettled(fin).flatMap((m) => [m.id, m.tin?.id])), [fin]);
  const ctx = fin.settings.accounts;
  const accountName = namer(fin);
  const accounts = useMemo(() => {
    const keys = new Set(ctx.list.filter((a) => !a.closed).map((a) => a.key));
    fin.txns.forEach((t) => { const k = keyOf(t.data, ctx) || t.data.account; if (k) keys.add(k); });
    return [...keys].map((k) => [k, ctx.byKey.get(k)?.name || k]).sort((a, b) => a[1].localeCompare(b[1]));
  }, [fin, ctx]);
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
  // A credit card: what's still to pay on it, whatever month is picked, and its statements.
  const owing = useMemo(() => (account ? cardStatus(fin, account) : null), [fin, account]);
  const bill = owing ? billOn : '';
  const rows = useMemo(() => {
    // A transaction's own number finds it, whatever month or filter is on.
    const one = byRef(fin, q);
    if (one) return [one];
    const want = words(q).trim();
    // One account's list has what reached it from your others too, before its own statement shows it.
    const extra = account ? arrivals(ctx, fin.txns, fin.settings, account) : [];
    const all = extra.length ? [...extra, ...fin.txns].sort((a, b) => `${b.data.date}${b.data.time || ''}`.localeCompare(`${a.data.date}${a.data.time || ''}`)) : fin.txns;
    return all.filter((t) => {
      const d = t.data;
      if (day ? d.date !== day : bill ? owing.closeFor(t) !== bill : !inPeriod(d.date, month)) return false;
      // 'skip' = Not counted: between your accounts, cancelled out, or left out by you.
      if (cat === 'owed' ? !d.owed : cat === 'skip' ? counts(d) : cat.startsWith('g-') ? groupOf(catOf(d))?.id !== cat : cat && catOf(d) !== cat) return false;
      // Nothing of it counts: own transfers, left out, paid back in full. A part that counts stays.
      if (hiding && !counts(d)) return false;
      // Expense or Income: money moved between your accounts is neither, unless you asked for it.
      if (flow && (d.dir !== flow || (isOwn(d) && cat !== 'skip' && !MOVES.has(cat)))) return false;
      if (account && d.account !== account && keyOf(d, ctx) !== account) return false;
      if (place && merchantKey(t.title) !== place) return false;
      if (want && !words(`${t.title} ${d.party} ${d.note} ${d.account} ${d.cur}`).includes(` ${want}`)) return false;
      return true;
    });
  }, [fin, ctx, month, q, cat, account, day, place, flow, hiding, bill, owing]);

  // The ones still to pay come first, on their own; the rest follow. Not while looking for something.
  const pending = useMemo(() => (owing && !bill && !q && !cat && !day && !place && !flow ? owing.pending : []), [owing, bill, q, cat, day, place, flow]);
  const listed = useMemo(() => {
    const ids = new Set(pending.map((p) => p.t.id));
    return ids.size ? rows.filter((t) => t.virtual || !ids.has(t.id)) : rows;
  }, [rows, pending]);
  const leftOf = useMemo(() => new Map((owing?.pending || []).map((p) => [p.t.id, p])), [owing]);

  // By date (a section per day, newest first), by amount (one list, largest first), or a
  // section per category / place, the biggest spend first.
  const groups = useMemo(() => {
    const val = (t) => mvrOf(t.data, fin.settings).value;
    const counted = (t) => counts(t.data);
    if (view === 'amount') {
      const items = [...listed].sort((a, b) => val(b) - val(a));
      return items.length ? [{ key: 'all', label: null, items, out: 0, in: 0 }] : [];
    }
    const groupKey = {
      date: (t) => t.data.date,
      category: (t) => catOf(t.data),
      place: (t) => merchantKey(t.title) || t.title,
    }[view];
    const by = new Map();
    listed.forEach((t) => {
      const k = groupKey(t);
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
  }, [listed, fin.settings, view]);

  // What's on while the filters are folded, each with a way off.
  const active = [
    flow && { id: 'flow', label: FLOWS.find((f) => f.id === flow).label },
    cat && { id: 'cat', label: cat === 'owed' ? 'To get back or return' : cat === 'skip' ? 'Not counted' : GROUPS.find((g) => g.id === cat)?.label || CAT[cat]?.label || 'Category' },
    account && { id: 'account', label: accountName(account) },
    place && { id: 'place', label: places.find(([k]) => k === place)?.[1] || place },
    day && { id: 'day', label: dayLabel(day) },
  ].filter(Boolean);
  const filterOn = cat || account || day || q || place || flow;

  // Totals of what is listed (so they follow the filters). Only counted money, as on Summary —
  // except under Not counted and the moves, which are all uncounted money by definition. A credit
  // card's own list says what was paid to it beside what it spent.
  const card = !!account && isCardKey(ctx, account);
  const moved = cat === 'owed' || MOVES.has(cat);
  const totals = useMemo(() => {
    const all = cat === 'skip' || moved;
    const s = { out: 0, in: 0 };
    rows.forEach((t) => {
      if (card && t.data.toCard && t.data.dir === 'in') { s.in += mvrOf(t.data, fin.settings).value; return; }
      if (!all && !counts(t.data)) return;
      s[t.data.dir === 'in' ? 'in' : 'out'] += (all ? mvrOf : countedOf)(t.data, fin.settings).value;
    });
    return s;
  }, [rows, cat, moved, card, fin.settings]);

  return (
    <>
      <div className={`fin-finder ${showFilters ? 'is-open' : ''}`}>
      <div className="fin-filters">
        <div className="fin-find">
        <label className="fin-search">
          <Search size={16} />
          <input autoComplete="off" enterKeyHint="search" value={q} onChange={(e) => setFilters({ q: e.target.value })} placeholder="Name, note, #number" aria-label="Search transactions" />
          {q && <button type="button" aria-label="Clear search" onClick={() => setFilters({ q: '' })}><X size={15} /></button>}
        </label>
        <button type="button" className={`fin-filter-btn ${active.length ? 'is-on' : ''}`} aria-expanded={showFilters} onClick={() => setShowFilters((x) => !x)}>
          <SlidersHorizontal size={15} /> {showFilters ? 'Hide' : 'Filters'}{active.length > 0 && <span className="fin-filter-n">{active.length}</span>}
        </button>
        </div>
        <Select value={cat} onChange={(e) => setFilters({ cat: e.target.value })} aria-label="Category">
          <option value="">All categories</option>
          {GROUPS.filter((g) => g.cats.length).map((g) => <option key={g.id} value={g.id}>{`${g.label} (group)`}</option>)}
          {[...PICKABLE, CAT[CARD_PAY], CAT.own].map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          <option value="owed">To get back or return</option>
          <option value="skip">Not counted</option>
        </Select>
        {accounts.length > 1 && (
          <Select value={account} onChange={(e) => setFilters({ account: e.target.value, bill: '' })} aria-label="Account">
            <option value="">All accounts</option>
            {accounts.map(([k, name]) => <option key={k} value={k}>{name}</option>)}
          </Select>
        )}
        {places.length > 1 && (
          <Select value={place} onChange={(e) => setFilters({ place: e.target.value })} aria-label="Place">
            <option value="">All places</option>
            {places.map(([k, name]) => <option key={k} value={k}>{name}</option>)}
          </Select>
        )}
        {/* Picking a day outside the month or year shown moves to its month. */}
        <Input type="date" value={day} start={month} max={nowParts().date} placeholder="Any day" aria-label="Day"
          onChange={(e) => { const d = e.target.value; setFilters(d && !inPeriod(d, month) ? { day: d, m: d.slice(0, 7) } : { day: d }); }} />
      </div>
      <div className="fin-view-row">
      <div className="segmented fin-view" role="radiogroup" aria-label="Expense or income">
        {FLOWS.map((f) => (
          <button key={f.label} type="button" role="radio" aria-checked={flow === f.id}
            className={`segment ${flow === f.id ? 'is-on' : ''}`}
            onClick={() => setFilters({ flow: f.id })}>
            {f.label}
          </button>
        ))}
      </div>
      <div className="segmented fin-view" role="radiogroup" aria-label="Arrange by">
        {VIEWS.map((v) => (
          <button key={v.id} type="button" role="radio" aria-checked={view === v.id}
            className={`segment ${view === v.id ? 'is-on' : ''}`}
            onClick={() => pickView(v.id)}>
            {v.label}
          </button>
        ))}
      </div>
      </div>
      <div className="fin-split-row">
        {/* Kept in place when there is nothing to clear, so nothing moves. */}
        <Button variant="outline" size="sm" className={`btn btn-outline btn-sm fin-clear ${filterOn ? '' : 'is-off'}`}
          onClick={() => setFilters({ q: '', cat: '', account: '', place: '', day: '', flow: '', bill: '' })}><X size={14} /> Clear filters</Button>
        <span className="fin-split-gap" />
        <Button variant="outline" size="sm" aria-pressed={countedOnly} onClick={toggleCounted}
          title={countedOnly ? 'Show what the Summary doesn’t count' : 'Hide what the Summary doesn’t count'}>
          {countedOnly ? <EyeOff size={14} /> : <Eye size={14} />} Counted only
        </Button>
        <Button variant="outline" size="sm" onClick={() => setSplitting(true)}><Users size={14} /> Split or paid back</Button>
      </div>
      {active.length > 0 && (
        <div className="fin-active">
          {active.map((a) => (
            <span key={a.id} className="fin-chip">{a.label}
              <button type="button" aria-label={`Take off the filter ${a.label}`} onClick={() => setFilters({ [a.id]: '', ...(a.id === 'account' ? { bill: '' } : {}) })}><X size={13} /></button>
            </span>
          ))}
        </div>
      )}
      </div>
 
      {/* Tall while searching, so fewer results don't pull the search box down the screen. */}
      <div className={q ? 'fin-results is-searching' : 'fin-results'}>
      {owing && <CardOwed s={owing} bill={bill} onBill={(b) => setFilters({ bill: b, day: '' })} />}
      {pending.length > 0 && (
        <Section label="Still to pay" count={pending.length}>
          <Cards>
            {pending.map((p) => <TxnCard key={p.t.id} t={p.t} fin={fin} left={p} cur={owing.acc.currency} waiting={waiting.has(p.t.id)} showDate onOpen={() => setOpen(p.t.id)} />)}
          </Cards>
        </Section>
      )}
      {pending.length > 0 && <h2 className="fin-card-rest">{isYear(month) ? month : monthLabel(month)}</h2>}
      {rows.length > 0 && (
        <div className="fin-totals" aria-label="Totals of the transactions listed">
          <div><span>{cat === 'skip' ? 'Out, not counted' : moved ? 'Went out' : 'Spent'}</span><strong>MVR {fmt(totals.out)}</strong></div>
          <div className="is-in"><span>{cat === 'skip' ? 'In, not counted' : moved ? 'Came in' : card ? 'Paid in' : 'Received'}</span><strong>MVR {fmt(totals.in)}</strong></div>
          <div className="is-n"><span>{hiding ? 'Counted only' : 'Transactions'}</span><strong>{rows.length}</strong></div>
        </div>
      )}

      {groups.length === 0 && pending.length > 0 ? <p className="fin-help">{rows.length ? 'All of it is above, still to pay.' : `Nothing on ${accountName(account)} then.`}</p> : groups.length === 0 ? (
        <Card>
          <EmptyState icon={ReceiptText} title={filterOn || hiding ? 'Nothing matches' : `No transactions this ${isYear(month) ? 'year' : 'month'}`}
            body={filterOn ? 'Try another word or category.' : hiding ? 'Turn off Counted only to see the rest.' : 'Import a statement or paste SMS, or add one.'}
            action={!filterOn && !hiding && <Button variant="primary" onClick={() => onAdd('')}>Add</Button>} />
        </Card>
      ) : groups.map((g) => {
        const cards = (
          <Cards>
            {g.items.map((t) => <TxnCard key={t.virtual ? `${t.id}v` : t.id} t={t} fin={fin} waiting={waiting.has(t.id)} showDate={view !== 'date'} left={leftOf.get(t.id)} cur={owing?.acc.currency}
              missing={t.virtual && !!owing?.known && t.data.date < owing.known} onOpen={() => setOpen(t.id)} />)}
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
const FLOWS = [{ id: '', label: 'All' }, { id: 'out', label: 'Expense' }, { id: 'in', label: 'Income' }];
const VIEWS = [
  { id: 'date', label: 'Date' },
  { id: 'amount', label: 'Amount' },
  { id: 'category', label: 'Category' },
  { id: 'place', label: 'Place' },
];

function TxnCard({ t, fin, waiting, onOpen, showDate, left, cur, missing }) {
  const d = t.data;
  const { value, est } = mvrOf(d, fin.settings);
  const why = leftOutWhy(d);
  const text = listText(fin, t);
  const meta = [
    showDate ? shortDay(d.date) : null,
    CAT[catOf(d)]?.label,
    d.account && namer(fin)(d.account),
    showDate ? null : d.time,
    d.fx ? `${d.cur} ${fmt(d.fx)}` : null,
  ].filter(Boolean).join(' · ');
  return (
    <ItemCard
      lead={<CatBadge id={catOf(d)} />}
      title={text.title}
      meta={(
        <>
          <span>{meta} · <span className="fin-no">#{fin.refs.get(t.id)}</span></span>
          {t.virtual && <span className="fin-tag">{missing ? 'its statement isn’t imported' : 'not on its statement yet'}</span>}
          {left && !t.virtual && <span className="fin-tag is-owed">{left.left < left.amount ? `${cur} ${fmt(left.left)} of ${fmt(left.amount)} left` : `${cur} ${fmt(left.left)} to pay`}</span>}
          {waiting && <span className="fin-tag is-warn">needs you</span>}
          {d.readDir && <span className="fin-tag">direction changed</span>}
          {(d.sources || []).length > 1 && <span className="fin-tag">SMS + statement</span>}
          {why && !isOwn(d) && <span className="fin-tag">{text.cancels ? 'not counted' : why}</span>}
          {!why && d.myMvr != null && <span className="fin-tag">{d.dir === 'out' ? `your share ${fmt(d.myMvr)}` : `${fmt(d.myMvr)} counts`}</span>}
          {text.tie && <span className="fin-pair"><Link2 size={12} /> {text.tie}</span>}
        </>
      )}
      onOpen={onOpen}
      actions={<Amount dir={d.dir} value={value} est={est} muted={!!why} />}
    />
  );
}
