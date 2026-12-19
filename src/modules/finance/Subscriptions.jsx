import { useMemo, useState } from 'react';
import { Repeat, Plus, SlidersHorizontal, Pencil } from 'lucide-react';
import { Card, EmptyState, Sheet, Button, Field, Input, Select, Toggle, OptionRow } from '../../core/ui/components';
import { Section, Cards, ItemCard, AddBar, Avatar } from '../../core/ui/kit';
import {
  CYCLES, CURRENCY_LIST, fmt, nextRenewal, subMvr, subPerMonth, chargesFor, suggestions, mvrOf,
  subScope, scopeOf, cardName,
} from './money';
import { SUB } from './store';
import { shortDay, dayLabel } from './money';

/**
 * What you pay for every month or year: the amount in its own currency, the card it's charged
 * on (picked, or the one its last charge came through), what that is in MVR at that card's rate,
 * the next renewal, and the last time it was charged. Subscriptions charged on your card that aren't
 * here yet are offered to add.
 */
export default function Subscriptions({ fin }) {
  const [editing, setEditing] = useState(undefined); // undefined closed, null new, record or prefill
  const [viewing, setViewing] = useState(null); // a subscription's payments
  const [draft, setDraft] = useState('');
  const subs = fin.subs;
  const active = subs.filter((s) => s.data.active !== false);
  const paused = subs.filter((s) => s.data.active === false);
  const scopeFor = (x) => subScope(x, chargesFor(x, fin.txns, subs));
  const perMonth = active.reduce((n, x) => n + subPerMonth(x, fin.settings, scopeFor(x)), 0);
  const found = useMemo(() => suggestions(fin.txns, subs), [fin, subs]);
  const sorted = active
    .map((s) => ({ s, at: nextRenewal(s) }))
    .sort((a, b) => (a.at || '9').localeCompare(b.at || '9'));

  const card = (s, at) => {
    const charges = chargesFor(s, fin.txns, subs);
    const scope = subScope(s, charges);
    const { value, rate } = subMvr(s, fin.settings, scope);
    const last = charges[0];
    const on = scope ? cardName(scope, fin.settings) : s.data.account;
    const cycle = CYCLES.find((c) => c.value === s.data.cycle)?.label || 'Monthly';
    return (
      <ItemCard key={s.id}
        lead={<Avatar color="var(--accent-finance)">{(s.title[0] || '?').toUpperCase()}</Avatar>}
        title={s.title}
        meta={(
          <>
            <span className="fin-sub-amt">
              {s.data.currency} {fmt(s.data.amount)}
              {rate && <> · ≈ MVR {fmt(value)}</>}
            </span>
            <span>{cycle}{at ? ` · renews ${shortDay(at)}` : ''}</span>
            {on && <span className="fin-sub-card">On {on}</span>}
            {last && <span className="fin-sub-last">Last charged {shortDay(last.data.date)} · {chargeText(last, fin.settings)}{charges.length > 1 ? ` · ${charges.length} payments` : ''}</span>}
          </>
        )}
        onOpen={() => setViewing(s.id)}
        actions={<span className="fin-sub-month"><strong>{fmt(subPerMonth(s, fin.settings, scope))}</strong><small>MVR / month</small></span>}
        done={s.data.active === false}
      />
    );
  };

  return (
    <>
      <Card className="fin-subs-head">
        <span className="fin-stat"><span className="fin-stat-l">A month</span><span className="fin-stat-n"><small>MVR</small> {fmt(perMonth)}</span></span>
        <span className="fin-stat"><span className="fin-stat-l">A year</span><span className="fin-stat-n"><small>MVR</small> {fmt(perMonth * 12)}</span></span>
        <span className="fin-stat"><span className="fin-stat-l">Active</span><span className="fin-stat-n">{active.length}</span></span>
      </Card>

      {subs.length === 0 && found.length === 0 && (
        <Card>
          <EmptyState icon={Repeat} title="No subscriptions yet"
            body="Add what you pay for — Netflix, Google One, Claude — with its amount in USD, GBP or MVR. Finance shows what it costs in MVR." />
        </Card>
      )}

      {sorted.length > 0 && <Section label="Active" count={sorted.length}><Cards>{sorted.map(({ s, at }) => card(s, at))}</Cards></Section>}

      {found.length > 0 && (
        <Section label="Found in your transactions" count={found.length}>
          <Cards>
            {found.map((f) => (
              <ItemCard key={`${f.name}|${f.currency}|${f.amount}`}
                lead={<Avatar color="var(--muted)">{(f.name[0] || '?').toUpperCase()}</Avatar>}
                title={f.name}
                meta={`${f.currency} ${fmt(f.amount)} · last ${shortDay(f.last)}${f.count > 1 ? ` · ${f.count} charges` : ''}`}
                onOpen={() => setEditing({ prefill: f })}
                actions={<Button size="sm" variant="outline" onClick={() => setEditing({ prefill: f })}><Plus size={14} /> Add</Button>}
              />
            ))}
          </Cards>
        </Section>
      )}

      {paused.length > 0 && <Section label="Stopped" count={paused.length}><Cards>{paused.map((s) => card(s, null))}</Cards></Section>}

      <AddBar value={draft} onChange={setDraft} onSubmit={() => draft.trim() && setEditing({ prefill: { name: draft.trim() } })}
        placeholder="Add a subscription" onMore={() => setEditing({ prefill: { name: draft.trim() } })}
        moreIcon={SlidersHorizontal} moreLabel="Add with details" accent="var(--accent-finance)" />

      {viewing && fin.subs.some((s) => s.id === viewing) && (
        <PaymentsSheet fin={fin} sub={fin.subs.find((s) => s.id === viewing)} onClose={() => setViewing(null)}
          onEdit={(s) => { setViewing(null); setEditing(s); }} />
      )}

      {editing !== undefined && (
        <SubSheet fin={fin} existing={editing?.id ? editing : null} prefill={editing?.prefill}
          onClose={() => { setEditing(undefined); setDraft(''); }} />
      )}
    </>
  );
}

