import { useMemo, useState } from 'react';
import { Repeat, Plus, Pencil, ArrowRightLeft, Pause, Play } from 'lucide-react';
import { Card, EmptyState, Sheet, Button, Field, Input, Select, Toggle, OptionRow } from '../../core/ui/components';
import { Avatar } from '../../core/ui/kit';
import { CURRENCY_LIST, fmt, mvrOf, rateFor, scopeOf, cardName, shortDay, dayLabel } from './money';
import {
  CYCLES, cycleOf, chargesBySub, chargesFor, suggestions, renewalOf, quietSince, priceChange, servicesOf,
  subScope, subMvr, subPerMonth, joined, merged, keeping,
} from './subs';
import { SUB, saveSettings } from './store';
import { nowParts, keyOf } from './balance';

const running = (s) => s.data.active !== false;
const year = (iso) => (iso.slice(0, 4) !== nowParts().date.slice(0, 4) ? ` ${iso.slice(0, 4)}` : '');
const day = (iso) => `${shortDay(iso)}${year(iso)}`;
/** What it is charged on: the card or bank you picked, else the account of its last charge. */
function chargedOn({ s, charges, scope }, fin) {
  const key = !s.data.scope && charges[0] && keyOf(charges[0].data, fin.settings.accounts);
  return key ? fin.settings.accounts.byKey.get(key).name : scope ? cardName(scope, fin.settings) : null;
}
/** A coming day: the year only when it is far off. */
const soon = (iso) => (Date.parse(iso) - Date.now() > 300 * 864e5 ? day(iso) : shortDay(iso));
const price = (s) => `${s.data.currency || 'MVR'} ${fmt(s.data.amount)}`;

/** Everything the list and the summary need about each subscription, worked out once. */
export function useSubs(fin) {
  return useMemo(() => {
    const by = chargesBySub(fin.subs, fin.txns, fin.settings);
    return fin.subs.map((s) => {
      const charges = by.get(s.id);
      const scope = subScope(s, charges);
      return { s, charges, scope, at: running(s) ? renewalOf(s, charges) : null, mvr: subMvr(s, fin.settings, scope).value, month: subPerMonth(s, fin.settings, scope) };
    }).sort((a, b) => (a.at || '9').localeCompare(b.at || '9') || a.s.title.localeCompare(b.s.title));
  }, [fin]);
}

/**
 * What you pay for again and again: the price in its own currency with its MVR, the card, the
 * next renewal; the ones you stopped; and charges to sort — ones on no subscription yet, by
 * service and price. Which charge is whose is subs.js.
 */
