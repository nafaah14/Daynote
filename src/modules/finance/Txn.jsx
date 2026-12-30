import { useMemo, useState } from 'react';
import {
  Search, Trash2, Users, ArrowLeft, ArrowLeftRight, ArrowDownLeft, ArrowUpRight, Repeat2, Copy, Check, AlertTriangle, Link2, ChevronRight, HandCoins, CalendarCheck,
} from 'lucide-react';
import { Sheet, Button, Field, Input, Select, Toggle, OptionRow, Checkbox } from '../../core/ui/components';
import { Picker } from '../../core/ui/picker';
import { CAT, CARD_PAY, pickableFor, autoCategory, displayName, merchantKey, resolveCat } from './categories';
import { isOwn, mvrOf, countedOf, counts, fmt, scopeOf, scopeLabel, rateFor, isPassed, leftOutWhy, dayLabel, shortDay } from './money';
import { setRule, saveSettings, setPassOk, ensureCash, removeTxn, saveTie, saveUntie, saveTurn, writeAnd, saveUnpay, savePay, outOfDebt, addRepayments } from './store';
import { CASH, OUTSIDE, isWithdrawal, keyOf, otherOf, isCardKey, positions, signed, nowParts } from './balance';
import { Amount, MiniTxn } from './ui';
import { OWN_WHY } from './review';
import SplitSheet from './SplitSheet';
import { paysForOf } from './split';
import { tiesOf, sidesFor, moveSide, release, turnRound } from './ties';
import { unsettled, moveText } from './settle';
import { SettleActs, namer } from './SettleActs';
import { entryOf, dirOf } from './payties';
import { isOpen } from './debts';
import { clearedOf } from './cards';
import { monthLabel } from '../../core/paymentsLedger';
import { DebtSheet, DebtView, ConnectSheet } from './Owed';

const TIE = {
  move: { icon: ArrowLeftRight, out: 'Arrived as', in: 'Left as' },
  pays: { icon: ArrowUpRight, in: 'Pays back', out: 'Pays back' },
  paidBy: { icon: ArrowDownLeft, in: 'Paid back by', out: 'Paid back by' },
  cancels: { icon: Repeat2, out: 'Came in as', in: 'Went out as' },
};
const HOW = { you: 'tied by you', number: 'same transfer number', match: 'matched by amount and day' };

/** Its short number; tapping copies it. */
function Ref({ value }) {
  const [done, setDone] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`#${value}`);
      setDone(true);
      setTimeout(() => setDone(false), 1500);
    } catch { /* ignore */ }
  };
  return (
    <button type="button" className="fin-ref" onClick={copy} title="Copy its number" aria-label={`Number ${value}, copy`}>
      #{value} {done ? <Check size={12} /> : <Copy size={12} />}
    </button>
  );
}

/** "To BML ··5001" for a move between your accounts whose other end is known; else its name. */
function titleFor(fin, t) {
  if (!isOwn(t.data)) return t.title;
  const ctx = fin.settings.accounts;
  const side = moveSide(fin, t.id);
  const key = side ? keyOf(side.data, ctx) || side.data.account : otherOf(t.data, ctx);
  return key ? `${t.data.dir === 'out' ? 'To' : 'From'} ${namer(fin)(key)}` : t.title;
}

/** What it's in besides other transactions: something owed, or a monthly payment (null when neither). */
export function placeOf(fin, t) {
  const debt = fin.debts.find((d) => d.id === fin.debtOf.get(t.id)?.id);
  if (debt) {
    const first = debt.data.txnId === t.id;
    const get = debt.data.dir === 'get';
    return {
      kind: 'debt', debt, name: debt.data.person,
      label: first ? (get ? 'To get back from' : 'To return to') : get ? 'Paid back by' : 'Returned to',
      sub: `${fmt(debt.sum.got)} of ${fmt(debt.data.amount)} paid${isOpen(debt) ? ` · ${fmt(debt.sum.left)} left` : ' · settled'}`,
    };
  }
  const entry = entryOf(fin).get(t.id);
  const item = entry && fin.payItems.find((i) => i.id === entry.data.itemId);
  if (!item) return null;
  const months = (entry.data.allocations || []).map((x) => monthLabel(x.month)).join(', ');
  return {
    kind: 'pay', item, entry, name: item.title, label: 'Monthly payment',
    sub: [months && `for ${months}`, entry.data.txns.length > 1 && `one of ${entry.data.txns.length} parts of ${fmt(entry.data.amount)}`, entry.data.auto ? 'logged from this' : 'tied to your entry', !item.data.match && 'tap to follow later ones'].filter(Boolean).join(' · '),
  };
}

