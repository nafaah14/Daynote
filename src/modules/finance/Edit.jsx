import { useMemo, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { Sheet, Button, Field, Input, Select } from '../../core/ui/components';
import { CAT, PICKABLE, FIXED, CATEGORIES, merchantKey } from './categories';
import { catOf, fmt, mvrOf } from './money';
import { editPlace, saveCategories } from './store';
import { CatBadge } from './ui';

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
      await editPlace(fin, placeKey, { name: changedName ? (into || clean) : null, cat: changedCat || changedName ? cat : null });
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
        <Input value={name} onChange={(e) => setName(e.target.value)} list="fin-place-names" />
        <datalist id="fin-place-names">{others.map((o) => <option key={o} value={o} />)}</datalist>
      </Field>
      <Field label="Category" hint={`Every transaction from ${into || clean || title} — past and future — goes in it, ones you set one by one too.`}>
        <Select value={cat} onChange={(e) => setCat(e.target.value)}>
          {PICKABLE.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
        </Select>
      </Field>
    </Sheet>
  );
}

const newId = () => `c-${Date.now().toString(36)}`;

/**
 * Categories: rename any (not Other or Between my accounts), add your own, combine one into
 * another — its transactions count under that one from then on; take it apart again to undo.
 */
export function CategoriesSheet({ fin, onClose }) {
  const s = fin.settings;
  const [names, setNames] = useState(() => ({ ...s.catNames }));
  const [custom, setCustom] = useState(() => [...s.catCustom]);
  const [merge, setMerge] = useState(() => ({ ...s.catMerge }));
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const list = [
    ...CATEGORIES.filter((c) => !FIXED.has(c.id)),
    ...custom.map((c) => ({ ...c, custom: true })),
  ];
  const label = (c) => names[c.id]?.trim() || c.label;
  const builtin = (id) => CATEGORIES.find((c) => c.id === id)?.label;
  const add = () => {
    const l = draft.trim();
    if (!l) return;
    setCustom((x) => [...x, { id: newId(), label: l }]);
    setDraft('');
  };
  const save = async () => {
    setBusy(true);
    try {
      const catNames = Object.fromEntries(Object.entries(names)
        .map(([k, v]) => [k, v.trim()]).filter(([k, v]) => v && v !== builtin(k) && !custom.some((c) => c.id === k)));
      const catCustom = custom.map((c) => ({ id: c.id, label: (names[c.id] ?? c.label).trim() || c.label }));
      const catMerge = Object.fromEntries(Object.entries(merge).filter(([k, v]) => v && v !== k));
      await saveCategories(fin, { catNames, catCustom, catMerge });
      onClose();
    } finally {
      setBusy(false);
    }
  };
  const used = (id) => fin.txns.some((t) => t.data.cat === id);

  return (
    <Sheet open onClose={onClose} title="Categories"
      footer={(
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save} disabled={busy}>Save</Button>
        </>
      )}>
      <p className="fin-help">Rename a category, or combine it into another: its transactions count there from then on (set it back to Keep apart to undo). Your own categories can be picked on any transaction or place.</p>
      <ul className="fin-cats-edit">
        {list.map((c) => (
          <li key={c.id} className={merge[c.id] ? 'is-merged' : ''}>
            <CatBadge id={CAT[c.id] ? c.id : 'other'} size="sm" />
            <Input aria-label={`Name of ${label(c)}`} value={names[c.id] ?? c.label}
              onChange={(e) => setNames((n) => ({ ...n, [c.id]: e.target.value }))} />
            <Select aria-label={`Combine ${label(c)}`} value={merge[c.id] || ''}
              onChange={(e) => setMerge((m) => ({ ...m, [c.id]: e.target.value }))}>
              <option value="">Keep apart</option>
              {[...list.filter((o) => o.id !== c.id && !merge[o.id]), CAT.other].map((o) => (
                <option key={o.id} value={o.id}>{`Into ${label(o)}`}</option>
              ))}
            </Select>
            {c.custom && !used(c.id) && (
              <button type="button" className="icon-btn" aria-label={`Remove ${label(c)}`} title="Remove"
                onClick={() => setCustom((x) => x.filter((y) => y.id !== c.id))}>
                <X size={15} />
              </button>
            )}
          </li>
        ))}
      </ul>
      <div className="fin-cat-add">
        <Input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="New category — e.g. Kids"
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} />
        <Button variant="outline" onClick={add} disabled={!draft.trim()}><Plus size={15} /> Add</Button>
      </div>
    </Sheet>
  );
}