/** "USD 5.00 · MVR 85.25" — the amount it was charged in, then what it cost in MVR. */
function chargeText(t, settings) {
  const d = t.data;
  const mvr = `MVR ${fmt(mvrOf(d, settings).value)}`;
  return d.fx != null && d.cur && d.cur !== 'MVR' ? `${d.cur} ${fmt(d.fx)} · ${mvr}` : mvr;
}

const payDay = (iso) => `${dayLabel(iso)}${iso.slice(0, 4) !== String(new Date().getFullYear()) ? ` ${iso.slice(0, 4)}` : ''}`;

/** Every payment of a subscription, newest first, with the total and Edit. */
function PaymentsSheet({ fin, sub, onClose, onEdit }) {
  const charges = chargesFor(sub, fin.txns, fin.subs);
  const total = charges.reduce((n, t) => n + mvrOf(t.data, fin.settings).value, 0);
  const foreign = sub.data.currency && sub.data.currency !== 'MVR';
  const totalFx = foreign ? charges.reduce((n, t) => n + (t.data.cur === sub.data.currency && t.data.fx != null ? t.data.fx : 0), 0) : 0;
  return (
    <Sheet open onClose={onClose} title={sub.title}
      footer={(
        <>
          <span style={{ flex: 1 }} />
          <Button onClick={onClose}>Close</Button>
          <Button variant="primary" onClick={() => onEdit(sub)}><Pencil size={14} /> Edit</Button>
        </>
      )}>
      <div className="fin-totals">
        <div><span>Payments</span><strong>{charges.length}</strong></div>
        <div><span>Paid in all</span><strong>MVR {fmt(total)}</strong></div>
        {totalFx > 0 && <div className="is-n"><span>In {sub.data.currency}</span><strong>{fmt(totalFx)}</strong></div>}
      </div>
      {charges.length === 0 ? (
        <p className="fin-help">No payments found yet. They are found by the words in its name (or in "Find its charges by" under Edit) on card charges.</p>
      ) : (
        <ul className="fin-pay-list">
          {charges.map((t) => (
            <li key={t.id}>
              <span className="fin-pay-day">{payDay(t.data.date)}<small>{t.data.account || ''}{t.title !== sub.title ? ` · ${t.title}` : ''}</small></span>
              <span className="fin-pay-amt">
                {t.data.fx != null && t.data.cur !== 'MVR' && <strong>{t.data.cur} {fmt(t.data.fx)}</strong>}
                <span className={t.data.fx != null && t.data.cur !== 'MVR' ? 'is-sub' : ''}>MVR {fmt(mvrOf(t.data, fin.settings).value)}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Sheet>
  );
}

function SubSheet({ fin, existing, prefill = {}, onClose }) {
  const e = existing?.data || {};
  const [name, setName] = useState(existing?.title || prefill.name || '');
  const [amount, setAmount] = useState(String(e.amount ?? prefill.amount ?? ''));
  const [currency, setCurrency] = useState(e.currency || prefill.currency || 'USD');
  const [cycle, setCycle] = useState(e.cycle || 'monthly');
  const [start, setStart] = useState(e.start || prefill.last || '');
  const [scope, setScope] = useState(e.scope || '');
  const [match, setMatch] = useState(e.match || '');
  const [active, setActive] = useState(e.active !== false);

  const value = Number(String(amount).replace(',', '.')) || 0;
  // The card its charges came through, for "Find from its charges".
  const charges = chargesFor({ title: name.trim(), data: { match } }, fin.txns);
  const found = scopeOf(charges[0]?.data);
  const used = scope || found || null;
  const scopes = [...new Set(fin.txns.flatMap((t) => [scopeOf(t.data), t.data.bank ? `bank:${t.data.bank}` : null]).filter(Boolean))].sort();
  const preview = subMvr({ data: { amount: value, currency } }, fin.settings, used);
  const own = used && (fin.settings.rateBy[used]?.[currency] || fin.settings.learned[used]?.[currency]);
  const ok = name.trim() && value > 0;

  const save = () => {
    if (!ok) return;
    const data = { ...e, amount: value, currency, cycle, start: start || null, scope: scope || null, match: match.trim(), active };
    if (existing) fin.repo.update(existing.id, { title: name.trim(), data });
    else fin.repo.create(SUB, { title: name.trim(), data });
    onClose();
  };

  return (
    <Sheet open onClose={onClose} title={existing ? 'Subscription' : 'New subscription'}
      footer={(
        <>
          {existing && <Button variant="danger" onClick={() => { fin.repo.softDelete(existing.id); onClose(); }}>Delete</Button>}
          <span style={{ flex: 1 }} />
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save} disabled={!ok}>{existing ? 'Save' : 'Add'}</Button>
        </>
      )}>
      <Field label="Name">
        <Input value={name} onChange={(ev) => setName(ev.target.value)} placeholder="Netflix" autoFocus={!existing} />
      </Field>
      <div className="fin-row-2">
        <Field label="Amount">
          <Input inputMode="decimal" value={amount} onChange={(ev) => setAmount(ev.target.value)} placeholder="9.99" />
        </Field>
        <Field label="Currency">
          <Select value={currency} onChange={(ev) => setCurrency(ev.target.value)}>
            {CURRENCY_LIST.map((c) => <option key={c} value={c}>{c}</option>)}
          </Select>
        </Field>
      </div>
      {currency !== 'MVR' && (
        <p className="fin-convert">
          ≈ <strong>MVR {fmt(preview.value)}</strong>
          {preview.rate ? ` at ${preview.rate} — ${own ? `the rate for ${cardName(used, fin.settings)}` : 'the general rate in Finance settings'}` : ' — set a rate in Finance settings'}
        </p>
      )}
      <div className="fin-row-2">
        <Field label="Billed">
          <Select value={cycle} onChange={(ev) => setCycle(ev.target.value)}>
            {CYCLES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </Select>
        </Field>
        <Field label="Renews on" hint="Any renewal day — the next ones follow.">
          <Input type="date" value={start} onChange={(ev) => setStart(ev.target.value)} />
        </Field>
      </div>
      <Field label="Charged on" hint="Each card converts at its own rate; the MVR amount follows the card picked.">
        <Select value={scope} onChange={(ev) => setScope(ev.target.value)}>
          <option value="">{found ? `From its charges — ${cardName(found, fin.settings)}` : 'From its charges (none found yet)'}</option>
          {scopes.map((sc) => <option key={sc} value={sc}>{cardName(sc, fin.settings)}</option>)}
        </Select>
      </Field>
      <Field label="Find its charges by" hint={`Words in the merchant's name on your statement. Empty = the name (${name.trim() || '…'}).`}>
        <Input value={match} onChange={(ev) => setMatch(ev.target.value)} placeholder={name.trim() || 'Netflix'} />
      </Field>
      <OptionRow title="Active" hint="Off once you've cancelled it: kept, but not counted."
        control={<Toggle checked={active} onChange={setActive} label="Active" />} />
    </Sheet>
  );
}
