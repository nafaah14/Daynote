import { useState, useRef, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Link2, Copy, Check, Pencil, Trash2, ClipboardPaste, X, Plus, Star, SlidersHorizontal,
} from 'lucide-react';
import { useRepo } from '../../core/db/repo';
import {
  Card, EmptyState, Button, Sheet, Field, Input, Textarea,
} from '../../core/ui/components';
import { PinMenu } from '../../core/ui/extras';
import { ChipFilter, Section, Cards, ItemCard, AddBar, Avatar } from '../../core/ui/kit';
import { registerProvider } from '../../core/dashboardRegistry';
import './links.css';

export const TYPE = 'links.link';
const TAGSTORE = 'links.tagstore'; // single record holding the master tag list

/** Normalise a URL for display and for opening. Adds https:// if the user
 *  pasted a bare domain, so tapping the link actually works. */
function normalizeUrl(raw) {
  const s = (raw || '').trim();
  if (!s) return '';
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) return s;   // already has a scheme
  if (/^(mailto:|tel:)/i.test(s)) return s;
  return `https://${s}`;
}

/** A short, readable label for a URL — hostname without www, or the raw
 *  string if it doesn't parse. */
function prettyUrl(raw) {
  try {
    const u = new URL(normalizeUrl(raw));
    return u.hostname.replace(/^www\./, '') + (u.pathname !== '/' ? u.pathname : '');
  } catch { return raw; }
}

/* ---- master tag list: stored as one record so it syncs like everything else ---- */

function useTagStore() {
  const repo = useRepo();
  const rec = repo.query({ type: TAGSTORE })[0] || null;
  const tags = rec?.data?.tags || [];

  const save = (next) => {
    const clean = [...new Set(next.map((t) => t.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    if (rec) repo.update(rec.id, { data: { tags: clean } });
    else repo.create(TAGSTORE, { title: 'Link tags', data: { tags: clean } });
  };

  return {
    tags,
    add: (t) => save([...tags, t]),
    remove: (t) => save(tags.filter((x) => x !== t)),
  };
}

/* -------------------------------- editor -------------------------------- */

export const renderEditor = (record, close) => (
  <LinkSheet existing={record || undefined} onClose={close} />
);

function LinkSheet({ existing, onClose, initialUrl }) {
  const repo = useRepo();
  const isNew = !existing;
  const store = useTagStore();
  const [url, setUrl] = useState(existing?.data?.url || initialUrl || '');
  const [title, setTitle] = useState(existing?.title || '');
  const [desc, setDesc] = useState(existing?.data?.desc || '');
  const [tags, setTags] = useState(existing?.tags || []);
  const [newTag, setNewTag] = useState('');
  const [pasteErr, setPasteErr] = useState(false);
  const [home, setHome] = useState(existing?.home || 'auto');

  const paste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) setUrl(text.trim());
    } catch { setPasteErr(true); setTimeout(() => setPasteErr(false), 1800); }
  };

  const toggleTag = (t) => setTags((cur) => cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t]);

  const addNewTag = () => {
    const t = newTag.trim();
    if (!t) return;
    store.add(t);
    if (!tags.includes(t)) setTags([...tags, t]);
    setNewTag('');
  };

  const save = () => {
    if (!url.trim()) return;
    const payload = {
      title: title.trim() || prettyUrl(url),
      tags, home,
      data: { url: url.trim(), desc: desc.trim() },
    };
    if (isNew) repo.create(TYPE, payload);
    else repo.update(existing.id, payload);
    onClose();
  };

  return (
    <Sheet
      open onClose={onClose}
      title={isNew ? 'Save a link' : 'Edit link'}
      headerActions={<PinMenu value={home} onChange={setHome} />}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save} disabled={!url.trim()}>{isNew ? 'Save' : 'Save changes'}</Button>
        </>
      }
    >
      <Field label="Link or address" hint={pasteErr ? "Couldn't read the clipboard — paste manually." : 'Instagram, YouTube, a website…'}>
        <div className="link-url-field">
          <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" autoFocus inputMode="url" />
          <Button size="sm" variant="outline" onClick={paste} aria-label="Paste"><ClipboardPaste size={15} /></Button>
        </div>
      </Field>

      <Field label="Title" hint="Optional — defaults to the site name.">
        <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="What is this?" />
      </Field>

      <Field label="Description">
        <Textarea value={desc} onChange={(e) => setDesc(e.target.value)} rows={2} placeholder="Why you're saving it…" />
      </Field>

      <Field label="Tags">
        {store.tags.length === 0 && tags.length === 0
          ? <p className="field-hint" style={{ margin: 0 }}>No tags yet — add one below.</p>
          : (
            <div className="tag-choose">
              {store.tags.map((t) => (
                <button key={t} type="button" className={`tag-choose-btn ${tags.includes(t) ? 'is-on' : ''}`} onClick={() => toggleTag(t)}>
                  {t}
                  <span role="button" tabIndex={0} className="tag-del" aria-label={`Delete tag ${t}`}
                    onClick={(e) => { e.stopPropagation(); store.remove(t); setTags((c) => c.filter((x) => x !== t)); }}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.stopPropagation(); store.remove(t); } }}>
                    <X size={12} />
                  </span>
                </button>
              ))}
            </div>
          )}
        <div className="tag-add-row">
          <Input value={newTag} onChange={(e) => setNewTag(e.target.value)}
            placeholder="New tag" onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addNewTag(); } }} />
          <Button size="sm" variant="outline" onClick={addNewTag} aria-label="Add tag"><Plus size={15} /></Button>
        </div>
      </Field>

      {!isNew && (
        <Button variant="danger" size="sm" onClick={() => { repo.softDelete(existing.id); onClose(); }}>
          <Trash2 size={14} /> Delete link
        </Button>
      )}
    </Sheet>
  );
}