export default function Subscriptions({ fin }) {
  const [editing, setEditing] = useState(null); // { sub } or { prefill }
  const [viewing, setViewing] = useState(null);
  const [tab, setTab] = useState('active'); // on a phone; a computer shows all three
  const items = useSubs(fin);
  const active = items.filter((x) => running(x.s));
  const stopped = items.filter((x) => !running(x.s));
  const found = useMemo(() => suggestions(fin.txns, fin.subs, fin.settings), [fin]);
  const perMonth = active.reduce((n, x) => n + x.month, 0);
  const today = nowParts().date;
  const due = active.filter((x) => x.at && x.at >= today && x.at.slice(0, 7) === today.slice(0, 7));
  const monthName = new Date().toLocaleDateString('en-GB', { month: 'long' });
  const view = items.find((x) => x.s.id === viewing);
  const hidden = fin.settings.notSubs;

  const TABS = [['active', 'Active', active.length], ['stopped', 'Stopped', stopped.length], ['sort', 'To sort', found.length]];
  const waiting = new Set(found.map((g) => g.service));
  const row = (x) => <SubRow key={x.s.id} x={x} fin={fin} waiting={waiting} onOpen={() => setViewing(x.s.id)} />;

  return (
    <div className={`fin-subs show-${tab}`}>
      <Card className="fin-card fin-subs-top">
        <Figure label="A month" value={perMonth} />
        <Figure label="A year" value={perMonth * 12} />
        <Figure label={`Still to come in ${monthName}`} value={due.reduce((n, x) => n + x.mvr, 0)} />
      </Card>

      <div className="segmented fin-subs-tabs" role="radiogroup" aria-label="Show">
        {TABS.map(([id, label, n]) => (
          <button key={id} type="button" role="radio" aria-checked={tab === id} className={`segment ${tab === id ? 'is-on' : ''}`} onClick={() => setTab(id)}>{label} {n}</button>
        ))}
      </div>

      <div className="fin-subs-cols">
        <div className="fin-col">
          <Card className="fin-card is-active-list">
            <h2 className="fin-card-title">Active
              <button type="button" className="fin-link" onClick={() => setEditing({ prefill: {} })}>Add</button>
            </h2>
            {active.length ? <ul className="fin-sub-list">{active.map(row)}</ul> : (
              <EmptyState icon={Repeat} title="No subscriptions yet"
                body={found.length ? 'Your transactions have some: add them from To sort.' : 'Add what you pay for again and again: Netflix, Google One, Claude.'} />
            )}
          </Card>
          <Card className="fin-card is-stopped-list">
            <h2 className="fin-card-title">Stopped</h2>
            {stopped.length ? <ul className="fin-sub-list">{stopped.map(row)}</ul> : <p className="fin-empty">None. Open one and choose Stop when you cancel it.</p>}
          </Card>
        </div>
        <Card className="fin-card is-sort-list">
          <h2 className="fin-card-title">To sort</h2>
          {found.length ? (
            <>
              <p className="fin-help">Charges on no subscription yet, grouped by service and price.</p>
              <div className="fin-sorts">
                {found.map((g) => <SortCard key={g.key} g={g} fin={fin} items={items} onAdd={() => setEditing({ prefill: g })} />)}
              </div>
            </>
          ) : <p className="fin-empty">All sorted. New ones show up here after an import.</p>}
          {hidden.length > 0 && (
            <p className="fin-help fin-sort-hidden">
              {hidden.length} you said {hidden.length === 1 ? 'isn’t a subscription' : 'aren’t subscriptions'}.{' '}
              <button type="button" className="fin-link" onClick={() => saveSettings(fin, { notSubs: [] })}>Show {hidden.length === 1 ? 'it' : 'them'} again</button>
            </p>
          )}
        </Card>
      </div>

      {view && (
        <SubDetail fin={fin} x={view} items={items} onClose={() => setViewing(null)} onEdit={() => { setViewing(null); setEditing({ sub: view.s }); }} />
      )}
      {editing && <SubSheet fin={fin} existing={editing.sub || null} prefill={editing.prefill} onClose={() => setEditing(null)} />}
    </div>
  );
}

const Figure = ({ label, value }) => (
  <span className="fin-flow-item"><span className="fin-flow-l">{label}</span><span className="fin-flow-n"><small>MVR</small> {fmt(value)}</span></span>
);

