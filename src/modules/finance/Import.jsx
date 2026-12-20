import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, FileSpreadsheet, MessageSquareText, Upload, CheckCircle2, AlertTriangle, Link2, History, RotateCcw, Undo2, Smartphone } from 'lucide-react';
import { Card, Button, Textarea } from '../../core/ui/components';
import { readStatement, readSmsText } from './parse';
import { plan as planFor, applyPlan, useFinance, undoImport, redoImport } from './store';
import { CAT } from './categories';
import { fmt, dayLabel } from './money';
import { CatBadge } from './ui';
import { shortDay } from './money';
import { useBackTo } from '../../core/backTo';
import { toCheck } from './review';
import { waitingPhoneSms, markPhoneSmsTaken } from '../../core/phoneSms';
import { PhoneSetup } from './Phone';

/**
 * A file's text, whatever the phone thinks it is: UTF-8 or UTF-16 (BOM), refusing what isn't
 * text (an Excel workbook, a PDF, a picture) with a message that says what to do.
 */
async function fileText(f) {
  if (f.size > 10 * 1024 * 1024) throw new Error('too big for a statement (over 10 MB).');
  const b = new Uint8Array(await f.arrayBuffer());
  if (b[0] === 0x50 && b[1] === 0x4b) throw new Error('this is an Excel workbook. Download the statement as CSV instead.');
  if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) throw new Error('this is a PDF. Download the statement as CSV instead.');
  if (b[0] === 0xd0 && b[1] === 0xcf) throw new Error('this is an old Excel (.xls) file. Download the statement as CSV instead.');
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b);
  const text = new TextDecoder('utf-8').decode(b).replace(/^﻿/, '');
  const head = text.slice(0, 2000);
  for (let i = 0; i < head.length; i++) {
    const c = head.charCodeAt(i);
    if (c < 9 || (c > 13 && c < 32)) throw new Error("this isn't a text or CSV file.");
  }
  return text;
}

/**
 * Statements (CSV, several at once) and SMS (pasted or a text file) → a review of what is new,
 * what joined an SMS to its statement row, what was already there and what you'd deleted —
 * then one write. Nothing is saved until Add. Every import is kept in Past imports, where it
 * can be undone (its transactions deleted) and brought back.
 */
