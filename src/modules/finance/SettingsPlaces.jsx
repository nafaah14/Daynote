import { useMemo, useState } from 'react';
import { Search, Pencil, X, Combine } from 'lucide-react';
import { Card, Sheet, Button, Field, Input, Checkbox } from '../../core/ui/components';
import { displayName, merchantKey } from './categories';
import { mvrOf, fmt } from './money';
import { placeSuggestions } from './review';
import { combinePlaces, splitPlace, keepApart } from './store';
import { PlaceSheet } from './Edit';

const PAGE = 60;

/**
 * Places and people: several under one name (the bank's own text on each row stays), taken apart
 * again, renamed or given a category.
 */
export default function PlacesSettings({ fin }) {
  const [q, setQ] = useState('');
  const [ticked, setTicked] = useState(() => new Set());
  const [shown, setShown] = useState(PAGE);
  const [edit, setEdit] = useState(null);
  const [joining, setJoining] = useState(false);
  const [busy, setBusy] = useState(false);

  const places = useMemo(() => {
    const by = new Map();
    // The names as the banks wrote them, to show what a combined one was.
    const written = new Map();
    fin.txns.forEach((t) => {
      const key = merchantKey(t.title);
      if (t.data.party) written.set(merchantKey(displayName(t.data.party)), displayName(t.data.party));
      if (!key) return;
      const g = by.get(key) || { key, name: t.title, n: 0, total: 0, also: [] };
      g.n++;
      g.total += mvrOf(t.data, fin.settings).value;
      by.set(key, g);
    });
    Object.entries(fin.settings.placeAlias).forEach(([k, name]) => {
      const g = by.get(merchantKey(name));
      if (g && k !== g.key) g.also.push({ key: k, name: written.get(k) || k });
    });
    return [...by.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [fin]);
  const alike = useMemo(() => placeSuggestions(fin.txns, fin.settings), [fin]);

  const want = q.trim().toLowerCase();
  const found = want ? places.filter((p) => [p.name, ...p.also.map((a) => a.name)].some((n) => n.toLowerCase().includes(want))) : places;
  const chosen = places.filter((p) => ticked.has(p.key));
  const toggle = (key) => setTicked((s) => { const n = new Set(s); if (!n.delete(key)) n.add(key); return n; });
  const run = async (fn) => {
    setBusy(true);
    try { await fn(); } finally { setBusy(false); }
  };

  return (
    <>
      <p className="fin-help">Tick two or more that are the same place or person and combine them under one name. Each transaction keeps what the bank wrote and its category.</p>
      <div className="fin-set-bar">
        <label className="fin-search">
          <Search size={16} />
          <input type="search" autoComplete="off" enterKeyHint="search" value={q} aria-label="Search places and people"
            onChange={(e) => { setQ(e.target.value); setShown(PAGE); }} placeholder="Search places and people" />
        </label>
        <div className="fin-set-bar-acts">
          <span className="fin-help">{chosen.length ? `${chosen.length} ticked` : `${places.length} in all`}</span>
          {chosen.length > 0 && <button type="button" className="fin-link" onClick={() => setTicked(new Set())}>Untick all</button>}
          <Button size="sm" variant="primary" disabled={chosen.length < 2 || busy} onClick={() => setJoining(true)}><Combine size={14} /> Combine</Button>
        </div>
      </div>

      {!want && alike.length > 0 && (
        <details className="fin-set-alike">
          <summary>Might be the same ({alike.length})</summary>
          <ul className="fin-rules">
            {alike.map((p) => (
              <li key={p.id}>
                <span>{p.a.title} <span className="fin-help">and</span> {p.b.title}</span>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => run(() => combinePlaces(fin, [p.a.key, p.b.key], p.a.title))}>Combine as {p.a.title}</Button>
                <Button size="sm" disabled={busy} onClick={() => keepApart(fin, p.a.key, p.b.key)}>Not the same</Button>
              </li>
            ))}
          </ul>
        </details>
      )}

      <Card className="fin-card">
        <ul className="fin-set-places">
          {found.slice(0, shown).map((p) => (
            <li key={p.key}>
              <Checkbox checked={ticked.has(p.key)} onChange={() => toggle(p.key)} label={p.name} />
              <span className="fin-set-place" onClick={() => toggle(p.key)}>
                {p.name}
                <small>{p.n} transaction{p.n === 1 ? '' : 's'} · MVR {fmt(p.total)}</small>
              </span>
              <button type="button" className="icon-btn" title="Name and category" aria-label={`Name and category of ${p.name}`} onClick={() => setEdit(p.key)}><Pencil size={14} /></button>
              {p.also.length > 0 && (
                <span className="fin-chips fin-set-also">
                  {p.also.map((a) => (
                    <span key={a.key} className="fin-chip">
                      {a.name}
                      <button type="button" disabled={busy} title="Take apart" aria-label={`Take ${a.name} out of ${p.name}`} onClick={() => run(() => splitPlace(fin, a.key))}><X size={12} /></button>
                    </span>
                  ))}
                </span>
              )}
            </li>
          ))}
        </ul>
        {!found.length && <p className="fin-help">Nothing matches.</p>}
        {found.length > shown && <button type="button" className="fin-link fin-more" onClick={() => setShown((n) => n + PAGE)}>Show more</button>}
      </Card>

      {joining && (
        <JoinSheet places={chosen} onClose={() => setJoining(false)}
          onJoin={async (name) => { await combinePlaces(fin, chosen.map((p) => p.key), name); setTicked(new Set()); setJoining(false); }} />
      )}
      {edit && <PlaceSheet fin={fin} placeKey={edit} onClose={() => setEdit(null)} />}
    </>
  );
}

/** Which name the ticked ones go under. */
function JoinSheet({ places, onJoin, onClose }) {
  const [name, setName] = useState(() => [...places].sort((a, b) => b.n - a.n)[0].name);
  const [busy, setBusy] = useState(false);
  const join = async () => {
    setBusy(true);
    try { await onJoin(name.trim()); } finally { setBusy(false); }
  };
  return (
    <Sheet open onClose={onClose} title={`Combine ${places.length}`}
      footer={(<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={busy || !name.trim()} onClick={join}>Combine</Button></>)}>
      <p className="fin-help">They show as one from now on, new imports too.</p>
      <div className="fin-q-picks">
        {places.map((p) => (
          <button key={p.key} type="button" className={`fin-q-pick ${name === p.name ? 'is-on' : ''}`} onClick={() => setName(p.name)}>{p.name}</button>
        ))}
      </div>
      <Field label="Shown as"><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
    </Sheet>
  );
}
