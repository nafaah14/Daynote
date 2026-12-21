import { useMemo, useState } from 'react';
import { X, Plus } from 'lucide-react';
import { Sheet, Button, Field, Input, Select, Textarea } from '../../core/ui/components';
import { CAT, PICKABLE, merchantKey } from './categories';
import { ruleKeyOf } from './match';
import { DEFAULT_RATES, scopeOf, cardName } from './money';
import { saveSettings, refresh, setRule } from './store';

const RATE_CURRENCIES = ['USD', 'GBP', 'EUR', 'INR'];

/**
 * Rates (general, and per card / bank — each converts differently), the names on your own
 * accounts (transfers to and from them aren't spending), which bank each card in your SMS
 * belongs to, and the merchant rules you've made.
 */
export default function FinanceSettings({ fin, onClose }) {
  const s = fin.settings;
  const seen = useMemo(() => [...new Set(fin.txns.map((t) => t.data.cur).filter((c) => c && c !== 'MVR'))], [fin]);
  const currencies = [...new Set([...RATE_CURRENCIES, ...seen])];
  const [rates, setRates] = useState(() => Object.fromEntries(currencies.map((c) => [c, String(s.userRates[c] ?? '')])));
  const [names, setNames] = useState(s.ownNames.join('\n'));
  const [notOwn, setNotOwn] = useState(s.notOwn);
  const [cards, setCards] = useState(s.cards);
  const [over, setOver] = useState(String(s.reviewOver));
  const [aliases, setAliases] = useState(s.placeAlias);
  // Per card / bank: the currencies charged on it (USD always), and your rate for each.
  const scoped = useMemo(() => {
    const by = new Map();
    fin.txns.forEach((t) => {
      const sc = scopeOf(t.data);
      if (!sc || !t.data.fx) return;
      by.set(sc, new Set([...(by.get(sc) || ['USD']), t.data.cur]));
    });
    Object.keys(s.rateBy).forEach((sc) => by.set(sc, new Set([...(by.get(sc) || ['USD']), ...Object.keys(s.rateBy[sc])])));
    return [...by.entries()].map(([sc, curs]) => [sc, [...curs]]).sort(([a], [b]) => a.localeCompare(b));
  }, [fin, s.rateBy]);
  const [rateBy, setRateBy] = useState(() => Object.fromEntries(Object.entries(s.rateBy).map(([sc, r]) => [sc, Object.fromEntries(Object.entries(r).map(([c, v]) => [c, String(v)]))])));
  const [dropRules, setDropRules] = useState([]);
  // Merchant rules: a new category for one (by rule id), and new ones (place + category).
  const [ruleCats, setRuleCats] = useState({});
  const [newRule, setNewRule] = useState({ place: '', cat: '' });
  const [addRules, setAddRules] = useState([]);
  // Every place you've paid, by its current name, for a new rule (ones with a rule left out).
  const places = useMemo(() => {
    const ruled = new Set(fin.ruleRecs.filter((r) => r.data.amount == null).map((r) => merchantKey(r.title)));
    const by = new Map();
    fin.txns.forEach((t) => { const k = merchantKey(t.title); if (k && !ruled.has(k) && !by.has(k)) by.set(k, t.title); });
    return [...by.values()].sort((a, b) => a.localeCompare(b));
  }, [fin]);
  const [busy, setBusy] = useState(false);

  const cardNos = useMemo(() => [...new Set(fin.txns.map((t) => t.data.card).filter(Boolean))].sort(), [fin]);
  const banks = useMemo(() => [...new Set(fin.txns.map((t) => t.data.bank).filter(Boolean))].sort(), [fin]);
  const learnedNames = fin.learnedNames.filter((n) => !notOwn.includes(n));

  const save = async () => {
    setBusy(true);
    try {
      const patch = {
        rates: Object.fromEntries(Object.entries(rates).map(([k, v]) => [k, Number(v)]).filter(([, v]) => v > 0)),
        ownNames: names.split('\n').map((n) => n.trim()).filter(Boolean),
        notOwn,
        reviewOver: Math.max(0, Number(String(over).replace(/,/g, '')) || 0),
        placeAlias: aliases,
        cards: Object.fromEntries(Object.entries(cards).filter(([, b]) => b)),
        rateBy: Object.fromEntries(Object.entries(rateBy)
          .map(([sc, r]) => [sc, Object.fromEntries(Object.entries(r).map(([c, v]) => [c, Number(v)]).filter(([, v]) => v > 0))])
          .filter(([, r]) => Object.keys(r).length)),
      };
      saveSettings(fin, patch);
      let rules = { ...fin.rules };
      fin.ruleRecs.filter((r) => dropRules.includes(r.id)).forEach((r) => {
        fin.repo.softDelete(r.id);
        delete rules[ruleKeyOf(r)];
      });
      // Changed categories, then new rules — each is the place's rule for past and future ones.
      fin.ruleRecs.filter((r) => !dropRules.includes(r.id) && ruleCats[r.id] && ruleCats[r.id] !== r.data.cat)
        .forEach((r) => { rules = setRule({ ...fin, rules }, r.title, ruleCats[r.id], r.data.amount ?? null); });
      addRules.forEach((r) => { rules = setRule({ ...fin, rules }, r.place, r.cat); });
      const settings = { ...s, ...patch, rates: { ...DEFAULT_RATES, ...patch.rates } };
      await refresh(fin, { settings, rules });
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open onClose={onClose} title="Finance settings"
      footer={(
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save} disabled={busy}>Save</Button>
        </>
      )}>
      <h3 className="fin-set-h">Exchange rates</h3>
      <p className="fin-help">MVR for 1 unit, for a charge in another currency until the statement shows what the bank took, and for subscriptions. Used when a card or bank below has no rate of its own. Empty = the usual rate (USD 15.42).</p>
      <div className="fin-rates">
        {currencies.map((c) => (
          <Field key={c} label={c}>
            <Input inputMode="decimal" value={rates[c] ?? ''} placeholder={String(DEFAULT_RATES[c] ?? '')}
              onChange={(e) => setRates((r) => ({ ...r, [c]: e.target.value }))} />
          </Field>
        ))}
      </div>

      {scoped.length > 0 && (
        <>
          <h3 className="fin-set-h">Rates by card or bank</h3>
          <p className="fin-help">Banks, debit and credit cards each convert differently. Empty = what it was charged last time (shown), else the rate above. Typing the MVR a bank took on a transaction sets these too.</p>
          {scoped.map(([sc, curs]) => (
            <div key={sc} className="fin-scope">
              <span className="fin-scope-name">{cardName(sc, { cards })}</span>
              <div className="fin-rates">
                {curs.map((c) => (
                  <Field key={c} label={c} hint={s.learned[sc]?.[c] ? `Charged last: ${s.learned[sc][c]}` : undefined}>
                    <Input inputMode="decimal" value={rateBy[sc]?.[c] ?? ''}
                      placeholder={String(s.learned[sc]?.[c] || rates[c] || DEFAULT_RATES[c] || '')}
                      onChange={(e) => setRateBy((r) => ({ ...r, [sc]: { ...(r[sc] || {}), [c]: e.target.value } }))} />
                  </Field>
                ))}
              </div>
            </div>
          ))}
        </>
      )}

      <h3 className="fin-set-h">Your own accounts</h3>
      <p className="fin-help">Transfers to or from these names are money moved between your accounts — not spending, not money in. Found on their own too: the same amount leaving one of your accounts and reaching another, with your name on both. Any amount that came in and went straight out (or the other way) is left out as well.</p>
      {learnedNames.length > 0 && (
        <div className="fin-learned">
          <span className="fin-help">Seen on transfers between your accounts, so transfers with them are left out (× if one isn't you):</span>
          <span className="fin-chips">
            {learnedNames.map((n) => (
              <span key={n} className="fin-chip">
                {n}
                <button type="button" aria-label={`${n} isn't me`} title="Not me" onClick={() => setNotOwn((x) => [...x, n])}><X size={12} /></button>
              </span>
            ))}
          </span>
        </div>
      )}
      <Field label="Also these names" hint="One per line, as banks write them (e.g. with initials).">
        <Textarea rows={3} value={names} onChange={(e) => setNames(e.target.value)} />
      </Field>
      {notOwn.length > 0 && (
        <div className="fin-learned">
          <span className="fin-help">Not yours:</span>
          <span className="fin-chips">
            {notOwn.map((n) => (
              <span key={n} className="fin-chip is-off">
                {n}
                <button type="button" aria-label={`${n} is me`} title="It's me" onClick={() => setNotOwn((x) => x.filter((y) => y !== n))}><Plus size={12} /></button>
              </span>
            ))}
          </span>
        </div>
      )}

      <h3 className="fin-set-h">To check</h3>
      <Field label="Ask me to check amounts over (MVR)" hint="Money in or out this big is listed under To check after an import. 0 = never.">
        <Input inputMode="decimal" value={over} onChange={(e) => setOver(e.target.value)} placeholder="5000" />
      </Field>
      {Object.keys(aliases).length > 0 && (
        <div className="fin-learned">
          <span className="fin-help">Joined places (new transactions go under the second name; × stops that, already joined ones stay):</span>
          <ul className="fin-rules">
            {Object.entries(aliases).map(([k, name]) => (
              <li key={k}>
                <span>{k}</span>
                <span className="fin-help">→ {name}</span>
                <button type="button" aria-label={`Stop joining ${k}`} onClick={() => setAliases((a) => Object.fromEntries(Object.entries(a).filter(([x]) => x !== k)))}><X size={14} /></button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {cardNos.length > 0 && (
        <>
          <h3 className="fin-set-h">Cards in your SMS</h3>
          <p className="fin-help">Which bank each card is from, so an SMS only joins that bank's statement.</p>
          {cardNos.map((c) => (
            <Field key={c} label={`Card ··${c}`}>
              <Select value={cards[c] || ''} onChange={(e) => setCards((x) => ({ ...x, [c]: e.target.value }))}>
                <option value="">Don't know</option>
                {[...new Set([...banks, 'MIB', 'BML'])].map((b) => <option key={b} value={b}>{b}</option>)}
              </Select>
            </Field>
          ))}
        </>
      )}

      <h3 className="fin-set-h">Your merchant rules</h3>
      <p className="fin-help">
        A place that always goes in one category: its past transactions (except ones you set one by one) and every later
        one. Made here, or when you change a transaction&apos;s category for every one from that place. Changes apply on Save.
      </p>
      <ul className="fin-rules">
        {fin.ruleRecs.filter((r) => !dropRules.includes(r.id)).map((r) => (
          <li key={r.id}>
            <span>{r.title}{r.data.amount != null && <span className="fin-help"> · MVR {r.data.amount.toLocaleString('en-US')} only</span>}</span>
            <span className="fin-rule-cat">
              <Select value={ruleCats[r.id] ?? r.data.cat} aria-label={`Category for ${r.title}`}
                onChange={(e) => setRuleCats((x) => ({ ...x, [r.id]: e.target.value }))}>
                {PICKABLE.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
              </Select>
            </span>
            <button type="button" aria-label={`Remove rule for ${r.title}`} onClick={() => setDropRules((x) => [...x, r.id])}><X size={14} /></button>
          </li>
        ))}
        {addRules.map((r, i) => (
          <li key={`new${i}`}>
            <span>{r.place} <span className="fin-help">· new</span></span>
            <span className="fin-help">{CAT[r.cat]?.label}</span>
            <button type="button" aria-label={`Remove new rule for ${r.place}`} onClick={() => setAddRules((x) => x.filter((_, j) => j !== i))}><X size={14} /></button>
          </li>
        ))}
      </ul>
      <div className="fin-rule-add">
        <Select value={newRule.place} aria-label="Place for a new rule" onChange={(e) => setNewRule((x) => ({ ...x, place: e.target.value }))}>
          <option value="">Pick a place…</option>
          {places.filter((pl) => !addRules.some((r) => merchantKey(r.place) === merchantKey(pl))).map((pl) => <option key={pl} value={pl}>{pl}</option>)}
        </Select>
        <Select value={newRule.cat} aria-label="Category for the new rule" onChange={(e) => setNewRule((x) => ({ ...x, cat: e.target.value }))}>
          <option value="">Category…</option>
          {PICKABLE.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
        </Select>
        <Button variant="outline" disabled={!newRule.place || !newRule.cat}
          onClick={() => { setAddRules((x) => [...x, newRule]); setNewRule({ place: '', cat: '' }); }}>
          <Plus size={15} /> Add rule
        </Button>
      </div>
    </Sheet>
  );
}
