import { useMemo, useState } from 'react';
import { Search, ReceiptText, X, RotateCcw, Trash2 } from 'lucide-react';
import { Card, EmptyState, Sheet, Button, Field, Input, Select, Toggle, OptionRow } from '../../core/ui/components';
import { Section, Cards, ItemCard, AddBar } from '../../core/ui/kit';
import { CAT, PICKABLE, autoCategory, displayName, words } from './categories';
import {
  catOf, isOwn, mvrOf, inPeriod, isYear, fmt, otherHalves, scopeOf, scopeLabel, rateFor,
} from './money';
import { TXN, setRule, refresh, restore, setSkip, saveSettings } from './store';
import { CatBadge, Amount } from './ui';
import { dayLabel, shortDay } from './money';

/**
 * The month's (or year's) transactions, newest first, a section per day with the day's spending.
 * Filters: words (merchant, person, note, account), category, account, one day. Deleted ones are
 * kept and listed at the foot to restore.
 */
export default function Transactions({ fin, month, filters, setFilters }) {
  const [open, setOpen] = useState(null);
  const [draft, setDraft] = useState('');
  const [showDeleted, setShowDeleted] = useState(false);
  const { q = '', cat = '', account = '', day = '' } = filters;
  const deleted = useMemo(() => fin.deleted.filter((t) => inPeriod(t.data?.date, month)), [fin, month]);

  const accounts = useMemo(() => [...new Set(fin.txns.map((t) => t.data.account).filter(Boolean))].sort(), [fin]);
  const rows = useMemo(() => {
    const want = words(q).trim();
    return fin.txns.filter((t) => {
      const d = t.data;
      if (day ? d.date !== day : !inPeriod(d.date, month)) return false;
      if (cat && catOf(d) !== cat) return false;
      if (account && d.account !== account) return false;
      if (want && !words(`${t.title} ${d.party} ${d.note} ${d.account} ${d.cur}`).includes(` ${want}`)) return false;
      return true;
    });
  }, [fin, month, q, cat, account, day]);

  const groups = useMemo(() => {
    const by = new Map();
    rows.forEach((t) => {
      const g = by.get(t.data.date) || { date: t.data.date, items: [], out: 0 };
      g.items.push(t);
      if (t.data.dir === 'out' && !isOwn(t.data) && !t.data.skip) g.out += mvrOf(t.data, fin.settings).value;
      by.set(t.data.date, g);
    });
    return [...by.values()];
  }, [rows, fin.settings]);

  /** "Coffee 45" → a cash spend of MVR 45 today. */
  const quickAdd = () => {
    const s = draft.trim();
    let name; let amount; let m;
    if ((m = s.match(/^(.+?)\s+(\d+(?:[.,]\d{1,2})?)$/))) [, name, amount] = m;
    else if ((m = s.match(/^(\d+(?:[.,]\d{1,2})?)\s+(.+)$/))) [, amount, name] = m;
    else return;
    const value = Number(amount.replace(',', '.'));
    if (!name || !value) return;
    const d = new Date();
    const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const data = {
      date, time: `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`,
      dir: 'out', mvr: value, cur: 'MVR', fx: null, kind: 'cash', party: name, note: '', type: 'Cash',
      bank: null, account: 'Cash', card: null, balance: null, seq: 0, ref: '',
      keys: [`cash:${Date.now()}`], sources: ['manual'], cat: null, catSet: false, own: null, ownAuto: false, skip: false,
    };
    const title = displayName(name);
    data.cat = autoCategory({ ...data, title }, fin.rules);
    fin.repo.create(TXN, { title, data });
    setDraft('');
  };

  const filterOn = cat || account || day || q;

  return (
    <>
      <div className="fin-filters">
        <label className="fin-search">
          <Search size={16} />
          <input value={q} onChange={(e) => setFilters({ q: e.target.value })} placeholder="Search merchant, person, note" aria-label="Search transactions" />
          {q && <button type="button" aria-label="Clear search" onClick={() => setFilters({ q: '' })}><X size={15} /></button>}
        </label>
        <Select value={cat} onChange={(e) => setFilters({ cat: e.target.value })} aria-label="Category">
          <option value="">All categories</option>
          {[...PICKABLE, CAT.own].map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
        </Select>
        {accounts.length > 1 && (
          <Select value={account} onChange={(e) => setFilters({ account: e.target.value })} aria-label="Account">
            <option value="">All accounts</option>
            {accounts.map((a) => <option key={a} value={a}>{a}</option>)}
          </Select>
        )}
      </div>
      {day && (
        <button type="button" className="kit-showing" onClick={() => setFilters({ day: '' })}>
          Showing {dayLabel(day)} · <strong>Show the month</strong>
        </button>
      )}

      {groups.length === 0 ? (
        <Card>
          <EmptyState icon={ReceiptText} title={filterOn ? 'Nothing matches' : `No transactions this ${isYear(month) ? 'year' : 'month'}`}
            body={filterOn ? 'Try another word or category.' : 'Import a statement or paste SMS, or add a cash spend below.'} />
        </Card>
      ) : groups.map((g) => (
        <Section key={g.date} label={dayLabel(g.date)} right={g.out > 0 ? <span className="fin-day-total">MVR {fmt(g.out)}</span> : null}>
          <Cards>
            {g.items.map((t) => <TxnCard key={t.id} t={t} fin={fin} onOpen={() => setOpen(t.id)} />)}
          </Cards>
        </Section>
      ))}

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

      <AddBar value={draft} onChange={setDraft} onSubmit={quickAdd}
        placeholder="Add a cash spend — e.g. Coffee 45" accent="var(--accent-finance)" />

      {open && <TxnSheet fin={fin} id={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function TxnCard({ t, fin, onOpen }) {
  const d = t.data;
  const { value, est } = mvrOf(d, fin.settings);
  const own = isOwn(d);
  const meta = [
    CAT[catOf(d)]?.label,
    d.account,
    d.time,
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
          {d.skip && <span className="fin-tag">left out</span>}
        </>
      )}
      onOpen={onOpen}
      actions={<Amount dir={d.dir} value={value} est={est} muted={own || d.skip} />}
    />
  );
}

/**
 * One transaction: its category (and the merchant's rule), own transfer, left out (with its other
 * half — what was paid back, or went straight on), the MVR actually charged for a foreign one
 * (which becomes that card's rate), a note. Delete keeps it under Deleted.
 */
function TxnSheet({ fin, id, onClose }) {
  const t = fin.txns.find((x) => x.id === id);
  const [cat, setCat] = useState(t?.data.cat || 'other');
  const [all, setAll] = useState(true);
  const [own, setOwn] = useState(t ? isOwn(t.data) : false);
  const [skip, setSkipOn] = useState(!!t?.data.skip);
  const [note, setNote] = useState(t?.data.note || '');
  const [mvr, setMvr] = useState(t?.data.mvr != null ? String(t.data.mvr) : '');
  const [keepRate, setKeepRate] = useState(true);
  const halves = useMemo(() => (t ? otherHalves(t, fin.txns) : []), [t, fin.txns]);
  const [also, setAlso] = useState(() => new Set(t?.data.pairWith && halves.some((h) => h.id === t.data.pairWith) ? [t.data.pairWith] : []));
  const [busy, setBusy] = useState(false);
  if (!t) return null;
  const d = t.data;
  const { value, est } = mvrOf(d, fin.settings);
  const catChanged = cat !== d.cat;
  const scope = scopeOf(d);
  const typed = Number(String(mvr).replace(/,/g, '')) || null;
  const mvrChanged = d.fx != null && typed != null && Math.abs(typed - (d.mvr ?? -1)) > 0.004;
  const rateNow = d.fx ? (typed || value) / d.fx : null;

  const save = async () => {
    setBusy(true);
    try {
      let data = { ...d, note: note.trim(), skip, own: own === !!d.ownAuto ? null : own, pairWith: skip && also.size ? [...also][0] : null };
      if (mvrChanged) {
        data = { ...data, mvr: Math.round(typed * 100) / 100, mvrSet: true };
        if (keepRate && scope) {
          const rateBy = { ...fin.settings.rateBy, [scope]: { ...(fin.settings.rateBy[scope] || {}), [d.cur]: Math.round((typed / d.fx) * 10000) / 10000 } };
          saveSettings(fin, { rateBy });
        }
      }
      if (catChanged && all) {
        // The merchant's rule decides from now on, for this one and every other.
        const rules = setRule(fin, t.title, cat);
        fin.repo.update(t.id, { data: { ...data, cat, catSet: false } });
        const txns = fin.txns.map((x) => (x.id === t.id ? { ...x, data: { ...data, cat, catSet: false } } : x));
        await refresh(fin, { rules, txns });
      } else {
        fin.repo.update(t.id, { data: catChanged ? { ...data, cat, catSet: true } : data });
      }
      // Both halves go out (or back in) together.
      const others = halves.filter((h) => also.has(h.id) || h.data.pairWith === t.id).map((h) => h.id);
      if (others.length) await setSkip(fin, others, skip, { pairWith: skip ? t.id : null });
      onClose();
    } finally {
      setBusy(false);
    }
  };

  const remove = () => {
    fin.repo.softDelete(t.id);
    onClose();
  };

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
        <Amount dir={d.dir} value={mvrChanged ? typed : value} est={est && !mvrChanged} />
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

      <Field label="Category">
        <Select value={cat} onChange={(e) => setCat(e.target.value)}>
          {PICKABLE.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
        </Select>
      </Field>
      {catChanged && (
        <OptionRow title={`Every ${t.title}`} hint="Put past and future transactions from here in this category too."
          control={<Toggle checked={all} onChange={setAll} label={`Every ${t.title}`} />} />
      )}
      <OptionRow title="Between my accounts" hint="Money moved to or from yourself: left out of spending and income."
        control={<Toggle checked={own} onChange={setOwn} label="Between my accounts" />} />
      <OptionRow title="Leave out of the summary" hint="Money for someone else, or that only passed through: still listed, not counted."
        control={<Toggle checked={skip} onChange={setSkipOn} label="Leave out of the summary" />} />
      {skip && halves.length > 0 && (
        <div className="fin-halves">
          <span className="fin-help">The other half too? The same amount {d.dir === 'out' ? 'came back' : 'went out'}:</span>
          {halves.slice(0, 4).map((h) => (
            <label key={h.id} className="fin-half">
              <input type="checkbox" checked={also.has(h.id)}
                onChange={(e) => setAlso((x) => { const n = new Set(x); if (e.target.checked) n.add(h.id); else n.delete(h.id); return n; })} />
              <span className="fin-half-name">{h.title}<small>{dayLabel(h.data.date)} · {h.data.account}</small></span>
              <Amount dir={h.data.dir} value={h.data.mvr} />
            </label>
          ))}
        </div>
      )}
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
