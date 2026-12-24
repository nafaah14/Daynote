/**
 * "Ask Claude": when something doesn't add up, Claude looks at the accounts and proposes fixes.
 * Nothing is changed here — the app shows each fix and applies the ones you accept.
 *
 *   POST /api/finance/check  { account?, shows?, note? } → { summary, fixes: [{ action, id, account, amount, dir, date, name, why }] }
 *
 * Only what's needed goes to Claude: the balances, the transactions since a little before each
 * account's last statement, and whatever the free check (settle.js) couldn't settle — not the
 * whole history, which the statements already prove.
 */
import Anthropic from '@anthropic-ai/sdk';
import { financeFrom } from '../../src/modules/finance/load.js';
import { positions, keyOf, addDays, daysBetween, CASH, OUTSIDE } from '../../src/modules/finance/balance.js';
import { checkBooks, moveText, isTransferWhy } from '../../src/modules/finance/settle.js';
import { mvrOf, leftOutWhy, isOwn } from '../../src/modules/finance/money.js';

const MODEL = 'claude-opus-5-5';
const BEFORE = 10;   // days of rows shown before each account's last statement day
const MAX_ROWS = 400;

export const ACTIONS = ['link', 'not_mine', 'settled', 'remove', 'add', 'set_balance'];

const SYSTEM = `You check one person's money records in their finance app (Maldives; MVR unless said).

The one rule, always: money moved between their own accounts shows on both accounts. It leaves one and arrives at the other, and is never spending or income. The same for paying a credit card: the bank account goes down and what the card owes goes down.

How balances are worked out: a bank statement's last running balance, plus what happened after it; or a balance the person typed, plus everything after it. Rows from a statement are the bank's own record and are true: never propose removing one.

You propose fixes; the person accepts or refuses each one. Only propose what the rows support. When you can't tell, say so in the summary and ask for what would settle it (usually a newer statement of one account, or the balance their bank shows). Never invent a transaction to force a balance to match.

Fixes (action):
- link: the transfer or card payment "id" goes to / came from "account" (an account key, or "outside" for an account of theirs that isn't in the app).
- not_mine: "id" was marked as a move between their accounts but is a payment to or from someone else.
- settled: "id" is right as it is although the other statement doesn't show it.
- remove: "id" is a duplicate of another row, or never happened. Only for rows that aren't from a statement.
- add: a transaction of "amount", "dir" (out / in), "date" (YYYY-MM-DD) on "account", with "name" — only when the rows prove it happened.
- set_balance: "account" holds "amount" now — only the figure the person told you their bank shows, never one you worked out.
Fill the fields an action doesn't use with "" or 0.

Write the summary and each "why" in short plain English: what is off, by how much, and what to do. Start the summary with whether the balances can be trusted.`;

const FIX = {
  type: 'object',
  additionalProperties: false,
  required: ['action', 'id', 'account', 'amount', 'dir', 'date', 'name', 'why'],
  properties: {
    action: { type: 'string', enum: ACTIONS },
    id: { type: 'string' }, account: { type: 'string' }, amount: { type: 'number' },
    dir: { type: 'string', enum: ['out', 'in', ''] }, date: { type: 'string' }, name: { type: 'string' }, why: { type: 'string' },
  },
};
const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['summary', 'fixes'],
  properties: { summary: { type: 'string' }, fixes: { type: 'array', items: FIX } },
};

