import { useMemo, useState } from 'react';
import { Delete, CheckCircle2, Search, X } from 'lucide-react';
import { Sheet, Button, Field, Input, Select } from '../../core/ui/components';
import { CAT, pickableFor, displayName, placeName, merchantKey } from './categories';
import { CASH, nowParts, addDays } from './balance';
import { fmt, shortDay, rateFor, CURRENCY_LIST } from './money';
import { METHODS, placesFor, usualCat, alreadyThere } from './quick';
import { addTxn, addMove } from './store';

const LAST_KEY = 'daybook.finance.add';
const lastUsed = () => { try { return JSON.parse(localStorage.getItem(LAST_KEY)) || {}; } catch { return {}; } };
const SHOW_PLACES = 6;
const INCOME_METHODS = ['transfer', 'cash'];
const DIRS = [{ id: 'out', label: 'Expense' }, { id: 'in', label: 'Income' }, { id: 'move', label: 'Move' }];
const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', '⌫'];

/** A key press on the amount: one point, two decimals. */
const press = (a, k) => {
  if (k === '⌫') return a.slice(0, -1);
  if (k === '.') return a.includes('.') ? a : `${a || '0'}.`;
  if (a.length > 9 || (a.split('.')[1] || '').length > 1) return a;
  return a === '0' ? k : a + k;
};
const clean = (s) => s.replace(/,/g, '.').replace(/[^\d.]/g, '').replace(/^(\d*\.?\d{0,2}).*$/, '$1').slice(0, 11);

function Picks({ label, items, value, onPick }) {
  return (
    <div className="fin-q-group" role="group" aria-label={label}>
      <span className="eyebrow">{label}</span>
      <div className="fin-q-picks">
        {items.map((i) => (
          <button key={i.id} type="button" className={`fin-q-pick ${value === i.id ? 'is-on' : ''}`} aria-pressed={value === i.id} onClick={() => onPick(i.id)}>{i.label}</button>
        ))}
      </div>
    </div>
  );
}

/**
 * Adding a transaction by tapping: what happened, how much, how, from which account and where.
 * The places and the category come from your history; only a new place needs typing. On a
 * phone the amount has its own keys, so the keyboard stays down.
 */