function SubRow({ x, fin, waiting, onOpen }) {
  const { s, charges, at, mvr } = x;
  const on = running(s);
  const change = on && priceChange(s, charges);
  // Not while To sort has charges of the same service: those may be it, at a new price.
  const quiet = on && ![...servicesOf(s)].some((k) => waiting.has(k)) && quietSince(s, charges, fin.txns);
  const names = new Set(charges.map((t) => t.title)).size;
  const paid = charges.reduce((n, t) => n + mvrOf(t.data, fin.settings).value, 0);
  const cur = s.data.currency || 'MVR';
  const meta = on
    ? [chargedOn(x, fin), cycleOf(s.data.cycle).label.toLowerCase(), at && `renews ${soon(at)}`]
    : [charges.length ? `${day(charges[charges.length - 1].data.date)} to ${day(charges[0].data.date)}` : null, `${charges.length} payment${charges.length === 1 ? '' : 's'}`];
  return (
    <li>
      <button type="button" className={`fin-sub-row ${on ? '' : 'is-off'}`} onClick={onOpen}>
        <Avatar color={on ? 'var(--accent-finance)' : 'var(--muted)'}>{(s.title[0] || '?').toUpperCase()}</Avatar>
        <span className="fin-sub-main">
          <span className="fin-sub-name">{s.title}</span>
          <span className="fin-sub-meta">{meta.filter(Boolean).join(' · ')}</span>
          {(change || quiet || names > 1) && (
            <span className="fin-sub-tags">
              {quiet && <span className="fin-sub-tag is-warn">No charge since {day(quiet)}</span>}
              {change && <span className="fin-sub-tag is-warn">{change.to > change.from ? 'Went up' : 'Went down'} from {cur} {fmt(change.from)}</span>}
              {names > 1 && <span className="fin-sub-tag">{names} names joined</span>}
            </span>
          )}
        </span>
        <span className="fin-sub-price">
          <strong>{price(s)}</strong>
          <small>{on ? cur !== 'MVR' && `≈ MVR ${fmt(mvr)}` : `MVR ${fmt(paid)} in all`}</small>
        </span>
      </button>
    </li>
  );
}

/** One group of charges to sort: the same as one you have, one of its own, or no subscription. */
function SortCard({ g, fin, items, onAdd }) {
  const [busy, setBusy] = useState(false);
  // The likeliest: same service, running before stopped, closest in price.
  const same = items.filter((x) => servicesOf(x.s).has(g.service))
    .sort((a, b) => running(b.s) - running(a.s) || Math.abs(a.mvr - g.mvr) - Math.abs(b.mvr - g.mvr));
  const others = items.filter((x) => x !== same[0]);
  const join = async (x) => {
    setBusy(true);
    await fin.repo.update(x.s.id, { data: joined(x.s, x.charges, g, fin.settings) });
  };
  const addStopped = async () => {
    setBusy(true);
    await fin.repo.create(SUB, { title: g.name, data: { amount: g.amount, currency: g.currency, cycle: g.cycle, start: null, scope: null, match: '', names: [g.service], add: g.ids, active: false, until: g.last } });
  };
  const notOne = () => saveSettings(fin, { notSubs: [...fin.settings.notSubs, { service: g.service, mvr: g.mvr }] });
  const spelled = g.titles.filter((t) => t !== g.name);
  return (
    <div className="fin-sort">
      <span className="fin-sort-top">
        <strong>{g.name}</strong>
        <span className="fin-sub-price"><strong>{g.currency} {fmt(g.amount)}</strong><small>{g.currency !== 'MVR' && `MVR ${fmt(g.mvr)}`}</small></span>
      </span>
      <span className="fin-help">
        {g.count} charge{g.count === 1 ? '' : 's'}, last {day(g.last)} · {g.account}
        {spelled.length > 0 && <> · on the statement as {spelled.map((t) => `“${t}”`).join(', ')}</>}
      </span>
      {(same[0] || g.over) && (
        <span className="fin-sort-why">
          {[same[0] && `You have ${same[0].s.title} at ${price(same[0].s)}.`, g.over && `Not charged since ${day(g.last)}.`].filter(Boolean).join(' ')}
        </span>
      )}
      <span className="fin-sort-acts">
        {g.over && !same[0]
          ? <Button size="sm" variant="primary" disabled={busy} onClick={addStopped}>Add as stopped</Button>
          : <Button size="sm" variant={same[0] ? 'outline' : 'primary'} disabled={busy} onClick={onAdd}>{same[0] ? 'A separate one' : 'Add'}</Button>}
        {same[0] && <Button size="sm" variant="outline" disabled={busy} onClick={() => join(same[0])}>Same one</Button>}
        {same[0] && g.over && <Button size="sm" variant="outline" disabled={busy} onClick={addStopped}>Add as stopped</Button>}
        <Button size="sm" disabled={busy} onClick={notOne}>Not a subscription</Button>
      </span>
      {others.length > 0 && (
        <Select value="" aria-label={`${g.name}: the same as another subscription`} onChange={(e) => { const x = others.find((o) => o.s.id === e.target.value); if (x) join(x); }}>
          <option value="">Same as another…</option>
          {others.map((x) => <option key={x.s.id} value={x.s.id}>{`${x.s.title}, ${price(x.s)}${running(x.s) ? '' : ' (stopped)'}`}</option>)}
        </Select>
      )}
    </div>
  );
}

