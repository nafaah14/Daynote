import { useMemo, useState } from 'react';
import { ChevronRight, Plus, Pencil, Trash2 } from 'lucide-react';
import { Card, Sheet, Button, Field, Input, Select, Checkbox } from '../../core/ui/components';
import { CAT, CATEGORIES, FIXED, GROUPS, groupOf, resolveCat } from './categories';
import { catOf, isOwn } from './money';
import { saveCategories } from './store';
import { CatBadge } from './ui';

const builtin = (id) => CATEGORIES.find((c) => c.id === id)?.label;
const times = (n) => `${n} transaction${n === 1 ? '' : 's'}`;

/** What's saved now, to change a part of: each sheet here saves its own change at once. */
const savedCats = ({ settings: s }) => ({
  catNames: { ...s.catNames }, catCustom: [...s.catCustom], catMerge: { ...s.catMerge },
  catGroups: s.catGroups.map((g) => ({ ...g, cats: [...(g.cats || [])] })),
});
/** `id` in the group `to`, or in none: a category is in one group at most. */
const putIn = (groups, id, to) => groups.map((g) => {
  const cats = g.cats.filter((c) => c !== id);
  return { ...g, cats: g.id === to ? [...cats, id] : cats };
});
/** Two categories can't show the same name. */
const taken = (name, id) => Object.values(CAT).find((c) => c.id !== id && resolveCat(c.id) === c.id && c.label.toLowerCase() === name.toLowerCase());

/**
 * Categories: spending and money in apart, under their groups. One combined into another isn't in
 * the list any more; it's under Combined at the foot, to take apart. Tap one to change it.
 */
export default function CategoriesSettings({ fin }) {
  const [side, setSide] = useState('out');
  // The category or group open, as it was when opened (combining or removing one takes it off the
  // lists while its sheet is still closing); {} is a new one.
  const [edit, setEdit] = useState(null);
  const [group, setGroup] = useState(null);
  const data = useMemo(() => {
    const count = new Map();
    const ways = new Map();
    fin.txns.forEach(({ data: d }) => {
      if (isOwn(d)) return;
      count.set(catOf(d), (count.get(catOf(d)) || 0) + 1);
      const w = ways.get(d.cat) || { in: 0, out: 0 };
      w[d.dir === 'in' ? 'in' : 'out']++;
      ways.set(d.cat, w);
    });
    // Yours is for the side it was added under; an older one for where it's used most.
    const sideOf = (c) => (!c.custom ? (c.in ? 'in' : 'out')
      : c.side || ((ways.get(c.id)?.in || 0) > (ways.get(c.id)?.out || 0) ? 'in' : 'out'));
    const all = Object.values(CAT).filter((c) => !FIXED.has(c.id))
      .map((c) => ({ ...c, side: sideOf(c), into: resolveCat(c.id) === c.id ? null : resolveCat(c.id), n: count.get(c.id) || 0 }));
    return { live: all.filter((c) => !c.into), joined: all.filter((c) => c.into) };
  }, [fin]);

  const live = data.live.filter((c) => c.side === side);
  const joined = data.joined.filter((c) => c.side === side);
  const groups = GROUPS.map((g) => ({ ...g, list: live.filter((c) => g.cats.includes(c.id)) }))
    .filter((g) => g.list.length || (side === 'out' && !g.cats.length));
  const loose = live.filter((c) => !groupOf(c.id));

  const row = (c) => {
    const has = data.joined.filter((x) => x.into === c.id).map((x) => x.label);
    return (
      <li key={c.id}>
        <button type="button" className="fin-catrow" onClick={() => setEdit(c)}>
          <CatBadge id={c.id} size="sm" />
          <span className="fin-catrow-body">{c.label}<small>{c.n ? times(c.n) : 'Not used yet'}{has.length > 0 && ` · includes ${has.join(', ')}`}</small></span>
          <ChevronRight size={16} />
        </button>
      </li>
    );
  };

  return (
    <>
      <div className="fin-cats-bar">
        <div className="segmented" role="radiogroup" aria-label="Which categories">
          {[['out', 'Spending'], ['in', 'Money in']].map(([id, label]) => (
            <button key={id} type="button" role="radio" aria-checked={side === id} className={`segment ${side === id ? 'is-on' : ''}`} onClick={() => setSide(id)}>{label}</button>
          ))}
        </div>
        <span className="fin-cats-adds">
          {side === 'out' && <Button size="sm" variant="outline" onClick={() => setGroup({})}><Plus size={14} /> Group</Button>}
          <Button size="sm" variant="primary" onClick={() => setEdit({})}><Plus size={14} /> Category</Button>
        </span>
      </div>

      {groups.map((g) => (
        <section key={g.id} className="fin-cats-sec">
          <div className="fin-cats-h">
            <h3>{g.label} <small>group</small></h3>
            <button type="button" className="icon-btn" title="Name and categories" aria-label={`Edit the group ${g.label}`} onClick={() => setGroup(g)}><Pencil size={14} /></button>
          </div>
          <Card className="fin-cats-card">
            {g.list.length ? <ul>{g.list.map(row)}</ul> : <p className="fin-help">Nothing in it yet.</p>}
          </Card>
        </section>
      ))}

      <section className="fin-cats-sec">
        {groups.length > 0 && <div className="fin-cats-h"><h3>Not in a group</h3></div>}
        <Card className="fin-cats-card">
          {loose.length ? <ul>{loose.map(row)}</ul> : <p className="fin-help">Every one is in a group.</p>}
        </Card>
      </section>

      {joined.length > 0 && (
        <section className="fin-cats-sec">
          <div className="fin-cats-h"><h3>Combined into another</h3></div>
          <Card className="fin-cats-card">
            <ul>
              {joined.map((c) => (
                <li key={c.id} className="fin-catrow is-joined">
                  <CatBadge id={c.id} size="sm" />
                  <span className="fin-catrow-body">{c.label}<small>counts under {CAT[c.into].label}</small></span>
                  <Button size="sm" variant="outline" onClick={() => {
                    const s = savedCats(fin);
                    delete s.catMerge[c.id];
                    saveCategories(fin, s);
                  }}>Take apart</Button>
                </li>
              ))}
            </ul>
          </Card>
        </section>
      )}
      <p className="fin-help">Other and Between my accounts are always there and can’t be changed.</p>

      {edit && <CategorySheet fin={fin} cat={edit.id ? edit : null} side={side} all={data.live} onClose={() => setEdit(null)} />}
      {group && <GroupSheet fin={fin} group={group.id ? group : null} cats={data.live.filter((c) => c.side === 'out' || group.cats?.includes(c.id))} onClose={() => setGroup(null)} />}
    </>
  );
}