export default function QuickAdd({ fin, start = {}, onClose }) {
  const last = useMemo(lastUsed, []);
  const touch = useMemo(() => matchMedia('(pointer: coarse)').matches, []);
  const today = nowParts().date;
  const ctx = fin.settings.accounts;
  const accounts = ctx.list.filter((a) => !a.closed);
  const banks = accounts.filter((a) => a.kind !== 'cash');

  const [dir, setDir] = useState('out');
  const [method, setMethod] = useState(start.method || last.method || 'card');
  const [account, setAccount] = useState(last.account || '');
  const [amount, setAmount] = useState('');
  const [cur, setCur] = useState('MVR');
  const [place, setPlace] = useState(start.name || '');
  // What is typed in the place search; a new name typed there is the place.
  const [q, setQ] = useState(start.name || '');
  const [cat, setCat] = useState('');
  const [date, setDate] = useState(today);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [note, setNote] = useState('');
  const [saved, setSaved] = useState('');
  const [busy, setBusy] = useState(false);
  const [more, setMore] = useState(false);

  const move = dir === 'move';
  const methods = dir === 'in' ? METHODS.filter((m) => INCOME_METHODS.includes(m.id)) : METHODS;
  const how = methods.some((m) => m.id === method) ? method : methods[0].id;
  const cash = how === 'cash';
  // The account: cash is Cash; else the one picked, if it can pay this way.
  const usable = banks.filter((a) => (how === 'transfer' || dir === 'in' ? a.kind !== 'card' : true));
  const acc = cash ? ctx.byKey.get(CASH) || null : usable.find((a) => a.key === account) || usable[0] || null;

  const places = useMemo(() => (move ? [] : placesFor(fin.txns, dir, how, today)), [fin, dir, how, move, today]);
  const known = places.find((p) => merchantKey(p.name) === merchantKey(place));
  const shown = touch ? SHOW_PLACES - 1 : SHOW_PLACES;
  const want = q.trim().toLowerCase();
  const found = (want ? places.filter((p) => p.name.toLowerCase().includes(want)) : places).slice(0, shown);
  // What is chosen is always among the chips, first when it isn't one of the suggestions.
  const chosen = place.trim() ? known || { key: merchantKey(place), name: place.trim() } : null;
  const matches = chosen && !found.some((p) => p.key === chosen.key) ? [chosen, ...found] : found;
  const name = place.trim() ? known?.name || placeName(displayName(place), fin.settings) : '';
  const auto = name ? usualCat(fin.txns, name, dir, fin.rules, how) : dir === 'in' ? 'income' : 'other';
  const useCat = cat || auto;

  const value = Number(amount) || 0;
  const rate = cur === 'MVR' ? 1 : rateFor(cur, fin.settings, acc?.bank ? `bank:${acc.bank}` : null);
  const twin = !move && alreadyThere(fin.txns, { dir, amount: value, cur, date }, fin.settings);

  const fromKey = from || banks[0]?.key || '';
  const toList = [...accounts.filter((a) => a.key !== fromKey), ...(ctx.byKey.has(CASH) ? [] : [{ key: CASH, name: CASH }])];
  const toKey = toList.some((a) => a.key === to) ? to : toList[0]?.key || '';
  const ok = value > 0 && date && (move ? fromKey && toKey : !!name);

  const dayName = date === today ? 'Today' : date === addDays(today, -1) ? 'Yesterday' : shortDay(date);
  const pickDir = (d) => { setDir(d); setPlace(''); setQ(''); setCat(''); };
  const pickAccount = (k) => { setAccount(k); if (ctx.byKey.get(k)?.currency === 'USD') setCur('USD'); else if (acc?.currency === 'USD') setCur('MVR'); };

  const save = async (again) => {
    if (!ok || busy) return;
    setBusy(true);
    try {
      if (move) await addMove(fin, { from: fromKey, to: toKey, amount: value, date });
      else await addTxn(fin, { dir, amount: value, cur, date, name, cat: useCat, method: how, account: cash ? CASH : acc?.key || null, note });
      try { localStorage.setItem(LAST_KEY, JSON.stringify({ method: how, account: acc?.kind === 'cash' ? account : acc?.key || account })); } catch { /* ignore */ }
      if (!again) return onClose();
      setSaved(`Added ${cur} ${fmt(value)}${move ? '' : ` · ${name}`}`);
      setAmount(''); setPlace(''); setQ(''); setCat(''); setNote('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open onClose={onClose} title="Add"
      footer={(
        <>
          <Button onClick={() => save(true)} disabled={!ok || busy}>Save, add another</Button>
          <span style={{ flex: 1 }} />
          <Button variant="primary" onClick={() => save(false)} disabled={!ok || busy}>Save</Button>
        </>
      )}>
      <div className="fin-q">
        <div className="segmented" role="radiogroup" aria-label="What happened">
          {DIRS.filter((d) => d.id !== 'move' || banks.length).map((d) => (
            <button key={d.id} type="button" role="radio" aria-checked={dir === d.id} className={`segment ${dir === d.id ? 'is-on' : ''}`} onClick={() => pickDir(d.id)}>{d.label}</button>
          ))}
        </div>

        <div className="fin-q-amount">
          <span className="fin-q-cur">
            {move ? <strong>MVR</strong> : (
              <Select value={cur} aria-label="Currency" onChange={(e) => setCur(e.target.value)}>
                {CURRENCY_LIST.map((c) => <option key={c} value={c}>{c}</option>)}
              </Select>
            )}
          </span>
          <span className="fin-q-num">
            <input value={amount} placeholder="0" aria-label="Amount" inputMode={touch ? 'none' : 'decimal'} autoFocus={!touch}
              onChange={(e) => setAmount(clean(e.target.value))} onKeyDown={(e) => e.key === 'Enter' && save(false)} />
            <small>{cur === 'MVR' || move ? 'Rufiyaa' : rate ? `≈ MVR ${fmt(value * rate)}` : 'No rate yet'}</small>
          </span>
        </div>

        {move ? (
          <>
            <Picks label="From" value={fromKey} onPick={setFrom} items={banks.map((a) => ({ id: a.key, label: a.name }))} />
            <Picks label="To" value={toKey} onPick={setTo} items={toList.map((a) => ({ id: a.key, label: a.name }))} />
          </>
        ) : (
          <>
            <Picks label="How" value={how} onPick={(m) => { setMethod(m); setCat(''); }} items={methods} />
            {!cash && usable.length > 0 && (
              <Picks label={dir === 'in' ? 'Into' : 'Account'} value={acc?.key} onPick={pickAccount} items={usable.map((a) => ({ id: a.key, label: a.name }))} />
            )}
            {cash && !ctx.byKey.has(CASH) && dir === 'out' && (
              <p className="fin-help">Cash you took from the bank already counts as spent. To track what it bought instead, open the withdrawal and turn on Put in Cash.</p>
            )}

            <div className="fin-q-group">
              <span className="eyebrow">{dir === 'in' ? 'From' : 'Place'}</span>
              <label className="fin-search fin-q-search">
                <Search size={16} />
                <input value={q} aria-label="Search places" placeholder="Search, or type a new name" onChange={(e) => { setQ(e.target.value); setPlace(e.target.value); setCat(''); }} />
                {q && <button type="button" aria-label="Clear" onClick={() => { setQ(''); setPlace(''); setCat(''); }}><X size={15} /></button>}
              </label>
              <div className="fin-q-picks fin-q-places">
                {matches.map((p) => (
                  <button key={p.key} type="button" className={`fin-q-pick ${chosen?.key === p.key ? 'is-on' : ''}`} aria-pressed={chosen?.key === p.key}
                    onClick={() => { setPlace(p.name); setQ(''); setCat(''); }}>{places.some((x) => x.key === p.key) ? p.name : `New: ${p.name}`}</button>
                ))}
              </div>
            </div>

          </>
        )}

        <div className="fin-q-sum">
          <span>{dayName}{move ? '' : ` · ${CAT[useCat]?.label}`}{note.trim() ? ` · ${note.trim()}` : ''}</span>
          <Button size="sm" variant="outline" aria-expanded={more} onClick={() => setMore((x) => !x)}>{more ? 'Done' : 'Change'}</Button>
        </div>
        {more && (
          <>
            <div className="fin-q-days">
              {[[today, 'Today'], [addDays(today, -1), 'Yesterday']].map(([d, label]) => (
                <button key={d} type="button" className={`fin-q-pick ${date === d ? 'is-on' : ''}`} aria-pressed={date === d} onClick={() => setDate(d)}>{label}</button>
              ))}
              <Input type="date" aria-label="Day" value={date} max={today} onChange={(e) => setDate(e.target.value)} />
            </div>
            {!move && (
              <>
                <Field label="Category">
                  <Select value={useCat} onChange={(e) => setCat(e.target.value)}>
                    {pickableFor(dir).map((c) => <option key={c.id} value={c.id}>{CAT[c.id].label}</option>)}
                  </Select>
                </Field>
                <Input value={note} aria-label="Note" placeholder="Note (optional)" onChange={(e) => setNote(e.target.value)} />
              </>
            )}
          </>
        )}

        {/* Its room is always there, so nothing moves when it speaks. */}
        <p className="fin-q-say" aria-live="polite">
          {twin ? `Already there? ${twin.title}, ${shortDay(twin.data.date)}, the same amount.`
            : saved ? <><CheckCircle2 size={15} /> {saved}</> : ''}
        </p>

        {touch && (
          <div className="fin-q-keys">
            {KEYS.map((k) => (
              <button key={k} type="button" aria-label={k === '⌫' ? 'Delete' : k} onClick={() => setAmount((a) => press(a, k))}>
                {k === '⌫' ? <Delete size={20} /> : k}
              </button>
            ))}
          </div>
        )}
      </div>
    </Sheet>
  );
}