/** A charge's own price, then its MVR when that is another currency. */
function Paid({ t, settings }) {
  const d = t.data;
  const own = d.fx != null && d.cur !== 'MVR' ? `${d.cur} ${fmt(d.fx)}` : d.billed != null ? `USD ${fmt(d.billed)}` : null;
  const mvr = `MVR ${fmt(mvrOf(d, settings).value)}`;
  return <span className="fin-pay-amt">{own && <strong>{own}</strong>}<span className={own ? 'is-sub' : ''}>{mvr}</span></span>;
}

/** One subscription: its charges (any can be moved out), stop / start, and joining it to another. */
function SubDetail({ fin, x, items, onClose, onEdit }) {
  const { s, charges, at } = x;
  const [moving, setMoving] = useState(null);
  const others = items.filter((o) => o.s.id !== s.id);
  const on = running(s);
  const total = charges.reduce((n, t) => n + mvrOf(t.data, fin.settings).value, 0);
  const change = on && priceChange(s, charges);
  const stale = change && Math.abs(change.to - s.data.amount) > 0.005;
  const quiet = on && quietSince(s, charges, fin.txns);

  const stop = () => fin.repo.update(s.id, { data: { ...keeping(s, charges), active: false, until: charges[0]?.data.date || nowParts().date } });
  const start = () => fin.repo.update(s.id, { data: { ...s.data, active: true, until: null } });
  const move = (t, to) => {
    const other = others.find((o) => o.s.id === to);
    fin.repo.update(s.id, { data: { ...s.data, add: (s.data.add || []).filter((id) => id !== t.id), drop: [...new Set([...(s.data.drop || []), t.id])] } });
    if (other) fin.repo.update(to, { data: { ...other.s.data, add: [...new Set([...(other.s.data.add || []), t.id])], drop: (other.s.data.drop || []).filter((id) => id !== t.id) } });
    setMoving(null);
  };
  const mergeInto = async (id) => {
    const keep = others.find((o) => o.s.id === id);
    if (!keep) return;
    const now = new Date().toISOString();
    await fin.repo.bulkWrite([
      { ...keep.s, data: merged(keep.s, keep.charges, s, charges), updatedAt: now },
      { ...s, deletedAt: now, updatedAt: now },
    ]);
    onClose();
  };

  return (
    <Sheet open onClose={onClose} title={s.title}
      footer={(
        <>
          {on ? <Button onClick={stop}><Pause size={14} /> Stop</Button> : <Button onClick={start}><Play size={14} /> Start again</Button>}
          <span style={{ flex: 1 }} />
          <Button onClick={onClose}>Close</Button>
          <Button variant="primary" onClick={onEdit}><Pencil size={14} /> Edit</Button>
        </>
      )}>
      <div className="fin-totals">
        <div><span>{on ? cycleOf(s.data.cycle).label : 'Stopped'}</span><strong>{price(s)}</strong></div>
        <div><span>Paid in all</span><strong>MVR {fmt(total)}</strong></div>
        <div className="is-n"><span>{at ? 'Renews' : 'Payments'}</span><strong>{at ? soon(at) : charges.length}</strong></div>
      </div>
      {stale && (
        <p className="fin-sub-say">
          Last charged {s.data.currency || 'MVR'} {fmt(change.to)}.{' '}
          <button type="button" className="fin-link" onClick={() => fin.repo.update(s.id, { data: { ...keeping(s, charges), amount: change.to } })}>Use that price</button>
        </p>
      )}
      {quiet && <p className="fin-sub-say">No charge since {day(quiet)}. If you cancelled it, choose Stop: it keeps its history and leaves your monthly cost.</p>}

      {charges.length === 0 ? (
        <p className="fin-help">No payments found yet. They are found by its name and price on card charges; change either under Edit.</p>
      ) : (
        <ul className="fin-pay-list">
          {charges.map((t) => (
            <li key={t.id} className={moving === t.id ? 'is-moving' : ''}>
              <span className="fin-pay-day">{dayLabel(t.data.date)}{year(t.data.date)}<small>{t.title} · {t.data.account || ''}</small></span>
              <Paid t={t} settings={fin.settings} />
              <button type="button" className="icon-btn" aria-label={`Move the payment of ${dayLabel(t.data.date)}`} title="Not this subscription" aria-expanded={moving === t.id}
                onClick={() => setMoving((m) => (m === t.id ? null : t.id))}><ArrowRightLeft size={14} /></button>
              {moving === t.id && (
                <Select value="" aria-label="Move it to" onChange={(e) => e.target.value && move(t, e.target.value)}>
                  <option value="">Move this payment…</option>
                  <option value="out">Out, back to To sort</option>
                  {others.map((o) => <option key={o.s.id} value={o.s.id}>{`To ${o.s.title}, ${price(o.s)}`}</option>)}
                </Select>
              )}
            </li>
          ))}
        </ul>
      )}
      {others.length > 0 && (
        <Field label="The same as another one?" hint="Its payments go there, and this one is removed.">
          <Select value="" onChange={(e) => mergeInto(e.target.value)}>
            <option value="">Combine with…</option>
            {others.map((o) => <option key={o.s.id} value={o.s.id}>{`${o.s.title}, ${price(o.s)}${running(o.s) ? '' : ' (stopped)'}`}</option>)}
          </Select>
        </Field>
      )}
    </Sheet>
  );
}

