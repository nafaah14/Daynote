import { useState, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  KeyRound, Lock, Eye, EyeOff, Copy, Check, Search, Trash2, ShieldAlert, Fingerprint, ArrowUpDown,
  CreditCard, UserRound, ShieldCheck, Plus,
} from 'lucide-react';
import { useRepo } from '../../core/db/repo';
import {
  Card, SectionLabel, EmptyState, Button, Sheet, Field, Input,
} from '../../core/ui/components';
import { ReorderList } from '../../core/ui/extras';
import { Tiles, ChipFilter, Section, Cards, ItemCard, AddBar, Avatar } from '../../core/ui/kit';
import { encryptField, decryptField, wrapAesKeyWithPrf } from '../../core/crypto/personalInfo';
import { platformAuthenticatorAvailable, registerBiometric } from '../../core/crypto/webauthn';
import { saveBiometricRecord, clearBiometricRecord } from '../../core/db/biometricStore';
import { PersonalInfoSessionProvider, usePersonalInfoSession } from './session';
import PinSetup from './PinSetup';
import UnlockScreen from './UnlockScreen';
import ChangePin from './ChangePin';
import { ENTRY_TYPE } from './types';
import './personalInfo.css';

export { ENTRY_TYPE };

const REVEAL_MS = 10000;

/**
 * Manual order, once set, wins — entries without it (nothing rearranged yet,
 * or added after the last rearrange) fall back to creation order and sort
 * after anything explicitly placed, so a freshly-added entry lands at the
 * bottom instead of jumping into the middle of a deliberate arrangement.
 */
function sortByOrder(list) {
  if (!list.some((r) => typeof r.data.order === 'number')) return list;
  return [...list].sort((a, b) => {
    const ao = typeof a.data.order === 'number' ? a.data.order : Infinity;
    const bo = typeof b.data.order === 'number' ? b.data.order : Infinity;
    return ao !== bo ? ao - bo : a.createdAt.localeCompare(b.createdAt);
  });
}

/* -------------------------------- kinds -------------------------------- */

/**
 * Sensitive entries come in kinds (v1.5). A card or a password keeps several fields, sealed
 * together as one encrypted JSON string; "other" (and every entry made before kinds existed)
 * is a single encrypted value. Only a card's last four digits are kept in the clear, so the
 * list can say which card it is — the same as a receipt shows.
 */
export const KINDS = {
  card: { label: 'Bank card', icon: CreditCard, color: 'var(--accent-stock)' },
  password: { label: 'Password', icon: KeyRound, color: 'var(--accent-converter)' },
  other: { label: 'Other secret', icon: Lock, color: 'var(--accent-reminders)' },
};
const kindOf = (r) => (r.data.category === 'sensitive' ? (KINDS[r.data.kind] ? r.data.kind : 'other') : 'general');

const digits = (s) => (s || '').replace(/\D/g, '');
const groupCard = (s) => digits(s).replace(/(.{4})(?=.)/g, '$1 ');

async function openSecret(record, key) {
  const pt = await decryptField(record.data.encrypted, record.data.iv, key);
  const k = kindOf(record);
  if (k === 'card' || k === 'password') {
    try { return JSON.parse(pt); } catch { return {}; }
  }
  return { value: pt };
}

/* -------------------------------- entry card -------------------------------- */

function CopyBtn({ text, label, onCopy, children, primary }) {
  const [done, setDone] = useState(false);
  const t = useRef(null);
  useEffect(() => () => clearTimeout(t.current), []);
  const go = async () => {
    try {
      const v = typeof text === 'function' ? await text() : text;
      if (v == null || v === '') return;
      await navigator.clipboard.writeText(v);
      setDone(true);
      onCopy?.();
      clearTimeout(t.current);
      t.current = setTimeout(() => setDone(false), 1400);
    } catch { /* clipboard blocked, or decrypt failed */ }
  };
  return (
    <button type="button" className={primary ? 'pi-copy-main' : 'kit-act is-plain'} aria-label={label} title={label} onClick={go}>
      {done ? <Check size={15} /> : <Copy size={15} />}{children && <span>{done ? 'Copied' : children}</span>}
    </button>
  );
}