/* -------------------------------- screen -------------------------------- */

/** The site's name for a card's badge: hostname without www. */
function hostOf(raw) {
  try { return new URL(normalizeUrl(raw)).hostname.replace(/^www\./, ''); } catch { return raw || ''; }
}
/** A steady colour per site, from the module accents (so every theme keeps it readable). */
const BADGE_COLORS = ['var(--accent-links)', 'var(--accent-stock)', 'var(--accent-converter)', 'var(--accent-expenses)',
  'var(--accent-dashboard)', 'var(--accent-timecalc)', 'var(--accent-unitreport)', 'var(--accent-reminders)'];
const badgeColor = (host) => BADGE_COLORS[[...host].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % BADGE_COLORS.length];

const looksLikeUrl = (s) => /^(https?:\/\/|www\.)\S+$|^[\w-]+(\.[\w-]+)+(\/\S*)?$/i.test(s.trim());

export function LinksScreen() {
  const repo = useRepo();
  const [searchParams] = useSearchParams();
  const [editing, setEditing] = useState(undefined);
  const [activeTag, setActiveTag] = useState(null);
  const [copied, setCopied] = useState(null);
  const [draft, setDraft] = useState('');

  const store = useTagStore();
  const all = repo.query({ type: TYPE }).slice().reverse();
  const links = activeTag ? all.filter((l) => l.tags.includes(activeTag)) : all;
  const pinned = links.filter((l) => l.home === 'pinned');
  const rest = links.filter((l) => l.home !== 'pinned');

  // Open a specific link's editor when arriving from global search (?open=ID).
  const consumedOpen = useRef(null);
  const openId = searchParams.get('open');
  useEffect(() => {
    if (openId && consumedOpen.current !== openId) {
      consumedOpen.current = openId;
      const link = all.find((l) => l.id === openId);
      if (link) setEditing(link);
    }
  }, [openId, all]);

  const copy = async (link) => {
    try {
      await navigator.clipboard.writeText(link.data.url);
      setCopied(link.id);
      setTimeout(() => setCopied(null), 1400);
    } catch { /* clipboard blocked */ }
  };

  // Paste an address and press Enter to save it as is; the button opens the full form.
  const quickAdd = () => {
    const t = draft.trim();
    if (!t) { setEditing(null); return; }
    // Not an address on its own (e.g. a title first): the full form takes it from here.
    if (!looksLikeUrl(t)) { setEditing(null); return; }
    repo.create(TYPE, { title: hostOf(t), tags: activeTag ? [activeTag] : [], home: 'auto', data: { url: t, desc: '' } });
    setDraft('');
  };

  const card = (l) => {
    const host = hostOf(l.data.url);
    const isPinned = l.home === 'pinned';
    return (
      <ItemCard
        key={l.id}
        lead={<Avatar color={badgeColor(host)}>{(host[0] || '?').toUpperCase()}</Avatar>}
        href={normalizeUrl(l.data.url)}
        title={l.title}
        meta={
          <span className="link-card-meta">
            <span className="link-url">{prettyUrl(l.data.url)}</span>
            {l.data.desc && <span className="link-desc">{l.data.desc}</span>}
            {l.tags.length > 0 && <span className="link-card-tags">{l.tags.map((t) => <span key={t} className="kit-hash">#{t}</span>)}</span>}
          </span>
        }
        actions={
          <>
            <button type="button" className={`kit-act ${isPinned ? 'is-on' : ''}`}
              aria-label={isPinned ? 'Unpin' : 'Pin to Dashboard'} title={isPinned ? 'Pinned to Dashboard' : 'Pin to Dashboard'}
              onClick={() => repo.update(l.id, { home: isPinned ? 'auto' : 'pinned' })}>
              <Star size={16} fill={isPinned ? 'currentColor' : 'none'} />
            </button>
            <button type="button" className="kit-act is-plain" aria-label="Copy link" onClick={() => copy(l)}>
              {copied === l.id ? <Check size={16} /> : <Copy size={16} />}
            </button>
            <button type="button" className="kit-act is-plain" aria-label="Edit link" onClick={() => setEditing(l)}>
              <Pencil size={16} />
            </button>
          </>
        }
      />
    );
  };

  return (
    <div className="page kit-page">
      <div className="page-head">
        <h1 className="page-title serif">Links</h1>
      </div>

      <ChipFilter items={store.tags} value={activeTag} onChange={setActiveTag} />

      {links.length === 0 ? (
        <Card>
          <EmptyState icon={Link2}
            title={activeTag ? 'Nothing with this tag' : 'No links yet'}
            body="Paste an address below and press Enter, or use the button for a title, note and tags." />
        </Card>
      ) : (
        <>
          {pinned.length > 0 && <Section label="Pinned" count={pinned.length}><Cards>{pinned.map(card)}</Cards></Section>}
          <Section label={activeTag ? `#${activeTag}` : pinned.length ? 'Everything else' : 'Saved'} count={rest.length}>
            <Cards>{rest.map(card)}</Cards>
          </Section>
        </>
      )}

      <AddBar value={draft} onChange={setDraft} onSubmit={quickAdd}
        placeholder="Paste a link to save it" onMore={() => setEditing(null)} moreIcon={SlidersHorizontal}
        moreLabel="Save with title, note and tags" accent="var(--accent-links)" />

      {editing !== undefined && (
        <LinkSheet existing={editing || undefined} initialUrl={editing ? undefined : draft.trim()}
          onClose={() => { setEditing(undefined); if (editing === null) setDraft(''); }} />
      )}
    </div>
  );
}

/* ------------------------------ dashboard ------------------------------- */

// Links have no due date — they only ever appear on the Dashboard's pinned
// board, and only once actually pinned (there's no "auto" rule for them).
registerProvider({
  id: 'links',
  getItemsForDate: () => [],
  getPinnedItems: (repo) => repo.query({ type: TYPE })
    .filter((l) => l.home === 'pinned')
    .map((l) => ({
      id: l.id, title: l.title, type: 'links',
      dueDate: null, pinned: true, completed: false, completedAt: null,
      record: l,
    })),
  togglePin: (repo, item) => repo.update(item.id, { home: item.pinned ? 'auto' : 'pinned' }),
});

/* ------------------------------- manifest ------------------------------ */

export default {
  id: 'links',
  title: 'Links',
  icon: Link2,
  accent: 'var(--accent-links)',
  tier: 'integrated',
  routes: [{ path: '/links', element: <LinksScreen /> }],
  renderRef: (record) => <span className="ref-chip">{record.title}</span>,
  search: ({ repo }, q) =>
    repo.query({ type: TYPE })
      .filter((l) =>
        l.title.toLowerCase().includes(q) ||
        (l.data.url || '').toLowerCase().includes(q) ||
        (l.data.desc || '').toLowerCase().includes(q) ||
        l.tags.some((t) => t.toLowerCase().includes(q)))
      .map((l) => ({ id: l.id, title: l.title, sub: prettyUrl(l.data.url), to: `/links?open=${l.id}` })),
  quickActions: [{ id: 'new-link', label: 'Save link', icon: Link2, to: '/links' }],
};
