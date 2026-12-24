import { useMemo, useState } from 'react';
import { Search, ArrowLeft } from 'lucide-react';
import { Sheet, Button, Checkbox } from '../../core/ui/components';
import { mvrOf, fmt, shortDay, isPassed } from './money';
import { applySplits, linkSplit, paybacksFor, paysForOf, splittable } from './split';
import { nowParts } from './balance';
import { saveSplit } from './store';

const KINDS = [{ id: 'share', label: 'Split a bill' }, { id: 'theirs', label: 'Paid for someone' }];

/**
 * Money others gave you back. Tick the payments (unless it was opened from one), say which kind,
 * and tick the transfers that paid them back. Opened from money that came in (`money`), that one
 * is ticked already and you pick what it was for.
 */
export default function SplitSheet({ fin, payments: startIds = [], money = null, onClose }) {
  const [ids, setIds] = useState(() => new Set(startIds));
  const [step, setStep] = useState(startIds.length && !money ? 'back' : 'pick');
  const [q, setQ] = useState('');
  const moneyTxn = fin.txns.find((t) => t.id === money) || null;
  const chosen = fin.txns.filter((t) => ids.has(t.id));
  const [kind, setKind] = useState(() => chosen.find((t) => t.data.split)?.data.split || 'share');
  const linked = (set) => [...fin.txns.filter((t) => paysForOf(t.data).some((id) => set.has(id))).map((t) => t.id), ...(money ? [money] : [])];
  const [ticked, setTicked] = useState(() => new Set(linked(ids)));
  const [busy, setBusy] = useState(false);
  const value = (t) => mvrOf(t.data, fin.settings).value;
  // Money already covering some payments, with part of it not used yet.
  const left = (t) => (t.data.dir === 'in' && paysForOf(t.data).length && t.data.myMvr > 0 ? t.data.myMvr : 0);
  const newest = (a, b) => `${b.data.date}${b.data.time || ''}`.localeCompare(`${a.data.date}${a.data.time || ''}`);
  const total = (list, of) => list.reduce((n, t) => n + of(t), 0);

  const flip = (set) => (tid) => set((s) => { const n = new Set(s); if (!n.delete(tid)) n.add(tid); return n; });
  const pick = flip(setIds);
  const toggle = flip(setTicked);

  const next = () => {
    setTicked((s) => new Set([...s, ...linked(ids)]));
    setKind(chosen.find((t) => t.data.split)?.data.split || kind);
    setStep('back');
    setQ('');
  };

  const found = (list) => {
    const want = q.trim().toLowerCase();
    return (want ? list.filter((t) => `${t.title} ${value(t).toFixed(2)} ${t.data.note || ''}`.toLowerCase().includes(want)) : list);
  };
  // The ones ticked when the list opens come first; ticking doesn't move rows.
  const tickedFirst = (list, set) => [...list].sort((a, b) => set.has(b.id) - set.has(a.id) || newest(a, b));
  const payments = useMemo(() => tickedFirst(splittable(fin.txns, moneyTxn?.data.date || nowParts().date)
    .concat(fin.txns.filter((t) => startIds.includes(t.id))).filter((t, i, all) => all.indexOf(t) === i), ids),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [fin, moneyTxn, step]);
  const backs = useMemo(() => {
    if (step !== 'back') return [];
    const list = new Set(chosen.flatMap((p) => paybacksFor(fin.txns, p)));
    if (moneyTxn) list.add(moneyTxn);
    return tickedFirst([...list].filter((t) => !ids.has(t.id)), ticked);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fin, step, moneyTxn]);

  const dropped = startIds.filter((id) => !ids.has(id));
  const backIds = backs.filter((t) => ticked.has(t.id)).map((t) => t.id);
  // What saving would count, worked out the same way as after saving.
  const changed = new Map(linkSplit(fin.txns, chosen, kind, backIds, dropped).map((t) => [t.id, t]));
  const after = applySplits(fin.txns.map((t) => changed.get(t.id) || t), fin.settings);
  const paid = total(chosen, value);
  const payAfter = after.filter((t) => ids.has(t.id));
  const back = total(payAfter, (t) => t.data.backMvr || 0);
  const share = total(payAfter, (t) => t.data.myMvr || 0);
  const extra = total(after.filter((t) => backIds.includes(t.id)), (t) => t.data.myMvr || 0);

  const save = async (nextKind) => {
    setBusy(true);
    try { await saveSplit(fin, chosen, nextKind, nextKind ? backIds : [], dropped); onClose(); } finally { setBusy(false); }
  };

  const search = (
    <label className="fin-search fin-split-search">
      <Search size={16} />
      <input type="search" autoComplete="off" enterKeyHint="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or amount" aria-label="Search" />
    </label>
  );
  const row = (t, set, flipIt, amount) => (
    <li key={t.id} className="fin-list-row" onClick={() => flipIt(t.id)}>
      <Checkbox checked={set.has(t.id)} onChange={() => flipIt(t.id)} label={`${t.title} ${fmt(value(t))}`} />
      <span className="fin-list-name">{t.title}<small>{shortDay(t.data.date)} · {t.data.account || ''} · #{fin.refs.get(t.id)}{t.data.split ? ' · split' : ''}{left(t) ? ` · ${fmt(left(t))} left` : ''}{isPassed(t.data) ? ' · cancelled out' : ''}</small></span>
      <span className="fin-list-amt">{amount}</span>
    </li>
  );

  const title = step === 'pick' ? (moneyTxn ? 'What was it for?' : 'Which payments?')
    : chosen.length === 1 ? chosen[0].title : `${chosen.length} payments`;

  return (
    <Sheet open tall onClose={onClose} title={title}
      footer={step === 'pick' ? (
        <>
          <span className="fin-split-count" aria-live="polite">{chosen.length ? `${chosen.length} ticked · ${fmt(paid)}` : 'Tick one or more'}</span>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!chosen.length} onClick={next}>Next</Button>
        </>
      ) : (
        <>
          {chosen.some((t) => t.data.split) && <Button variant="danger" disabled={busy} onClick={() => save(null)}>Undo split</Button>}
          <span style={{ flex: 1 }} />
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={busy || !chosen.length || (kind === 'share' && !backIds.length)} onClick={() => save(kind)}>Save</Button>
        </>
      )}>
      {step === 'pick' ? (
        <>
          {moneyTxn && <p className="fin-help">{moneyTxn.title} gave you MVR {fmt(value(moneyTxn))} on {shortDay(moneyTxn.data.date)}. Tick the payments it pays back, including any of it you sent back.{left(moneyTxn) ? ` MVR ${fmt(left(moneyTxn))} isn’t accounted for yet.` : ''}</p>}
          {search}
          <ul className="fin-list fin-split-list">
            {found(payments).slice(0, 80).map((t) => row(t, ids, pick, fmt(value(t))))}
          </ul>
          {!found(payments).length && <p className="fin-help">No payments found within 60 days.</p>}
        </>
      ) : (
        <>
          <button type="button" className="fin-link fin-split-back" onClick={() => { setStep('pick'); setQ(''); }}><ArrowLeft size={14} /> Change payments</button>
          <div className="segmented" role="radiogroup" aria-label="Kind">
            {KINDS.map((k) => (
              <button key={k.id} type="button" role="radio" aria-checked={kind === k.id} className={`segment ${kind === k.id ? 'is-on' : ''}`} onClick={() => setKind(k.id)}>{k.label}</button>
            ))}
          </div>
          <p className="fin-help">{kind === 'share' ? 'What isn’t paid back is your share, and counts as spent.' : 'None of it counts as your spending, even if less comes back. You can save now and tick the money when it arrives.'}</p>
          <div className="fin-split-sum" aria-live="polite">
            <span><small>Paid</small><strong>{fmt(paid)}</strong></span>
            <span><small>Paid back</small><strong>{fmt(back)}</strong></span>
            <span><small>Your spending</small><strong>{fmt(share)}</strong></span>
          </div>
          {/* Always there, so the list doesn't move. */}
          <p className="fin-help fin-split-extra">{extra ? `MVR ${fmt(extra)} more than you paid: that part counts as money in.` : ''}</p>
          {search}
          <ul className="fin-list fin-split-list">
            {found(backs).slice(0, 80).map((t) => row(t, ticked, toggle, `+${fmt(value(t))}`))}
          </ul>
          {!found(backs).length && <p className="fin-help">No money has come in around that day yet. Upload a statement or paste the SMS first.</p>}
        </>
      )}
    </Sheet>
  );
}