/** A field of an opened secret: label, value, its own copy button. */
function SecretField({ label, value, mono, copyValue }) {
  if (!value) return null;
  return (
    <div className="pi-field">
      <span className="pi-field-label">{label}</span>
      <span className={`pi-field-value ${mono ? 'mono' : ''}`}>{value}</span>
      <CopyBtn text={copyValue ?? value} label={`Copy ${label.toLowerCase()}`} />
    </div>
  );
}

function EntryCard({ record, sessionKey, onEdit }) {
  const kind = kindOf(record);
  const [open, setOpen] = useState(null); // the decrypted secret while revealed
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);

  const secret = async () => open || openSecret(record, sessionKey);
  const toggle = async () => {
    if (open) { setOpen(null); clearTimeout(timer.current); return; }
    try {
      setOpen(await openSecret(record, sessionKey));
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setOpen(null), REVEAL_MS);
    } catch { /* wrong key / corrupt — stays closed */ }
  };

  if (kind === 'general') {
    return (
      <ItemCard
        lead={<Avatar color="var(--accent-notes)"><UserRound size={17} /></Avatar>}
        title={record.title}
        meta={<span className="pi-value">{record.data.value}</span>}
        onOpen={() => onEdit(record)}
        actions={<CopyBtn text={record.data.value} label="Copy value" />}
      />
    );
  }

  const K = KINDS[kind];
  const masked = kind === 'card'
    ? <span className="mono">•••• {record.data.last4 || '••••'}</span>
    : <span className="mono">••••••••</span>;

  return (
    <ItemCard
      lead={<Avatar color={K.color}><K.icon size={17} /></Avatar>}
      title={record.title}
      meta={<><span className="pi-kind">{K.label}</span>{masked}</>}
      onOpen={() => onEdit(record)}
      actions={
        <>
          {kind === 'card' && (
            <CopyBtn primary label="Copy card number" text={async () => digits((await secret()).number)}>Number</CopyBtn>
          )}
          {kind === 'password' && (
            <CopyBtn primary label="Copy password" text={async () => (await secret()).password}>Password</CopyBtn>
          )}
          {kind === 'other' && <CopyBtn label="Copy value" text={async () => (await secret()).value} />}
          <button type="button" className="kit-act is-plain" aria-label={open ? 'Hide' : 'Show'} onClick={toggle}>
            {open ? <EyeOff size={16} /> : <Eye size={16} />}
          </button>
        </>
      }
    >
      {open && (
        <div className="pi-reveal">
          {kind === 'card' && (
            <>
              <SecretField label="Card number" value={groupCard(open.number)} copyValue={digits(open.number)} mono />
              <SecretField label="Expiry" value={open.expiry} mono />
              <SecretField label="CVV" value={open.cvv} mono />
              <SecretField label="Cardholder" value={open.holder} />
              <SecretField label="Note" value={open.note} />
            </>
          )}
          {kind === 'password' && (
            <>
              <SecretField label="Username" value={open.username} />
              <SecretField label="Password" value={open.password} mono />
              <SecretField label="Website" value={open.url} />
              <SecretField label="Note" value={open.note} />
            </>
          )}
          {kind === 'other' && <SecretField label="Value" value={open.value} mono />}
          <span className="pi-reveal-hint">Hides again in {REVEAL_MS / 1000} seconds.</span>
        </div>
      )}
    </ItemCard>
  );
}

/* -------------------------------- entry sheet -------------------------------- */

