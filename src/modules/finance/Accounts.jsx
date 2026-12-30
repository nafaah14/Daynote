import { useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, Pencil, Upload, CheckCircle2, ArrowRight, Landmark, CreditCard, PiggyBank, Wallet, Scale } from 'lucide-react';
import { Card, Sheet, Button, Field, Input, Select } from '../../core/ui/components';
import { Suggest } from '../../core/ui/suggest';
import { CAT, pickableFor } from './categories';
import { KINDS, CASH, positions, compare, looseCards, nowParts, keyFor, haveText, signed, inMvr } from './balance';
import { fmt, shortDay } from './money';
import { maybeYours } from './review';
import {
  moves as movesFor, saveAccount, addAccount, correctBalance, markBalanceChecked, addMissing, addMove, answerName,
} from './store';
import { AskClaude } from './Pinned';
import { TxnSheet } from './Txn';
import { cardStatus, statementDay } from './cards';
import { billText } from './CardOwed';

const KIND_ICON = { bank: Landmark, savings: PiggyBank, card: CreditCard, cash: Wallet };
const BANKS = ['MIB', 'BML'];
const hasStatement = (a) => a.kind !== 'cash';
const usd = (a) => a.currency === 'USD';
/** "1,234.50" → 1234.5; null when it isn't a number. */
const typed = (s) => {
  const t = String(s ?? '').replace(/[,\s]/g, '').replace('−', '-');
  return t !== '' && Number.isFinite(Number(t)) ? Math.round(Number(t) * 100) / 100 : null;
};
const Money = ({ n, plus }) => <span className={`fin-acc-money ${n < 0 ? 'is-neg' : ''}`}>{plus && n > 0 ? '+' : ''}{signed(n)}</span>;

/**
 * Accounts: what each holds now and how far its statement goes, a check of that against what
 * the bank shows, and the money moved between them. How a balance is worked out is balance.js.
 */