/** The transaction's name and the line saying what it's tied to, for the list. */
export function listText(fin, t) {
  const ties = tiesOf(fin).get(t.id) || [];
  const [x] = ties;
  const place = x ? null : placeOf(fin, t);
  return {
    title: titleFor(fin, t),
    cancels: x?.kind === 'cancels',
    tie: x ? `${TIE[x.kind][t.data.dir]} #${fin.refs.get(x.t.id)} · ${x.t.title} · ${shortDay(x.t.data.date)}${ties.length > 1 ? ` · and ${ties.length - 1} more` : ''}` : place ? `${place.label} ${place.name} · ${place.sub}` : '',
  };
}

/**
 * One transaction: what it is, what it's tied to (the other side of a move, a split, money back),
 * its details and how it counts. Edits wait for Save; ties, turning it round and deleting are each
 * a step of their own that says what will happen. Tapping a tied one opens it here.
 */
export function TxnSheet({ fin, id: startId, onClose }) {
  const [trail, setTrail] = useState([startId]);
  const id = trail[trail.length - 1];
  const t = fin.txns.find((x) => x.id === id);
  // Only what was changed, so a tie made meanwhile shows at once.
  const [edit, setEdit] = useState({});
  const [view, setView] = useState('');
  const [busy, setBusy] = useState(false);
  // Where to go once unsaved changes are saved or dropped.
  const [after, setAfter] = useState(null);
  const issue = useMemo(() => unsettled(fin).find((m) => m.id === id || m.tin?.id === id), [fin, id]);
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
  if (!t) return null;

  const d = t.data;
  const ctx = fin.settings.accounts;
  const set = (patch) => { setAfter(null); setEdit((e) => ({ ...e, ...patch })); };
  const ties = tiesOf(fin).get(id) || [];
  const side = ties.find((x) => x.kind === 'move');
  const place = placeOf(fin, t);
  const { value, est } = mvrOf(d, fin.settings);
  const catNow = resolveCat(d.cat || 'other');
  const cat = edit.cat ?? catNow;
  // What a new category applies to: this one, every payment to here, or only its payments of
  // this amount (rent and the electricity bill both go to STELCO).
  const applyTo = edit.applyTo ?? 'all';
  const own = edit.own ?? isOwn(d);
  const otherNow = d.other || otherOf(d, ctx) || '';
  const other = edit.other ?? otherNow;
  // The category shown: a move has its own two, told apart by where it went.
  const cards = d.dir === 'out' ? ctx.list.filter((a) => a.kind === 'card' && !a.closed && a.key !== keyOf(d, ctx)) : [];
  const farEnd = edit.other ?? (side ? keyOf(side.t.data, ctx) : otherNow);
  const paysCard = d.dir === 'out' ? edit.card || isCardKey(ctx, farEnd) : !!d.toCard;
  const shownCat = own ? (paysCard ? CARD_PAY : 'own') : cat;
  const name = edit.name ?? (d.unknown ? '' : t.title);
  const skip = edit.skip ?? !!d.skip;
  const note = edit.note ?? (d.note || '');
  // The bank's own day is kept in `readDate` once you change it.
  const date = edit.date || d.date;
  const byHand = (d.sources || []).every((s) => s === 'manual');
  const bankDay = byHand ? null : d.readDate || d.date;
  const dateChanged = date !== d.date;
  const mvr = edit.mvr ?? (d.mvr != null ? String(d.mvr) : '');
  const keepRate = edit.keepRate ?? true;
  // The amount it cancels out with, and whether both stay left out or were counted (passOk).
  const partner = fin.txns.find((x) => x.id === (d.passWith || (typeof d.passOk === 'string' ? d.passOk : null)));
  const cancel = edit.cancel ?? isPassed(d);

  const renamed = !!name.trim() && (d.unknown || name.trim() !== t.title);
  const catChanged = cat !== catNow;
  const scope = scopeOf(d);
  const typed = Number(String(mvr).replace(/,/g, '')) || null;
  const mvrChanged = d.fx != null && typed != null && Math.abs(typed - (d.mvr ?? -1)) > 0.004;
  const otherChanged = own && other !== otherNow;
  const ownChanged = own !== isOwn(d) || otherChanged;
  const pairChanged = !!partner && !own && cancel !== isPassed(d);
  const dirty = dateChanged || renamed || catChanged || mvrChanged || ownChanged || pairChanged || skip !== !!d.skip || note.trim() !== (d.note || '');
  const cash = isWithdrawal(d);
  const toCash = own && other === CASH;
  const rateNow = d.fx ? (typed || value) / d.fx : null;

  const save = async () => {
    // Saving is looking at it: To check stops asking.
    let data = { ...d, note: note.trim(), skip, checked: true };
    let rest = [];
    // Another day: the time was for the old one, unless it's back on the bank's.
    if (dateChanged) {
      const back = date === bankDay;
      Object.assign(data, {
        date, dateSet: !back, readDate: back ? null : bankDay,
        time: back ? d.readTime ?? d.time ?? null : null, readTime: back || byHand ? null : d.readTime ?? d.time ?? null,
      });
    }
    if (ownChanged) {
      // Stops being this move, or goes somewhere else: a tie you made no longer holds.
      rest = release(fin.txns, id).filter((x) => x.id !== id);
      // One whose bank message names your account would be a move again at once: your no is kept.
      Object.assign(data, { own: own === !!d.ownAuto && !otherChanged && (own || !d.far) ? null : own, other: (own && other) || null, moveWith: null, settled: false });
      if (toCash) await ensureCash(fin, d.date);
    }
    const title = !renamed ? t.title : names.includes(name) ? name : displayName(name.trim());
    if (renamed) data = { ...data, party: name.trim(), unknown: false, cat: d.catSet ? d.cat : autoCategory({ ...data, party: name.trim(), title }, fin.rules) };
    // Count both halves (each keeps the other's id), or leave both out again.
    if (pairChanged) data.passOk = cancel ? false : partner.id;
    if (mvrChanged) {
      data = { ...data, mvr: Math.round(typed * 100) / 100, mvrSet: true };
      if (keepRate && scope) {
        const rateBy = { ...fin.settings.rateBy, [scope]: { ...(fin.settings.rateBy[scope] || {}), [d.cur]: Math.round((typed / d.fx) * 10000) / 10000 } };
        saveSettings(fin, { rateBy });
      }
    }
    if (catChanged && applyTo !== 'one' && !(d.unknown && !renamed)) {
      // The merchant's rule decides from now on, for this one and every other.
      const rules = setRule(fin, title, cat, applyTo === 'amount' ? data.mvr : null);
      await writeAnd(fin, [...rest, { ...t, title, data: { ...data, cat, catSet: false } }], { rules });
    } else {
      if (catChanged) data = { ...data, cat, catSet: true };
      // Another day can match other transfers.
      if (ownChanged || dateChanged) await writeAnd(fin, [...rest, { ...t, title, data }]);
      else await fin.repo.update(id, { title, data });
    }
    if (pairChanged) await setPassOk(fin, partner, cancel ? false : id);
  };
  const run = async (job, then) => {
    setBusy(true);
    try { await job(); then(); } finally { setBusy(false); }
  };

  const go = (to) => {
    setEdit({});
    setAfter(null);
    if (to.view) setView(to.view);
    else setTrail((l) => (to.back ? l.slice(0, -1) : [...l, to.id]));
  };
  /** Leaves the form: asks first when something in it isn't saved. */
  const leave = (to) => (dirty ? setAfter(to) : go(to));
  const home = () => setView('');
  const remove = () => { removeTxn(fin, t); onClose(); };

  if (view === 'split') return <SplitSheet fin={fin} {...(d.dir === 'out' ? { payments: [id] } : { payments: paysForOf(d), money: id })} onClose={home} />;
  if (view === 'choose') return <ChooseSheet fin={fin} t={t} onView={setView} onClose={home} />;
  if (view === 'owe') return <DebtSheet fin={fin} txn={t} dir={d.dir === 'out' ? 'get' : 'give'} onClose={home} />;
  if (view === 'debt' && place?.debt) return <DebtView fin={fin} debt={place.debt} onClose={home} />;
  if (view.startsWith('connect:')) {
    const item = fin.payItems.find((i) => i.id === view.slice(8));
    if (item) return <ConnectSheet fin={fin} item={item} first={t} onClose={home} />;
  }
  if (view === 'tie') return <TieSheet fin={fin} t={t} onClose={home} />;
  if (view === 'turn') return <TurnSheet fin={fin} t={t} ties={ties} onClose={home} />;
  if (view === 'untie' && side) {
    return (
      <Sheet open onClose={home} title="Not the same move?"
        footer={(
          <>
            <Button onClick={home}>Cancel</Button>
            <Button variant="primary" disabled={busy} onClick={() => run(() => saveUntie(fin, t, side.t), home)}>Untie them</Button>
          </>
        )}>
        <ul className="fin-ties">{[t, side.t].map((x) => <li key={x.id}><MiniTxn fin={fin} t={x} /></li>)}</ul>
        <p className="fin-help">They won’t be matched with each other again. Both stay moves between your accounts. Any that finds no other match is pinned on Finance until you say where it went.</p>
      </Sheet>
    );
  }
  if (view === 'delete') {
    return (
      <Sheet open onClose={home} title={`Delete #${fin.refs.get(id)}?`}
        footer={<><Button onClick={home}>Cancel</Button><Button variant="danger" onClick={remove}><Trash2 size={15} /> Delete</Button></>}>
        {ties.length > 0 && <p className="fin-help">It’s tied to {ties.length === 1 ? 'this one, which stays' : 'these, which stay'}:</p>}
        <ul className="fin-ties">{ties.map((x) => <li key={x.t.id + x.kind}><MiniTxn fin={fin} t={x.t} /></li>)}</ul>
        {place?.kind === 'debt' && <p className="fin-help">It’s in Owed under {place.name}{place.debt.data.txnId === id ? ', which stays there.' : ': what’s left goes back up.'}</p>}
        {place?.kind === 'pay' && <p className="fin-help">{place.entry.data.auto ? `What it logged for ${place.name} in Payments goes too.` : `Your own entry for ${place.name} in Payments stays.`}</p>}
        {ties.length > 0 && <p className="fin-help">A move or money back left without its other side is pinned on Finance until you settle it.</p>}
        <p className="fin-help">You can restore this one from the foot of Transactions.</p>
      </Sheet>
    );
  }

  const why = leftOutWhy(d);
  const state = why ? `Not counted: ${why}` : d.myMvr != null ? `MVR ${fmt(d.myMvr)} of it counts` : d.dir === 'out' ? 'Counts as spending' : 'Counts as money in';
  const onCard = clearedOf(fin, t);
  const inSplit = !!d.split || paysForOf(d).length > 0;

  return (
    <Sheet open onClose={onClose} title={titleFor(fin, t)}
      headerActions={trail.length > 1 && <Button size="sm" onClick={() => leave({ back: true })}><ArrowLeft size={14} /> Back</Button>}
      footer={after ? (
        <>
          <span className="fin-split-count">Save your changes first?</span>
          <Button onClick={() => go(after)}>Don’t save</Button>
          <Button variant="primary" disabled={busy} onClick={() => run(save, () => go(after))}>Save</Button>
        </>
      ) : (
        <>
          <Button variant="danger" onClick={() => (ties.length || place ? leave({ view: 'delete' }) : remove())}><Trash2 size={15} /> Delete</Button>
          <span style={{ flex: 1 }} />
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={() => run(save, onClose)} disabled={busy}>Save</Button>
        </>
      )}>
      <div className="fin-txn">
        <div className="fin-txn-top">
          <div className="fin-txn-line">
            <Amount dir={d.dir} value={mvrChanged ? typed : value} est={est && !mvrChanged} />
            <Ref key={id} value={fin.refs.get(id)} />
          </div>
          {d.fx != null && <span className="fin-txn-fx">{d.cur} {fmt(d.fx)}{rateNow ? ` · rate ${rateNow.toFixed(4)}` : ''}</span>}
          <span className="fin-txn-when">
            Money {d.dir} · {dayLabel(d.date)}{d.time ? ` · ${d.time}` : ''} · {d.account || 'Unknown account'}
            {d.statementDate && d.statementDate !== d.date ? ` · on the statement ${shortDay(d.statementDate)}` : ''}
          </span>
          <span className={`fin-txn-state ${why ? 'is-out' : ''}`}>{state}</span>
          {onCard && (
            <span className={`fin-txn-when ${onCard.p ? 'is-owed' : ''}`}>
              {onCard.p ? `${onCard.s.acc.currency} ${fmt(onCard.p.left)}${onCard.p.left < onCard.p.amount ? ` of ${fmt(onCard.p.amount)}` : ''} still to pay on ${onCard.s.acc.name}, by ${shortDay(onCard.p.due)}` : `Paid off on ${onCard.s.acc.name}`}
            </span>
          )}
        </div>

        {issue && (
          <div className="fin-txn-issue" role="status">
            <p><AlertTriangle size={15} /> {moveText(issue, namer(fin))}</p>
            <div className="fin-settle-acts"><SettleActs fin={fin} m={issue} label="Settle it" onTie={() => leave({ view: 'tie' })} /></div>
          </div>
        )}

        <div className="fin-txn-col">
          <section className="fin-txn-sec is-details">
            <h3>Details</h3>
            <Field label={d.dir === 'in' ? 'From' : 'To'} hint={!d.unknown ? undefined : d.sms ? 'The bank’s message names nobody. The statement fills it in, or pick one.' : 'Added from a balance check. When a statement shows it, the two join.'}>
              <Picker allowNew value={name} onChange={(e) => set({ name: e.target.value })} placeholder="Not known yet" aria-label={d.dir === 'in' ? 'From' : 'To'}
                options={[...(name && !names.includes(name) ? [name] : []), ...names].map((n) => ({ value: n, label: n }))} />
            </Field>
            <Field label="Date" hint={bankDay && date !== bankDay ? `The bank says ${dayLabel(bankDay)}.` : undefined}>
              <Input type="date" value={date} max={nowParts().date} onChange={(e) => set({ date: e.target.value })} aria-label="Date" />
            </Field>
            <Field label="Category" hint={shownCat === CARD_PAY && d.dir === 'out' && !farEnd ? 'Pick the card under Went to.' : undefined}>
                <Select value={shownCat} onChange={(e) => {
                  const next = e.target.value;
                  if (next === shownCat) return;
                  if (next === CARD_PAY) { set({ own: true, card: true, other: cards.length === 1 ? cards[0].key : '' }); return; }
                  if (next === 'own') { set({ own: true, card: false, ...(isCardKey(ctx, farEnd) ? { other: '' } : {}) }); return; }
                  // Rent usually shares its payee with a bill: only that amount by default.
                  set({ own: false, card: false, cat: next, applyTo: next === 'rent' && d.mvr != null ? 'amount' : applyTo === 'amount' && cat === 'rent' ? 'all' : applyTo });
                }}>
                  {pickableFor(d.dir).map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                  {!pickableFor(d.dir).some((c) => c.id === cat) && <option value={cat}>{CAT[cat]?.label}</option>}
                  {(cards.length > 0 || shownCat === CARD_PAY) && <option value={CARD_PAY}>{CAT[CARD_PAY].label}</option>}
                  <option value="own">{CAT.own.label}</option>
                </Select>
            </Field>
            <Field label="Note">
              <Input value={note} onChange={(e) => set({ note: e.target.value })} placeholder="Anything to remember" />
            </Field>
            {d.fx != null && (
              <Field label="MVR charged"
                hint={d.mvr != null && !d.mvrSet ? 'From the statement.' : `Not on a statement yet — ${d.mvrSet ? 'as you typed it' : `worked out at ${rateFor(d.cur, fin.settings, scope)}`}. Type what the bank took.`}>
                <Input inputMode="decimal" value={mvr} onChange={(e) => set({ mvr: e.target.value })} placeholder={fmt(value)} />
              </Field>
            )}
            {/* These two come last, so nothing above moves when they appear. */}
            {mvrChanged && scope && (
              <OptionRow title={`Use this rate for ${scopeLabel(scope)}`}
                hint={`${d.cur} 1 = MVR ${(typed / d.fx).toFixed(4)} for other ${d.cur} charges on it that the statement hasn't shown yet, and its subscriptions.`}
                control={<Toggle checked={keepRate} onChange={(on) => set({ keepRate: on })} label="Use this rate" />} />
            )}
            {catChanged && !own && !(d.unknown && !name.trim()) && (
              <Field label="Use this category for" hint={applyTo === 'amount'
                ? `Past and future payments to ${t.title} of MVR ${fmt(d.mvr)} go in ${CAT[cat]?.label}; other amounts stay as they are.`
                : applyTo === 'all' ? `Past and future transactions from ${t.title} go in ${CAT[cat]?.label} too.` : 'Only this transaction changes.'}>
                <Select value={applyTo} onChange={(e) => set({ applyTo: e.target.value })}>
                  <option value="one">Just this one</option>
                  <option value="all">{`Every ${t.title}`}</option>
                  {d.mvr != null && <option value="amount">{`Every ${t.title} of MVR ${fmt(d.mvr)}`}</option>}
                </Select>
              </Field>
            )}
          </section>
          <details className="fin-source is-more">
            <summary>Bank’s words and corrections</summary>
            {d.raw && <p><strong>Statement</strong> {d.raw}</p>}
            {d.sms && <p><strong>SMS</strong> {d.sms}</p>}
            {!d.raw && !d.sms && <p>Added by you; no bank record yet.</p>}
            {d.readDir && <p><strong>Changed</strong> You changed it to money {d.dir}{d.turnedAt ? ` on ${shortDay(d.turnedAt.slice(0, 10))}` : ''}; it was read as money {d.readDir}.</p>}
            <p>
              <button type="button" className="fin-link" onClick={() => leave({ view: 'turn' })}>
                {d.readDir ? `Put it back to money ${d.readDir}` : `Read wrong? It was money ${d.dir === 'in' ? 'out' : 'in'}`}
              </button>
            </p>
          </details>
        </div>

        <div className="fin-txn-col">
          <section className="fin-txn-sec is-ties">
            <h3>Tied to</h3>
            {ties.length > 0 && (
              <ul className="fin-ties">
                {ties.map((x) => {
                  const Icon = TIE[x.kind].icon;
                  return (
                    <li key={x.t.id + x.kind}>
                      <MiniTxn fin={fin} t={x.t} label={<><Icon size={12} /> {TIE[x.kind][d.dir]}</>} note={HOW[x.by]}
                        onOpen={() => leave({ id: x.t.id })} end={<ChevronRight size={16} className="fin-mini-go" />} />
                    </li>
                  );
                })}
              </ul>
            )}
            {place && (
              <button type="button" className="fin-mini" onClick={() => leave({ view: place.kind === 'debt' ? 'debt' : `connect:${place.item.id}` })}>
                <span className="fin-mini-body">
                  <small>{place.kind === 'debt' ? <HandCoins size={12} /> : <CalendarCheck size={12} />} {place.label}</small>
                  <span className="fin-mini-name">{place.name}</span>
                  <small>{place.sub}</small>
                </span>
                <ChevronRight size={16} className="fin-mini-go" />
              </button>
            )}
            {!ties.length && !place && (
              <p className="fin-help">{!isOwn(d) ? 'Nothing: it stands on its own.' : d.other === OUTSIDE ? 'An account that isn’t here, so there is no other side to show.' : otherOf(d, ctx) ? `Already ${d.dir === 'out' ? 'added to' : 'taken off'} ${namer(fin)(otherOf(d, ctx))}. When its statement shows it, the two are tied.` : 'Its other side isn’t here yet.'}</p>
            )}
            <div className="fin-actions">
              {place ? (
                <Button size="sm" variant="outline" disabled={busy} onClick={() => run(() => (place.kind === 'debt' ? outOfDebt(fin, place.debt, id) : saveUnpay(fin, t, place.item.id)), () => {})}>
                  {place.kind === 'debt' ? 'Take it out' : 'Not for this'}
                </Button>
              ) : isOwn(d) ? (
                <Button size="sm" variant="outline" onClick={() => leave({ view: 'tie' })}><Link2 size={14} /> {side ? 'Change' : 'Find its other side'}</Button>
              ) : inSplit ? (
                <Button size="sm" variant="outline" onClick={() => leave({ view: 'split' })}><Users size={14} /> Change the split</Button>
              ) : (
                <Button size="sm" variant="outline" onClick={() => leave({ view: 'choose' })}><Link2 size={14} /> Tie it to…</Button>
              )}
              {side && <Button size="sm" variant="outline" onClick={() => leave({ view: 'untie' })}>Not this one</Button>}
            </div>
          </section>

          <section className="fin-txn-sec is-counting">
            <h3>How it counts</h3>
            <OptionRow title="Between my accounts"
              hint={`Not spending, not money in.${d.ownAuto && d.ownWhy && d.own == null ? ` Marked on its own: ${OWN_WHY[d.ownWhy]?.toLowerCase() || 'your name'}.` : ''}`}
              control={<Toggle checked={own} onChange={(on) => set({ own: on, card: false })} label="Between my accounts" />} />
            {own && !side && ctx.list.length > 0 && (
              <Field label={d.dir === 'in' ? 'Came from' : 'Went to'}>
                <Select value={other} onChange={(e) => set({ other: e.target.value, card: false })}>
                  <option value="">Not known yet</option>
                  {ctx.list.filter((a) => a.key !== keyOf(d, ctx)).map((a) => <option key={a.key} value={a.key}>{a.name}</option>)}
                  {cash && !ctx.byKey.has(CASH) && <option value={CASH}>Cash</option>}
                  <option value={OUTSIDE}>An account that isn&apos;t here</option>
                </Select>
              </Field>
            )}
            {cash && (
              <OptionRow title="Put in Cash"
                hint="Cash you take out counts as spent. Turn this on to keep it in your Cash account instead, and add what you buy with it as you go."
                control={<Toggle checked={toCash} onChange={(on) => set({ own: on, other: on ? CASH : '' })} label="Put in Cash" />} />
            )}
            {partner && !own && (
              <OptionRow title="Cancels out"
                hint={`The same amount ${d.dir === 'in' ? 'went out to' : 'came in from'} ${partner.title} on ${shortDay(partner.data.date)}, so neither counts. Turn off to count both.`}
                control={<Toggle checked={cancel} onChange={(on) => set({ cancel: on })} label="Cancels out" />} />
            )}
            <OptionRow title="Leave out of the summary" hint="Still listed, not counted."
              control={<Toggle checked={skip} onChange={(on) => set({ skip: on })} label="Leave out of the summary" />} />
          </section>
        </div>
      </div>
    </Sheet>
  );
}

/** What it could belong to, each in a line; picking one opens its own step. */
function ChooseSheet({ fin, t, onView, onClose }) {
  const out = t.data.dir === 'out';
  const debts = fin.debts.filter((x) => isOpen(x) && x.data.dir === (out ? 'give' : 'get'));
  const items = fin.payItems.filter((i) => i.data.active !== false && dirOf(i) === t.data.dir);
  const [busy, setBusy] = useState(false);
  const now = async (job) => { setBusy(true); try { await job(); onClose(); } finally { setBusy(false); } };
  const row = (key, Icon, title, hint, onClick) => (
    <li key={key}>
      <button type="button" className="fin-mini" disabled={busy} onClick={onClick}>
        <span className="fin-choose-icon"><Icon size={17} /></span>
        <span className="fin-mini-body"><span className="fin-mini-name">{title}</span><small>{hint}</small></span>
        <ChevronRight size={16} className="fin-mini-go" />
      </button>
    </li>
  );
  return (
    <Sheet open onClose={onClose} title="Tie it to" footer={<Button onClick={onClose}>Cancel</Button>}>
      <MiniTxn fin={fin} t={t} />
      <ul className="fin-ties fin-choose">
        {debts.map((x) => row(x.id, HandCoins, out ? `Returning money to ${x.data.person}` : `${x.data.person} paying me back`, `${fmt(x.sum.left)} left of ${fmt(x.data.amount)}`, () => now(() => addRepayments(fin, x, [{ txnId: t.id }]))))}
        {items.map((i) => row(i.id, CalendarCheck, i.title, 'Monthly payment: logged under Payments', () => now(() => savePay(fin, t, i))))}
        {out ? row('owe', HandCoins, 'I should get this back', 'Lent, or paid for someone: kept under Owed until it’s paid', () => onView('owe'))
          : row('owe', HandCoins, 'I have to return this', 'A loan, or money you’re holding: kept under Owed until you’ve returned it', () => onView('owe'))}
        {out ? row('split', Users, 'A bill I split, or already paid back', 'Tick the money that came back; the rest is your share', () => onView('split'))
          : row('split', Users, 'Pays back something I paid', 'Tick the payments it covers', () => onView('split'))}
        {row('tie', ArrowLeftRight, 'My other account', 'Moved between your own accounts', () => onView('tie'))}
      </ul>
    </Sheet>
  );
}

/** Picks the transaction at the other end of a move, and says what tying them changes. */
function TieSheet({ fin, t, onClose }) {
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState(null);
  const [busy, setBusy] = useState(false);
  const name = namer(fin);
  const now = moveSide(fin, t.id);
  const found = useMemo(() => sidesFor(fin, t, q).filter((x) => x.id !== now?.id), [fin, t, q, now]);
  const x = fin.txns.find((y) => y.id === picked);
  const val = (y) => mvrOf(y.data, fin.settings).value;
  const off = (y) => Math.round(Math.abs(val(y) - val(t)) * 100) / 100;

  const effects = [];
  if (x) {
    if (off(x)) effects.push(`The amounts differ by MVR ${fmt(off(x))}. It stays pinned until you say that’s right.`);
    [now, moveSide(fin, x.id)].filter(Boolean).forEach((was) => {
      effects.push(`#${fin.refs.get(was.id)} (${was.title}, ${shortDay(was.data.date)}) loses its other side. It’s pinned until settled, unless another match is found.`);
    });
    [t, x].forEach((y) => {
      if (y.data.split || paysForOf(y.data).length) effects.push(`#${fin.refs.get(y.id)} is also in a split. It’s pinned until you keep one of the two.`);
      else if (counts(y.data)) effects.push(`MVR ${fmt(countedOf(y.data, fin.settings).value)} on ${name(y.data.account)} no longer counts as ${y.data.dir === 'out' ? 'spending' : 'money in'}.`);
    });
  }
  const tie = async () => {
    setBusy(true);
    try { await saveTie(fin, t, x); onClose(); } finally { setBusy(false); }
  };

  return (
    <Sheet open tall onClose={onClose} title={t.data.dir === 'out' ? 'Where did it arrive?' : 'Where did it leave from?'}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!x || busy} onClick={tie}>Tie them</Button></>}>
      <MiniTxn fin={fin} t={t} label="This one" />
      {/* Always the same height, so the list doesn't move. */}
      <div className="fin-effects" aria-live="polite">
        {!x ? <p>Pick the same money on your other account.</p>
          : effects.length ? effects.map((e) => <p key={e}>{e}</p>) : <p>They match. Nothing else changes.</p>}
      </div>
      <label className="fin-search fin-split-search">
        <Search size={16} />
        <input type="search" autoComplete="off" enterKeyHint="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, amount or #number, any day" aria-label="Search" />
      </label>
      <ul className="fin-ties fin-split-list">
        {found.slice(0, 40).map((y) => {
          const was = moveSide(fin, y.id);
          return (
            <li key={y.id} className={picked === y.id ? 'is-picked' : ''}>
              <MiniTxn fin={fin} t={y} onOpen={() => setPicked(picked === y.id ? null : y.id)}
                warn={[off(y) ? `differs by ${fmt(off(y))}` : '', was ? `now tied to #${fin.refs.get(was.id)}` : ''].filter(Boolean).join(' · ')}
                end={<span className="fin-mini-pick">{picked === y.id && <Check size={16} />}</span>} />
            </li>
          );
        })}
      </ul>
      {!found.length && <p className="fin-help">{q ? 'Nothing matches.' : 'Nothing within two weeks. Search for one from another day, or import that account’s statement first.'}</p>}
    </Sheet>
  );
}

