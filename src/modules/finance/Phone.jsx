import { useEffect, useState } from 'react';
import { Smartphone, Copy, Check, KeyRound } from 'lucide-react';
import { Card, Button } from '../../core/ui/components';
import { PHONE_SMS_URL, phoneKeyInfo, makePhoneKey, removePhoneKey } from '../../core/phoneSms';
import { dayLabel } from './money';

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
  const url = `${window.location.origin}${PHONE_SMS_URL}`;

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
              <Button size="sm" variant="outline" onClick={() => setConfirm('new')}>New key</Button>
              <Button size="sm" onClick={() => setConfirm('off')}>Turn off</Button>
            </div>
          )}
        </>
      )}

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