function EntrySheet({ existing, kind: newKind, initialLabel, sessionKey, onClose, onSave }) {
  const isNew = !existing;
  const kind = existing ? kindOf(existing) : newKind;
  const [label, setLabel] = useState(existing?.title || initialLabel || '');
  const [f, setF] = useState(kind === 'general' ? { value: existing?.data?.value || '' } : {});
  const [loading, setLoading] = useState(!isNew && kind !== 'general');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState(false);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));

  useEffect(() => {
    if (isNew || kind === 'general') return undefined;
    let alive = true;
    openSecret(existing, sessionKey)
      .then((s) => { if (alive) setF(s); })
      .catch(() => { if (alive) setError("Couldn't decrypt this entry."); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const ready = !!label.trim() && (
    kind === 'card' ? digits(f.number).length >= 12
      : kind === 'password' ? !!(f.password || '').trim()
        : !!(f.value || '').trim());

  const save = async () => {
    if (!ready) return;
    setBusy(true);
    setError('');
    try {
      let patch;
      const order = existing?.data?.order;
      const keep = typeof order === 'number' ? { order } : {};
      if (kind === 'general') {
        patch = { title: label.trim(), data: { category: 'general', value: f.value, ...keep } };
      } else if (kind === 'other') {
        patch = { title: label.trim(), data: { category: 'sensitive', kind: 'other', ...keep, ...(await encryptField(f.value, sessionKey)) } };
      } else {
        const body = kind === 'card'
          ? { number: digits(f.number), expiry: (f.expiry || '').trim(), cvv: (f.cvv || '').trim(), holder: (f.holder || '').trim(), note: (f.note || '').trim() }
          : { username: (f.username || '').trim(), password: f.password, url: (f.url || '').trim(), note: (f.note || '').trim() };
        patch = {
          title: label.trim(),
          data: {
            category: 'sensitive', kind, ...keep,
            ...(kind === 'card' ? { last4: body.number.slice(-4) } : {}),
            ...(await encryptField(JSON.stringify(body), sessionKey)),
          },
        };
      }
      await onSave(patch);
      onClose();
    } catch (e) {
      setError(e?.message || 'Could not save.');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => { await onSave(null); onClose(); };
  const title = `${isNew ? 'New' : 'Edit'} ${kind === 'general' ? 'entry' : KINDS[kind].label.toLowerCase()}`;
  const secretInput = (k, props = {}) => (
    <Input type={show ? 'text' : 'password'} value={loading ? '' : (f[k] || '')} onChange={set(k)}
      placeholder={loading ? 'Decrypting…' : props.placeholder} disabled={loading} autoComplete="off" {...props} />
  );

  return (
    <Sheet
      open onClose={onClose} title={title}
      headerActions={kind !== 'general' && (
        <button type="button" className="icon-btn" onClick={() => setShow((v) => !v)} aria-label={show ? 'Hide values' : 'Show values'}>
          {show ? <EyeOff size={17} /> : <Eye size={17} />}
        </button>
      )}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save} disabled={busy || loading || !ready}>{isNew ? 'Save' : 'Save changes'}</Button>
        </>
      }
    >
      <Field label="Label">
        <Input value={label} onChange={(e) => setLabel(e.target.value)} autoFocus
          placeholder={kind === 'card' ? 'e.g. BML Visa Debit' : kind === 'password' ? 'e.g. Gmail' : kind === 'general' ? 'e.g. Passport number' : 'e.g. Wi-Fi at home'} />
      </Field>

      {kind === 'general' && (
        <Field label="Value"><Input value={f.value || ''} onChange={set('value')} /></Field>
      )}

      {kind === 'card' && (
        <>
          <Field label="Card number">
            <Input inputMode="numeric" autoComplete="off" disabled={loading}
              value={loading ? '' : (show ? groupCard(f.number) : f.number ? `•••• •••• •••• ${digits(f.number).slice(-4)}` : '')}
              onFocus={() => setShow(true)}
              onChange={(e) => setF((x) => ({ ...x, number: digits(e.target.value).slice(0, 19) }))}
              placeholder={loading ? 'Decrypting…' : '1234 5678 9012 3456'} />
          </Field>
          <div className="pi-row2">
            <Field label="Expiry">{secretInput('expiry', { placeholder: 'MM/YY', inputMode: 'numeric' })}</Field>
            <Field label="CVV">{secretInput('cvv', { placeholder: '123', inputMode: 'numeric' })}</Field>
          </div>
          <Field label="Cardholder name">
            <Input value={f.holder || ''} onChange={set('holder')} disabled={loading} autoComplete="off" />
          </Field>
          <Field label="Note"><Input value={f.note || ''} onChange={set('note')} disabled={loading} placeholder="Optional" /></Field>
        </>
      )}

      {kind === 'password' && (
        <>
          <Field label="Username or email">
            <Input value={f.username || ''} onChange={set('username')} disabled={loading} autoComplete="off" />
          </Field>
          <Field label="Password">{secretInput('password')}</Field>
          <Field label="Website or app"><Input value={f.url || ''} onChange={set('url')} disabled={loading} placeholder="Optional" /></Field>
          <Field label="Note"><Input value={f.note || ''} onChange={set('note')} disabled={loading} placeholder="Optional" /></Field>
        </>
      )}

      {kind === 'other' && <Field label="Value">{secretInput('value')}</Field>}

      {kind !== 'general' && (
        <p className="field-hint">Encrypted on this device with your PIN before it reaches the cloud{kind === 'card' ? ' — only the last four digits stay readable, to tell your cards apart' : ''}.</p>
      )}
      {error && <p className="field-hint pin-error">{error}</p>}
      {!isNew && (
        <Button variant="danger" size="sm" onClick={remove}><Trash2 size={14} /> Delete entry</Button>
      )}
    </Sheet>
  );
}

/* -------------------------------- screen -------------------------------- */

function PageHeading({ children }) {
  return (
    <div className="page-head pi-page-head">
      <h1 className="page-title serif">Personal Info</h1>
      {children}
    </div>
  );
}

function PersonalInfoInner() {
  const repo = useRepo();
  const session = usePersonalInfoSession();
  const [security, setSecurity] = useState(undefined); // undefined = loading, null = not set up yet
  const [loadError, setLoadError] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [editing, setEditing] = useState(null); // null closed, { record } edit, { kind } new
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'sensitive' ? 'sensitive' : 'general';
  const setTab = (t) => { const n = new URLSearchParams(params); n.set('tab', t); setParams(n, { replace: true }); setKindFilter(null); };
  const [kindFilter, setKindFilter] = useState(null);
  const [draft, setDraft] = useState('');
  const [changingPin, setChangingPin] = useState(false);
  const [query, setQuery] = useState('');
  const [bioSupported, setBioSupported] = useState(false);
  const [bioBusy, setBioBusy] = useState(false);
  const [rearranging, setRearranging] = useState(false);
  const [draftGeneral, setDraftGeneral] = useState(null);
  const [draftSensitive, setDraftSensitive] = useState(null);

  const hasCloud = repo.cloud && !!repo.uid;

  useEffect(() => { platformAuthenticatorAvailable().then(setBioSupported); }, []);
  const retry = () => { setLoadError(null); setSecurity(undefined); setReloadKey((k) => k + 1); };

  useEffect(() => {
    if (!hasCloud) { setSecurity(null); return; }
    let alive = true;
    (async () => {
      try {
        const { getSecurityDoc } = await import('../../core/db/security');
        const doc = await getSecurityDoc();
        if (alive) setSecurity(doc);
      } catch (e) {
        if (alive) setLoadError(e?.message || 'Could not reach your Personal Info settings.');
      }
    })();
    return () => { alive = false; };
  }, [hasCloud, repo.uid, reloadKey]);

  if (!hasCloud) {
    return (
      <div className="page">
        <PageHeading />
        <Card>
          <EmptyState
            icon={ShieldAlert}
            title="Requires cloud sync"
            body="Personal Info is protected by your account — sign in under Settings → Cloud sync first."
          />
        </Card>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="page">
        <PageHeading />
        <Card>
          <EmptyState
            icon={ShieldAlert}
            title="Couldn't check your Personal Info setup"
            body={loadError}
            action={<Button size="sm" variant="outline" onClick={retry}>Try again</Button>}
          />
        </Card>
      </div>
    );
  }

  if (security === undefined) {
    return (
      <div className="page">
        <PageHeading />
        <Card><EmptyState icon={KeyRound} title="Checking…" body="Looking up your Personal Info setup." /></Card>
      </div>
    );
  }

  if (!security) {
    return (
      <div className="page">
        <PageHeading />
        <PinSetup uid={repo.uid} onDone={setSecurity} />
      </div>
    );
  }

  if (!session.isUnlocked) {
    return (
      <div className="page">
        <PageHeading />
        <UnlockScreen security={security} uid={repo.uid} />
      </div>
    );
  }

  const q = query.trim().toLowerCase();
  const matches = (r) => r.title.toLowerCase().includes(q)
    // Sensitive values are never decrypted just to search — only the label matches.
    || (r.data.category === 'general' && (r.data.value || '').toLowerCase().includes(q));
  const entries = repo.query({ type: ENTRY_TYPE }).filter((r) => !q || matches(r));
  const general = sortByOrder(entries.filter((r) => r.data.category === 'general'));
  const sensitive = sortByOrder(entries.filter((r) => r.data.category === 'sensitive'));

  const startRearrange = () => {
    setQuery('');
    setDraftGeneral(sortByOrder(repo.query({ type: ENTRY_TYPE }).filter((r) => r.data.category === 'general')));
    setDraftSensitive(sortByOrder(repo.query({ type: ENTRY_TYPE }).filter((r) => r.data.category === 'sensitive')));
    setRearranging(true);
  };

  const cancelRearrange = () => {
    setRearranging(false);
    setDraftGeneral(null);
    setDraftSensitive(null);
  };

  const saveRearrange = () => {
    [draftGeneral, draftSensitive].forEach((list) => {
      list.forEach((r, idx) => {
        if (r.data.order !== idx) repo.update(r.id, { data: { ...r.data, order: idx } });
      });
    });
    cancelRearrange();
  };

  const onSaveEntry = async (patch) => {
    if (patch === null) { repo.softDelete(editing.record.id); return; }
    if (editing.record) repo.update(editing.record.id, patch);
    else repo.create(ENTRY_TYPE, patch);
  };

  const enableBiometric = async () => {
    setBioBusy(true);
    try {
      const reg = await registerBiometric(repo.uid);
      if (!reg) return; // unsupported/cancelled — no error, button just stays as "Enable"
      const wrapped = await wrapAesKeyWithPrf(session.key, reg.prfSecret);
      await saveBiometricRecord(repo.uid, { credentialId: reg.credentialId, encrypted: wrapped.encrypted, iv: wrapped.iv });
      const next = { ...security, biometricEnabled: true };
      const { setSecurityDoc } = await import('../../core/db/security');
      await setSecurityDoc(next);
      setSecurity(next);
    } finally {
      setBioBusy(false);
    }
  };

  const disableBiometric = async () => {
    setBioBusy(true);
    try {
      await clearBiometricRecord(repo.uid);
      const next = { ...security, biometricEnabled: false };
      const { setSecurityDoc } = await import('../../core/db/security');
      await setSecurityDoc(next);
      setSecurity(next);
    } finally {
      setBioBusy(false);
    }
  };

  if (rearranging) {
    return (
      <div className="page">
        <PageHeading>
          <div className="pi-head-actions">
            <Button size="sm" onClick={cancelRearrange}>Cancel</Button>
            <Button size="sm" variant="primary" onClick={saveRearrange}>Save order</Button>
          </div>
        </PageHeading>

        <SectionLabel>General — drag to reorder</SectionLabel>
        <Card>
          {draftGeneral.length === 0 ? (
            <EmptyState icon={KeyRound} title="Nothing here yet" body="Name, address, anything not sensitive." />
          ) : (
            <ReorderList
              items={draftGeneral.map((r) => ({ id: r.id, label: r.title }))}
              onReorder={(ids) => setDraftGeneral(ids.map((id) => draftGeneral.find((r) => r.id === id)))}
              renderItem={(item) => <span className="pi-reorder-label">{item.label}</span>}
            />
          )}
        </Card>

        <SectionLabel>Sensitive — encrypted</SectionLabel>
        <Card>
          {draftSensitive.length === 0 ? (
            <EmptyState icon={Lock} title="Nothing here yet" body="Passwords, account numbers — encrypted before they leave this device." />
          ) : (
            <ReorderList
              items={draftSensitive.map((r) => ({ id: r.id, label: r.title }))}
              onReorder={(ids) => setDraftSensitive(ids.map((id) => draftSensitive.find((r) => r.id === id)))}
              renderItem={(item) => <span className="pi-reorder-label">{item.label}</span>}
            />
          )}
        </Card>
      </div>
    );
  }

  const tabList = tab === 'sensitive' ? sensitive : general;
  const tiles = [
    { id: 'general', label: 'General', icon: UserRound, color: 'var(--accent-notes)', count: general.length, sticky: true },
    { id: 'sensitive', label: 'Sensitive', icon: ShieldCheck, color: 'var(--accent-reminders)', count: sensitive.length, sticky: true },
  ];
  const kindsHere = tab === 'sensitive' ? Object.keys(KINDS).map((k) => ({
    k, n: sensitive.filter((r) => kindOf(r) === k).length,
  })).filter((x) => x.n > 0) : [];
  const shown = tab === 'sensitive' && kindFilter ? tabList.filter((r) => kindOf(r) === kindFilter) : tabList;

  return (
    <div className="page kit-page">
      <PageHeading>
        <div className="pi-head-icons">
          {(security.biometricEnabled || bioSupported) && (
            <button type="button" className={`icon-btn ${security.biometricEnabled ? 'is-on' : ''}`} disabled={bioBusy}
              onClick={security.biometricEnabled ? disableBiometric : enableBiometric}
              title={security.biometricEnabled ? 'Fingerprint unlock is on — tap to turn it off' : 'Turn on fingerprint unlock'}
              aria-label={security.biometricEnabled ? 'Disable fingerprint' : 'Enable fingerprint'}>
              <Fingerprint size={18} />
            </button>
          )}
          <button type="button" className="icon-btn" onClick={() => setChangingPin(true)} title="Change PIN" aria-label="Change PIN">
            <KeyRound size={18} />
          </button>
          <button type="button" className="icon-btn" onClick={startRearrange} title="Rearrange" aria-label="Rearrange">
            <ArrowUpDown size={18} />
          </button>
          <Button size="sm" variant="outline" onClick={() => session.lock()}><Lock size={14} /> Lock</Button>
        </div>
      </PageHeading>

      <Tiles tiles={tiles} value={tab} onChange={(id) => id && setTab(id)} cols={2} label="Category" />

      <div className="pi-search">
        <Search size={15} />
        <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`Search ${tab === 'sensitive' ? 'sensitive' : 'general'} by label…`} />
      </div>

      {kindsHere.length > 1 && (
        <ChipFilter items={kindsHere.map((x) => x.k)} value={kindFilter} onChange={setKindFilter}
          format={(k) => `${KINDS[k].label}s`} />
      )}

      {shown.length === 0 ? (
        q ? <Card><EmptyState icon={Search} title="No matches" body={`Nothing found for "${query.trim()}".`} /></Card>
          : tab === 'sensitive'
            ? <Card><EmptyState icon={Lock} title="Nothing here yet" body="Bank cards, passwords and other secrets — encrypted before they leave this device. Add one below." /></Card>
            : <Card><EmptyState icon={UserRound} title="Nothing here yet" body="Name, address, ID numbers — anything that isn't secret. Add one below." /></Card>
      ) : (
        <Section label={tab === 'sensitive' ? (kindFilter ? `${KINDS[kindFilter].label}s` : 'Encrypted') : 'Details'} count={shown.length}>
          <Cards>{shown.map((r) => <EntryCard key={r.id} record={r} sessionKey={session.key} onEdit={(rec) => setEditing({ record: rec })} />)}</Cards>
        </Section>
      )}

      {tab === 'general' ? (
        <AddBar value={draft} onChange={setDraft} onSubmit={() => setEditing({ kind: 'general' })}
          placeholder="Add a detail — type its label" onMore={() => setEditing({ kind: 'general' })}
          moreIcon={Plus} moreLabel="Add a detail" accent="var(--accent-notes)" />
      ) : (
        <div className="pi-addbar" role="group" aria-label="Add">
          {Object.entries(KINDS).map(([k, K]) => (
            <button key={k} type="button" className="pi-add" style={{ '--add': K.color }} onClick={() => setEditing({ kind: k })}>
              <Plus size={15} /> <K.icon size={16} /> {k === 'other' ? 'Other' : K.label}
            </button>
          ))}
        </div>
      )}

      {editing && (
        <EntrySheet
          existing={editing.record}
          kind={editing.kind}
          initialLabel={editing.record ? undefined : draft.trim()}
          sessionKey={session.key}
          onClose={() => { setEditing(null); if (!editing.record) setDraft(''); }}
          onSave={onSaveEntry}
        />
      )}

      <ChangePin
        open={changingPin}
        onClose={() => setChangingPin(false)}
        uid={repo.uid}
        security={security}
        repo={repo}
        onChanged={(newSecurity, newKey) => { setSecurity(newSecurity); session.unlockWithKey(newKey); }}
      />
    </div>
  );
}

export function PersonalInfoScreen() {
  return (
    <PersonalInfoSessionProvider>
      <PersonalInfoInner />
    </PersonalInfoSessionProvider>
  );
}

/* ------------------------------- manifest ------------------------------ */

export default {
  id: 'personalInfo',
  title: 'Personal Info',
  navTitle: 'Personal', // the bottom bar has room for one short word
  icon: KeyRound,
  accent: 'var(--accent-notes)',
  tier: 'integrated',
  routes: [{ path: '/personal-info', element: <PersonalInfoScreen /> }],
  // Deliberately never surfaces a title or value outside the unlocked module
  // — no search results, no ref chip with real content.
  renderRef: () => <span className="ref-chip">Personal Info</span>,
  search: () => [],
  quickActions: [],
};