function SubSheet({ fin, existing, prefill = {}, onClose }) {
  const e = existing?.data || {};
  // A second one of a name you have: tell them apart by the price.
  const twin = !existing && prefill.name && fin.subs.some((s) => s.title === prefill.name);
  const [name, setName] = useState(existing?.title || (twin ? `${prefill.name} (${prefill.currency} ${fmt(prefill.amount)})` : prefill.name) || '');
  const [amount, setAmount] = useState(String(e.amount ?? (prefill.amount != null ? Math.round(prefill.amount * 100) / 100 : '')));
  const [currency, setCurrency] = useState(e.currency || prefill.currency || 'USD');
  const [cycle, setCycle] = useState(e.cycle || prefill.cycle || 'monthly');
  const [start, setStart] = useState(e.start || prefill.last || '');
  const [scope, setScope] = useState(e.scope || '');
  const [match, setMatch] = useState(e.match || '');
  const [varies, setVaries] = useState(!!e.varies);

  const value = Number(String(amount).replace(/,/g, '.')) || 0;
  const mine = useMemo(() => (existing ? chargesFor(existing, fin.txns, fin.subs, fin.settings) : fin.txns.filter((t) => (prefill.ids || []).includes(t.id))), [existing, prefill, fin]);
  const found = scopeOf(mine[0]?.data);
  const used = scope || found || null;
  const scopes = [...new Set(fin.txns.flatMap((t) => [scopeOf(t.data), t.data.bank ? `bank:${t.data.bank}` : null]).filter(Boolean))].sort();
  const preview = subMvr({ data: { amount: value, currency } }, fin.settings, used);
  const own = used && (fin.settings.rateBy[used]?.[currency] || fin.settings.learned[used]?.[currency]);
  const ok = name.trim() && value > 0;

  // Another currency: the same money in it, to correct to the real price.
  const pickCurrency = (c) => {
    const a = rateFor(currency, fin.settings, used); const b = rateFor(c, fin.settings, used);
    if (value && a && b) setAmount(String(Math.round(((value * a) / b) * 100) / 100));
    setCurrency(c);
  };

  const save = () => {
    if (!ok) return;
    const set = { amount: value, currency, cycle, start: start || null, scope: scope || null, match: match.trim(), varies };
    if (existing) fin.repo.update(existing.id, { title: name.trim(), data: { ...keeping(existing, mine), ...set } });
    else fin.repo.create(SUB, { title: name.trim(), data: { ...set, active: true, until: null, names: prefill.service ? [prefill.service] : [], add: prefill.ids || [], drop: [] } });
    onClose();
  };

  return (
    <Sheet open onClose={onClose} title={existing ? 'Subscription' : 'New subscription'}
      footer={(
        <>
          {existing && <Button variant="danger" onClick={() => { fin.repo.softDelete(existing.id); onClose(); }}>Delete</Button>}
          <span style={{ flex: 1 }} />
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save} disabled={!ok}>{existing ? 'Save' : <><Plus size={14} /> Add</>}</Button>
        </>
      )}>
      {prefill.count > 0 && <p className="fin-help">With its {prefill.count} charge{prefill.count === 1 ? '' : 's'}, last {day(prefill.last)}.</p>}
      <Field label="Name">
        <Input value={name} onChange={(ev) => setName(ev.target.value)} placeholder="Netflix" autoFocus={!existing && !prefill.name} />
      </Field>
      <div className="fin-row-2">
        <Field label="Price">
          <Input inputMode="decimal" value={amount} onChange={(ev) => setAmount(ev.target.value)} placeholder="9.99" />
        </Field>
        <Field label="Currency">
          <Select value={currency} onChange={(ev) => pickCurrency(ev.target.value)}>
            {CURRENCY_LIST.map((c) => <option key={c} value={c}>{c}</option>)}
          </Select>
        </Field>
      </div>
      <p className="fin-convert">
        {currency !== 'MVR' ? (
          <>
            ≈ <strong>MVR {fmt(preview.value)}</strong>
            {preview.rate ? ` at ${preview.rate}: ${own ? `the rate for ${cardName(used, fin.settings)}` : 'the general rate in Finance settings'}` : '. Set a rate in Finance settings'}
          </>
        ) : 'Billed in dollars or pounds? Pick that currency and type its real price.'}
      </p>
      <div className="fin-row-2">
        <Field label="Billed">
          <Select value={cycle} onChange={(ev) => setCycle(ev.target.value)}>
            {CYCLES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </Select>
        </Field>
        <Field label="Renews on" hint="Any renewal day. After that it follows its charges.">
          <Input type="date" value={start} onChange={(ev) => setStart(ev.target.value)} />
        </Field>
      </div>
      <Field label="Charged on" hint="Each card converts at its own rate; the MVR follows the card picked.">
        <Select value={scope} onChange={(ev) => setScope(ev.target.value)}>
          <option value="">{found ? `From its charges: ${cardName(found, fin.settings)}` : 'From its charges (none found yet)'}</option>
          {scopes.map((sc) => <option key={sc} value={sc}>{cardName(sc, fin.settings)}</option>)}
        </Select>
      </Field>
      <Field label="Find its charges by" hint={`Words on your statement. Empty = its name (${name.trim() || '…'}).`}>
        <Input value={match} onChange={(ev) => setMatch(ev.target.value)} placeholder={name.trim() || 'Netflix'} />
      </Field>
      <OptionRow title="The price changes every time" hint="Billed by use, like Cloudflare: takes any price. Off: another price is offered under To sort."
        control={<Toggle checked={varies} onChange={setVaries} label="The price changes every time" />} />
    </Sheet>
  );
}
