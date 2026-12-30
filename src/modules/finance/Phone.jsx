import { useCallback, useEffect, useMemo, useState } from 'react';
import { Smartphone, Copy, Check, KeyRound, CheckCircle2, Link2, History, ArrowLeft } from 'lucide-react';
import { Card, Button, Sheet, Select } from '../../core/ui/components';
import {
  PHONE_SMS_URL, phoneKeyInfo, makePhoneKey, removePhoneKey, waitingPhoneSms, markPhoneSmsTaken, phoneSmsLog,
  clearPhoneSmsLog,
} from '../../core/phoneSms';
import { readSms } from './parse';
import { plan as planFor, applyPlan, setRule, ensureCash } from './store';
import { CAT, CARD_PAY, pickableFor, merchantKey } from './categories';
import { movesOf, keyOf, isCardKey, CASH, OUTSIDE } from './balance';
import { CatBadge } from './ui';
import { dayLabel, fmt, shortDay, isOwn } from './money';

/** "2 h ago" / "3 days ago" / a day. */
function ago(iso) {
  if (!iso) return null;
  const min = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  if (min < 24 * 60) return `${Math.round(min / 60)} h ago`;
  if (min < 7 * 24 * 60) return `${Math.round(min / 1440)} days ago`;
  return dayLabel(iso.slice(0, 10));
}

function CopyLine({ label, value }) {
  const [ok, setOk] = useState(false);
  return (
    <div className="fin-phone-line">
      <span className="fin-phone-label">{label}</span>
      <code className="fin-phone-code">{value}</code>
      <Button size="sm" aria-label={`Copy ${label}`}
        onClick={async () => { try { await navigator.clipboard.writeText(value); setOk(true); setTimeout(() => setOk(false), 1500); } catch { /* select it by hand */ } }}>
        {ok ? <Check size={14} /> : <Copy size={14} />}
      </Button>
    </div>
  );
}

/**
 * Settings for sending transaction SMS from the phone: the key MacroDroid / Tasker sends with
 * each message, and what to put in the automation. The key is shown once, right after it's made.
 */
