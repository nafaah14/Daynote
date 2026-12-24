/**
 * Owed: what you should get back, what you have to return (debts.js), and the monthly payments
 * that follow the bank (payties.js). Also the sheets a transaction opens for them (Txn.jsx).
 */
import { useMemo, useState } from 'react';
import { HandCoins, Plus, Pencil, Search, Link2, X, Trash2, HelpCircle } from 'lucide-react';
import { Card, EmptyState, Sheet, Button, Field, Input, Checkbox, Toggle, OptionRow } from '../../core/ui/components';
import { Section, Cards, ItemCard } from '../../core/ui/kit';
import { Picker } from '../../core/ui/picker';
import { pendingAmount, monthLabel } from '../../core/paymentsLedger';
import { merchantKey, displayName } from './categories';
import { fmt, mvrOf, shortDay } from './money';
import { nowParts } from './balance';
import { isOpen, totalOwed, dueOf, repaymentsFor, repaymentAsks } from './debts';
import { likelyNames, startNames, planItem, syncPay } from './payties';
import {
  saveDebt, addRepayments, dropRepayment, notRepayment, removeDebt, connectPay, savePay, saveUnpay,
} from './store';
import { MiniTxn } from './ui';
import { Meter } from './Trips';
import { TxnSheet } from './Txn';

const num = (v) => Number(String(v).replace(/,/g, '')) || 0;
const today = () => nowParts().date;
const longDay = (iso) => `${shortDay(iso)} ${iso.slice(0, 4)}`;
const SIDE = {
  get: { list: 'To get back', person: 'Who owes you', left: 'Still to get', got: 'Paid back so far', add: 'Money to get back', off: 'Write off the rest' },
  give: { list: 'To return', person: 'Who you owe', left: 'Still to return', got: 'Returned so far', add: 'Money to return', off: 'I don’t have to return the rest' },
};

/** The names already on your transactions, most used first. */
function useNames(fin) {
  return useMemo(() => {
    const by = new Map();
    fin.txns.forEach((t) => {
      const key = !t.data.unknown && merchantKey(t.title);
      if (!key) return;
      const g = by.get(key) || { key, name: t.title, n: 0 };
      g.n++;
      by.set(key, g);
    });
    return [...by.values()].sort((a, b) => b.n - a.n);
  }, [fin]);
}

/* -------------------------------- the tab -------------------------------- */

export default function Owed({ fin, connect, onConnect }) {
  const [adding, setAdding] = useState('');
  const [open, setOpen] = useState('');
  const [showDone, setShowDone] = useState(false);
  const live = fin.debts.filter(isOpen);
  const done = fin.debts.filter((d) => !isOpen(d));
  const debt = fin.debts.find((d) => d.id === open);
  const item = fin.payItems.find((i) => i.id === connect);

  const side = (dir) => {
    const list = live.filter((d) => d.data.dir === dir).sort((a, b) => (dueOf(a) || '9').localeCompare(dueOf(b) || '9') || a.data.date.localeCompare(b.data.date));
    return (
      <Card className="fin-card">
        <h2 className="fin-card-title">{SIDE[dir].list} <button type="button" className="fin-link" onClick={() => setAdding(dir)}>Add</button></h2>
        <p className="fin-owed-total">MVR {fmt(totalOwed(live, dir))}</p>
        {list.length ? <ul className="fin-ties">{list.map((d) => <li key={d.id}><DebtRow debt={d} onOpen={() => setOpen(d.id)} /></li>)}</ul>
          : <p className="fin-empty">{dir === 'get' ? 'Nobody owes you anything.' : 'You don’t owe anyone.'}</p>}
      </Card>
    );
  };

  return (
    <div className="fin-owed">
      <div className="fin-report-cols">{side('get')}{side('give')}</div>
      <p className="fin-help">Lent money isn’t spending and borrowed money isn’t income. To mark a transaction, open it and choose Tie it to.</p>

      {fin.payItems.length > 0 && (
        <Section label="Monthly payments" count={fin.payItems.length}>
          <Cards>{fin.payItems.map((i) => <PayCard key={i.id} fin={fin} item={i} onOpen={() => onConnect(i.id)} />)}</Cards>
        </Section>
      )}
      {done.length > 0 && (
        <Section label="Settled" count={done.length} folded={!showDone} onToggle={() => setShowDone((x) => !x)}>
          <Card className="fin-card"><ul className="fin-ties">{done.map((d) => <li key={d.id}><DebtRow debt={d} onOpen={() => setOpen(d.id)} /></li>)}</ul></Card>
        </Section>
      )}
      {!fin.payItems.length && !fin.debts.length && (
        <Card><EmptyState icon={HandCoins} title="Nothing owed" body="Add money you lent or borrowed, or mark it on a transaction. Monthly payments you set up under Payments show here too." /></Card>
      )}

      {adding && <DebtSheet fin={fin} dir={adding} onClose={() => setAdding('')} />}
      {debt && <DebtView fin={fin} debt={debt} onClose={() => setOpen('')} />}
      {item && <ConnectSheet fin={fin} item={item} onClose={() => onConnect('')} />}
    </div>
  );
}

