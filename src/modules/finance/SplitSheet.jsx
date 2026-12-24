import { useMemo, useState } from 'react';
import { Search, ArrowLeft } from 'lucide-react';
import { Sheet, Button, Checkbox } from '../../core/ui/components';
import { mvrOf, fmt, shortDay, isPassed } from './money';
import { paybacksFor, splittable } from './split';
import { nowParts } from './balance';
import { saveSplit } from './store';

const KINDS = [{ id: 'share', label: 'Split a bill' }, { id: 'theirs', label: 'Paid for someone' }];

/**
 * Money others gave you back. Pick the payment (unless it was opened from one), say which kind,
 * and tick the transfers that paid it back. Opened from money that came in (`money`), that one
 * is ticked already and you pick what it was for.
 */
export default function SplitSheet({ fin, payment: startId = null, money = null, onClose }) {
  const [id, setId] = useState(startId);
  const [q, setQ] = useState('');
  const payment = fin.txns.find((t) => t.id === id) || null;
  const moneyTxn = fin.txns.find((t) => t.id === money) || null;
  const [kind, setKind] = useState(payment?.data.split || 'share');
  const linked = (pid) => new Set([...fin.txns.filter((t) => t.data.paysFor === pid).map((t) => t.id), ...(money ? [money] : [])]);
  const [ticked, setTicked] = useState(() => linked(startId));
  const [busy, setBusy] = useState(false);
  const value = (t) => mvrOf(t.data, fin.settings).value;
  const newest = (a, b) => `${b.data.date}${b.data.time || ''}`.localeCompare(`${a.data.date}${a.data.time || ''}`);

  const choose = (t) => {
    setId(t.id);
    setKind(t.data.split || 'share');
    setTicked(linked(t.id));
    setQ('');
  };

  const found = (list) => {
    const want = q.trim().toLowerCase();
    return (want ? list.filter((t) => `${t.title} ${value(t).toFixed(2)} ${t.data.note || ''}`.toLowerCase().includes(want)) : list);
  };
  const payments = useMemo(() => splittable(fin.txns, moneyTxn?.data.date || nowParts().date).sort(newest), [fin, moneyTxn]);
  const backs = useMemo(() => {
    if (!payment) return [];
    const list = paybacksFor(fin.txns, payment);
    if (moneyTxn && !list.includes(moneyTxn)) list.push(moneyTxn);
    return list.sort(newest);
  }, [fin, payment, moneyTxn]);

  const paid = payment ? value(payment) : 0;
  const back = backs.filter((t) => ticked.has(t.id)).reduce((n, t) => n + value(t), 0);
  const share = kind === 'theirs' ? 0 : Math.max(0, Math.round((paid - back) * 100) / 100);
  const extra = Math.max(0, Math.round((back - paid) * 100) / 100);
  const toggle = (tid) => setTicked((s) => { const n = new Set(s); if (!n.delete(tid)) n.add(tid); return n; });

  const save = async (nextKind) => {
    setBusy(true);
    try { await saveSplit(fin, payment, nextKind, nextKind ? [...ticked] : []); onClose(); } finally { setBusy(false); }
  };

  const search = (
    <label className="fin-search fin-split-search">
      <Search size={16} />
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or amount" aria-label="Search" />
    </label>
  );
  const line = (t) => (
    <span className="fin-list-name">{t.title}<small>{shortDay(t.data.date)} · {t.data.account || ''}{t.data.split ? ' · split' : ''}{isPassed(t.data) ? ' · cancelled out' : ''}</small></span>
  );

  return (
    <Sheet open onClose={onClose} title={payment ? payment.title : moneyTxn ? 'What was it for?' : 'Which payment?'}
      footer={payment && (
        <>
          {payment.data.split && <Button variant="danger" disabled={busy} onClick={() => save(null)}>Undo split</Button>}
          <span style={{ flex: 1 }} />
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={busy || (kind === 'share' && !ticked.size)} onClick={() => save(kind)}>Save</Button>
        </>
      )}>
      {!payment ? (
        <>
          {moneyTxn && <p className="fin-help">{moneyTxn.title} gave you MVR {fmt(value(moneyTxn))} on {shortDay(moneyTxn.data.date)}. Pick the payment it pays back.</p>}
          {search}
          <ul className="fin-list fin-split-list">
            {found(payments).slice(0, 60).map((t) => (
              <li key={t.id}>
                <button type="button" className="fin-list-row" onClick={() => choose(t)}>
                  {line(t)}<span className="fin-list-amt">{fmt(value(t))}</span>
                </button>
              </li>
            ))}
          </ul>
          {!found(payments).length && <p className="fin-help">No payments found in the 60 days before.</p>}
        </>
      ) : (
        <>
          {!startId && <button type="button" className="fin-link fin-split-back" onClick={() => { setId(null); setQ(''); }}><ArrowLeft size={14} /> Another payment</button>}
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
            {found(backs).slice(0, 80).map((t) => (
              <li key={t.id} className="fin-list-row" onClick={() => toggle(t.id)}>
                <Checkbox checked={ticked.has(t.id)} onChange={() => toggle(t.id)} label={`${t.title} ${fmt(value(t))}`} />
                {line(t)}<span className="fin-list-amt">+{fmt(value(t))}</span>
              </li>
            ))}
          </ul>
          {!found(backs).length && <p className="fin-help">No money has come in around that day yet. Upload a statement or paste the SMS first.</p>}
        </>
      )}
    </Sheet>
  );
}
