/**
 * The finance rule on screen (settle.js): moves that aren't settled, pinned on top of Finance
 * until they are; what a statement upload left adding up (or not); and Ask Claude, which proposes
 * fixes that only happen when you accept them.
 */
import { useMemo, useState } from 'react';
import { ArrowLeftRight, CheckCircle2, AlertTriangle, Sparkles, X } from 'lucide-react';
import { Card, Sheet, Button, Field, Select, Textarea } from '../../core/ui/components';
import { api } from '../../core/db/cloud';
import { unsettled, moveText, checkBooks } from './settle';
import { keyOf, OUTSIDE, signed } from './balance';
import { fmt, shortDay } from './money';
import { setOther, notMine, settleMove, setUnpinned, removeTxn, addMissing, correctBalance } from './store';
import { TxnSheet } from './Transactions';

const SHOWN = 3;
const NOT_MINE = 'not-mine';

const namer = (fin) => (k) => (k === OUTSIDE ? 'an account that isn’t here' : fin.settings.accounts.byKey.get(k)?.name || k || 'an unknown account');

export function Unsettled({ fin }) {
  const found = useMemo(() => unsettled(fin), [fin]);
  // Ones you closed are off the card, not settled: they can be brought back.
  const list = found.filter((m) => !m.t.data.unpinned);
  const closed = found.filter((m) => m.t.data.unpinned);
  const reopen = closed.length > 0 && (
    <button type="button" className="fin-link fin-more" onClick={() => setUnpinned(fin, closed.map((m) => m.t), false)}>
      {closed.length === 1 ? '1 closed transfer isn’t settled' : `${closed.length} closed transfers aren’t settled`} · Show
    </button>
  );
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState(null);
  const [asking, setAsking] = useState(false);
  const name = namer(fin);
  const accounts = fin.settings.accounts.list.filter((a) => !a.closed);
  if (!list.length) {
    return (
      <>
        {reopen}
        {open && <TxnSheet fin={fin} id={open} onClose={() => setOpen(null)} />}
      </>
    );
  }

  const pick = (m, v) => {
    if (v === NOT_MINE) notMine(fin, m.t);
    else if (v) setOther(fin, m.t, v);
  };
  return (
    <Card className="fin-card fin-settle">
      <h2 className="fin-card-title"><ArrowLeftRight size={15} /> {list.length === 1 ? 'A transfer isn’t settled' : `${list.length} transfers aren’t settled`}
        <button type="button" className="fin-link" onClick={() => setAsking(true)}>Ask Claude</button>
      </h2>
      <p className="fin-help">Money between your accounts has to show on both. These stay here until they do.</p>
      <ul>
        {(all ? list : list.slice(0, SHOWN)).map((m) => (
          <li key={`${m.id}${m.why}`}>
            <button type="button" className="fin-settle-what" onClick={() => setOpen(m.id)}>
              {moveText(m, name)}<small>{shortDay(m.date)} {m.date.slice(0, 4)} · {m.t.title}</small>
            </button>
            <span className="fin-settle-acts">
              {m.why === 'missing' && <Button size="sm" variant="outline" onClick={() => settleMove(fin, m.t)}>It’s right</Button>}
              <Select value="" aria-label={moveText(m, name)} onChange={(e) => pick(m, e.target.value)}>
                <option value="">{m.why === 'missing' ? 'Change…' : m.why === 'card' ? 'Pick the card…' : 'Pick the account…'}</option>
                {accounts.filter((a) => a.key !== keyOf(m.t.data, fin.settings.accounts) && (m.why !== 'card' || a.kind === 'card'))
                  .map((a) => <option key={a.key} value={a.key}>{a.name}</option>)}
                <option value={OUTSIDE}>My account that isn’t here</option>
                <option value={NOT_MINE}>Not my account: someone else</option>
              </Select>
              <button type="button" className="icon-btn fin-settle-close" title="Close here" aria-label={`Close: ${moveText(m, name)}`}
                onClick={() => setUnpinned(fin, [m.t], true)}><X size={16} /></button>
            </span>
          </li>
        ))}
      </ul>
      {list.length > SHOWN && <button type="button" className="fin-link fin-more" onClick={() => setAll((x) => !x)}>{all ? 'Show fewer' : `Show all ${list.length}`}</button>}
      {reopen}
      {open && <TxnSheet fin={fin} id={open} onClose={() => setOpen(null)} />}
      {asking && <AskClaude fin={fin} onClose={() => setAsking(false)} />}
    </Card>
  );
}