export function PhoneSetup() {
  const [info, setInfo] = useState(undefined);
  const [key, setKey] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [error, setError] = useState(null);
  const [history, setHistory] = useState(false);
  const url =`${window.location.origin}${PHONE_SMS_URL}`;

  useEffect(() => {
    const load = () => phoneKeyInfo().then(setInfo, (e) => setError(e.message));
    load();
    const onShow = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', onShow);
    return () => document.removeEventListener('visibilitychange', onShow);
  }, []);

  const make = async () => {
    setError(null);
    try {
      setKey(await makePhoneKey());
      setInfo(await phoneKeyInfo());
      setConfirm(null);
    } catch (e) { setError(e.message); }
  };
  const off = async () => {
    setError(null);
    try { await removePhoneKey(); setInfo(null); setKey(null); setConfirm(null); } catch (e) { setError(e.message); }
  };

  return (
    <Card className="fin-card fin-phone-setup">
      <h2 className="fin-card-title"><Smartphone size={16} /> Send SMS from your phone</h2>
      <p className="fin-help">
        An automation on your phone (MacroDroid, Tasker) sends each bank transaction SMS here. Only messages
        Finance reads as a transaction are kept — an OTP or anything else is dropped. They wait above for you to review.
        Transfers BML’s app only notifies about come from Glass Launcher (its Settings → Daybook), and need no key.
      </p>

      {info === undefined && !error && <p className="fin-help is-faint">Checking…</p>}
      {info === null && !key && (
        <div className="fin-actions">
          <Button variant="primary" onClick={make}><KeyRound size={15} /> Make a phone key</Button>
        </div>
      )}
      {info && !key && (
        <>
          <p className="fin-help">
            On since {dayLabel(info.createdAt.slice(0, 10))} · {info.lastUsedAt ? `last message ${ago(info.lastUsedAt)}` : 'nothing received yet'}
            {info.lastResult && <><br />Last message: {info.lastResult}</>}
          </p>
          {confirm ? (
            <div className="fin-actions">
              <Button size="sm" onClick={() => setConfirm(null)}>Keep</Button>
              {confirm === 'new'
                ? <Button size="sm" variant="primary" onClick={make}>Make a new key — the old one stops</Button>
                : <Button size="sm" variant="danger" onClick={off}>Turn off — the phone's key stops</Button>}
            </div>
          ) : (
            <div className="fin-actions">
              <Button size="sm" variant="outline" onClick={() => setHistory(true)}><History size={14} /> History</Button>
              <Button size="sm" onClick={() => setConfirm('new')}>New key</Button>
              <Button size="sm" onClick={() => setConfirm('off')}>Turn off</Button>
            </div>
          )}
        </>
      )}
      {history && <PhoneHistorySheet onClose={() => setHistory(false)} />}

      {key && (
        <div className="fin-phone-key">
          <p className="fin-help"><strong>Copy the key now</strong> — it is shown only once. Put these in the automation's HTTP request:</p>
          <CopyLine label="URL (POST)" value={url} />
          <CopyLine label="Header" value="X-Daybook-Key" />
          <CopyLine label="Key" value={key} />
          <p className="fin-help is-faint">
            Body: the message text as plain text, or JSON <code>{'{"text": "…", "from": "455"}'}</code>.
            Lost the key? Make a new one here and paste it in the automation.
          </p>
          <div className="fin-actions"><Button size="sm" onClick={() => setKey(null)}>Done</Button></div>
        </div>
      )}
      {error && <p className="fin-help fin-phone-error">{error}</p>}
    </Card>
  );
}

/** Messages the phone sent that wait for review; looked at again when the app comes back into view. */
export function usePhoneSms() {
  const [messages, setMessages] = useState([]);
  const reload = useCallback(() => waitingPhoneSms().then((m) => { setMessages(m); return m; }, () => null), []);
  useEffect(() => {
    reload();
    const onShow = () => { if (document.visibilityState === 'visible') reload(); };
    document.addEventListener('visibilitychange', onShow);
    // A message can arrive while the page is on screen: look again every minute while it is.
    const timer = setInterval(() => { if (document.visibilityState === 'visible') reload(); }, 60_000);
    return () => { document.removeEventListener('visibilitychange', onShow); clearInterval(timer); };
  }, [reload]);
  return { messages, reload };
}

/**
 * The phone's waiting messages, read and matched like an import (new / joined to a statement
 * row / already there), then added in one go or set aside. Either way they leave the list.
 */
export function PhoneReview({ fin, messages: live, reload, onClose, onCheck }) {
  /*
   * What this sheet shows is fixed once it has loaded: a message arriving while it's open is
   * offered as "1 more arrived — Show", never swapped in under a finger (a tap meant for Close
   * once landed on Add to Finance). The buttons wake up a moment after the list changes.
   */
  const [shown, setShown] = useState(null);
  const [armed, setArmed] = useState(false);
  const messages = useMemo(() => shown || [], [shown]);
  const shownIds = useMemo(() => new Set(messages.map((m) => m.id)), [messages]);
  const arrived = shown ? live.filter((m) => !shownIds.has(m.id)) : [];
  useEffect(() => {
    if (!shown) return undefined;
    setArmed(false);
    const t = setTimeout(() => setArmed(true), 700);
    return () => clearTimeout(t);
  }, [shown]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(null);
  const [revive, setRevive] = useState(true);
  const [showLog, setShowLog] = useState(false);
  // Opening always shows what waits now, not what the page saw when it loaded.
  useEffect(() => { reload().then((m) => setShown(m || live)); }, [reload]); // eslint-disable-line react-hooks/exhaustive-deps
  // Each message → its transaction row (null when it isn't one), and the plan for all of them.
  const msgRows = useMemo(() => messages.map((m) => ({ m, row: readSms(m.text) })), [messages]);
  const rows = useMemo(() => msgRows.map((x) => x.row).filter(Boolean), [msgRows]);
  const p = rows.length ? planFor(fin, rows) : null;
  // New transactions one by one: the message(s) behind each, by key. The rest (joined to a
  // statement row, already there, not a transaction) need no decision and go with any action.
  const msgOfKey = new Map(msgRows.filter((x) => x.row).map((x) => [x.row.key, x.m.id]));
  const newItems = (p?.create || []).map((c) => ({
    ...c, id: c.data.keys[0], msgIds: (c.data.keys || []).map((k) => msgOfKey.get(k)).filter(Boolean),
  }));
  const newMsgIds = new Set(newItems.flatMap((c) => c.msgIds));
  const otherIds = messages.map((m) => m.id).filter((id) => !newMsgIds.has(id));
  // Left out (they stay waiting for later), and what was picked here: { cat, other, always }. cat
  // 'own' is money between your accounts, `other` the account at its other end.
  const [left, setLeft] = useState(() => new Set());
  const [cats, setCats] = useState({});
  const picked = newItems.filter((c) => !left.has(c.id));
  const autoOf = (d) => (isOwn(d) ? 'own' : d.cat);
  // A pick that differs from what Finance chose (else nothing to do).
  const pick = (c) => {
    const o = cats[c.id];
    return o && (o.cat !== autoOf(c.data) || (o.cat === 'own' && (o.other || null) !== (c.data.other || null))) ? o : null;
  };
  /** The picks as planImport takes them; a category that becomes the place's rule is left to the rule. */
  const decide = (list, ruled) => new Map(list.map((c) => {
    const o = pick(c);
    // Said to be a category while another here is your own move: never taken for its other side.
    const apart = list.some((x) => cats[x.id]?.cat === 'own');
    if (!o) return apart && cats[c.id] && cats[c.id].cat !== 'own' ? [c.id, { own: false, other: null }] : null;
    if (o.cat === 'own') return [c.id, { own: true, other: o.other || null }];
    return [c.id, { ...(apart || autoOf(c.data) === 'own' ? { own: false, other: null } : {}), ...(ruled && o.always ? {} : { cat: o.cat, catSet: true }) }];
  }).filter(Boolean));
  // Worked out again with the picks: the other side of a move you point out is then a move as well.
  const decided = decide(picked);
  const planned = decided.size ? planFor(fin, rows, decided) : p;
  const after = new Map((planned?.create || []).map((c) => [c.data.keys[0], c.data]));
  const dataOf = (c) => after.get(c.id) || c.data;
  const catOf = (c) => cats[c.id]?.cat ?? autoOf(dataOf(c));
  const ctx = fin.settings.accounts;
  const moves = newItems.some((c) => catOf(c) === 'own')
    ? movesOf(ctx, [...fin.txns, ...[...after].map(([id, data]) => ({ id, data }))], fin.settings) : [];
  /** The account at the other end: yours, the message's, or the one its other side is on. */
  const otherOf = (c) => {
    const known = cats[c.id]?.other ?? dataOf(c).other;
    if (known != null) return known;
    const m = moves.find((x) => x.t.id === c.id || x.tin?.id === c.id);
    return (c.data.dir === 'out' ? m?.to : m?.from) || '';
  };

  const finish = async (add) => {
    setBusy(true); setError(null);
    try {
      const take = [...otherIds, ...picked.flatMap((c) => c.msgIds)];
      let result = { aside: take.length };
      if (add) {
        // "Always" makes the place's rule first, so these and every later one follow it.
        let rules = fin.rules;
        const ruled = new Set();
        picked.forEach((c) => {
          const o = pick(c);
          if (!o?.always || o.cat === 'own' || ruled.has(merchantKey(c.title))) return;
          ruled.add(merchantKey(c.title));
          rules = setRule({ ...fin, rules }, c.title, o.cat);
        });
        const leftKeys = new Set(newItems.filter((c) => left.has(c.id)).flatMap((c) => c.data.keys));
        const use = rows.filter((r) => !leftKeys.has(r.key));
        const p2 = planFor({ ...fin, rules }, use, decide(picked, true));
        const cash = p2.create.filter((c) => c.data.other === CASH).map((c) => c.data.date).sort()[0];
        if (cash) await ensureCash(fin, cash);
        if (p2.create.length || p2.update.length || (revive && p2.revive.length)) {
          await applyPlan(fin, p2, { files: [], sms: use.length, revive });
        }
        result = { added: p2.create.length, merged: p2.merged, dup: p2.dup, revived: revive ? p2.revive.length : 0 };
      }
      if (take.length) await markPhoneSmsTaken(take);
      setDone({ ...result, left: newItems.length - picked.length });
      reload();
    } catch (e) {
      setError(e.message || 'Could not save.');
    } finally {
      setBusy(false);
    }
  };

  const again = () => {
    setDone(null); setLeft(new Set()); setCats({}); setShown(null);
    reload().then((m) => setShown(m || []));
  };

  const nothingPicked = !picked.length && !otherIds.length;
  const footer = done ? (
    <>
      {done.left > 0 && <Button variant="outline" onClick={again}>Review the {done.left} left</Button>}
      {onCheck && done.added > 0 && <Button variant="outline" onClick={onCheck}>Check what was added</Button>}
      <Button variant="primary" onClick={onClose}>Close</Button>
    </>
  ) : !shown ? <Button disabled>Checking…</Button> : messages.length ? (
    <>
      <Button disabled={busy || !armed || nothingPicked} onClick={() => finish(false)}>
        {picked.length && picked.length < newItems.length ? `Set aside ${picked.length}` : 'Set aside'}
      </Button>
      <Button variant="primary" disabled={busy || !armed || nothingPicked} onClick={() => finish(true)}>
        {!picked.length ? 'Nothing to add — clear the rest'
          : picked.length < newItems.length ? `Add ${picked.length} to Finance` : 'Add to Finance'}
      </Button>
    </>
  ) : <Button variant="primary" onClick={onClose}>Close</Button>;

  if (showLog) {
    return (
      <Sheet open onClose={onClose} title="Messages from your phone"
        footer={<Button variant="primary" onClick={() => setShowLog(false)}><ArrowLeft size={15} /> Back to review</Button>}>
        <p className="fin-help">Everything your phone sent in the last 30 days, newest first.</p>
        <PhoneHistory />
      </Sheet>
    );
  }

  return (
    <Sheet open onClose={onClose} title="From your phone" footer={footer}
      headerActions={<Button size="sm" onClick={() => setShowLog(true)}><History size={14} /> History</Button>}>
      {done ? (
        <p className="fin-phone-done">
          <CheckCircle2 size={17} />
          {done.aside != null
            ? `Set aside ${done.aside} — nothing added.`
            : `Added ${done.added}${done.revived ? ` · brought back ${done.revived}` : ''} · joined ${done.merged} to statement rows · ${done.dup} already there.`}
          {done.left > 0 && ` ${done.left} left out — still waiting.`}
        </p>
      ) : !shown ? (
        <p className="fin-help is-faint">Checking for messages…</p>
      ) : !messages.length ? (
        <p className="fin-help">Nothing waiting. Bank messages and BML transfers your phone sends show here for review.</p>
      ) : (
        <div className="fin-phone-review">
          <p className="fin-help">
            {messages.length} {messages.length === 1 ? 'message' : 'messages'} since {dayLabel(messages[0].receivedAt.slice(0, 10))}.
            Anything already in Finance — from an earlier SMS or a statement — is skipped.
          </p>
          {p && (
            <div className="fin-review-counts">
              <span><strong>{p.create.length}</strong> new</span>
              <span><strong>{p.merged}</strong> joined to a statement row</span>
              <span><strong>{p.dup}</strong> already there</span>
              {p.revive.length > 0 && <span><strong>{p.revive.length}</strong> you deleted before</span>}
            </div>
          )}
          {p?.revive.length > 0 && (
            <label className="fin-half fin-revive">
              <input type="checkbox" checked={revive} onChange={(e) => setRevive(e.target.checked)} />
              <span className="fin-half-name">Bring back the {p.revive.length} you deleted<small>Leave unticked if you deleted them on purpose.</small></span>
            </label>
          )}
          {newItems.length > 0 && (
            <ul className="fin-phone-items">
              {newItems.map((c) => {
                const on = !left.has(c.id);
                const cat = catOf(c);
                const own = cat === 'own';
                // Paying a credit card is a move whose other end is one.
                const cards = c.data.dir === 'out' ? ctx.list.filter((a) => a.kind === 'card' && !a.closed && a.key !== keyOf(c.data, ctx)) : [];
                const pays = own && (cats[c.id]?.card || isCardKey(ctx, c.data.dir === 'out' ? otherOf(c) : keyOf(c.data, ctx)));
                const shownCat = pays ? CARD_PAY : cat;
                const setCat = (v) => choose(v === CARD_PAY ? { cat: 'own', card: true, other: cards.length === 1 ? cards[0].key : '' }
                  : v === 'own' ? { cat: 'own', card: false, ...(pays ? { other: '' } : {}) } : { cat: v, card: false });
                const changed = !own && !!pick(c);
                const choose = (patch) => setCats((x) => ({ ...x, [c.id]: { cat, always: !c.data.unknown, ...x[c.id], ...patch } }));
                return (
                  <li key={c.id} className={on ? '' : 'is-left'}>
                    <label className="fin-phone-item-main">
                      <input type="checkbox" checked={on} aria-label={`Add ${c.title}`}
                        onChange={() => setLeft((x) => { const n = new Set(x); if (on) n.add(c.id); else n.delete(c.id); return n; })} />
                      <CatBadge id={shownCat} size="sm" />
                      <span className="fin-review-name">{c.title}<small>{shortDay(c.data.date)}{c.data.time ? ` ${c.data.time}` : ''} · {c.data.account}</small></span>
                      <span className={`fin-amt ${c.data.dir === 'in' ? 'is-in' : 'is-out'}`}>
                        {c.data.dir === 'in' ? '+' : '−'}{c.data.mvr != null ? fmt(c.data.mvr) : `${c.data.cur} ${fmt(c.data.fx)}`}
                      </span>
                    </label>
                    {on && (
                      <div className="fin-phone-item-cat">
                        <Select value={shownCat} aria-label={`Category for ${c.title}`}
                          onChange={(e) => setCat(e.target.value)}>
                          <option value="own">{CAT.own.label}</option>
                          {(cards.length > 0 || pays) && <option value={CARD_PAY}>{CAT[CARD_PAY].label}</option>}
                          {pickableFor(c.data.dir).map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
                        </Select>
                        {own && (
                          <Select value={otherOf(c)} placeholder={c.data.dir === 'out' ? 'To which account?' : 'From which account?'}
                            aria-label={`${c.data.dir === 'out' ? 'To' : 'From'} which account: ${c.title}`}
                            onChange={(e) => choose({ cat: 'own', card: false, other: e.target.value })}>
                            {ctx.list.filter((a) => !a.closed && a.key !== keyOf(c.data, ctx)).map((a) => <option key={a.key} value={a.key}>{a.name}</option>)}
                            {!ctx.byKey.has(CASH) && c.data.dir === 'out' && <option value={CASH}>{CASH}</option>}
                            <option value={OUTSIDE}>My account that isn’t here</option>
                          </Select>
                        )}
                        {own && !otherOf(c) && <p className="fin-help">Pick the account, or it stays pinned on Finance until you do.</p>}
                        {changed && !c.data.unknown && (
                          <label className="fin-phone-always">
                            <input type="checkbox" checked={cats[c.id].always}
                              onChange={(e) => choose({ always: e.target.checked })} />
                            Always for {c.title}
                          </label>
                        )}
                      </div>
                    )}
                    {!on && <p className="fin-help is-faint">Left out — stays waiting under From phone.</p>}
                  </li>
                );
              })}
            </ul>
          )}
          {p?.notes.length > 0 && (
            <ul className="fin-review-list">
              {p.notes.map((n, i) => (
                <li key={i}>
                  <Link2 size={14} />
                  <span className="fin-review-name">{n.into.title}<small>SMS {n.row.cur} {fmt(n.row.fx ?? n.row.mvr)} {shortDay(n.row.date)} → joins the statement row</small></span>
                </li>
              ))}
            </ul>
          )}
          {rows.length < messages.length && (
            <p className="fin-help is-faint">{messages.length - rows.length} could not be read as a transaction and will just be cleared.</p>
          )}
        </div>
      )}
      {!done && arrived.length > 0 && (
        <div className="fin-phone-arrived">
          <span>{arrived.length} more {arrived.length === 1 ? 'message' : 'messages'} arrived while this was open.</span>
          <Button size="sm" variant="outline" onClick={() => setShown(live)}>Show</Button>
        </div>
      )}
      {error && <p className="fin-help fin-phone-error">{error}</p>}
    </Sheet>
  );
}

const RESULT = {
  kept: { label: 'Kept', tone: 'is-in' },
  repeat: { label: 'Repeat', tone: 'is-muted' },
  empty: { label: 'Empty', tone: 'is-out' },
  not_transaction: { label: 'Dropped', tone: 'is-out' },
  too_long: { label: 'Too long', tone: 'is-out' },
  limited: { label: 'Refused', tone: 'is-out' },
};

const when = (iso) => new Date(iso).toLocaleString('en-GB', {
  weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false,
});

function why(e) {
  switch (e.result) {
    case 'kept': return e.reviewedAt ? `Reviewed ${when(e.reviewedAt)}` : 'Waiting for review under From phone';
    case 'repeat': return e.firstAt ? `Same text as one received ${when(e.firstAt)} — not added again` : 'Same text as an earlier one — not added again';
    case 'empty': return `No message text arrived (content type ${e.contentType || 'none'}). In the automation, the body should be the SMS / notification text from the magic text list.`;
    case 'not_transaction': return `Not read as a transaction (${e.length} characters), so not kept. If this is a payment, send the wording to have Finance learn it.`;
    case 'too_long': return `Too long for a transaction SMS (${e.length} characters).`;
    case 'limited': return 'Refused: more than 120 in an hour.';
    default: return e.result;
  }
}

/** Every message the phone sent in the last 30 days and what happened to it. */
export function PhoneHistory() {
  const [log, setLog] = useState(undefined);
  const [error, setError] = useState(null);
  const [confirm, setConfirm] = useState(false);
  useEffect(() => { phoneSmsLog().then(setLog, (e) => setError(e.message)); }, []);
  const clear = async () => {
    try { await clearPhoneSmsLog(); setLog([]); setConfirm(false); } catch (e) { setError(e.message); }
  };
  if (error) return <p className="fin-help fin-phone-error">{error}</p>;
  if (log === undefined) return <p className="fin-help is-faint">Loading…</p>;
  if (!log.length) return <p className="fin-help">Nothing here. When the phone sends a message it shows here, with what happened to it.</p>;
  return (
    <>
    <div className="fin-phone-log-tools">
      {confirm ? (
        <>
          <span className="fin-help">Clear all {log.length}? Messages waiting for review stay.</span>
          <Button size="sm" onClick={() => setConfirm(false)}>Keep</Button>
          <Button size="sm" variant="danger" onClick={clear}>Clear</Button>
        </>
      ) : (
        <Button size="sm" variant="outline" onClick={() => setConfirm(true)}>Clear history</Button>
      )}
    </div>
    <ul className="fin-phone-log">
      {log.map((e, i) => {
        const r = RESULT[e.result] || { label: e.result, tone: 'is-muted' };
        return (
          <li key={i}>
            <div className="fin-phone-log-head">
              <span className={`fin-phone-chip ${r.tone}`}>{r.label}</span>
              <span className="fin-phone-log-at">{when(e.at)}</span>
            </div>
            {e.text && <p className="fin-phone-log-text">{e.text}</p>}
            {e.masked && e.text?.includes('•') && <p className="fin-help is-faint">Digits hidden — dropped messages are never kept in full.</p>}
            <p className="fin-help">{why(e)}</p>
          </li>
        );
      })}
    </ul>
    </>
  );
}

export function PhoneHistorySheet({ onClose }) {
  return (
    <Sheet open onClose={onClose} title="Messages from your phone" footer={<Button variant="primary" onClick={onClose}>Close</Button>}>
      <p className="fin-help">The last 30 days, newest first.</p>
      <PhoneHistory />
    </Sheet>
  );
}