/** Money read the wrong way round: rare, so it says what changes and asks to be sure. */
function TurnSheet({ fin, t, ties, onClose }) {
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const d = t.data;
  const to = d.dir === 'in' ? 'out' : 'in';
  const back = d.readDir === to;
  const onStatement = (d.sources || []).includes('statement');
  // The balances as they are and as they would be.
  const moved = useMemo(() => {
    const changed = new Map(turnRound(fin.txns, t.id, { cat: t.data.cat, at: '' }).map((x) => [x.id, x]));
    const at = (txns) => positions(fin.settings.accounts, txns, fin.settings).accounts;
    const next = at(fin.txns.map((x) => changed.get(x.id) || x));
    return at(fin.txns).map((a) => ({ key: a.key, name: a.name, was: a.balance, now: next.find((b) => b.key === a.key)?.balance }))
      .filter((a) => a.was != null && a.now != null && a.was !== a.now);
  }, [fin, t]);
  const turn = async () => {
    setBusy(true);
    try { await saveTurn(fin, t); onClose(); } finally { setBusy(false); }
  };
  return (
    <Sheet open onClose={onClose} title={back ? `Put it back to money ${to}?` : `Change it to money ${to}?`}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="danger" disabled={!sure || busy} onClick={turn}>Change to money {to}</Button></>}>
      <MiniTxn fin={fin} t={t} label={`Money ${d.dir} now`} />
      <ul className="fin-turn">
        {!back && <li>Only for one that was read wrong.</li>}
        {!back && onStatement && <li>The bank’s statement says money {d.readDir || d.dir}, so it stays pinned on Finance until you confirm it there or put it back.</li>}
        {moved.map((a) => <li key={a.key}>{a.name} goes from {signed(a.was)} to {signed(a.now)}.</li>)}
        {ties.length > 0 && <li>It’s untied from {ties.map((x) => `#${fin.refs.get(x.t.id)}`).join(', ')}.</li>}
        <li>Its category is worked out again.</li>
      </ul>
      <div className="fin-sure">
        <Checkbox checked={sure} onChange={setSure} label={`I checked it with the bank: it was money ${to}`} />
        <button type="button" tabIndex={-1} aria-hidden onClick={() => setSure(!sure)}>I checked it with the bank: it was money {to}</button>
      </div>
    </Sheet>
  );
}