function DebtRow({ debt, onOpen }) {
  const { data: d, sum: s } = debt;
  const due = dueOf(debt);
  const late = due && due < today();
  return (
    <button type="button" className="fin-mini fin-debt" onClick={onOpen}>
      <span className="fin-mini-body">
        <span className="fin-mini-name">{d.person}</span>
        <small>{isOpen(debt) ? `${fmt(s.got)} of ${fmt(d.amount)} paid` : `${fmt(d.amount)}, settled${s.off ? `, ${fmt(s.off)} written off` : ''}`} · since {longDay(d.date)}{d.note ? ` · ${d.note}` : ''}</small>
        {due && <small className={late ? 'fin-warn' : ''}>{d.monthly ? `${fmt(Math.min(d.monthly, s.left))} ` : ''}due {longDay(due)}{late ? ', late' : ''}</small>}
        {isOpen(debt) && <Meter spent={s.got} planned={d.amount} />}
      </span>
      <strong className="fin-list-amt">{fmt(isOpen(debt) ? s.left : 0)}</strong>
    </button>
  );
}

/* --------------------------------- one debt -------------------------------- */

/** Add one, from a transaction (`txn`) or by hand; or edit one. */
export function DebtSheet({ fin, dir, txn, existing, onClose }) {
  const e = existing?.data;
  const way = e?.dir || dir;
  const from = txn || existing?.sum.source;
  const most = from ? mvrOf(from.data, fin.settings).value : null;
  const names = useNames(fin);
  const [person, setPerson] = useState(e?.person || txn?.title || '');
  const [amount, setAmount] = useState(String(e?.amount ?? most ?? ''));
  const [date, setDate] = useState(e?.date || txn?.data.date || today());
  const [due, setDue] = useState(e?.due || '');
  const [monthly, setMonthly] = useState(e?.monthly ? String(e.monthly) : '');
  const [note, setNote] = useState(e?.note || '');
  const [busy, setBusy] = useState(false);
  const n = num(amount);
  const over = most != null && n > most + 0.004;
  const ok = person.trim() && n > 0 && !over && date;
  const save = async () => {
    setBusy(true);
    try {
      await saveDebt(fin, existing, {
        person: person.trim(), amount: Math.round(n * 100) / 100, date, due: due || null, monthly: num(monthly) || null, note: note.trim(),
        ...(existing ? {} : { dir: way, txnId: txn?.id || null }),
      });
      onClose();
    } finally { setBusy(false); }
  };
  const list = names.map((x) => x.name);
  return (
    <Sheet open onClose={onClose} title={existing ? 'Edit' : SIDE[way].add}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!ok || busy} onClick={save}>{existing ? 'Save' : 'Add'}</Button></>}>
      {from && <MiniTxn fin={fin} t={from} label={way === 'get' ? 'Paid out as' : 'Received as'} />}
      <Field label={SIDE[way].person}>
        <Picker allowNew value={person} onChange={(ev) => setPerson(ev.target.value)} placeholder="Pick or type a name" aria-label={SIDE[way].person}
          options={[...(person && !list.includes(person) ? [person] : []), ...list].map((x) => ({ value: x, label: x }))} />
      </Field>
      <div className="fin-row-2">
        <Field label="Amount (MVR)" hint={over ? `Not more than the ${fmt(most)} that moved.` : most != null && n > 0 && n < most ? `The other ${fmt(most - n)} counts as usual.` : undefined}>
          <Input inputMode="decimal" value={amount} onChange={(ev) => setAmount(ev.target.value)} placeholder="0.00" />
        </Field>
        <Field label="Since"><Input type="date" value={date} max={today()} onChange={(ev) => setDate(ev.target.value)} /></Field>
      </div>
      <div className="fin-row-2">
        <Field label="Each month (optional)" hint="If it’s paid in installments."><Input inputMode="decimal" value={monthly} onChange={(ev) => setMonthly(ev.target.value)} placeholder="0.00" /></Field>
        <Field label={num(monthly) ? 'First one due (optional)' : 'Due (optional)'}><Input type="date" value={due} min={date} onChange={(ev) => setDue(ev.target.value)} /></Field>
      </div>
      <Field label="Note"><Input value={note} onChange={(ev) => setNote(ev.target.value)} placeholder="What it was for" /></Field>
    </Sheet>
  );
}

