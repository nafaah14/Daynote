import { useMemo, useState } from 'react';
import { ArrowLeft, CheckCircle2 } from 'lucide-react';
import { Card, EmptyState, Button } from '../../core/ui/components';
import { Section } from '../../core/ui/kit';
import { toCheck, OWN_WHY, isMaybeOwn } from './review';
import { markChecked, joinPlaces, keepApart, passPair } from './store';
import { catOf, mvrOf, fmt, shortDay } from './money';
import { CAT } from './categories';
import { CatBadge, Amount } from './ui';
import { TxnSheet } from './Transactions';

const SHOW = 25;

/**
 * To check (review.js): transfers that are or may be between your accounts, big amounts in and
 * out, places that look like one. Each is answered in a tap; tapping the row opens it to change
 * anything else (saving it counts as checked).
 */
export default function ToCheck({ fin, onBack }) {
  const c = useMemo(() => toCheck(fin), [fin]);
  const [open, setOpen] = useState(null);
  const [more, setMore] = useState({});
  const marked = c.own.filter((t) => !isMaybeOwn(t.data));
  const maybe = c.own.filter((t) => isMaybeOwn(t.data));
  const over = fin.settings.reviewOver;

  const list = (id, items, render) => (
    <div className="fin-checks">
      {(more[id] ? items : items.slice(0, SHOW)).map(render)}
      {items.length > SHOW && !more[id] && (
        <button type="button" className="fin-link fin-more" onClick={() => setMore((m) => ({ ...m, [id]: true }))}>Show all {items.length}</button>
      )}
    </div>
  );
  const mineButtons = (t) => (
    <>
      <Button size="sm" variant="primary" onClick={() => markChecked(fin, [t.id], { own: true })}>Mine, leave out</Button>
      <Button size="sm" variant="outline" onClick={() => markChecked(fin, [t.id], { own: false })}>Not mine, count it</Button>
    </>
  );

  return (
    <div className="fin-review-page">
      <div className="fin-check-top">
        <button type="button" className="fin-back" onClick={onBack}><ArrowLeft size={16} /> Summary</button>
        <h2 className="fin-check-title-h">To check</h2>
        <p className="fin-help">So the money in and out are right: transfers between your own accounts are left out, and big amounts are where you think they are.</p>
      </div>

      {c.total === 0 && (
        <Card>
          <EmptyState icon={CheckCircle2} title="All checked"
            body={`Nothing waiting. After an import, transfers that may be between your accounts, amounts over MVR ${over.toLocaleString('en-US')} and places that look the same show up here.`} />
        </Card>
      )}

      {marked.length > 0 && (
        <Section label="Between your accounts" count={marked.length}
          right={<button type="button" className="fin-link" onClick={() => markChecked(fin, marked.map((t) => t.id), { own: true })}>All mine</button>}>
          <p className="fin-help fin-check-help">Marked as moved between your accounts, so left out of spending and money in. Count any that went to or came from someone else.</p>
          {list('marked', marked, (t) => (
            <CheckRow key={t.id} t={t} fin={fin} why={OWN_WHY[t.data.ownWhy]} onOpen={() => setOpen(t.id)}>{mineButtons(t)}</CheckRow>
          ))}
        </Section>
      )}

      {maybe.length > 0 && (
        <Section label="Your own account?" count={maybe.length}>
          <p className="fin-help fin-check-help">Counted for now. If one went to or came from your own account, it's left out.</p>
          {list('maybe', maybe, (t) => (
            <CheckRow key={t.id} t={t} fin={fin} why={OWN_WHY[t.data.ownWhy]} onOpen={() => setOpen(t.id)}>{mineButtons(t)}</CheckRow>
          ))}
        </Section>
      )}

      {c.big.length > 0 && (
        <Section label={`Over MVR ${over.toLocaleString('en-US')}`} count={c.big.length}
          right={<button type="button" className="fin-link" onClick={() => markChecked(fin, c.big.map((t) => t.id))}>All look right</button>}>
          <p className="fin-help fin-check-help">Big amounts in and out. Tap one to change its category, leave it out or mark it as between your accounts.</p>
          {list('big', c.big, (t) => (
            <CheckRow key={t.id} t={t} fin={fin} onOpen={() => setOpen(t.id)}>
              <Button size="sm" variant="outline" onClick={() => markChecked(fin, [t.id])}>Looks right</Button>
              <Button size="sm" variant="quiet" onClick={() => setOpen(t.id)}>Change</Button>
            </CheckRow>
          ))}
        </Section>
      )}

      {c.passing.length > 0 && (
        <Section label="Passed through?" count={c.passing.length}>
          <p className="fin-help fin-check-help">The same amount came in from one person and went to another within a few days: money you passed on, not yours to spend or keep. Left out, both stay listed but aren't counted.</p>
          {list('passing', c.passing, (p) => (
            <div key={p.in.id} className="fin-check fin-check-pair">
              <PairRow t={p.in} fin={fin} onOpen={() => setOpen(p.in.id)} />
              <PairRow t={p.out} fin={fin} onOpen={() => setOpen(p.out.id)} />
              <div className="fin-check-acts">
                <Button size="sm" variant="primary" onClick={() => passPair(fin, p.in, p.out, true)}>Leave both out</Button>
                <Button size="sm" variant="outline" onClick={() => passPair(fin, p.in, p.out, false)}>Count both</Button>
              </div>
            </div>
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

function PairRow({ t, fin, onOpen }) {
  const d = t.data;
  return (
    <button type="button" className="fin-check-main" onClick={onOpen}>
      <CatBadge id={catOf(d)} size="sm" />
      <span className="fin-check-body">
        <span className="fin-check-name">{d.dir === 'in' ? 'From ' : 'To '}{t.title}</span>
        <span className="fin-check-meta">{[shortDay(d.date), d.time, d.account].filter(Boolean).join(' · ')}</span>
      </span>
      <Amount dir={d.dir} value={mvrOf(d, fin.settings).value} />
    </button>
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
