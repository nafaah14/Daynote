import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  HandCoins, Pencil, Trash2, ArrowLeft, FileText, ChevronRight, ArrowDownLeft, ArrowUpRight, SlidersHorizontal,
} from 'lucide-react';
import { useRepo } from '../../core/db/repo';
import {
  Card, Row, SectionLabel, EmptyState, Button, Sheet, Field, Input, Textarea, Toggle, useBackClose,
} from '../../core/ui/components';
import { PinMenu, Fab } from '../../core/ui/extras';
import { Tiles, Section, Cards, ItemCard, AddBar, Avatar, Pill } from '../../core/ui/kit';
import { registerProvider, isOnAgendaDay } from '../../core/dashboardRegistry';
import {
  currentMonthKey, monthLabel, nextDueDate, pendingAmount, monthlyAging, buildLedger,
} from '../../core/paymentsLedger';
import './payments.css';

export const ITEM_TYPE = 'payments.item';
export const TX_TYPE = 'payments.tx';

export const CATEGORIES = ['Rent', 'Loan', 'Subscription', 'Utility', 'Other'];

const CURRENCY = 'MVR';
export const fmt = (n) =>
  `${CURRENCY} ${Math.abs(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Format a date string as a clean date (no relative "x days ago"). */
const fmtDate = (d) => {
  if (!d) return '—';
  try { return new Date(d).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' }); }
  catch { return d; }
};

const paymentsFor = (repo, itemId) => repo.query({ type: TX_TYPE }).filter((t) => t.data.itemId === itemId);

export function statusOf(item, pending) {
  if (item.data.active === false) return { key: 'paused', label: 'Paused', color: 'var(--muted)' };
  if (Math.abs(pending) < 0.01) return { key: 'settled', label: 'Settled', color: 'var(--in)' };
  if (pending > 0) {
    return { key: 'pending', label: item.data.kind === 'pay' ? 'You owe' : 'Owed to you', color: 'var(--out)' };
  }
  return { key: 'credit', label: item.data.kind === 'pay' ? 'You overpaid' : 'Overpaid to you', color: 'var(--gold)' };
}

/* -------------------------------- item editor ---------------------------- */

function ItemSheet({ existing, initialKind, initialName, onClose }) {
  const repo = useRepo();
  const isNew = !existing;
  const d = existing?.data || {};
  const [kind, setKind] = useState(d.kind || initialKind || 'receive');
  const [name, setName] = useState(existing?.title || initialName || '');
  const [category, setCategory] = useState(d.category || '');
  const [amount, setAmount] = useState(d.amount ?? '');
  const [startMonth, setStartMonth] = useState(d.startMonth || currentMonthKey());
  const [endMonth, setEndMonth] = useState(d.endMonth || '');
  const [dueDay, setDueDay] = useState(d.dueDay || 1);
  const [notes, setNotes] = useState(d.notes || '');
  const [remind, setRemind] = useState(d.remind !== false);
  const [active, setActive] = useState(d.active !== false);
  const [home, setHome] = useState(existing?.home || 'auto');
  const [error, setError] = useState(null);

  const save = () => {
    setError(null);
    if (!name.trim()) return setError('Give it a name — what this payment is for.');
    const amt = parseFloat(amount);
    if (Number.isNaN(amt) || amt <= 0) return setError('Enter a valid monthly amount.');
    const start = startMonth || currentMonthKey();
    if (endMonth && endMonth < start) return setError("End month can't be before the start month.");

    const day = Math.min(31, Math.max(1, Number(dueDay) || 1));
    const data = {
      // What Finance keeps here (who pays it) stays.
      ...d, pushedAt: null,
      kind, category: category.trim(), amount: amt,
      startMonth: start, endMonth: endMonth || null,
      dueDay: day, active, remind, notes: notes.trim(),
    };
    const dueAt = (active && remind) ? nextDueDate(data, new Date()) : null;
    const payload = { title: name.trim(), home, dueAt, data };

    if (isNew) repo.create(ITEM_TYPE, payload);
    else repo.update(existing.id, payload);
    onClose();
  };

  const remove = () => {
    if (existing) {
      paymentsFor(repo, existing.id).forEach((t) => repo.softDelete(t.id));
      repo.softDelete(existing.id);
    }
    onClose();
  };

  return (
    <Sheet open onClose={onClose}
      title={isNew ? 'New payment' : 'Edit payment'}
      headerActions={<PinMenu value={home} onChange={setHome} autoLabel="due or overdue" />}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save}>{isNew ? 'Add' : 'Save'}</Button></>}>
      <Field label="Direction">
        <div className="segmented" role="radiogroup" aria-label="Direction">
          <button type="button" role="radio" aria-checked={kind === 'receive'}
            className={`segment ${kind === 'receive' ? 'is-on' : ''}`} onClick={() => setKind('receive')}>I receive this</button>
          <button type="button" role="radio" aria-checked={kind === 'pay'}
            className={`segment ${kind === 'pay' ? 'is-on' : ''}`} onClick={() => setKind('pay')}>I pay this</button>
        </div>
      </Field>
      <Field label="What for">
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Flat rent, laptop loan" autoFocus />
      </Field>
      <Field label="Who" hint="Optional — the person or company.">
        <Input value={category} onChange={(e) => setCategory(e.target.value)} list="pay-categories" placeholder="Landlord, Ahmed…" />
        <datalist id="pay-categories">{CATEGORIES.map((c) => <option key={c} value={c} />)}</datalist>
      </Field>
      <Field label="Monthly amount">
        <Input type="number" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" />
      </Field>
      <Field label="Start month">
        <Input type="month" value={startMonth} onChange={(e) => setStartMonth(e.target.value)} />
      </Field>
      <Field label="End month" hint="Leave blank if it's ongoing.">
        <Input type="month" value={endMonth} onChange={(e) => setEndMonth(e.target.value)} />
      </Field>
      <Field label="Due day of month" hint="Clamped to the last day for shorter months.">
        <Input type="number" min="1" max="31" value={dueDay} onChange={(e) => setDueDay(e.target.value)} />
      </Field>
      <Field label="Notes">
        <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} placeholder="Unit, contact, agreement details…" />
      </Field>
      <div className="option-row" style={{ padding: '4px 0 var(--sp-4)' }}>
        <span className="option-body"><span className="option-title">Remind me</span><span className="option-hint">A notification when this becomes due.</span></span>
        <span className="option-control"><Toggle checked={remind} onChange={setRemind} label="Remind me when due" /></span>
      </div>
      {!isNew && (
        <div className="option-row" style={{ padding: '4px 0 var(--sp-4)' }}>
          <span className="option-body"><span className="option-title">Active</span><span className="option-hint">Paused items stop accruing and reminding.</span></span>
          <span className="option-control"><Toggle checked={active} onChange={setActive} label="Active" /></span>
        </div>
      )}
      {error && <p className="settings-error">{error}</p>}
      {!isNew && <Button variant="danger" size="sm" onClick={remove}><Trash2 size={14} /> Delete, with its payment history</Button>}
    </Sheet>
  );
}

/* -------------------------------- payment editor with allocation -------------------------------- */

function PaymentSheet({ item, existing, onClose }) {
  const repo = useRepo();
  const isNew = !existing;
  const payments = paymentsFor(repo, item.id);
  const aging = monthlyAging(item.data, payments);
  const owedMonths = aging.months.filter((m) => m.pending > 0.01);

  // For existing tx, load its allocations
  const existingAllocs = existing?.data?.allocations || [];

  // Start with blank amount (never auto-fill)
  const [totalAmount, setTotalAmount] = useState(existing ? String(existing.data.amount) : '');
  const [date, setDate] = useState(existing?.data?.date || new Date().toISOString().slice(0, 10));
  const [note, setNote] = useState(existing?.data?.note || '');

  /**
   * Allocation rows are the primary path now, not an opt-in toggle — if
   * anything is pending, you pick which month(s) it settles. The one
   * concession to friction: with exactly one month owed, that row is
   * prefilled with its full pending amount, so the common case is still a
   * single tap — it's still saved as an explicit allocation, just a
   * one-entry one. An empty `allocs` array (nothing pending, and not
   * editing a previously-allocated entry) falls back to the plain amount
   * field below, saved with `allocations: []` — explicit "no month", not
   * legacy.
   */
  const [allocs, setAllocs] = useState(() => {
    if (existingAllocs.length > 0) return existingAllocs.map((a) => ({ ...a }));
    if (owedMonths.length === 1) {
      return [{ month: owedMonths[0].month, amount: String(owedMonths[0].pending), note: '' }];
    }
    return owedMonths.map((m) => ({ month: m.month, amount: '', note: '' }));
  });

  const updateAlloc = (i, patch) => setAllocs((a) => a.map((x, j) => j === i ? { ...x, ...patch } : x));

  const allocTotal = allocs.reduce((s, a) => s + (parseFloat(a.amount) || 0), 0);

  // Its bank transfers stay with it; an entry you changed keeps your amount.
  const kept = existing?.data.txns?.length ? { txns: existing.data.txns, auto: !!existing.data.auto, edited: true } : {};
  const save = () => {
    if (allocs.length > 0) {
      const validAllocs = allocs.filter((a) => parseFloat(a.amount) > 0);
      if (validAllocs.length === 0) return;
      const total = validAllocs.reduce((s, a) => s + parseFloat(a.amount), 0);
      const payload = {
        title: item.title,
        data: {
          ...kept,
          itemId: item.id,
          amount: total,
          date,
          note: note.trim(),
          allocations: validAllocs.map((a) => ({
            month: a.month,
            amount: parseFloat(a.amount),
            note: (a.note || '').trim(),
          })),
        },
      };
      if (isNew) repo.create(TX_TYPE, payload);
      else repo.update(existing.id, payload);
    } else {
      const amt = parseFloat(totalAmount);
      if (Number.isNaN(amt) || amt <= 0) return;
      const payload = {
        title: item.title,
        data: { ...kept, itemId: item.id, amount: amt, date, note: note.trim(), allocations: [] },
      };
      if (isNew) repo.create(TX_TYPE, payload);
      else repo.update(existing.id, payload);
    }
    onClose();
  };

  const remove = () => { repo.softDelete(existing.id); onClose(); };
  const isPayDir = item.data.kind === 'pay';

  return (
    <Sheet open onClose={onClose}
      title={isNew ? (isPayDir ? 'Log payment' : 'Log receipt') : 'Edit entry'}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save}>{isNew ? 'Log it' : 'Save'}</Button></>}>

      <Field label="Date">
        <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </Field>

      {allocs.length > 0 ? (
        <>
          <SectionLabel>Allocate by month</SectionLabel>
          {allocs.map((a, i) => (
            <div key={a.month} className="pay-alloc-row">
              <div className="pay-alloc-header">
                <span className="pay-alloc-month">{monthLabel(a.month)}</span>
                <span className="pay-alloc-owed">
                  {owedMonths.find((m) => m.month === a.month)
                    ? `${fmt(owedMonths.find((m) => m.month === a.month).pending)} pending`
                    : 'No balance'}
                </span>
              </div>
              <Input type="text" inputMode="decimal" value={a.amount}
                onChange={(e) => updateAlloc(i, { amount: e.target.value })} placeholder="0.00" />
              <Input value={a.note} onChange={(e) => updateAlloc(i, { note: e.target.value })}
                placeholder="Note for this month…" style={{ marginTop: 4, fontSize: 13 }} />
            </div>
          ))}
          <p className="settings-note" style={{ marginTop: 'var(--sp-2)' }}>
            Total: <strong className="mono">{fmt(allocTotal)}</strong>
          </p>
        </>
      ) : (
        <>
          <Field label={isPayDir ? 'Amount paid' : 'Amount received'}>
            <Input type="text" inputMode="decimal" value={totalAmount}
              onChange={(e) => setTotalAmount(e.target.value)} placeholder="0.00" autoFocus />
          </Field>
        </>
      )}

      <Field label="Note" hint="Optional — bank transfer, partial payment…">
        <Input value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>

      {!isNew && <Button variant="danger" size="sm" onClick={remove}><Trash2 size={14} /> Delete this entry</Button>}
    </Sheet>
  );
}

/* -------------------------------- report preview -------------------------------- */

function ReportPreview({ item, payments, onClose }) {
  useBackClose(onClose);
  const isPayDir = item.data.kind === 'pay';
  const chargeWord = isPayDir ? 'Charge due' : 'Rent due';
  const payWord = isPayDir ? 'Paid' : 'Received';

  const printedOn = new Date();
  // Filename the browser suggests when saving as PDF comes from document.title.
  // Give it the payment name + date, e.g. "Car Parking Rent C-0210 — Statement 2026-08-03".
  const fileTitle = `${item.title} — Statement ${printedOn.toLocaleDateString('en-CA')}`;

  // Shared with the inline ledger view (PaymentHistoryView) — one row per
  // payment rather than one per allocation slice, so a split payment reads
  // as a single line with a "Jun 2026 X + Dec 2025 Y" style description.
  const ledger = buildLedger(item.data, payments);
  const ledgerRows = ledger.rows.map((r) => ({
    ...r,
    label: r.type === 'charge'
      ? `${chargeWord} — ${monthLabel(r.month)}`
      : [payWord, r.note, allocSummary(r.allocations)].filter(Boolean).join(' — '),
  }));

  const handlePrint = () => {
    const prev = document.title;
    document.title = fileTitle;
    document.body.classList.add('printing-report');
    const cleanup = () => {
      document.body.classList.remove('printing-report');
      document.title = prev;
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    window.print();
    // Safety net for browsers that don't fire afterprint reliably.
    setTimeout(cleanup, 1000);
  };

  const periodLabel = `${monthLabel(item.data.startMonth)} — ${item.data.endMonth ? monthLabel(item.data.endMonth) : 'ongoing'}`;

  return (
    <div className="pay-history-scrim pay-report-scrim">
      <div className="pay-history-top no-print">
        <div className="pay-history-heading">
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Back"><ArrowLeft size={19} /></button>
          <div className="pay-history-titles">
            <h2 className="pay-history-title">Report preview</h2>
          </div>
        </div>
        <button type="button" className="btn btn-primary btn-sm" onClick={handlePrint}>Print / Save PDF</button>
      </div>

      <div className="pay-history-scroll pay-report-body">
        <div className="pay-report-content">
          <div className="pay-report-head">
            <h1 className="pay-report-h1">Payment Statement</h1>
            <p className="pay-report-generated">Generated {printedOn.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })}</p>
          </div>

          <h2 className="pay-report-h2">{item.title}</h2>
          <p className="pay-report-who">
            {isPayDir ? 'Payment you make' : 'Payment you receive'}
            {' · '}{fmt(item.data.amount)} / month
            {' · '}{periodLabel}
            {item.data.category ? ` · ${item.data.category}` : ''}
          </p>

          <div className="pay-report-summary">
            <div className="pay-report-summary-row">
              <span>Total billed</span><span className="mono">{fmt(ledger.totalBilled)}</span>
            </div>
            <div className="pay-report-summary-row">
              <span>Total {isPayDir ? 'paid' : 'settled'}</span><span className="mono">{fmt(ledger.totalSettled)}</span>
            </div>
            <div className="pay-report-summary-row pay-report-summary-total">
              <span>Balance</span>
              <span className={`mono ${ledger.balance > 0.01 ? 'pay-report-outstanding' : ''}`}>{fmt(ledger.balance)}</span>
            </div>
          </div>

          <table className="pay-report-table">
            <thead>
              <tr><th>Date</th><th>Description</th><th className="pay-report-num">Amount</th><th className="pay-report-num">Running balance</th></tr>
            </thead>
            <tbody>
              {ledgerRows.map((r, i) => (
                <tr key={i} className={r.type === 'payment' ? 'pay-report-payment-row' : ''}>
                  <td className="pay-report-date">{fmtDate(r.date)}</td>
                  <td>{r.label}</td>
                  <td className={`mono pay-report-num ${r.type === 'charge' ? 'pay-report-amt-due' : 'pay-report-amt-received'}`}>
                    {r.type === 'charge' ? `+${fmt(r.amount)}` : `\u2212${fmt(r.amount)}`}
                  </td>
                  <td className={`mono pay-report-num ${r.balance > 0.01 ? 'pay-report-outstanding' : ''}`}>{fmt(r.balance)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/* -------------------------------- history / detail -------------------------------- */

/** "Jun 2026 MVR 3,500.00 + Dec 2025 MVR 500.00" — null when there's nothing to summarise. */
export function allocSummary(allocations) {
  if (!allocations || allocations.length === 0) return null;
  return allocations.map((a) => `${monthLabel(a.month)} ${fmt(a.amount)}`).join(' + ');
}

/** A month's line in the ledger: Paid, part paid, due now, or overdue. */
function monthState(m, thisMonth) {
  if (m.pending < 0.01) return { label: 'Paid', tone: 'in' };
  if (m.paid > 0.01) return { label: `${fmt(m.pending)} left`, tone: 'gold' };
  return m.month >= thisMonth ? { label: 'Due', tone: 'gold' } : { label: 'Unpaid', tone: 'out' };
}

/** "For Jun + Jul 2026" from a payment's allocations (months only — amounts are on the line). */
function forMonths(allocations) {
  if (!allocations || allocations.length === 0) return null;
  const keys = allocations.map((x) => x.month).filter(Boolean).sort();
  if (!keys.length) return null;
  const years = new Set(keys.map((k) => k.slice(0, 4)));
  const short = (k) => new Date(`${k}-01T00:00:00`).toLocaleDateString([], { month: 'short' });
  const text = years.size === 1
    ? `${keys.map(short).join(' + ')} ${keys[0].slice(0, 4)}`
    : keys.map(monthLabel).join(' + ');
  return `For ${text}`;
}

function PaymentHistoryView({ item, onClose }) {
  useBackClose(onClose);
  const repo = useRepo();
  // Re-read the item live from repo so edits are reflected immediately
  const liveItem = repo.query({ type: ITEM_TYPE }).find((i) => i.id === item.id) || item;
  const payments = paymentsFor(repo, liveItem.id);
  const aging = monthlyAging(liveItem.data, payments);
  const ledger = buildLedger(liveItem.data, payments);
  const status = statusOf(liveItem, ledger.balance);
  const isPayDir = liveItem.data.kind === 'pay';
  const payWord = isPayDir ? 'Paid' : 'Received';
  const months = aging.months.slice().reverse();
  const paidRows = ledger.rows.filter((r) => r.type === 'payment').reverse();

  const [logging, setLogging] = useState(undefined);
  const [showReport, setShowReport] = useState(false);
  const [editing, setEditing] = useState(false);

  if (showReport) {
    return <ReportPreview item={liveItem} payments={payments} onClose={() => setShowReport(false)} />;
  }

  return (
    <div className="pay-history-scrim">
      <div className="pay-history-top">
        <div className="pay-history-heading">
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Back"><ArrowLeft size={19} /></button>
          <div className="pay-history-titles">
            <h2 className="pay-history-title">{liveItem.title}</h2>
            <p className="pay-history-sub">
              {[liveItem.data.category, `${fmt(liveItem.data.amount)} / month`].filter(Boolean).join(' · ')}
            </p>
          </div>
        </div>
        <div className="pay-history-actions">
          <button type="button" className="icon-btn" onClick={() => setShowReport(true)} aria-label="Report" title="Report">
            <FileText size={18} />
          </button>
          <button type="button" className="icon-btn" onClick={() => setEditing(true)} aria-label="Edit"><Pencil size={18} /></button>
        </div>
      </div>

      <div className="pay-history-scroll">
        <Card className="pay-ledger-summary">
          <div className="pay-ledger-summary-row">
            <span>Total billed</span>
            <span className="mono">{fmt(ledger.totalBilled)}</span>
          </div>
          <div className="pay-ledger-summary-row">
            <span>Total settled</span>
            <span className="mono">{fmt(ledger.totalSettled)}</span>
          </div>
          {aging.credit > 0.01 && (
            <div className="pay-ledger-summary-row">
              <span>Paid ahead</span>
              <span className="mono" style={{ color: 'var(--gold)' }}>{fmt(aging.credit)}</span>
            </div>
          )}
          <div className="pay-ledger-summary-row pay-ledger-summary-total">
            <span>{status.label}</span>
            <span className="mono" style={{ color: status.color }}>{fmt(ledger.balance)}</span>
          </div>
        </Card>

        {/* Months: one line each, newest first — what was due and whether it's settled. */}
        <SectionLabel right={<span className="mono count">{months.length}</span>}>Months</SectionLabel>
        {months.length === 0 ? (
          <Card>
            <EmptyState icon={HandCoins} title="Nothing due yet" body="Each month shows up here once it starts." />
          </Card>
        ) : (
          <Card>
            <div className="ruled pay-list">
              {months.map((m) => {
                const st = monthState(m, currentMonthKey());
                return (
                  <div key={m.month} className="pay-month">
                    <span className="pay-month-name">{monthLabel(m.month)}</span>
                    <span className="pay-month-due mono">{fmt(m.due)}</span>
                    <span className={`pay-pill is-${st.tone}`}>{st.label}</span>
                  </div>
                );
              })}
            </div>
          </Card>
        )}

        {/* Payments: one line each, newest first; tap to change or delete. */}
        <SectionLabel right={<span className="mono count">{paidRows.length}</span>}>
          {isPayDir ? 'Payments' : 'Receipts'}
        </SectionLabel>
        {paidRows.length === 0 ? (
          <Card>
            <EmptyState icon={HandCoins} title={isPayDir ? 'No payments yet' : 'No receipts yet'} body="Log one with the + button." />
          </Card>
        ) : (
          <Card>
            <div className="ruled pay-list">
              {paidRows.map((r) => (
                <button key={r.id} type="button" className="pay-tx"
                  onClick={() => setLogging(payments.find((p) => p.id === r.id))}>
                  <span className="pay-tx-main">
                    <span className="pay-tx-date">{fmtDate(r.date)}</span>
                    <span className="pay-tx-for">
                      {[forMonths(r.allocations), r.note, payments.find((p) => p.id === r.id)?.data.txns?.length && 'from your bank'].filter(Boolean).join(' · ') || payWord}
                    </span>
                  </span>
                  <span className="pay-tx-amt mono">{fmt(r.amount)}</span>
                  <ChevronRight size={16} className="pay-tx-chev" />
                </button>
              ))}
            </div>
          </Card>
        )}
      </div>

      <Fab className="fab-overlay"
        label={liveItem.data.kind === 'pay' ? 'Log payment' : 'Log receipt'}
        onClick={() => setLogging(null)} />

      {logging !== undefined && (
        <PaymentSheet item={liveItem} existing={logging || undefined} onClose={() => setLogging(undefined)} />
      )}

      {editing && (
        <ItemSheet existing={liveItem} onClose={() => setEditing(false)} />
      )}
    </div>
  );
}

/* -------------------------------- screen -------------------------------- */

export function PaymentsScreen() {
  const repo = useRepo();
  const [tab, setTab] = useState('receive');
  const [viewing, setViewing] = useState(null);
  const [editing, setEditing] = useState(undefined);
  const [draft, setDraft] = useState('');

  const rowsFor = (kind) => repo.query({ type: ITEM_TYPE }).filter((i) => i.data.kind === kind).map((item) => {
    const payments = paymentsFor(repo, item.id);
    const pending = pendingAmount(item.data, payments);
    return { item, pending, status: statusOf(item, pending) };
  });
  const totalOf = (rs) => rs.reduce((s, r) => s + Math.max(r.pending, 0), 0);
  const receive = rowsFor('receive');
  const pay = rowsFor('pay');
  const rows = tab === 'pay' ? pay : receive;

  const order = { pending: 0, credit: 1, settled: 2, paused: 3 };
  rows.sort((a, b) => (order[a.status.key] - order[b.status.key]) || (b.pending - a.pending));
  const owing = rows.filter((r) => r.status.key === 'pending' || r.status.key === 'credit');
  const settled = rows.filter((r) => r.status.key === 'settled');
  const paused = rows.filter((r) => r.status.key === 'paused');

  const tiles = [
    { id: 'receive', label: 'Owed to you', icon: ArrowDownLeft, color: 'var(--in)', count: fmt(totalOf(receive)), big: true, sticky: true },
    { id: 'pay', label: 'You owe', icon: ArrowUpRight, color: 'var(--out)', count: fmt(totalOf(pay)), big: true, sticky: true },
  ];

  const tone = (key) => (key === 'pending' ? 'out' : key === 'credit' ? 'gold' : key === 'settled' ? 'in' : 'muted');
  const card = ({ item, pending, status }) => (
    <ItemCard
      key={item.id}
      lead={<Avatar color={item.data.kind === 'pay' ? 'var(--out)' : 'var(--in)'}>{(item.title[0] || '?').toUpperCase()}</Avatar>}
      title={item.title}
      onOpen={() => setViewing(item)}
      meta={
        <>
          {item.data.category && <span className="kit-when">{item.data.category}</span>}
          <span className="mono">{fmt(item.data.amount)}/mo</span>
          {item.data.match && <span>Follows your bank</span>}
        </>
      }
      actions={
        <span className="pay-card-right">
          <span className="pay-card-amt mono" style={{ color: status.color }}>{fmt(pending)}</span>
          <Pill tone={tone(status.key)}>{status.label}</Pill>
        </span>
      }
    />
  );
  const section = (label, rs) => rs.length > 0 && <Section key={label} label={label} count={rs.length}><Cards>{rs.map(card)}</Cards></Section>;

  return (
    <div className="page kit-page">
      <div className="page-head">
        <h1 className="page-title serif">Payments</h1>
      </div>

      {[...receive, ...pay].some((r) => !r.item.data.match) && (
        <p className="settings-note"><Link to="/finance?tab=owed">Connect them to your bank transactions in Finance</Link> and they log themselves.</p>
      )}

      <Tiles tiles={tiles} value={tab} onChange={(id) => id && setTab(id)} cols={2} label="Direction" />

      {rows.length === 0 ? (
        <Card>
          <EmptyState icon={HandCoins}
            title={tab === 'pay' ? 'Nothing you pay yet' : 'Nothing you receive yet'}
            body="Type a name below — rent, a loan, a subscription — and set the monthly amount." />
        </Card>
      ) : (
        <>
          {section(tab === 'pay' ? 'To pay' : 'To collect', owing)}
          {section('Settled', settled)}
          {section('Paused', paused)}
        </>
      )}

      <AddBar value={draft} onChange={setDraft} onSubmit={() => setEditing(null)}
        placeholder={tab === 'pay' ? 'Add something you pay' : 'Add something you receive'}
        onMore={() => setEditing(null)} moreIcon={SlidersHorizontal} moreLabel="Add with details"
        accent={tab === 'pay' ? 'var(--out)' : 'var(--in)'} />

      {editing !== undefined && (
        <ItemSheet existing={editing || undefined} initialKind={tab} initialName={editing ? undefined : draft.trim()}
          onClose={() => { setEditing(undefined); if (editing === null) setDraft(''); }} />
      )}
      {viewing && <PaymentHistoryView item={viewing} onClose={() => setViewing(null)} />}
    </div>
  );
}

export const renderEditor = (record, close) => <ItemSheet existing={record || undefined} onClose={close} />;

/* ------------------------------ dashboard ------------------------------- */

const toDashboardItem = (i) => ({
  id: i.id, title: i.title, type: 'payments',
  dueDate: i.dueAt, pinned: i.home === 'pinned',
  // No swipe-to-complete for Payments — "paid" is a computed ledger balance
  // (see statusOf/pendingAmount above), not a flag there's anything to flip.
  completed: false, completedAt: null,
  record: i,
});

/**
 * The Dashboard's quick-add "Payment" action means "log a receipt" — but
 * unlike every other module's quick-add, there's no single blank form for
 * that: PaymentSheet logs an entry against one specific, already-existing
 * payment item. So this picks the item first, then hands off to the same
 * PaymentSheet the Payments screen itself uses to log one.
 */
function QuickReceiptPicker({ onClose }) {
  const repo = useRepo();
  const [item, setItem] = useState(null);
  const items = repo.query({ type: ITEM_TYPE }).filter((i) => i.data.active !== false);

  if (item) return <PaymentSheet item={item} onClose={onClose} />;

  return (
    <Sheet open onClose={onClose} title="Log a payment — which one?">
      {items.length === 0 ? (
        <EmptyState icon={HandCoins} title="Nothing set up yet" body="Add a payment in Payments first, then log against it here." />
      ) : (
        <div className="ruled">
          {items.map((i) => (
            <Row key={i.id}
              accent={i.data.kind === 'pay' ? 'var(--out)' : 'var(--in)'}
              title={i.title}
              onClick={() => setItem(i)}
              meta={
                <span className="pay-item-sub">
                  {i.data.category && <span style={{ fontWeight: 500 }}>{i.data.category}</span>}
                  <span className="mono">{fmt(i.data.amount)}/mo</span>
                </span>
              }
            />
          ))}
        </div>
      )}
    </Sheet>
  );
}

registerProvider({
  id: 'payments',
  getItemsForDate: (date, repo) => repo.query({ type: ITEM_TYPE })
    .filter((i) => i.data.active !== false && isOnAgendaDay(i.dueAt, false, date))
    .map(toDashboardItem),
  getPinnedItems: (repo) => repo.query({ type: ITEM_TYPE })
    .filter((i) => i.home === 'pinned')
    .map(toDashboardItem),
  togglePin: (repo, item) => repo.update(item.id, { home: item.pinned ? 'auto' : 'pinned' }),
  renderQuickAdd: (close) => <QuickReceiptPicker onClose={close} />,
});

/* ------------------------------- manifest ------------------------------ */

export default {
  id: 'payments', title: 'Payments', icon: HandCoins, accent: 'var(--accent-loans)', tier: 'integrated',
  routes: [{ path: '/payments', element: <PaymentsScreen /> }],
  renderRef: (record) => <span className="ref-chip">{record.title}</span>,
  search: ({ repo }, q) =>
    repo.query({ type: ITEM_TYPE })
      .filter((i) => i.title.toLowerCase().includes(q) || (i.data.category || '').toLowerCase().includes(q))
      .map((i) => ({ id: i.id, title: i.title, sub: i.data.kind === 'pay' ? 'You pay' : 'You receive', to: '/payments' })),
  quickActions: [{ id: 'new-payment', label: 'New payment', icon: HandCoins, to: '/payments' }],
  raiseEvents: ({ repo }) => {
    const now = new Date().toISOString();
    const items = repo.query({ type: ITEM_TYPE }).filter((i) => i.data.active !== false);
    const notices = [];
    items.forEach((i) => {
      if (!i.dueAt || i.dueAt > now) return;
      if (i.data.remind !== false) {
        notices.push({ title: i.data.kind === 'pay' ? 'Payment due' : 'Payment expected', body: i.title, url: '/payments', kind: 'reminder', dedupeKey: `payment:${i.id}:${i.dueAt}` });
      }
      const next = nextDueDate(i.data, new Date(Date.parse(i.dueAt) + 1000));
      if (next !== i.dueAt) repo.update(i.id, { dueAt: next, data: { ...i.data, pushedAt: null } });
    });
    return notices;
  },
  notifications: [{ id: 'payments.due', label: 'Payments due', hint: 'When a payment becomes due.', default: true }],
};