/** One debt: what's left, how it was paid so far, and settling it. */
export function DebtView({ fin, debt, onClose }) {
  const [view, setView] = useState('');
  const [open, setOpen] = useState('');
  const { data: d, sum: s } = debt;
  const words = SIDE[d.dir];
  const due = dueOf(debt);
  const home = () => setView('');

  if (view === 'edit') return <DebtSheet fin={fin} existing={debt} onClose={home} />;
  if (view === 'add') return <RepaySheet fin={fin} debt={debt} onClose={home} />;
  if (view === 'off' || view === 'delete') {
    const off = view === 'off';
    return (
      <Sheet open onClose={home} title={off ? `${words.off}?` : 'Delete it?'}
        footer={(
          <>
            <Button onClick={home}>Cancel</Button>
            <Button variant="danger" onClick={() => { if (off) { saveDebt(fin, debt, { off: s.off + s.left }); home(); } else { removeDebt(fin, debt); onClose(); } }}>{off ? 'Yes' : 'Delete'}</Button>
          </>
        )}>
        <p className="fin-help">
          {off ? `MVR ${fmt(s.left)} is closed.${s.source ? ` It counts as ${d.dir === 'get' ? 'spending' : 'money in'} in ${monthLabel(s.source.data.date.slice(0, 7))}, when it moved.` : ''} You can undo it here.`
            : `Its transactions stay, and count as ${d.dir === 'get' ? 'spending and money in' : 'money in and spending'} again.`}
        </p>
      </Sheet>
    );
  }
  return (
    <>
      <Sheet open onClose={onClose} title={d.person}
        headerActions={<Button size="sm" onClick={() => setView('edit')}><Pencil size={14} /> Edit</Button>}
        footer={(
          <>
            <Button variant="danger" onClick={() => setView('delete')}><Trash2 size={15} /> Delete</Button>
            <span style={{ flex: 1 }} />
            <Button onClick={onClose}>Close</Button>
            <Button variant="primary" disabled={!isOpen(debt)} onClick={() => setView('add')}><Plus size={15} /> Add a repayment</Button>
          </>
        )}>
        <div className="fin-split-sum">
          <span><small>In all</small><strong>{fmt(d.amount)}</strong></span>
          <span><small>{words.got}</small><strong>{fmt(s.got)}</strong></span>
          <span><small>{words.left}</small><strong>{fmt(s.left)}</strong></span>
        </div>
        <p className="fin-help fin-debt-line">
          {[`Since ${longDay(d.date)}`, d.monthly && `${fmt(d.monthly)} a month`, due && `next due ${longDay(due)}`, d.note].filter(Boolean).join(' · ')}
        </p>
        {s.gone > 0 && <p className="fin-help fin-warn">{s.gone === 1 ? 'A transaction in this was deleted' : `${s.gone} transactions in this were deleted`} and no longer counts. Restore it from the foot of Transactions, or add it again.</p>}
        {s.source && (
          <><h3 className="fin-sheet-h">Began with</h3><MiniTxn fin={fin} t={s.source} onOpen={() => setOpen(s.source.id)} /></>
        )}
        <h3 className="fin-sheet-h">Repayments</h3>
        {s.parts.length === 0 ? <p className="fin-help">None yet.</p> : (
          <ul className="fin-ties">
            {[...s.parts].reverse().map((p) => (
              <li key={p.id} className="fin-part">
                {p.txn ? <MiniTxn fin={fin} t={p.txn} note={p.take < p.amount ? `${fmt(p.take)} of it` : ''} onOpen={() => setOpen(p.id)} /> : (
                  <div className="fin-mini"><span className="fin-mini-body"><span className="fin-mini-name">Added by you</span><small>{longDay(p.date)} · cash, or not on a statement</small></span><span className="fin-list-amt">{fmt(p.amount)}</span></div>
                )}
                <button type="button" className="icon-btn" title="Take it out" aria-label={`Take out ${fmt(p.amount)} of ${shortDay(p.date)}`} onClick={() => dropRepayment(fin, debt, p.id)}><X size={16} /></button>
              </li>
            ))}
          </ul>
        )}
        <div className="fin-actions">
          {isOpen(debt) && <Button size="sm" variant="outline" onClick={() => setView('off')}>{words.off}</Button>}
          {s.off > 0 && <Button size="sm" variant="outline" onClick={() => saveDebt(fin, debt, { off: 0 })}>Undo: {fmt(s.off)} written off</Button>}
        </div>
      </Sheet>
      {open && <TxnSheet fin={fin} id={open} onClose={() => setOpen('')} />}
    </>
  );
}

