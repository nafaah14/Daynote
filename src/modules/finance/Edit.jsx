import { useMemo, useState } from 'react';
import { Plus, X, Layers } from 'lucide-react';
import { Card, Sheet, Button, Field, Input, Select } from '../../core/ui/components';
import { Suggest } from '../../core/ui/suggest';
import { CAT, PICKABLE, FIXED, CATEGORIES, GROUPS, merchantKey } from './categories';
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

const newId = () => `c-${Date.now().toString(36)}`;

/**
 * Categories: rename any (not Other or Between my accounts), add your own, combine one into
 * another — its transactions count under that one from then on; take it apart again to undo.
 */
export function CategoriesSheet({ fin, onClose, page = false }) {
  const [saved, setSaved] = useState(false);
  const s = fin.settings;
  const [names, setNames] = useState(() => ({ ...s.catNames }));
  const [custom, setCustom] = useState(() => [...s.catCustom]);
  const [merge, setMerge] = useState(() => ({ ...s.catMerge }));
  const [groups, setGroups] = useState(() => GROUPS.map((g) => ({ ...g, cats: [...g.cats] })));
  const [draft, setDraft] = useState('');
  const [groupDraft, setGroupDraft] = useState('');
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
      const live = new Set(custom.map((c) => c.id).concat(CATEGORIES.map((c) => c.id)));
      const catGroups = groups
        .map((g) => ({ id: g.id, label: g.label.trim() || 'Group', cats: g.cats.filter((id) => live.has(id) && !catMerge[id]) }))
        .filter((g) => g.label);
      await saveCategories(fin, { catNames, catCustom, catMerge, catGroups });
      if (page) setSaved(true);
      else onClose();
    } finally {
      setBusy(false);
    }
  };
  const used = (id) => fin.txns.some((t) => t.data.cat === id);
  const addGroup = () => {
    const l = groupDraft.trim();
    if (!l) return;
    setGroups((x) => [...x, { id: `g-${Date.now().toString(36)}`, label: l, cats: [] }]);
    setGroupDraft('');
  };
  const setGroup = (id, fn) => setGroups((x) => x.map((g) => (g.id === id ? fn(g) : g)));
  // A category goes in one group: putting it in another takes it out of the first.
  const putIn = (gid, cid) => setGroups((x) => x.map((g) => (
    g.id === gid ? { ...g, cats: [...g.cats.filter((c) => c !== cid), cid] } : { ...g, cats: g.cats.filter((c) => c !== cid) })));
  const groupable = list.filter((c) => !merge[c.id]);

  // A pop-up from the Summary, or a section of Finance settings.
  const body = (
    <>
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

      <h3 className="fin-sheet-h"><Layers size={15} /> Groups</h3>
      <p className="fin-help">Put categories under one heading — Groceries and Food & drink under Food, say. Where it went shows the group's total, and opens to show each category.</p>
      {groups.map((g) => (
        <div key={g.id} className="fin-group-edit">
          <div className="fin-group-head">
            <Input aria-label="Group name" value={g.label} onChange={(e) => setGroup(g.id, (x) => ({ ...x, label: e.target.value }))} />
            <button type="button" className="icon-btn" aria-label={`Remove the group ${g.label}`} title="Remove the group (its categories stay)"
              onClick={() => setGroups((x) => x.filter((y) => y.id !== g.id))}>
              <X size={15} />
            </button>
          </div>
          <div className="fin-group-chips">
            {g.cats.map((id) => {
              const c = list.find((o) => o.id === id);
              if (!c || merge[id]) return null;
              return (
                <span key={id} className="fin-chip">
                  {label(c)}
                  <button type="button" aria-label={`Take ${label(c)} out of ${g.label}`}
                    onClick={() => setGroup(g.id, (x) => ({ ...x, cats: x.cats.filter((y) => y !== id) }))}><X size={12} /></button>
                </span>
              );
            })}
            <Select aria-label={`Add a category to ${g.label}`} value="" onChange={(e) => e.target.value && putIn(g.id, e.target.value)}>
              <option value="">Add a category…</option>
              {groupable.filter((c) => !g.cats.includes(c.id)).map((c) => {
                const other = groups.find((o) => o.id !== g.id && o.cats.includes(c.id));
                return <option key={c.id} value={c.id}>{other ? `${label(c)} (from ${other.label})` : label(c)}</option>;
              })}
            </Select>
          </div>
        </div>
      ))}
      <div className="fin-cat-add">
        <Input value={groupDraft} onChange={(e) => setGroupDraft(e.target.value)} placeholder="New group — e.g. Food"
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addGroup(); } }} />
        <Button variant="outline" onClick={addGroup} disabled={!groupDraft.trim()}><Plus size={15} /> Add</Button>
      </div>
    </>
  );
  if (page) {
    return (
      <Card className="fin-card">
        {body}
        <div className="fin-set-save">
          <span className="fin-help" aria-live="polite">{saved ? 'Saved' : ''}</span>
          <Button variant="primary" onClick={save} disabled={busy}>Save categories</Button>
        </div>
      </Card>
    );
  }
  return (
    <Sheet open onClose={onClose} title="Categories"
      footer={(
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save} disabled={busy}>Save</Button>
        </>
      )}>
      {body}
    </Sheet>
  );
}
