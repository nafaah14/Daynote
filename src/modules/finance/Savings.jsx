import { useMemo, useState } from 'react';
import { PiggyBank, Plus, Pencil } from 'lucide-react';
import { Card, EmptyState, Sheet, Button, Field, Input, Select, Toggle, OptionRow } from '../../core/ui/components';
import { CAT, GROUPS, pickableFor } from './categories';
import { fmt, monthLabel, shortDay, thisMonth } from './money';
import { nowParts, positions } from './balance';
import { goalsOf, savedTotals, limitsOf, ideas, usual } from './savemath';
import { saveSettings, GOAL } from './store';
import { Meter } from './Trips';
import { permission } from '../../core/notifications/push';

const num = (v) => Number(String(v).replace(/,/g, '')) || 0;
export const limitName = (cat) => (cat === 'all' ? 'All spending' : cat.startsWith('g-') ? GROUPS.find((g) => g.id === cat)?.label || 'A group' : CAT[cat]?.label || 'Other');

/** Limits as bars, for here and the Summary. */
export function LimitList({ list, onPick }) {
  return (
    <ul className="fin-plan">
      {list.map((l) => (
        <li key={l.cat}>
          <span className="fin-plan-top">
            {onPick ? <button type="button" className="fin-limit-name" onClick={() => onPick(l)}>{limitName(l.cat)}</button> : <strong>{limitName(l.cat)}</strong>}
            <span>
              <b className={l.level === 'ok' ? '' : 'is-over'}>{fmt(l.spent)}</b> of {fmt(l.amount)}
              {l.level === 'over' ? ' · over' : l.level === 'near' ? ' · nearly' : ''}
            </span>
          </span>
          <span className={`fin-meter ${l.level === 'ok' ? '' : 'is-over'}`}><i style={{ width: `${Math.min((l.spent / (l.amount || 1)) * 100, 100)}%` }} /></span>
        </li>
      ))}
    </ul>
  );
}