/** Tick the transfers that paid some of it, or type one that isn't on a statement (cash). */
function RepaySheet({ fin, debt, onClose }) {
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState([]);
  const [cash, setCash] = useState('');
  const [date, setDate] = useState(today());
  const [busy, setBusy] = useState(false);
  const list = repaymentsFor(fin, debt, q);
  const val = (t) => mvrOf(t.data, fin.settings).value;
  const sum = fin.txns.filter((t) => picked.includes(t.id)).reduce((n, t) => n + val(t), 0) + num(cash);
  const over = sum - debt.sum.left;
  const flip = (id) => setPicked((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id]));
  const save = async () => {
    setBusy(true);
    try {
      await addRepayments(fin, debt, [...picked.map((txnId) => ({ txnId })), ...(num(cash) > 0 ? [{ id: `c${Date.now().toString(36)}`, date, amount: num(cash) }] : [])]);
      onClose();
    } finally { setBusy(false); }
  };
  return (
    <Sheet open tall onClose={onClose} title={debt.data.dir === 'get' ? `Paid back by ${debt.data.person}` : `Returned to ${debt.data.person}`}
      footer={(
        <>
          <span className="fin-split-count" aria-live="polite">{fmt(sum)} of {fmt(debt.sum.left)} left{over > 0.004 ? `; ${fmt(over)} extra counts as ${debt.data.dir === 'get' ? 'money in' : 'spending'}` : ''}</span>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!(sum > 0) || busy} onClick={save}>Add</Button>
        </>
      )}>
      <div className="fin-row-2">
        <Field label="Cash, or not on a statement"><Input inputMode="decimal" value={cash} onChange={(e) => setCash(e.target.value)} placeholder="0.00" /></Field>
        <Field label="Day"><Input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} /></Field>
      </div>
      <label className="fin-search fin-split-search">
        <Search size={16} />
        <input type="search" autoComplete="off" enterKeyHint="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, amount or #number, any day" aria-label="Search" />
      </label>
      <ul className="fin-ties fin-split-list">
        {list.slice(0, 60).map((t) => (
          <li key={t.id} className={`fin-part ${picked.includes(t.id) ? 'is-picked' : ''}`}>
            <MiniTxn fin={fin} t={t} onOpen={() => flip(t.id)} />
            <Checkbox checked={picked.includes(t.id)} onChange={() => flip(t.id)} label={`${t.title} ${fmt(val(t))}`} />
          </li>
        ))}
      </ul>
      {!list.length && <p className="fin-help">{q ? 'Nothing matches.' : 'No transfers since then.'}</p>}
    </Sheet>
  );
}

/* ----------------------------- monthly payments ---------------------------- */

const pendingOf = (fin, item) => pendingAmount(item.data, fin.payTx.filter((p) => p.data.itemId === item.id));

