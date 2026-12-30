import { fmt, shortDay } from './money';
import { inMvr } from './balance';

/** "USD 31.39 to pay by 31 Jan". */
export const billText = (b, cur) => `${cur} ${fmt(b.left)} ${b.late ? `was to be paid by ${shortDay(b.due)}` : `to pay by ${shortDay(b.due)}`}`;

/**
 * A credit card at the top of its transactions (cards.js): what's owed now, and its statements
 * with what's left on each. Tapping one lists that statement instead of the month; again, back.
 */
export default function CardOwed({ s, bill, onBill }) {
  const cur = s.acc.currency;
  const range = (b) => `${shortDay(b.from)} – ${shortDay(b.close)}`;
  return (
    <div className="fin-owe">
      <div className="fin-owe-top">
        <span>{s.owed < 0 ? 'Paid ahead' : 'You owe now'}</span>
        <strong>{cur} {fmt(Math.abs(s.owed))}{cur !== 'MVR' && <small> · MVR {fmt(inMvr(Math.abs(s.owed), cur))}</small>}</strong>
      </div>
      <ul>
        {s.bills.map((b) => (
          <li key={b.close}>
            <button type="button" className={`fin-owe-bill ${bill === b.close ? 'is-on' : ''}`} aria-pressed={bill === b.close} onClick={() => onBill(bill === b.close ? '' : b.close)}>
              <span>{range(b)}<small>{b.open ? 'Running now' : s.bills.find((x) => !x.open) === b ? 'Last statement' : 'Earlier statement'} · {cur} {fmt(b.spent)} spent</small></span>
              {b.left > 0
                ? <span className={b.late ? 'is-late' : ''}>{cur} {fmt(b.left)}<small>{b.late ? 'was due' : 'pay by'} {shortDay(b.due)}</small></span>
                : <span className="is-paid">{b.spent > 0 ? 'Paid' : 'Nothing yet'}</span>}
            </button>
          </li>
        ))}
      </ul>
      {s.older > 0 && <p className="fin-help">{cur} {fmt(s.older)} of it is from purchases that aren’t here: import an earlier statement to see them.</p>}
      {s.known && s.acc.statementTo && <p className="fin-help">Purchases are here from {shortDay(s.known)} {s.known.slice(0, 4)}. Payments clear the oldest first.</p>}
    </div>
  );
}