export default function Savings({ fin }) {
  const today = nowParts().date;
  const month = thisMonth();
  const monthName = monthLabel(month, { month: 'long' });
  const ctx = fin.settings.accounts;
  const [goal, setGoal] = useState(null); // { goal } or {}
  const [adding, setAdding] = useState(null); // a manual goal to put money in
  const [limit, setLimit] = useState(null); // { cat } or {}
  const goals = useMemo(() => goalsOf(fin.goals, ctx, fin.txns, fin.settings, today), [fin, ctx, today]);
  const totals = useMemo(() => savedTotals(goals, ctx, fin.txns, fin.settings, today), [goals, ctx, fin, today]);
  const limits = useMemo(() => limitsOf(fin.settings.limits, fin.txns, month, fin.settings), [fin, month]);
  const cut = useMemo(() => ideas({ txns: fin.txns, subs: fin.subs, settings: fin.settings, month }), [fin, month]);

  return (
    <div className="fin-savings">
      <Card className="fin-card fin-subs-top">
        <Figure label="Saved in all" value={`MVR ${fmt(totals.saved)}`} />
        <Figure label={`Put aside in ${monthName}`} value={`${totals.aside < 0 ? '−' : ''}MVR ${fmt(Math.abs(totals.aside))}`} tone={totals.aside > 0 ? 'in' : totals.aside < 0 ? 'out' : ''} />
        <Figure label="Could still save" value={cut.could ? `MVR ${fmt(cut.could)}` : '—'} />
      </Card>

      <div className="fin-goals">
        {goals.map((x) => (
          <Card key={x.g.id} className="fin-card fin-goal">
            <div className="fin-goal-top">
              <span className="fin-list-name">{x.g.title}<small>{x.g.data.account ? `In ${ctx.byKey.get(x.g.data.account)?.name || x.g.data.account}` : 'Outside the bank, updated by you'}</small></span>
              <strong className="fin-goal-n">{x.saved == null ? '—' : fmt(x.saved)}</strong>
              <button type="button" className="icon-btn" aria-label={`Edit ${x.g.title}`} onClick={() => setGoal({ goal: x.g })}><Pencil size={14} /></button>
            </div>
            {x.target > 0 && <Meter spent={Math.min(x.saved || 0, x.target)} planned={x.target} />}
            <p className="fin-help">{goalText(x)}</p>
            {!x.g.data.account && <Button size="sm" variant="outline" onClick={() => setAdding(x.g)}>Update amount</Button>}
          </Card>
        ))}
        <button type="button" className="fin-goal-add" onClick={() => setGoal({})}><Plus size={18} /> {goals.length ? 'Another goal' : 'Add a savings goal'}</button>
      </div>

      <div className="fin-report-cols">
        <Card className="fin-card">
          <h2 className="fin-card-title">Where you could cut</h2>
          <p className="fin-help">{cut.months ? `${monthName} so far against your average of the last ${cut.months} month${cut.months > 1 ? 's' : ''}.` : 'Comparisons start once an earlier month is in Finance.'}</p>
          {cut.ideas.length === 0 ? <p className="fin-empty">Nothing stands out this month.</p> : (
            <ul className="fin-list">
              {cut.ideas.map((i) => (
                <li key={i.id} className="fin-list-row is-static">
                  <span className="fin-list-name fin-wrap">{i.title}<small>{i.text}</small></span>
                  <span className={`fin-list-amt is-strong ${i.over ? 'fin-neg' : ''}`}>{i.over ? '+' : ''}{fmt(i.amount)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="fin-card">
          <h2 className="fin-card-title">Limits for {monthName} <button type="button" className="fin-link" onClick={() => setLimit({})}>Set a limit</button></h2>
          {limits.length ? <LimitList list={limits} onPick={(l) => setLimit({ cat: l.cat })} /> : (
            <EmptyState icon={PiggyBank} title="No limits yet" body="Set what you want to stay under in a month: all spending, or one category like Food and drink." />
          )}
          {limits.length > 0 && (
            <OptionRow title="Notify me" hint={`At 80% of a limit, and when it is passed. Card SMS from your phone count within minutes, before you review them.${fin.settings.limitNotify && permission() !== 'granted' ? ' Notifications are off on this device: turn them on in Settings.' : ''}`}
              control={<Toggle checked={fin.settings.limitNotify} onChange={(on) => saveSettings(fin, { limitNotify: on })} label="Notify me about limits" />} />
          )}
        </Card>
      </div>

      {goal && <GoalSheet fin={fin} existing={goal.goal || null} onClose={() => setGoal(null)} />}
      {adding && <AmountSheet fin={fin} goal={adding} onClose={() => setAdding(null)} />}
      {limit && <LimitSheet fin={fin} start={limit.cat} onClose={() => setLimit(null)} />}
    </div>
  );
}

const Figure = ({ label, value, tone }) => <span className={`fin-flow-item ${tone ? `is-${tone}` : ''}`}><span className="fin-flow-l">{label}</span><span className="fin-flow-n">{value}</span></span>;

function goalText(x) {
  const parts = [];
  if (x.target) parts.push(x.left ? `of ${fmt(x.target)}` : `of ${fmt(x.target)}: reached`);
  if (x.need) parts.push(`${fmt(x.need)} a month gets there by ${monthLabel(x.g.data.by)}`);
  else if (x.reach) parts.push(`at ${fmt(x.pace)} a month you reach it in ${monthLabel(x.reach)}`);
  if (!x.g.data.account && x.g.data.updated) parts.push(`updated ${shortDay(x.g.data.updated)}`);
  if (x.saved == null) parts.push('no balance for that account yet');
  return parts.join(' · ') || 'No target set';
}

function GoalSheet({ fin, existing, onClose }) {
  const d = existing?.data || {};
  const ctx = fin.settings.accounts;
  const [name, setName] = useState(existing?.title || '');
  const [account, setAccount] = useState(d.account ?? '');
  const [target, setTarget] = useState(d.target ? String(d.target) : '');
  const [by, setBy] = useState(d.by || '');
  const [saved, setSaved] = useState('');
  const [remove, setRemove] = useState(false);
  const accounts = ctx.list.filter((a) => !a.closed && a.kind !== 'card');
  const held = account && positions(ctx, fin.txns, fin.settings).accounts.find((a) => a.key === account)?.mvr;

  const save = async () => {
    const data = { ...d, account: account || null, target: num(target), by: by || null };
    if (existing) await fin.repo.update(existing.id, { title: name.trim(), data });
    else await fin.repo.create(GOAL, { title: name.trim(), data: { ...data, saved: num(saved), log: [], updated: nowParts().date } });
    onClose();
  };

  return (
    <Sheet open onClose={onClose} title={existing ? 'Savings goal' : 'New savings goal'}
      footer={(
        <>
          {existing && (remove
            ? <Button variant="danger" onClick={() => { fin.repo.softDelete(existing.id); onClose(); }}>Yes, delete</Button>
            : <Button variant="danger" onClick={() => setRemove(true)}>Delete</Button>)}
          <span style={{ flex: 1 }} />
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!name.trim()} onClick={save}>{existing ? 'Save' : 'Add'}</Button>
        </>
      )}>
      <Field label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Emergency fund" autoFocus={!existing} /></Field>
      <Field label="Where the money is" hint={account ? (held == null ? 'No balance for it yet.' : `It holds MVR ${fmt(held)}: the whole balance counts.`) : 'Cash at home, a box, someone holding it: you keep the amount up to date.'}>
        <Select value={account} onChange={(e) => setAccount(e.target.value)}>
          <option value="">Outside the bank</option>
          {accounts.map((a) => <option key={a.key} value={a.key}>{a.name}</option>)}
        </Select>
      </Field>
      {!existing && !account && <Field label="Saved so far (MVR)"><Input inputMode="decimal" value={saved} onChange={(e) => setSaved(e.target.value)} placeholder="0" /></Field>}
      <div className="fin-row-2">
        <Field label="Target (MVR)"><Input inputMode="decimal" value={target} onChange={(e) => setTarget(e.target.value)} placeholder="60000" /></Field>
        <Field label="Reach it by (optional)"><Input type="month" value={by} min={thisMonth()} onChange={(e) => setBy(e.target.value)} /></Field>
      </div>
    </Sheet>
  );
}

/** Money put in or taken out of one you keep outside the bank. */
function AmountSheet({ fin, goal, onClose }) {
  const [way, setWay] = useState('in');
  const [amount, setAmount] = useState('');
  const d = goal.data;
  const n = num(amount);
  const next = way === 'set' ? n : (d.saved || 0) + (way === 'in' ? n : -n);
  const ok = way === 'set' ? amount.trim() !== '' : n > 0;
  const save = async () => {
    const change = Math.round((next - (d.saved || 0)) * 100) / 100;
    const date = nowParts().date;
    // "The amount now" puts a figure right; only money in or out counts as put aside.
    await fin.repo.update(goal.id, { data: { ...d, saved: Math.round(next * 100) / 100, updated: date, log: way === 'set' ? d.log || [] : [...(d.log || []), { date, amount: change }] } });
    onClose();
  };
  return (
    <Sheet open onClose={onClose} title={goal.title}
      footer={(<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!ok} onClick={save}>Save</Button></>)}>
      <div className="segmented fin-kind" role="radiogroup" aria-label="What happened">
        {[['in', 'Put in'], ['out', 'Took out'], ['set', 'The amount now']].map(([id, label]) => (
          <button key={id} type="button" role="radio" aria-checked={way === id} className={`segment ${way === id ? 'is-on' : ''}`} onClick={() => setWay(id)}>{label}</button>
        ))}
      </div>
      <Field label="MVR" hint={ok ? `It will hold MVR ${fmt(next)}.` : `It holds MVR ${fmt(d.saved || 0)}.`}>
        <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0" autoFocus />
      </Field>
    </Sheet>
  );
}

function LimitSheet({ fin, start, onClose }) {
  const limits = fin.settings.limits;
  const [cat, setCat] = useState(start || 'all');
  const have = limits.find((l) => l.cat === cat);
  const [amount, setAmount] = useState(have && start ? String(have.amount) : '');
  const avg = usual(cat, fin.txns, thisMonth(), fin.settings);
  const save = () => {
    saveSettings(fin, { limits: [...limits.filter((l) => l.cat !== cat), { cat, amount: num(amount) }] });
    onClose();
  };
  return (
    <Sheet open onClose={onClose} title={start ? limitName(start) : 'Set a limit'}
      footer={(
        <>
          {have && <Button variant="danger" onClick={() => { saveSettings(fin, { limits: limits.filter((l) => l.cat !== cat) }); onClose(); }}>Remove</Button>}
          <span style={{ flex: 1 }} />
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={num(amount) <= 0} onClick={save}>Save</Button>
        </>
      )}>
      {!start && (
        <Field label="On">
          <Select value={cat} onChange={(e) => setCat(e.target.value)}>
            <option value="all">All spending</option>
            {GROUPS.filter((g) => g.cats.length).map((g) => <option key={g.id} value={g.id}>{`${g.label} (group)`}</option>)}
            {pickableFor('out').map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          </Select>
        </Field>
      )}
      <Field label="A month, at most (MVR)" hint={avg == null ? undefined : `You usually spend MVR ${fmt(avg)}.`}>
        <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={avg ? String(Math.round(avg / 100) * 100) : '0'} autoFocus />
      </Field>
    </Sheet>
  );
}