/** After an upload: whether everything adds up, worked out here without Claude. */
export function BooksCheck({ fin }) {
  const c = useMemo(() => checkBooks(fin), [fin]);
  const [asking, setAsking] = useState(false);
  const name = namer(fin);
  return (
    <Card className="fin-card">
      {c.clean ? <p className="fin-check-ok"><CheckCircle2 size={16} /> Everything adds up: statements follow on and transfers show on both accounts.</p> : (
        <>
          <h2 className="fin-card-title"><AlertTriangle size={15} /> To sort out</h2>
          <ul className="fin-settle-found">
            {c.moves.length > 0 && <li>{c.moves.length} transfer{c.moves.length === 1 ? '' : 's'} between accounts not settled (pinned on Finance).</li>}
            {c.gaps.map((g) => (
              <li key={`${g.account}${g.after}${g.before}`}>{name(g.account)}: {g.amount < 0 ? `MVR ${fmt(-g.amount)} went out` : `MVR ${fmt(g.amount)} came in`} between {shortDay(g.after)} and {shortDay(g.before)} that no row shows.</li>
            ))}
            {c.strays.length > 0 && <li>{c.strays.length} entr{c.strays.length === 1 ? 'y is' : 'ies are'} counted but not on the statement for those days.</li>}
          </ul>
        </>
      )}
      <ul className="fin-settle-bals">
        {c.accounts.filter((a) => a.balance != null).map((a) => <li key={a.key}><span>{a.name}</span><strong>{a.currency === 'USD' ? 'USD ' : ''}{signed(a.balance)}</strong></li>)}
      </ul>
      <p className="fin-help">Not what your bank shows?</p>
      <div className="fin-actions"><Button variant="outline" onClick={() => setAsking(true)}><Sparkles size={15} /> Ask Claude</Button></div>
      {asking && <AskClaude fin={fin} onClose={() => setAsking(false)} />}
    </Card>
  );
}

/** What a fix will do, in words. */
function fixText(fin, f) {
  const name = namer(fin);
  const t = fin.txns.find((x) => x.id === f.id);
  const what = t ? `${t.title}, MVR ${fmt(t.data.mvr ?? 0)} on ${shortDay(t.data.date)}` : '';
  if (f.action === 'link') return `${what}: a move ${t?.data.dir === 'out' ? 'to' : 'from'} ${name(f.account)}`;
  if (f.action === 'not_mine') return `${what}: not between your accounts`;
  if (f.action === 'settled') return `${what}: right as it is`;
  if (f.action === 'remove') return `Delete ${what} (you can bring it back)`;
  if (f.action === 'add') return `Add ${f.name || 'a transaction'}: ${f.dir === 'in' ? '+' : '−'}${fmt(f.amount)} on ${name(f.account)}, ${shortDay(f.date)}`;
  return `Set ${name(f.account)} to ${signed(f.amount)}`;
}

function apply(fin, f) {
  const t = fin.txns.find((x) => x.id === f.id);
  const acc = fin.settings.accounts.byKey.get(f.account);
  if (f.action === 'link') return setOther(fin, t, f.account);
  if (f.action === 'not_mine') return notMine(fin, t);
  if (f.action === 'settled') return settleMove(fin, t);
  if (f.action === 'remove') return removeTxn(fin, t);
  if (f.action === 'add') return addMissing(fin, acc, { dir: f.dir, amount: f.amount, date: f.date, name: f.name });
  return correctBalance(fin, f.account, f.amount);
}

/** `account` and `shows` (what the bank says it holds) when asked from a balance check. */
export function AskClaude({ fin, account = '', shows, onClose }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState(null);
  const [error, setError] = useState('');
  const [done, setDone] = useState(() => new Set());
  const name = namer(fin);

  const ask = async () => {
    setBusy(true); setError(''); setAnswer(null); setDone(new Set());
    try {
      setAnswer(await api('/api/finance/check', { method: 'POST', body: { account, shows, note } }));
    } catch (e) {
      setError(e.message);
    } finally { setBusy(false); }
  };
  const accept = async (f, i) => {
    setBusy(true);
    try { await apply(fin, f); setDone((x) => new Set(x).add(i)); } finally { setBusy(false); }
  };

  return (
    <Sheet open onClose={onClose} title="Ask Claude"
      footer={(<><Button onClick={onClose}>Close</Button><Button variant="primary" disabled={busy} onClick={ask}>{busy && !answer ? 'Checking…' : answer ? 'Check again' : 'Check'}</Button></>)}>
      <p className="fin-help">
        {account ? `Claude looks at ${name(account)}` : 'Claude looks at all your accounts'} since the last statement and what isn’t settled. It can suggest fixes; nothing changes until you accept one.
        {Number.isFinite(shows) ? ` You said it shows ${signed(shows)}.` : ''}
      </p>
      <Field label="What looks wrong? (optional)">
        <Textarea rows={2} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder="The 4,000 I moved on Friday…" />
      </Field>
      <div aria-live="polite">
        {busy && !answer && <p className="fin-help">Checking your records. This can take a minute.</p>}
        {error && <p className="fin-help"><AlertTriangle size={14} /> {error}</p>}
        {answer && (
          <>
            <p className="fin-settle-summary">{answer.summary}</p>
            <ul className="fin-settle-fixes">
              {answer.fixes.map((f, i) => (
                <li key={i}>
                  <span><strong>{done.has(i) ? 'Done' : fixText(fin, f)}</strong><small>{f.why}</small></span>
                  {!done.has(i) && <Button size="sm" variant="outline" disabled={busy} onClick={() => accept(f, i)}>Accept</Button>}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </Sheet>
  );
}