function PayCard({ fin, item, onOpen }) {
  const left = pendingOf(fin, item);
  const m = item.data.match;
  const pay = item.data.kind === 'pay';
  return (
    <ItemCard title={item.title} onOpen={onOpen}
      meta={(
        <>
          <span>{fmt(item.data.amount)} a month · {left > 0.004 ? `${fmt(left)} ${pay ? 'to pay' : 'to get'}` : left < -0.004 ? `${fmt(-left)} paid ahead` : 'all paid'}</span>
          <span className="fin-pair"><Link2 size={12} /> {m ? `Follows ${pay ? 'payments to' : 'money from'} ${m.names.map((n) => n.name).join(', ')}` : 'Not connected to your bank transactions'}</span>
        </>
      )}
      actions={<Button size="sm" variant="outline" onClick={onOpen}>{m ? 'Change' : 'Connect'}</Button>} />
  );
}

/** Who pays it, and what that does to its entries, before anything is written. */
export function ConnectSheet({ fin, item, first, onClose }) {
  const likely = useMemo(() => likelyNames(fin, item), [fin, item]);
  const all = useNames(fin);
  const was = item.data.match;
  const [names, setNames] = useState(() => (was ? was.names : startNames(fin, item, likely, first)));
  // Someone whose transfers are nearly all for this: whatever they send is for it.
  const [any, setAny] = useState(() => (was ? !!was.any : (() => { const top = likely.find((x) => x.key === names[0]?.key); return !!top && top.hits > 1 && top.count <= top.hits + 3; })()));
  const [no, setNo] = useState([]);
  const [busy, setBusy] = useState(false);
  const pay = item.data.kind === 'pay';
  const p = useMemo(() => planItem(fin, item, { names, any }), [fin, item, names, any]);
  const flip = (n) => setNames((l) => (l.some((x) => x.key === n.key) ? l.filter((x) => x.key !== n.key) : [...l, { key: n.key, name: n.name }]));
  const shown = [...names.filter((n) => !likely.some((x) => x.key === n.key && x.hits)), ...likely.filter((x) => x.hits).slice(0, 6)];
  const linked = fin.payTx.filter((e) => e.data.itemId === item.id && e.data.txns?.length).length;
  const refuse = [...p.add.map((a) => a.t), ...p.ask].filter((t) => no.includes(t.id));

  const save = async (match) => {
    setBusy(true);
    try { await connectPay(fin, item, match, refuse); onClose(); } finally { setBusy(false); }
  };
  return (
    <Sheet open tall onClose={onClose} title={item.title}
      footer={(
        <>
          {was && <Button variant="danger" disabled={busy} onClick={() => save(null)}>Stop following</Button>}
          <span style={{ flex: 1 }} />
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!names.length || busy} onClick={() => save({ names, any })}>{was ? 'Save' : 'Connect'}</Button>
        </>
      )}>
      <p className="fin-help">{pay ? 'Payments to' : 'Money from'} the names you tick {pay ? 'log themselves' : 'logs itself'} under Payments. What you wrote there yourself stays as it is.</p>
      <h3 className="fin-sheet-h">{pay ? 'Paid to' : 'Comes from'}</h3>
      <ul className="fin-ties">
        {shown.map((n) => {
          const on = names.some((x) => x.key === n.key);
          return (
            <li key={n.key} className="fin-part">
              <button type="button" className="fin-mini" onClick={() => flip(n)}>
                <span className="fin-mini-body"><span className="fin-mini-name">{n.name}</span>{n.hits ? <small>{n.hits} of {n.count} match what you wrote</small> : null}</span>
              </button>
              <Checkbox checked={on} onChange={() => flip(n)} label={n.name} />
            </li>
          );
        })}
      </ul>
      <Field label="Someone else">
        <Picker value="" placeholder="Pick a name" aria-label="Add a name" onChange={(e) => { const n = all.find((x) => x.key === e.target.value); if (n && !names.some((x) => x.key === n.key)) flip(n); }}
          options={all.map((x) => ({ value: x.key, label: x.name }))} />
      </Field>
      <OptionRow title={pay ? 'Everything I send them is for this' : 'Everything they send is for this'}
        hint={any ? 'Any amount, in as many parts as it takes.' : `Only exactly ${fmt(item.data.amount)}, while a month is unpaid. Other amounts are left alone.`}
        control={<Toggle checked={any} onChange={setAny} label="Everything is for this" />} />

      <h3 className="fin-sheet-h">What this does</h3>
      <ul className="fin-turn" aria-live="polite">
        {linked > 0 && <li>{linked} {linked === 1 ? 'entry is' : 'entries are'} tied to bank transactions already.</li>}
        <li>{p.joined.length ? `${p.joined.length} of the entries you wrote ${p.joined.length === 1 ? 'is' : 'are'} tied to their bank transactions.` : 'None of the entries you wrote match a new bank transaction.'}</li>
        {p.joined.filter((j) => j.txns.length > 1).map((j) => (
          <li key={j.entry.id}>{longDay(j.entry.data.date)}: your {fmt(j.entry.data.amount)} is {j.txns.map((t) => `${fmt(t.data.mvr)} (${shortDay(t.data.date)})`).join(' + ')}.</li>
        ))}
        {p.typed.length > 0 && <li>{p.typed.length} you wrote {p.typed.length === 1 ? 'has' : 'have'} no bank transaction here (cash, or before your statements) and stay{p.typed.length === 1 ? 's' : ''}.</li>}
        {p.add.length + p.ask.length > 0 && <li>{p.add.length + p.ask.length} not written yet: untick any that isn’t for this.</li>}
      </ul>
      {p.add.length + p.ask.length > 0 && (
        <ul className="fin-ties">
          {[...p.add, ...p.ask.map((t) => ({ t }))].map(({ t, allocations }) => (
            <li key={t.id} className="fin-part">
              <MiniTxn fin={fin} t={t} note={allocations ? `for ${allocations.map((a) => monthLabel(a.month)).join(', ')}` : 'no month open: asked about after'} />
              <Checkbox checked={!no.includes(t.id)} onChange={(on) => setNo((l) => (on ? l.filter((x) => x !== t.id) : [...l, t.id]))} label={`${t.title} ${fmt(t.data.mvr)}`} />
            </li>
          ))}
        </ul>
      )}
    </Sheet>
  );
}

