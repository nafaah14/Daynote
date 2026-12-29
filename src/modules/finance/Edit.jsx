import { useMemo, useState } from 'react';
import { Sheet, Button, Field, Select } from '../../core/ui/components';
import { Suggest } from '../../core/ui/suggest';
import { PICKABLE, merchantKey } from './categories';
import { catOf, fmt, mvrOf } from './money';
import { editPlace } from './store';

/**
 * One place (merchant or person): its name — a new one renames it, another place's name
 * combines the two — and its category, which becomes its rule for past and future transactions
 * (a shop that only takes transfers can go in Groceries for good).
 */
export function PlaceSheet({ fin, placeKey, onClose }) {
  const items = useMemo(() => fin.txns.filter((t) => merchantKey(t.title) === placeKey), [fin, placeKey]);
  const title = items[0]?.title || placeKey;
  // The category most of its spending is in now.
  const current = useMemo(() => {
    const by = new Map();
    items.forEach((t) => by.set(catOf(t.data), (by.get(catOf(t.data)) || 0) + 1));
    return [...by.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || 'other';
  }, [items]);
  const [name, setName] = useState(title);
  const [cat, setCat] = useState(current === 'own' ? 'other' : current);
  const [busy, setBusy] = useState(false);
  // Other places to combine with, by name.
  const others = useMemo(() => {
    const by = new Map();
    fin.txns.forEach((t) => { const k = merchantKey(t.title); if (k !== placeKey && !by.has(k)) by.set(k, t.title); });
    return [...by.values()].sort((a, b) => a.localeCompare(b));
  }, [fin, placeKey]);
  const clean = name.trim();
  const into = clean && merchantKey(clean) !== placeKey && others.find((o) => merchantKey(o) === merchantKey(clean));
  const changedName = clean && clean !== title;
  const changedCat = cat !== current;
  const total = items.reduce((n, t) => n + mvrOf(t.data, fin.settings).value, 0);

  const save = async () => {
    setBusy(true);
    try {
      // Combining keeps each one's categories unless you picked one: money in from a person
      // mustn't turn what you sent them into income. A plain rename takes its category along.
      await editPlace(fin, placeKey, { name: changedName ? (into || clean) : null, cat: changedCat || (changedName && !into) ? cat : null });
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open onClose={onClose} title={title}
      footer={(
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save} disabled={busy || !clean || (!changedName && !changedCat)}>Save</Button>
        </>
      )}>
      <p className="fin-help">{items.length} transaction{items.length === 1 ? '' : 's'} · MVR {fmt(total)} in all</p>
      <Field label="Name" hint={into ? `Combines with ${into}: one place from now on, new ones included.` : 'Shown everywhere, and new imports from here go under it. Type another place\'s name to combine the two.'}>
        <Suggest value={name} onChange={setName} options={others} />
      </Field>
      <Field label="Category" hint={into && !changedCat ? 'Left as each one is now, unless you pick one here.' : `Every transaction from ${into || clean || title} — past and future — goes in it, ones you set one by one too.`}>
        <Select value={cat} onChange={(e) => setCat(e.target.value)}>
          {PICKABLE.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
        </Select>
      </Field>
    </Sheet>
  );
}