export default function Accounts({ fin, picked, onPick }) {
  const nav = useNavigate();
  const ctx = fin.settings.accounts;
  const pos = useMemo(() => positions(ctx, fin.txns, fin.settings), [ctx, fin]);
  const loose = useMemo(() => looseCards(ctx, fin.txns), [ctx, fin]);
  const [edit, setEdit] = useState(null); // an account, or { new: true, kind, last4 }
  const [open, setOpen] = useState(null); // a transaction
  const checkRef = useRef(null);
  const acc = pos.accounts.find((a) => a.key === picked) || pos.accounts[0] || null;
  const closed = ctx.list.filter((a) => a.closed);

  const check = (key) => {
    onPick(key);
    // On a phone the check is further down the page; on a computer it is already on screen.
    requestAnimationFrame(() => {
      checkRef.current?.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      checkRef.current?.querySelector('input')?.focus({ preventScroll: true });
    });
  };

  return (
    <div className="fin-accounts">
      <Card className="fin-card fin-have">
        <div>
          <span className="fin-help">You have now</span>
          <span className="fin-have-n"><small>MVR</small> {signed(pos.total)}</span>
          <span className="fin-help">{haveText(pos)}</span>
        </div>
        <Button variant="primary" onClick={() => setEdit({ new: true })}><Plus size={15} /> Add an account</Button>
      </Card>

      {loose.length > 0 && <LooseCards fin={fin} cards={loose} onNewCard={(last4) => setEdit({ new: true, kind: 'card', last4 })} />}

      {pos.accounts.length > 0 && (
        <ul className="fin-acc-list">
          {pos.accounts.map((a) => (
            <AccountCard key={a.key} a={a} card={a.kind === 'card' ? cardStatus(fin, a.key) : null} onPending={() => nav(`/finance?tab=transactions&account=${encodeURIComponent(a.key)}`)} on={a.key === acc?.key} onCheck={() => check(a.key)} onEdit={() => setEdit(a)}
              onUpload={() => nav(`/finance/import?account=${encodeURIComponent(a.key)}`)} />
          ))}
        </ul>
      )}

      <div className="fin-acc-cols">
        {acc && (
          <div ref={checkRef} className="fin-acc-check">
            <CheckBalance key={acc.key} fin={fin} acc={acc} onOpen={setOpen}
              onUpload={() => nav(`/finance/import?account=${encodeURIComponent(acc.key)}`)} />
          </div>
        )}
        <Between fin={fin} accounts={pos.accounts} onOpen={setOpen} />
      </div>

      {closed.length > 0 && (
        <p className="fin-help">Closed: {closed.map((a, i) => (
          <span key={a.key}>{i ? ', ' : ''}<button type="button" className="fin-link" onClick={() => setEdit(a)}>{a.name}</button></span>
        ))}</p>
      )}

      {edit && <AccountSheet fin={fin} acc={edit.new ? null : edit} start={edit} onClose={() => setEdit(null)} />}
      {open && <TxnSheet fin={fin} id={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

const sinceText = (a) => (a.since.length ? `${a.since.length} not on it yet` : 'Nothing since');

function AccountCard({ a, card, onPending, on, onCheck, onEdit, onUpload }) {
  const Icon = KIND_ICON[a.kind] || Landmark;
  return (
    <li className={`card fin-acc ${on ? 'is-on' : ''}`}>
      <div className="fin-acc-top">
        <Icon size={17} aria-hidden />
        <span className="fin-acc-name">{a.name}<small>{a.name !== a.key ? a.key : KINDS.find((k) => k.id === a.kind)?.label}</small></span>
        <button type="button" className="icon-btn" aria-label={`Edit ${a.name}`} title="Edit" onClick={onEdit}><Pencil size={14} /></button>
      </div>
      {a.balance != null
        ? <span className="fin-acc-n">{usd(a) && <small>USD </small>}<Money n={a.balance} />{usd(a) && <small className="fin-in-mvr">MVR {signed(a.mvr)}</small>}</span>
        : <span className="fin-acc-n is-none">No balance yet</span>}
      {card?.owed > 0 && (
        <span className="fin-acc-due">
          {card.bills.filter((b) => b.left > 0).reverse().map((b) => <span key={b.close} className={b.late ? 'is-late' : ''}>{billText(b, a.currency)}</span>)}
          <button type="button" className="fin-link" onClick={onPending}>{card.pending.length === 1 ? 'See what it’s for' : `See the ${card.pending.length} to pay`}</button>
        </span>
      )}
      <span className="fin-acc-when">
        {a.statementTo ? (
          <>
            <span>Statement to <strong>{shortDay(a.statementTo)}</strong>{a.old && <span className="fin-acc-old">Old</span>}</span>
            <span>{sinceText(a)}</span>
          </>
        ) : (
          <>
            <span>{a.anchor ? <>From your balance on <strong>{shortDay(a.anchor.date)}</strong></> : 'No statement yet'}</span>
            <span>{a.anchor ? `${a.since.length || 'Nothing'} since` : 'Type what it shows to start'}</span>
          </>
        )}
      </span>
      <span className="fin-acc-acts">
        <Button size="sm" variant="outline" onClick={onCheck}>{a.kind === 'cash' ? 'Count it' : 'Check balance'}</Button>
        {hasStatement(a) && <Button size="sm" variant="outline" onClick={onUpload}><Upload size={14} /> Upload</Button>}
      </span>
    </li>
  );
}

/**
 * What the bank shows against what Daybook works out. When they differ: how much went missing
 * and which way, since when to look, what was added since, and three ways on — add the missing
 * one, bring a newer statement, or take the bank's number.
 */
function CheckBalance({ fin, acc, onOpen, onUpload }) {
  const [shown, setShown] = useState('');
  const [adding, setAdding] = useState(false);
  const [done, setDone] = useState(null);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const n = typed(shown);
  // On a credit card you type what you owe, as the bank writes it; it is held as a minus.
  const owes = acc.kind === 'card';
  const value = n == null ? null : owes ? -n : n;
  const cur = acc.currency;
  const none = acc.balance == null;
  const c = value == null || none ? null : compare(acc, value);
  const who = acc.kind === 'cash' ? 'you have' : 'the bank shows';

  const run = async (fn, text) => {
    setBusy(true);
    try { await fn(); setDone(text); setShown(''); setAdding(false); } finally { setBusy(false); }
  };

  return (
    <Card className="fin-card">
      <h2 className="fin-card-title"><Scale size={15} /> {acc.kind === 'cash' ? 'Count your cash' : `Check balance: ${acc.name}`}</h2>
      <div className="fin-check-nums">
        <Field label={owes ? `What you owe (${cur})` : acc.kind === 'cash' ? 'What you have' : 'What the bank shows'}>
          <Input inputMode="decimal" value={shown} placeholder="0.00" onChange={(e) => { setShown(e.target.value); setDone(null); setAdding(false); }} />
        </Field>
        <span className="fin-check-num"><span>Daybook says</span><strong>{none ? '—' : signed(owes ? -acc.balance || 0 : acc.balance)}</strong></span>
        <span className="fin-check-num"><span>Difference</span><strong className={c?.diff ? 'is-off' : ''}>{c ? signed(owes ? -c.diff || 0 : c.diff) : '—'}</strong></span>
      </div>

      <div className="fin-check-say" aria-live="polite">
        {done ? <p className="fin-check-ok"><CheckCircle2 size={16} /> {done}</p>
          : none ? <p>Type the balance {who} and save it: Daybook counts from there.</p>
            : !c ? <p>Type the balance {who}. If it doesn’t match, Daybook tells you from which day to look.{acc.checkedAt ? ` Last checked ${shortDay(acc.checkedAt.slice(0, 10))}.` : ''}</p>
              : c.diff === 0 ? <p className="fin-check-ok"><CheckCircle2 size={16} /> It matches.</p>
                : (
                  <>
                    <p><strong>{cur} {fmt(c.amount)} {c.dir === 'out' ? 'more went out' : 'more came in'} than Daybook knows about.</strong></p>
                    {c.suspect
                      ? <p>That is exactly “{c.suspect.t.title}” ({shortDay(c.suspect.date)}). It may not have gone through, or be in twice. <button type="button" className="fin-link" onClick={() => onOpen(c.suspect.t.id)}>Open it</button></p>
                      : acc.from && <p>{acc.statementTo ? `Your statement goes to ${shortDay(acc.statementTo)}` : `You gave the balance on ${shortDay(acc.from)}`}, so look at your bank from that day on.</p>}
                  </>
                )}
      </div>

      {none && value != null && (
        <div className="fin-actions"><Button variant="primary" disabled={busy} onClick={() => run(() => correctBalance(fin, acc.key, value), 'Saved. Daybook counts from here.')}>Save this balance</Button></div>
      )}
      {c?.diff === 0 && !done && (
        <div className="fin-actions"><Button variant="outline" disabled={busy} onClick={() => run(() => markBalanceChecked(fin, acc.key), 'Checked today: it matched.')}>Mark as checked</Button></div>
      )}
      {c && c.diff !== 0 && !adding && (
        <div className="fin-actions">
          <Button variant="primary" onClick={() => setAdding(true)}>Add the missing {fmt(c.amount)}</Button>
          {hasStatement(acc) && <Button variant="outline" onClick={onUpload}>Upload a newer statement</Button>}
          <Button variant="outline" disabled={busy} onClick={() => run(() => correctBalance(fin, acc.key, value), 'Balance corrected. Daybook counts from here.')}>Just correct the balance</Button>
        </div>
      )}
      {adding && c && (
        <MissingForm fin={fin} acc={acc} c={c} busy={busy} onCancel={() => setAdding(false)}
          onAdd={({ other, ...m }) => run(() => (other
            ? addMove(fin, { from: c.dir === 'out' ? acc.key : other, to: c.dir === 'out' ? other : acc.key, amount: inMvr(c.amount, acc.currency), date: m.date })
            : addMissing(fin, acc, { dir: c.dir, amount: c.amount, ...m })), `Added. ${acc.name} is now ${signed(value)}.`)} />
      )}

      <div className="fin-actions"><button type="button" className="fin-link" onClick={() => setAsking(true)}>Something doesn’t add up? Ask Claude</button></div>
      {asking && <AskClaude fin={fin} account={acc.key} shows={value ?? undefined} onClose={() => setAsking(false)} />}

      {acc.since.length > 0 && (
        <>
          <h3 className="fin-review-h">{acc.statementTo ? 'Not on your statement yet' : 'Since that balance'}</h3>
          <ul className="fin-list fin-since">
            {acc.since.slice(0, 30).map((r) => (
              <li key={`${r.t.id}${r.virtual ? 'v' : ''}`}>
                <button type="button" className="fin-list-row" onClick={() => onOpen(r.t.id)}>
                  <span className="fin-list-name">{r.t.title}<small>{shortDay(r.date)} · {how(r)}</small></span>
                  <span className="fin-list-amt"><Money n={r.delta} plus /></span>
                </button>
              </li>
            ))}
          </ul>
          {acc.since.length > 30 && <p className="fin-help">and {acc.since.length - 30} more</p>}
        </>
      )}
    </Card>
  );
}

const how = (r) => (r.t.data.toCard ? 'credit card payment' : r.virtual || r.t.data.own || r.t.data.ownAuto ? 'between your accounts'
  : (r.t.data.sources || []).includes('sms') ? 'from SMS' : 'added by you');

function MissingForm({ fin, acc, c, busy, onAdd, onCancel }) {
  const today = nowParts().date;
  const [name, setName] = useState('');
  const [date, setDate] = useState(today);
  const [other, setOther] = useState('');
  const [cat, setCat] = useState('');
  const names = useMemo(() => [...new Set(fin.txns.map((t) => t.title))].sort((a, b) => a.localeCompare(b)), [fin]);
  const out = c.dir === 'out';
  // Your other accounts this could have gone to, or come from. Cash is offered before it exists.
  const all = fin.settings.accounts.list.filter((a) => !a.closed && a.key !== acc.key);
  const mine = out && acc.key !== CASH && !all.some((a) => a.key === CASH) ? [...all, { key: CASH, name: CASH }] : all;
  const early = acc.from && date < acc.from;
  return (
    <div className="fin-missing">
      <Field label={out ? 'To one of your accounts?' : 'From one of your accounts?'} hint={other ? 'Recorded on both accounts.' : undefined}>
        <Select value={other} onChange={(e) => setOther(e.target.value)}>
          <option value="">{out ? 'No, it was paid to someone' : 'No, someone sent it'}</option>
          {mine.map((a) => <option key={a.key} value={a.key}>{a.name}</option>)}
        </Select>
      </Field>
      {!other && (
        <>
          <Field label={out ? 'Where it went' : 'Where it came from'} hint="Leave it empty if you don’t know yet. When a statement shows it, the two join.">
            <Suggest value={name} onChange={setName} options={names} autoFocus />
          </Field>
          <Field label="Category">
            <Select value={cat} onChange={(e) => setCat(e.target.value)}>
              <option value="">Work it out from the name</option>
              {pickableFor(c.dir).map((x) => <option key={x.id} value={x.id}>{CAT[x.id].label}</option>)}
            </Select>
          </Field>
        </>
      )}
      <Field label="Day" hint={early ? `Pick ${shortDay(acc.from)} or later: the balance is known up to there.` : undefined}>
        <Input type="date" value={date} min={acc.from || undefined} max={today} onChange={(e) => setDate(e.target.value)} />
      </Field>
      <div className="fin-actions">
        <Button variant="primary" disabled={busy || !date || early} onClick={() => onAdd({ name, date, cat, other })}>Add {fmt(c.amount)}</Button>
        <Button onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  );
}

/** Cards in the SMS that aren't on an account: until they are, what they paid isn't in a balance. */
function LooseCards({ fin, cards, onNewCard }) {
  const banks = fin.settings.accounts.list.filter((a) => a.kind !== 'card' && a.kind !== 'cash' && !a.closed);
  const pick = (no, v) => {
    if (v === 'new') return onNewCard(no);
    if (v) saveAccount(fin, v, { cards: [...new Set([...(fin.settings.accounts.byKey.get(v)?.cards || []), no])] });
  };
  return (
    <Card className="fin-card fin-loose">
      <h2 className="fin-card-title"><CreditCard size={15} /> Which account are these cards on?</h2>
      <p className="fin-help">Your SMS name these cards. What they pay comes off a balance once Daybook knows the account.</p>
      <ul>
        {cards.map((c) => (
          <li key={c.card}>
            <span className="fin-list-name">Card ··{c.card}<small>{c.count} payment{c.count === 1 ? '' : 's'}, last {shortDay(c.last)}</small></span>
            <Select value="" aria-label={`Account of card ${c.card}`} onChange={(e) => pick(c.card, e.target.value)}>
              <option value="">Pick…</option>
              {banks.map((a) => <option key={a.key} value={a.key}>{`Debit card of ${a.name}`}</option>)}
              <option value="new">It’s a credit card</option>
            </Select>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** Moves between the accounts, newest first (ones not settled are pinned above, Pinned.jsx), and names that may be you. */
function Between({ fin, accounts, onOpen }) {
  const list = useMemo(() => movesFor(fin), [fin]);
  const ask = useMemo(() => maybeYours(fin), [fin]);
  const [all, setAll] = useState(false);
  const [adding, setAdding] = useState(false);
  const at = fin.settings.accounts.byKey;
  const name = (k) => at.get(k)?.name || 'Not known';
  const shown = all ? list.slice(0, 200) : list.slice(0, 6);
  return (
    <Card className="fin-card">
      <h2 className="fin-card-title">Between your accounts
        {accounts.length > 1 && <button type="button" className="fin-link" onClick={() => setAdding(true)}>Add a move</button>}
      </h2>
      <p className="fin-help">Matched on their own. They change each balance, never what you spent or what came in.</p>
      {list.length === 0 ? <p className="fin-empty">No moves yet.</p> : (
        <ul className="fin-list">
          {shown.map((m) => (
            <li key={m.t.id} className="fin-move">
              <button type="button" className="fin-list-row" onClick={() => onOpen(m.t.id)}>
                <span className="fin-list-name">
                  <span className="fin-move-way">{name(m.from)} <ArrowRight size={13} aria-label="to" /> {name(m.to)}</span>
                  <small>{shortDay(m.date)}{m.from && m.to ? '' : ` · ${m.t.title}`}</small>
                </span>
                <span className="fin-list-amt">{fmt(m.amount)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {list.length > 6 && <button type="button" className="fin-link fin-more" onClick={() => setAll((x) => !x)}>{all ? 'Show fewer' : `Show all ${list.length}`}</button>}

      {ask.length > 0 && (
        <div className="fin-ask">
          <strong>Is “{ask[0].party}” you?</strong>
          <span className="fin-help">{ask[0].count} transfer{ask[0].count === 1 ? '' : 's'}, MVR {fmt(ask[0].total)}, last {shortDay(ask[0].last.data.date)}. The name is close to yours, and it counts as {ask[0].last.data.dir === 'in' ? 'money in' : 'spending'} now.</span>
          <span className="fin-actions">
            <Button size="sm" variant="outline" onClick={() => answerName(fin, ask[0].party, true)}>Yes, my account</Button>
            <Button size="sm" variant="outline" onClick={() => answerName(fin, ask[0].party, false)}>No, someone else</Button>
          </span>
        </div>
      )}
      {adding && <MoveSheet fin={fin} accounts={accounts} onClose={() => setAdding(false)} />}
    </Card>
  );
}

function MoveSheet({ fin, accounts, onClose }) {
  const today = nowParts().date;
  const [from, setFrom] = useState(accounts[0].key);
  const [to, setTo] = useState(accounts[1].key);
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(today);
  const [busy, setBusy] = useState(false);
  const n = typed(amount);
  const ok = n > 0 && from !== to && date;
  const save = async () => {
    setBusy(true);
    try { await addMove(fin, { from, to, amount: n, date }); onClose(); } finally { setBusy(false); }
  };
  return (
    <Sheet open onClose={onClose} title="Move between accounts"
      footer={(<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={busy || !ok} onClick={save}>Add</Button></>)}>
      <Field label="Amount (MVR)"><Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" autoFocus /></Field>
      <div className="fin-row-2">
        <Field label="From"><Select value={from} onChange={(e) => setFrom(e.target.value)}>{accounts.map((a) => <option key={a.key} value={a.key}>{a.name}</option>)}</Select></Field>
        <Field label="To"><Select value={to} onChange={(e) => setTo(e.target.value)}>{accounts.map((a) => <option key={a.key} value={a.key}>{a.name}</option>)}</Select></Field>
      </div>
      <Field label="Day" hint="Only needed when your statements won’t show it, or not yet. When they do, the two join.">
        <Input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} />
      </Field>
    </Sheet>
  );
}

function AccountSheet({ fin, acc, start, onClose }) {
  const at = fin.settings.accounts;
  const [kind, setKind] = useState(acc?.kind || start.kind || 'bank');
  const [bank, setBank] = useState(acc?.bank || 'MIB');
  const [currency, setCurrency] = useState('USD');
  const [last4, setLast4] = useState(acc?.last4 || start.last4 || '');
  const [name, setName] = useState(acc && acc.name !== acc.key ? acc.name : '');
  const [balance, setBalance] = useState('');
  const dayNow = acc?.kind === 'card' ? String(statementDay(at.byKey.get(acc.key), fin.txns)) : '10';
  const [stDay, setStDay] = useState(dayNow);
  const [cards, setCards] = useState(() => [...at.cardOwner].filter(([, k]) => k === acc?.key).map(([no]) => no));
  const [busy, setBusy] = useState(false);
  const had = useMemo(() => [...at.cardOwner].filter(([, k]) => k === acc?.key).map(([no]) => no), [at, acc]);
  const cash = kind === 'cash';
  const key = keyFor(kind, bank, last4);
  const taken = !acc && at.byKey.has(key);
  const n = typed(balance);
  const ok = acc || ((cash || /^\d{4}$/.test(last4)) && !taken && (balance.trim() === '' || n != null));
  const every = [...new Set(fin.txns.map((t) => t.data.card).filter(Boolean))].sort();
  const kinds = acc ? KINDS.filter((k) => (acc.kind === 'cash' || acc.kind === 'card' ? k.id === acc.kind : k.id === 'bank' || k.id === 'savings')) : KINDS.filter((k) => k.id !== 'cash' || !at.byKey.has(CASH));

  const save = async (patch = {}) => {
    setBusy(true);
    try {
      if (acc) {
        const changed = cards.join() !== had.join();
        await saveAccount(fin, acc.key, { name: name.trim() || acc.key, kind, ...(changed ? { cards } : {}), ...(stDay !== dayNow ? { stDay: Number(stDay) } : {}), ...patch });
      } else await addAccount(fin, { kind, bank, last4, currency: kind === 'card' ? currency : 'MVR', name: name.trim(), balance: n == null ? null : kind === 'card' ? -n : n });
      onClose();
    } finally { setBusy(false); }
  };

  return (
    <Sheet open onClose={onClose} title={acc ? acc.name : 'Add an account'}
      footer={(
        <>
          {acc && <Button disabled={busy} onClick={() => save({ closed: !acc.closed })}>{acc.closed ? 'Open again' : 'Close account'}</Button>}
          <span style={{ flex: 1 }} />
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={() => save()} disabled={busy || !ok}>{acc ? 'Save' : 'Add'}</Button>
        </>
      )}>
      {kinds.length > 1 && (
        <div className="segmented fin-kind" role="radiogroup" aria-label="Kind of account">
          {kinds.map((k) => (
            <button key={k.id} type="button" role="radio" aria-checked={kind === k.id} className={`segment ${kind === k.id ? 'is-on' : ''}`} onClick={() => setKind(k.id)}>{k.label}</button>
          ))}
        </div>
      )}
      {!acc && !cash && (
        <div className="fin-row-2">
          <Field label="Bank">
            <Select value={bank} onChange={(e) => setBank(e.target.value)}>{BANKS.map((b) => <option key={b} value={b}>{b}</option>)}</Select>
          </Field>
          <Field label={kind === 'card' ? 'Last 4 digits of the card' : 'Last 4 digits'} hint={taken ? 'That one is here already.' : undefined}>
            <Input inputMode="numeric" maxLength={4} value={last4} onChange={(e) => setLast4(e.target.value.replace(/\D/g, '').slice(0, 4))} placeholder="1234" />
          </Field>
        </div>
      )}
      <Field label="Name" hint={acc ? `On statements and transactions it stays ${acc.key}.` : undefined}>
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={acc?.key || (cash ? CASH : kind === 'card' ? 'Credit card' : kind === 'savings' ? 'Savings' : 'Salary account')} />
      </Field>
      {!acc && kind === 'card' && (
        <Field label="Billed in">
          <Select value={currency} onChange={(e) => setCurrency(e.target.value)}><option value="USD">USD</option><option value="MVR">MVR</option></Select>
        </Field>
      )}
      {acc?.kind === 'card' && (
        <Field label="Statement day" hint="The day its statement closes each month. It’s to be paid by the end of that month.">
          <Select value={stDay} onChange={(e) => setStDay(e.target.value)}>{Array.from({ length: 31 }, (_, i) => <option key={i} value={String(i + 1)}>{i + 1}</option>)}</Select>
        </Field>
      )}
      {!acc && (
        <Field label={kind === 'card' ? `What you owe on it now (${currency})` : cash ? 'What you have now (MVR)' : 'Balance now (MVR)'}
          hint={cash ? 'Cash you take out still counts as spent. Open the withdrawal and choose Put in Cash to add it here.'
            : kind === 'card' ? `${currency === 'USD' && n ? `MVR ${fmt(inMvr(n, 'USD'))}. ` : ''}Paying it from your bank then counts as a move, not as spending.` : 'Leave it empty if you’ll upload a statement.'}>
          <Input inputMode="decimal" value={balance} onChange={(e) => setBalance(e.target.value)} placeholder="0.00" />
        </Field>
      )}
      {acc && !cash && acc.kind !== 'card' && every.length > 0 && (
        <div className="fin-learned">
          <span className="eyebrow">Debit cards on it</span>
          <span className="fin-chips">
            {every.map((no) => {
              const on = cards.includes(no);
              return <button key={no} type="button" aria-pressed={on} className={`fin-card-pick ${on ? 'is-on' : ''}`} onClick={() => setCards((x) => (on ? x.filter((y) => y !== no) : [...x, no]))}>··{no}</button>;
            })}
          </span>
        </div>
      )}
      {acc && <p className="fin-help">{acc.closed ? 'Closed: not in your total.' : 'Closing takes it out of your total. Its transactions stay.'}</p>}
    </Sheet>
  );
}