/* ----------------------------------- asks ---------------------------------- */

const SHOWN = 3;

/** Transfers that look like a repayment or a monthly payment but aren't sure: yes or no. */
export function Asks({ fin }) {
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState('');
  const list = useMemo(() => [
    ...syncPay(fin).asks.map(({ t, item }) => ({ key: `p${t.id}`, t, text: `Is this for ${item.title}?`, yes: () => savePay(fin, t, item), no: () => saveUnpay(fin, t, item.id) })),
    ...repaymentAsks(fin).map(({ t, debt }) => ({
      key: `d${t.id}`, t, text: debt.data.dir === 'get' ? `Is ${debt.data.person} paying you back? ${fmt(debt.sum.left)} left.` : `Is this returning what you owe ${debt.data.person}? ${fmt(debt.sum.left)} left.`,
      yes: () => addRepayments(fin, debt, [{ txnId: t.id }]), no: () => notRepayment(fin, debt, t.id),
    })),
  ], [fin]);
  if (!list.length) return open ? <TxnSheet fin={fin} id={open} onClose={() => setOpen('')} /> : null;
  return (
    <Card className="fin-card fin-settle">
      <h2 className="fin-card-title"><HelpCircle size={15} /> {list.length === 1 ? 'One to confirm' : `${list.length} to confirm`}</h2>
      <ul>
        {(all ? list : list.slice(0, SHOWN)).map((a) => (
          <li key={a.key}>
            <button type="button" className="fin-settle-what" onClick={() => setOpen(a.t.id)}>
              {a.text}<small>MVR {fmt(mvrOf(a.t.data, fin.settings).value)} {a.t.data.dir === 'in' ? 'from' : 'to'} {displayName(a.t.title)} · {longDay(a.t.data.date)} · #{fin.refs.get(a.t.id)}</small>
            </button>
            <span className="fin-settle-acts">
              <Button size="sm" variant="outline" onClick={a.yes}>Yes</Button>
              <Button size="sm" variant="outline" onClick={a.no}>No</Button>
            </span>
          </li>
        ))}
      </ul>
      {list.length > SHOWN && <button type="button" className="fin-link fin-more" onClick={() => setAll((x) => !x)}>{all ? 'Show fewer' : `Show all ${list.length}`}</button>}
      {open && <TxnSheet fin={fin} id={open} onClose={() => setOpen('')} />}
    </Card>
  );
}