/** One category: its name, its group, and combining it into another. No `cat` = a new one. */
function CategorySheet({ fin, cat, side, all, onClose }) {
  const [name, setName] = useState(cat?.label || '');
  const [group, setGroup] = useState((cat && groupOf(cat.id)?.id) || '');
  const [into, setInto] = useState('');
  const [busy, setBusy] = useState(false);
  const own = cat && builtin(cat.id);
  const clean = name.trim() || own || '';
  const same = !into && clean && taken(clean, cat?.id);
  const used = !!cat && ([...fin.txns, ...fin.deleted].some((t) => t.data.cat === cat.id)
    || fin.ruleRecs.some((r) => r.data.cat === cat.id) || Object.values(fin.settings.catMerge).includes(cat.id));
  const targets = [...all.filter((c) => c.id !== cat?.id && c.side === side), CAT.other];

  const write = async (change) => {
    setBusy(true);
    const s = savedCats(fin);
    change(s);
    try { await saveCategories(fin, s); onClose(); } finally { setBusy(false); }
  };
  const save = () => write((s) => {
    const id = cat?.id || `c-${Date.now().toString(36)}`;
    if (!cat) s.catCustom.push({ id, label: clean, side });
    else if (cat.custom) {
      s.catCustom = s.catCustom.map((c) => (c.id === id ? { ...c, label: clean } : c));
      delete s.catNames[id];
    } else if (clean === own) delete s.catNames[id];
    else s.catNames[id] = clean;
    s.catGroups = putIn(s.catGroups, id, into ? '' : group);
    if (into) s.catMerge[id] = into;
  });
  const remove = () => write((s) => {
    s.catCustom = s.catCustom.filter((c) => c.id !== cat.id);
    delete s.catNames[cat.id];
    s.catGroups = putIn(s.catGroups, cat.id, '');
  });

  const nameHint = same ? `There’s already a category called ${same.label}. ${cat ? 'Combine this one into it below instead.' : 'Pick another name.'}`
    : own && clean !== own ? `It was ${own}. Clear the name to go back.` : undefined;
  const intoHint = into ? `${cat.n ? times(cat.n) : 'Anything'} in ${cat.label} will count under ${CAT[into].label}, and ${cat.label} leaves the list. Take it apart any time under Combined into another.`
    : used && cat.custom ? 'It’s in use, so it can’t be removed. Combine it into another instead.' : undefined;

  return (
    <Sheet open onClose={onClose} title={cat ? cat.label : side === 'in' ? 'New category for money in' : 'New category'}
      footer={(
        <>
          {cat?.custom && !used && <><Button variant="danger" disabled={busy} onClick={remove}><Trash2 size={15} /> Remove</Button><span style={{ flex: 1 }} /></>}
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={busy || !clean || !!same} onClick={save}>{into ? 'Combine' : 'Save'}</Button>
        </>
      )}>
      <Field label="Name" hint={nameHint}>
        <Input value={name} autoComplete="off" onChange={(e) => setName(e.target.value)} placeholder={own || 'Kids'} aria-label="Name" />
      </Field>
      {!into && (side === 'out' || group) && GROUPS.length > 0 && (
        <Field label="Group" hint="The Summary shows a group as one total that opens.">
          <Select value={group} onChange={(e) => setGroup(e.target.value)} aria-label="Group">
            <option value="">No group</option>
            {GROUPS.map((g) => <option key={g.id} value={g.id}>{g.label}</option>)}
          </Select>
        </Field>
      )}
      {cat && (
        <Field label="Combine into another" hint={intoHint}>
          <Select value={into} onChange={(e) => setInto(e.target.value)} aria-label="Combine into another">
            <option value="">Keep it on its own</option>
            {targets.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          </Select>
        </Field>
      )}
    </Sheet>
  );
}

/** A group: its name and the categories in it. No `group` = a new one. */
function GroupSheet({ fin, group, cats, onClose }) {
  const [name, setName] = useState(group?.label || '');
  const [ticked, setTicked] = useState(() => new Set(group?.cats || []));
  const [busy, setBusy] = useState(false);
  const toggle = (id) => setTicked((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n; });
  const write = async (change) => {
    setBusy(true);
    const s = savedCats(fin);
    change(s);
    try { await saveCategories(fin, s); onClose(); } finally { setBusy(false); }
  };
  const save = () => write((s) => {
    const id = group?.id || `g-${Date.now().toString(36)}`;
    if (!group) s.catGroups.push({ id, label: '', cats: [] });
    s.catGroups = s.catGroups.map((g) => (g.id === id
      ? { ...g, label: name.trim(), cats: cats.filter((c) => ticked.has(c.id)).map((c) => c.id) }
      : { ...g, cats: g.cats.filter((c) => !ticked.has(c)) }));
  });
  const remove = () => write((s) => { s.catGroups = s.catGroups.filter((g) => g.id !== group.id); });
  return (
    <Sheet open onClose={onClose} title={group ? group.label : 'New group'}
      footer={(
        <>
          {group && <><Button variant="danger" disabled={busy} onClick={remove}><Trash2 size={15} /> Remove</Button><span style={{ flex: 1 }} /></>}
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={busy || !name.trim()} onClick={save}>Save</Button>
        </>
      )}>
      <Field label="Name" hint={group ? 'Removing the group keeps its categories.' : 'Food, say, for Groceries and Food & drink. The Summary shows one total for it.'}>
        <Input value={name} autoComplete="off" onChange={(e) => setName(e.target.value)} placeholder="Food" aria-label="Name" />
      </Field>
      <h3 className="fin-set-h">Categories in it</h3>
      <ul className="fin-set-places">
        {cats.map((c) => {
          const at = groupOf(c.id);
          return (
            <li key={c.id}>
              <Checkbox checked={ticked.has(c.id)} onChange={() => toggle(c.id)} label={c.label} />
              <span className="fin-set-place" onClick={() => toggle(c.id)}>
                {c.label}
                {at && at.id !== group?.id && <small>{ticked.has(c.id) ? 'moves here from' : 'in'} {at.label}</small>}
              </span>
            </li>
          );
        })}
      </ul>
    </Sheet>
  );
}