export default function ImportPage() {
  const fin = useFinance();
  const backTo = useBackTo();
  const nav = useNavigate();
  const check = useMemo(() => toCheck(fin), [fin]);
  const fileRef = useRef(null);
  const smsFileRef = useRef(null);
  const [sms, setSms] = useState('');
  const [rows, setRows] = useState([]);
  const [read, setRead] = useState({ files: [], sms: 0, smsSkipped: 0 });
  const [errors, setErrors] = useState([]);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);
  const [drag, setDrag] = useState(false);
  const [revive, setRevive] = useState(true);
  const [confirmUndo, setConfirmUndo] = useState(null);
  // SMS the phone sent (functions/_lib/phoneSms.js): waiting, and the ones in this review.
  const [phone, setPhone] = useState([]);
  const [phoneIds, setPhoneIds] = useState([]);
  const [setup, setSetup] = useState(false);
  const loadPhone = () => waitingPhoneSms().then(setPhone, () => {});
  useEffect(() => {
    loadPhone();
    // Messages arrive while the page is open in the background: look again on coming back.
    const onShow = () => { if (document.visibilityState === 'visible') loadPhone(); };
    document.addEventListener('visibilitychange', onShow);
    return () => document.removeEventListener('visibilitychange', onShow);
  }, []);
  const phoneWaiting = phone.filter((m) => !phoneIds.includes(m.id));

  const reviewPhone = () => {
    readSms(phoneWaiting.map((m) => m.text).join('\n\n'));
    setPhoneIds((x) => [...x, ...phoneWaiting.map((m) => m.id)]);
  };
  const setAsidePhone = async () => {
    try { await markPhoneSmsTaken(phoneWaiting.map((m) => m.id)); loadPhone(); } catch (e) { setErrors((x) => [...x, e.message]); }
  };

  const addStatements = async (files) => {
    const errs = [];
    const got = [];
    const names = [];
    for (const f of files) {
      try {
        const { bank, rows: r } = readStatement(await fileText(f), f.name);
        got.push(...r);
        names.push(`${f.name} — ${bank}, ${r.length} rows`);
      } catch (e) {
        errs.push(`${f.name}: ${e.message}`);
      }
    }
    setRows((x) => [...x, ...got]);
    setRead((x) => ({ ...x, files: [...x.files, ...names] }));
    setErrors((x) => [...x, ...errs]);
    setDone(null);
  };

  const readSms = (text) => {
    const { rows: r, skipped } = readSmsText(text);
    setRows((x) => [...x, ...r]);
    setRead((x) => ({ ...x, sms: x.sms + r.length, smsSkipped: x.smsSkipped + skipped }));
    if (!r.length) setErrors((x) => [...x, 'No transactions found in that text.']);
    setSms('');
    setDone(null);
  };

  const p = rows.length ? planFor(fin, rows) : null;

  const hasNew = !!p && (p.create.length > 0 || p.update.length > 0 || (revive && p.revive.length > 0));

  const add = async () => {
    setBusy(true);
    try {
      if (hasNew) await applyPlan(fin, p, { files: read.files, sms: read.sms, revive });
      // The phone's messages are done with either way — added, joined or already there.
      if (phoneIds.length) { await markPhoneSmsTaken(phoneIds); setPhoneIds([]); loadPhone(); }
      setDone({ added: p.create.length, merged: p.merged, dup: p.dup, revived: revive ? p.revive.length : 0 });
      setRows([]);
      setRead({ files: [], sms: 0, smsSkipped: 0 });
      setErrors([]);
    } catch (e) {
      setErrors((x) => [...x, e.message || 'Could not save.']);
    } finally {
      setBusy(false);
    }
  };

  const clear = () => {
    setRows([]); setRead({ files: [], sms: 0, smsSkipped: 0 }); setErrors([]); setPhoneIds([]);
  };

  return (
    <div className="page fin-page kit-page">
      <div className="page-head">
        <div>
          <button type="button" className="fin-back" onClick={() => backTo('/finance')}><ArrowLeft size={16} /> Finance</button>
          <h1 className="page-title serif">Import</h1>
          <p className="page-sub">Anything already in Finance is skipped, so importing a statement twice, or the SMS and the statement for one payment, never counts it twice.</p>
        </div>
      </div>

      {phoneWaiting.length > 0 && (
        <Card className="fin-card fin-phone">
          <h2 className="fin-card-title"><Smartphone size={16} /> From your phone</h2>
          <p className="fin-help">
            {phoneWaiting.length} transaction {phoneWaiting.length === 1 ? 'SMS' : 'messages'} since {dayLabel(phoneWaiting[0].receivedAt.slice(0, 10))}, waiting for review.
          </p>
          <div className="fin-actions">
            <Button variant="primary" onClick={reviewPhone}>Review</Button>
            <Button onClick={setAsidePhone}>Set aside</Button>
          </div>
        </Card>
      )}

      <div className="fin-import">
        <Card className={`fin-card fin-drop ${drag ? 'is-drag' : ''}`}
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); addStatements([...e.dataTransfer.files]); }}>
          <h2 className="fin-card-title"><FileSpreadsheet size={16} /> Bank statement</h2>
          <p className="fin-help">The CSV from MIB or BML internet banking. Several files at once is fine, overlapping dates too.</p>
          {/* No accept filter: phones grey out a CSV whose name or type they don't know — the contents decide. */}
          <input ref={fileRef} type="file" multiple hidden
            onChange={(e) => { addStatements([...e.target.files]); e.target.value = ''; }} />
          <Button variant="outline" onClick={() => fileRef.current?.click()}><Upload size={15} /> Choose CSV files</Button>
          <span className="fin-help is-faint">or drop them here</span>
        </Card>

        <Card className="fin-card">
          <h2 className="fin-card-title"><MessageSquareText size={16} /> Transaction SMS</h2>
          <p className="fin-help">Paste one or many messages from your bank. The SMS gives the real day and time; when the statement comes, they join up.</p>
          <Textarea rows={5} value={sms} onChange={(e) => setSms(e.target.value)}
            placeholder="Your E-COMMERCE TRX from ***1234 for 9.99 USD at … was processed successfully. Approval Code: …" />
          <div className="fin-actions">
            <Button variant="outline" disabled={!sms.trim()} onClick={() => readSms(sms)}>Read messages</Button>
            <input ref={smsFileRef} type="file" hidden
              onChange={async (e) => {
                const f = e.target.files[0]; e.target.value = '';
                if (!f) return;
                try { readSms(await fileText(f)); } catch (err) { setErrors((x) => [...x, `${f.name}: ${err.message}`]); }
              }} />
            <Button onClick={() => smsFileRef.current?.click()}>Upload a text file</Button>
          </div>
          <button type="button" className="fin-phone-toggle" onClick={() => setSetup((x) => !x)}>
            <Smartphone size={14} /> {setup ? 'Hide phone setup' : 'Send them from your phone instead'}
          </button>
        </Card>
      </div>

      {setup && <PhoneSetup />}

      {errors.length > 0 && (
        <Card className="fin-card fin-errors">
          {errors.map((e, i) => <p key={i}><AlertTriangle size={14} /> {e}</p>)}
        </Card>
      )}

      {done && (
        <Card className="fin-card fin-done">
          <p><CheckCircle2 size={17} /> Added {done.added}{done.revived ? ` · brought back ${done.revived}` : ''} · joined {done.merged} SMS to their statement rows · skipped {done.dup} already there.</p>
          {check.total > 0 && (
            <p className="fin-help">
              {check.total} to check: transfers that may be between your accounts, amounts over MVR {fin.settings.reviewOver.toLocaleString('en-US')} and places that look the same.
            </p>
          )}
          <span className="fin-actions">
            {check.total > 0 && <Button variant="primary" onClick={() => nav('/finance?tab=review')}>Check {check.total}</Button>}
            <Button variant={check.total > 0 ? 'outline' : 'primary'} onClick={() => backTo('/finance')}>See the summary</Button>
          </span>
        </Card>
      )}

      {p && (
        <Card className="fin-card fin-review">
          <h2 className="fin-card-title">Review</h2>
          <ul className="fin-review-read">
            {read.files.map((f) => <li key={f}>{f}</li>)}
            {read.sms > 0 && <li>{read.sms} SMS{read.smsSkipped ? ` (${read.smsSkipped} messages weren't transactions)` : ''}</li>}
          </ul>
          <div className="fin-review-counts">
            <span><strong>{p.create.length}</strong> new</span>
            <span><strong>{p.merged}</strong> joined SMS + statement</span>
            <span><strong>{p.dup}</strong> already there</span>
            {p.revive.length > 0 && <span><strong>{p.revive.length}</strong> you deleted before</span>}
          </div>
          {p.revive.length > 0 && (
            <label className="fin-half fin-revive">
              <input type="checkbox" checked={revive} onChange={(e) => setRevive(e.target.checked)} />
              <span className="fin-half-name">Bring back the {p.revive.length} you deleted<small>Leave unticked if you deleted them on purpose — they stay deleted.</small></span>
            </label>
          )}

          {p.notes.length > 0 && (
            <>
              <h3 className="fin-review-h"><Link2 size={14} /> Joined</h3>
              <ul className="fin-review-list">
                {p.notes.map((n, i) => (
                  <li key={i}>
                    <span className="fin-review-name">{n.into.title}</span>
                    <span className="fin-review-meta">
                      {n.row.source === 'sms' ? 'SMS' : 'Statement'} {n.row.cur} {fmt(n.row.fx ?? n.row.mvr)} {shortDay(n.row.date)}
                      {' → '}{n.into.data.cur !== 'MVR' && n.into.data.fx ? `${n.into.data.cur} ${fmt(n.into.data.fx)} = ` : ''}MVR {fmt(n.into.data.mvr ?? 0)} · {shortDay(n.into.data.date)}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}

          {p.create.length > 0 && (
            <>
              <h3 className="fin-review-h">New</h3>
              <ul className="fin-review-list">
                {p.create.slice(0, 60).map((c, i) => (
                  <li key={i}>
                    <CatBadge id={c.data.ownAuto ? 'own' : c.data.cat} size="sm" />
                    <span className="fin-review-name">{c.title}<small>{CAT[c.data.ownAuto ? 'own' : c.data.cat]?.label} · {shortDay(c.data.date)} · {c.data.account}</small></span>
                    <span className={`fin-amt ${c.data.dir === 'in' ? 'is-in' : 'is-out'}`}>
                      {c.data.dir === 'in' ? '+' : '−'}{c.data.mvr != null ? fmt(c.data.mvr) : `${c.data.cur} ${fmt(c.data.fx)}`}
                    </span>
                  </li>
                ))}
              </ul>
              {p.create.length > 60 && <p className="fin-help">and {p.create.length - 60} more</p>}
            </>
          )}

          <div className="fin-actions is-end">
            <Button onClick={clear}>Discard</Button>
            <Button variant="primary" onClick={add} disabled={busy || (!hasNew && !phoneIds.length)}>
              {hasNew ? 'Add to Finance' : phoneIds.length ? 'Nothing new — clear from phone list' : 'Nothing new'}
            </Button>
          </div>
        </Card>
      )}

      {fin.imports.length > 0 && (
        <Card className="fin-card fin-history">
          <h2 className="fin-card-title"><History size={16} /> Past imports</h2>
          <ul className="fin-review-list">
            {fin.imports.map((imp) => {
              const n = (imp.data.created || []).length + (imp.data.revived || []).length;
              const undone = !!imp.data.undoneAt;
              return (
                <li key={imp.id} className={undone ? 'is-undone' : ''}>
                  <span className="fin-review-name">
                    {(imp.data.files || []).length ? imp.data.files.map((f) => f.split(' — ')[0]).join(', ') : 'SMS'}
                    <small>
                      {dayLabel(imp.createdAt.slice(0, 10))} · {n} added{imp.data.sms ? ` · ${imp.data.sms} SMS` : ''}{imp.data.merged ? ` · ${imp.data.merged} joined` : ''}
                      {undone ? ` · undone ${dayLabel(imp.data.undoneAt.slice(0, 10))}` : ''}
                    </small>
                  </span>
                  {undone ? (
                    <Button size="sm" variant="outline" onClick={() => redoImport(fin, imp)}><RotateCcw size={14} /> Bring back</Button>
                  ) : confirmUndo === imp.id ? (
                    <span className="fin-actions">
                      <Button size="sm" onClick={() => setConfirmUndo(null)}>Keep</Button>
                      <Button size="sm" variant="danger" onClick={() => { undoImport(fin, imp); setConfirmUndo(null); }}>Delete its {n}</Button>
                    </span>
                  ) : (
                    <Button size="sm" disabled={!n} onClick={() => setConfirmUndo(imp.id)}><Undo2 size={14} /> Undo</Button>
                  )}
                </li>
              );
            })}
          </ul>
          <p className="fin-help">Undo deletes what that import added (joined SMS stay joined). Nothing is lost — Bring back puts it all back.</p>
        </Card>
      )}
    </div>
  );
}