/** What Claude is given. */
export function digest(fin, { account, shows, note } = {}, today) {
  const ctx = fin.settings.accounts;
  const books = checkBooks(fin, today);
  books.moves = books.moves.filter((m) => isTransferWhy(m.why));
  const pos = positions(ctx, fin.txns, fin.settings, null, today);
  const name = (k) => ctx.byKey.get(k)?.name || k || 'unknown';
  const row = (t) => {
    const d = t.data;
    return [t.id, d.date, d.time || '', keyOf(d, ctx) || '', d.dir, mvrOf(d, fin.settings).value, t.title, (d.sources || []).join('+'), d.type || '', d.balance ?? '',
      isOwn(d) ? `move${d.other ? ` to/from ${d.other}` : ''}` : leftOutWhy(d) || ''].join(' | ');
  };
  const from = new Map(pos.accounts.map((a) => [a.key, addDays(a.statementTo || a.anchor?.date || addDays(today, -45), -BEFORE)]));
  const want = new Map();
  const add = (t) => want.set(t.id, t);
  // What the check flagged, and what could be its other side.
  [...books.moves.map((m) => m.t), ...books.strays].forEach((t) => {
    add(t);
    const d = t.data;
    fin.txns.filter((x) => Math.abs(daysBetween(x.data.date, d.date)) <= BEFORE && Math.abs((x.data.mvr ?? 0) - (d.mvr ?? 0)) <= 0.1).forEach(add);
  });
  books.gaps.forEach((g) => fin.txns.filter((x) => keyOf(x.data, ctx) === g.account && x.data.date >= addDays(g.after, -3) && x.data.date <= addDays(g.before, 3)).forEach(add));
  fin.txns.filter((t) => {
    const k = keyOf(t.data, ctx);
    return k && (!account || k === account) && t.data.date >= (from.get(k) || today);
  }).forEach(add);
  const rows = [...want.values()].sort((a, b) => b.data.date.localeCompare(a.data.date)).slice(0, MAX_ROWS);
  return [
    `Today: ${today}.`,
    account ? `The person is asking about the account "${account}" (${name(account)}).` : 'Check all accounts.',
    Number.isFinite(shows) ? `Their bank shows ${shows} on it now (for a card, minus is what is owed).` : '',
    note ? `They say: ${note}` : '',
    '',
    'Accounts (key | name | kind | currency | balance the app shows | statement covers to | typed balance):',
    ...pos.accounts.map((a) => `${a.key} | ${a.name} | ${a.kind} | ${a.currency} | ${a.balance ?? 'not known'} | ${a.statementTo || 'none'} | ${a.anchor ? `${a.anchor.balance} on ${a.anchor.date}` : 'none'}`),
    '',
    'Not settled:',
    ...(books.moves.length ? books.moves.map((m) => `${m.id}: ${m.date} ${moveText(m, name)}`) : ['nothing']),
    '',
    'Statement balances that do not follow (rows missing):',
    ...(books.gaps.length ? books.gaps.map((g) => `${g.account}: ${g.amount} unaccounted between ${g.after} and ${g.before}`) : ['none']),
    '',
    'Counted but not on the statement that covers their day:',
    ...(books.strays.length ? books.strays.map((t) => t.id) : ['none']),
    '',
    'Transactions (id | date | time | account | direction | MVR | name | from | bank type | balance after | how counted):',
    ...rows.map(row),
  ].filter((x, i, l) => x !== '' || l[i - 1] !== '').join('\n');
}

/** Only fixes that can be carried out: known rows and accounts, statement rows never removed. */
export function usable(fin, fixes, asked = {}) {
  const ctx = fin.settings.accounts;
  const byId = new Map(fin.txns.map((t) => [t.id, t]));
  const acct = (k) => ctx.byKey.has(k);
  return (fixes || []).filter((f) => {
    const t = byId.get(f.id);
    if (f.action === 'link') return !!t && (acct(f.account) || f.account === OUTSIDE || f.account === CASH) && f.account !== keyOf(t.data, ctx);
    if (f.action === 'not_mine' || f.action === 'settled') return !!t;
    if (f.action === 'remove') return !!t && !(t.data.sources || []).includes('statement');
    if (f.action === 'add') return acct(f.account) && f.amount > 0 && (f.dir === 'in' || f.dir === 'out') && /^\d{4}-\d{2}-\d{2}$/.test(f.date);
    if (f.action === 'set_balance') return acct(f.account) && f.account === asked.account && Number.isFinite(asked.shows) && Math.abs(f.amount - asked.shows) < 0.005;
    return false;
  });
}

export function registerFinanceCheck(app, needUser) {
  app.post('/finance/check', needUser, async (c) => {
    if (!c.env.ANTHROPIC_API_KEY) return c.json({ error: 'The Claude key isn’t set up (ANTHROPIC_API_KEY).' }, 500);
    const body = await c.req.json().catch(() => ({}));
    const asked = {
      account: typeof body.account === 'string' && body.account.length < 60 ? body.account : '',
      shows: Number.isFinite(body.shows) ? body.shows : undefined,
      note: typeof body.note === 'string' ? body.note.slice(0, 500) : '',
    };
    const { results } = await c.env.DB.prepare("SELECT body FROM records WHERE user_id = ? AND type >= 'finance.' AND type < 'finance/'").bind(c.get('user').uid).all();
    const fin = financeFrom(results.map((r) => JSON.parse(r.body)));
    const today = new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10);

    const client = new Anthropic({ apiKey: c.env.ANTHROPIC_API_KEY });
    let res;
    try {
      res = await client.beta.messages.create({
        model: MODEL,
        max_tokens: 16000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        thinking: { type: 'adaptive' },
        output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } },
        system: SYSTEM,
        messages: [{ role: 'user', content: digest(fin, asked, today) }],
      });
    } catch (e) {
      console.log(`finance check: ${e.status || ''} ${e.message}`);
      return c.json({ error: e instanceof Anthropic.RateLimitError ? 'Claude is busy. Try again in a minute.' : 'Claude couldn’t be reached. Try again.' }, 502);
    }
    const text = res.content.find((b) => b.type === 'text')?.text;
    let out = null;
    try { out = JSON.parse(text); } catch { /* cut off or refused */ }
    if (res.stop_reason !== 'end_turn' || !out) return c.json({ error: 'Claude didn’t finish. Try again, or ask about one account.' }, 502);
    return c.json({ summary: out.summary, fixes: usable(fin, out.fixes, asked) });
  });
}
