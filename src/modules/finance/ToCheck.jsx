import { useMemo, useState } from 'react';
import { ArrowLeft, CheckCircle2 } from 'lucide-react';
import { Card, EmptyState, Button } from '../../core/ui/components';
import { Section } from '../../core/ui/kit';
import { toCheck } from './review';
import { markChecked, joinPlaces, keepApart } from './store';
import { catOf, mvrOf, shortDay } from './money';
import { CAT } from './categories';
import { CatBadge, Amount } from './ui';
import { TxnSheet } from './Transactions';

const SHOW = 25;

/**
 * To check (review.js): big amounts still counted, places that look like one. Transfers between
 * your accounts and amounts that came in and went straight out aren't asked — they're left out
 * on their own. Each is answered in a tap; tapping the row opens it to change anything else
 * (saving it counts as checked).
 */
export default function ToCheck({ fin, onBack }) {
  const c = useMemo(() => toCheck(fin), [fin]);
  const [open, setOpen] = useState(null);
  const [more, setMore] = useState({});
  const over = fin.settings.reviewOver;

  const list = (id, items, render) => (
    <div className="fin-checks">
      {(more[id] ? items : items.slice(0, SHOW)).map(render)}
      {items.length > SHOW && !more[id] && (
        <button type="button" className="fin-link fin-more" onClick={() => setMore((m) => ({ ...m, [id]: true }))}>Show all {items.length}</button>
      )}
    </div>
  );
  return (
    <div className="fin-review-page">
      <div className="fin-check-top">
        <button type="button" className="fin-back" onClick={onBack}><ArrowLeft size={16} /> Summary</button>
        <h2 className="fin-check-title-h">To check</h2>
        <p className="fin-help">Transfers between your accounts and money that came in and went straight out are left out on their own. Only big amounts and places written two ways are asked about.</p>
      </div>

      {c.total === 0 && (
        <Card>
          <EmptyState icon={CheckCircle2} title="All checked"
            body={`Nothing waiting. After an import, amounts over MVR ${over.toLocaleString('en-US')} and places that look the same show up here.`} />
        </Card>
      )}

      {c.big.length > 0 && (
        <Section label={`Over MVR ${over.toLocaleString('en-US')}`} count={c.big.length}
          right={<button type="button" className="fin-link" onClick={() => markChecked(fin, c.big.map((t) => t.id))}>All look right</button>}>
          <p className="fin-help fin-check-help">Big amounts still counted, in and out. Tap one to change its category or leave it out.</p>
          {list('big', c.big, (t) => (
            <CheckRow key={t.id} t={t} fin={fin} onOpen={() => setOpen(t.id)}>
              <Button size="sm" variant="outline" onClick={() => markChecked(fin, [t.id])}>Looks right</Button>
              <Button size="sm" variant="quiet" onClick={() => setOpen(t.id)}>Change</Button>
            </CheckRow>
          ))}
        </Section>
      )}

      {c.places.length > 0 && (
        <Section label="Same place?" count={c.places.length}>
          <p className="fin-help fin-check-help">Written differently by different banks or cut short. Joined, they're one place in the list, the filter and Top places, and new ones go under the name you pick.</p>
          {list('places', c.places, (p) => (
            <div key={p.id} className="fin-check">
              <div className="fin-check-places">
                <span>{p.a.title} <small>{p.a.count}×</small></span>
                <span>{p.b.title} <small>{p.b.count}×</small></span>
              </div>
              <div className="fin-check-acts">
                <Button size="sm" variant="primary" onClick={() => joinPlaces(fin, p.b.key, p.a.title)}>Join as {p.a.title}</Button>
                <Button size="sm" variant="outline" onClick={() => joinPlaces(fin, p.a.key, p.b.title)}>Join as {p.b.title}</Button>
                <Button size="sm" variant="quiet" onClick={() => keepApart(fin, p.a.key, p.b.key)}>Not the same</Button>
              </div>
            </div>
          ))}
        </Section>
      )}

      {open && <TxnSheet fin={fin} id={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function CheckRow({ t, fin, why, onOpen, children }) {
  const d = t.data;
  const { value, est } = mvrOf(d, fin.settings);
  return (
    <div className="fin-check">
      <button type="button" className="fin-check-main" onClick={onOpen}>
        <CatBadge id={catOf(d)} />
        <span className="fin-check-body">
          <span className="fin-check-name">{t.title}</span>
          <span className="fin-check-meta">{[shortDay(d.date) + (d.date.slice(0, 4) !== String(new Date().getFullYear()) ? ` ${d.date.slice(0, 4)}` : ''), d.time, d.account, CAT[catOf(d)]?.label].filter(Boolean).join(' · ')}</span>
          {why && <span className="fin-check-why">{why}</span>}
        </span>
        <Amount dir={d.dir} value={value} est={est} />
      </button>
      <div className="fin-check-acts">{children}</div>
    </div>
  );
}
