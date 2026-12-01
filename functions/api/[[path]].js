/**
 * Daybook's API on Cloudflare Pages Functions + D1 (replaces Firestore and Firebase Auth).
 *
 *   /api/auth/*     sign in / out, who am I, change password, signed-in devices
 *   /api/records    the records collection: delta pull (updatedAt, id) and whole-record writes
 *   /api/docs/*     small per-user documents (PIN check, MV Network backup, File Organizer)
 *
 * Every route but sign-in needs the session cookie, and every query is scoped to that
 * account's id — the server decides, never the browser.
 */
import { Hono } from 'hono';
import { handle } from 'hono/cloudflare-pages';
import {
  COOKIE, clearCookie, currentUser, hashPassword, nowIso, readCookie, sessionCookie, sha256,
  startSession, verifyPassword,
} from '../_lib/session.js';

const app = new Hono().basePath('/api');

const PAGE = 1000;               // records per pull page
const MAX_WRITE = 500;           // records per write call
const MAX_BODY = 900_000;        // bytes per record / document (D1 rows max out at 2 MB)
const FAIL_WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILS_EMAIL = 10;
const MAX_FAILS_IP = 30;

/** Collections a browser may use under /api/docs, and the fields security/main may hold. */
const DOC_COLS = new Set(['security', 'mvNetwork', 'fileOrganizerFolders', 'fileOrganizerFiles', 'fileOrganizerMeta']);
const SECURITY_KEYS = new Set(['pinSalt', 'pinVerifier', 'kdfIterations', 'biometricEnabled']);

/* ------------------------------ guards --------------------------------- */

// No other site may make the browser send a write here with the cookie attached.
app.use('*', async (c, next) => {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(c.req.method)) {
    const origin = c.req.header('origin');
    if (origin) {
      let ok = false;
      try { ok = new URL(origin).host === new URL(c.req.url).host || ['localhost', '127.0.0.1'].includes(new URL(origin).hostname); } catch { /* opaque */ }
      if (!ok) return c.json({ error: 'Cross-site request refused.' }, 403);
    }
  }
  c.header('cache-control', 'no-store');
  await next();
});

const needUser = async (c, next) => {
  const user = await currentUser(c.req.raw, c.env);
  if (!user) return c.json({ error: 'Signed out.' }, 401);
  c.set('user', user);
  await next();
};

/* ------------------------------ auth ----------------------------------- */

/**
 * The first sign-in after the move: the account came over from Firebase without a password
 * (Firebase never hands those out), so ask the old project once whether this one is right,
 * then keep our own hash. After that Firebase is never asked again.
 */
async function checkWithFirebase(env, email, password, uid) {
  if (!env.FIREBASE_API_KEY) return false;
  const res = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${env.FIREBASE_API_KEY}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: false }),
  }).catch(() => null);
  if (!res?.ok) return false;
  const data = await res.json().catch(() => null);
  return data?.localId === uid;
}

app.post('/auth/login', async (c) => {
  const db = c.env.DB;
  const body = await c.req.json().catch(() => ({}));
  const email = String(body.email || '').trim().toLowerCase();
  const password = String(body.password || '');
  const ip = c.req.header('cf-connecting-ip') || null;
  if (!email || !password) return c.json({ error: 'Enter your email and password.' }, 400);

  const since = new Date(Date.now() - FAIL_WINDOW_MS).toISOString();
  const [byEmail, byIp] = await db.batch([
    db.prepare('SELECT COUNT(*) AS n FROM sign_in_log WHERE email = ? AND ok = 0 AND at > ?').bind(email, since),
    db.prepare('SELECT COUNT(*) AS n FROM sign_in_log WHERE ip = ? AND ok = 0 AND at > ?').bind(ip, since),
  ]);
  if ((byEmail.results[0]?.n ?? 0) >= MAX_FAILS_EMAIL || (ip && (byIp.results[0]?.n ?? 0) >= MAX_FAILS_IP)) {
    return c.json({ error: 'Too many tries. Wait 15 minutes and try again.' }, 429);
  }

  const user = await db.prepare('SELECT id, email, password_hash FROM users WHERE email = ?').bind(email).first();
  let ok = false;
  if (user?.password_hash) ok = await verifyPassword(password, user.password_hash);
  else if (user) {
    ok = await checkWithFirebase(c.env, email, password, user.id);
    if (ok) {
      await db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?')
        .bind(await hashPassword(password), nowIso(), user.id).run();
    }
  }

  await db.batch([
    db.prepare('INSERT INTO sign_in_log (email, ip, ok, at) VALUES (?, ?, ?, ?)').bind(email, ip, ok ? 1 : 0, nowIso()),
    db.prepare('DELETE FROM sign_in_log WHERE at < ?').bind(new Date(Date.now() - 30 * 864e5).toISOString()),
  ]);
  if (!ok) return c.json({ error: 'Wrong email or password.' }, 401);

  const token = await startSession(db, user.id, { deviceId: body.deviceId, label: body.label });
  c.header('set-cookie', sessionCookie(c.req.raw, token));
  return c.json({ uid: user.id, email: user.email });
});

app.get('/auth/me', needUser, (c) => {
  const u = c.get('user');
  return c.json({ uid: u.uid, email: u.email, sessionId: u.sessionId });
});

app.post('/auth/logout', async (c) => {
  const token = readCookie(c.req.raw, COOKIE);
  if (token) await c.env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(token)).run();
  c.header('set-cookie', clearCookie(c.req.raw));
  return c.json({ ok: true });
});

app.post('/auth/password', needUser, async (c) => {
  const u = c.get('user');
  const { current, next } = await c.req.json().catch(() => ({}));
  if (typeof next !== 'string' || next.length < 8) return c.json({ error: 'New password must be at least 8 characters.' }, 400);
  const row = await c.env.DB.prepare('SELECT password_hash FROM users WHERE id = ?').bind(u.uid).first();
  const ok = row?.password_hash
    ? await verifyPassword(String(current || ''), row.password_hash)
    : await checkWithFirebase(c.env, u.email, String(current || ''), u.uid);
  if (!ok) return c.json({ error: 'Current password is wrong.' }, 400);
  await c.env.DB.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?')
    .bind(await hashPassword(next), nowIso(), u.uid).run();
  return c.json({ ok: true });
});

app.get('/auth/sessions', needUser, async (c) => {
  const u = c.get('user');
  const { results } = await c.env.DB.prepare(
    'SELECT id, device_id, label, created_at, last_seen_at FROM sessions WHERE user_id = ? ORDER BY last_seen_at DESC',
  ).bind(u.uid).all();
  return c.json({
    sessions: results.map((s) => ({
      id: s.id, deviceId: s.device_id, label: s.label || 'Unknown device',
      createdAt: s.created_at, lastUsedAt: s.last_seen_at, current: s.id === u.sessionId,
    })),
  });
});

app.delete('/auth/sessions/:id', needUser, async (c) => {
  const u = c.get('user');
  await c.env.DB.prepare('DELETE FROM sessions WHERE id = ? AND user_id = ?').bind(c.req.param('id'), u.uid).run();
  if (c.req.param('id') === u.sessionId) c.header('set-cookie', clearCookie(c.req.raw));
  return c.json({ ok: true });
});

/* ----------------------------- records --------------------------------- */

/** Copies of the fields the server searches by, taken from the record itself. */
function columnsOf(rec) {
  const snooze = rec.data && typeof rec.data.alarmSnoozeUntil === 'string' ? rec.data.alarmSnoozeUntil : null;
  return {
    type: rec.type,
    updatedAt: rec.updatedAt,
    dueAt: typeof rec.dueAt === 'string' && rec.dueAt ? rec.dueAt : null,
    snooze,
  };
}

function checkRecord(rec) {
  if (!rec || typeof rec !== 'object' || Array.isArray(rec)) return 'Not a record.';
  if (typeof rec.id !== 'string' || !rec.id || rec.id.length > 120) return 'Record id missing.';
  if (typeof rec.type !== 'string' || !rec.type || rec.type.length >= 64) return 'Record type missing.';
  if (typeof rec.updatedAt !== 'string' || !rec.updatedAt) return 'Record updatedAt missing.';
  return null;
}

/**
 * Everything changed after `since` (ISO, exclusive), oldest first, a page at a time. `at` +
 * `after` continue a page: they're the last record's updatedAt and id.
 */
app.get('/records', needUser, async (c) => {
  const u = c.get('user');
  const since = c.req.query('since') || '';
  const at = c.req.query('at');
  const after = c.req.query('after');
  const [fromAt, fromId] = at != null && after != null ? [at, after] : [since, '￿'];
  const { results } = await c.env.DB.prepare(
    `SELECT updated_at, id, body FROM records
      WHERE user_id = ?1 AND (updated_at > ?2 OR (updated_at = ?2 AND id > ?3))
      ORDER BY updated_at, id LIMIT ?4`,
  ).bind(u.uid, fromAt, fromId, PAGE).all();
  const last = results[results.length - 1];
  // The body is already JSON — splice it in rather than parse and re-encode 1,000 records.
  const text = `{"records":[${results.map((r) => r.body).join(',')}],"next":${
    results.length === PAGE ? JSON.stringify({ at: last.updated_at, after: last.id }) : 'null'}}`;
  return c.body(text, 200, { 'content-type': 'application/json' });
});

/** Whole-record writes (no merge — see the note in src/core/db/cloud.js). */
app.put('/records', needUser, async (c) => {
  const u = c.get('user');
  const body = await c.req.json().catch(() => null);
  const list = Array.isArray(body?.records) ? body.records : null;
  if (!list || !list.length) return c.json({ error: 'Nothing to save.' }, 400);
  if (list.length > MAX_WRITE) return c.json({ error: `At most ${MAX_WRITE} records per call.` }, 400);
  const stmts = [];
  for (const rec of list) {
    const bad = checkRecord(rec);
    if (bad) return c.json({ error: bad }, 400);
    const text = JSON.stringify(rec);
    if (text.length > MAX_BODY) return c.json({ error: `Record ${rec.id} is too large.` }, 413);
    const col = columnsOf(rec);
    stmts.push(c.env.DB.prepare(
      `INSERT INTO records (user_id, id, type, updated_at, due_at, snooze_until, body)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (user_id, id) DO UPDATE SET type = excluded.type, updated_at = excluded.updated_at,
         due_at = excluded.due_at, snooze_until = excluded.snooze_until, body = excluded.body`,
    ).bind(u.uid, rec.id, col.type, col.updatedAt, col.dueAt, col.snooze, text));
  }
  for (let i = 0; i < stmts.length; i += 100) await c.env.DB.batch(stmts.slice(i, i + 100));
  return c.json({ saved: list.length });
});

app.delete('/records/:id', needUser, async (c) => {
  const u = c.get('user');
  await c.env.DB.prepare('DELETE FROM records WHERE user_id = ? AND id = ?').bind(u.uid, c.req.param('id')).run();
  return c.json({ ok: true });
});

/* ------------------------------ docs ----------------------------------- */

const docColOk = (col) => DOC_COLS.has(col);

function checkDoc(col, body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return 'Not a document.';
  if (col === 'security') {
    for (const k of Object.keys(body)) if (!SECURITY_KEYS.has(k)) return `Unexpected field ${k}.`;
  }
  if (JSON.stringify(body).length > MAX_BODY) return 'Document is too large.';
  return null;
}

app.get('/docs/:col', needUser, async (c) => {
  const u = c.get('user');
  const col = c.req.param('col');
  if (!docColOk(col)) return c.json({ error: 'Unknown collection.' }, 404);
  const { results } = await c.env.DB.prepare('SELECT body FROM user_docs WHERE user_id = ? AND col = ?').bind(u.uid, col).all();
  return c.body(`{"docs":[${results.map((r) => r.body).join(',')}]}`, 200, { 'content-type': 'application/json' });
});

app.get('/docs/:col/:id', needUser, async (c) => {
  const u = c.get('user');
  const col = c.req.param('col');
  if (!docColOk(col)) return c.json({ error: 'Unknown collection.' }, 404);
  const row = await c.env.DB.prepare('SELECT body FROM user_docs WHERE user_id = ? AND col = ? AND id = ?')
    .bind(u.uid, col, c.req.param('id')).first();
  return c.body(`{"doc":${row ? row.body : 'null'}}`, 200, { 'content-type': 'application/json' });
});

/**
 * Several writes in one go: `{ ops: [{ op: 'set' | 'merge' | 'delete', col, id, body }] }`.
 * `merge` adds the given top-level fields to what's there (like Firestore's setDoc merge).
 */
app.post('/docs/batch', needUser, async (c) => {
  const u = c.get('user');
  const { ops } = await c.req.json().catch(() => ({}));
  if (!Array.isArray(ops) || !ops.length || ops.length > MAX_WRITE) return c.json({ error: 'Nothing to save.' }, 400);
  const db = c.env.DB;
  const now = nowIso();
  const stmts = [];
  for (const o of ops) {
    if (!o || !docColOk(o.col) || typeof o.id !== 'string' || !o.id || o.id.length > 120) return c.json({ error: 'Bad document.' }, 400);
    if (o.op === 'delete') {
      stmts.push(db.prepare('DELETE FROM user_docs WHERE user_id = ? AND col = ? AND id = ?').bind(u.uid, o.col, o.id));
      continue;
    }
    if (o.op !== 'set' && o.op !== 'merge') return c.json({ error: 'Bad operation.' }, 400);
    let body = o.body;
    if (o.op === 'merge') {
      const row = await db.prepare('SELECT body FROM user_docs WHERE user_id = ? AND col = ? AND id = ?').bind(u.uid, o.col, o.id).first();
      body = { ...(row ? JSON.parse(row.body) : {}), ...(o.body || {}) };
    }
    const bad = checkDoc(o.col, body);
    if (bad) return c.json({ error: bad }, 400);
    stmts.push(db.prepare(
      `INSERT INTO user_docs (user_id, col, id, body, updated_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (user_id, col, id) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at`,
    ).bind(u.uid, o.col, o.id, JSON.stringify(body), now));
  }
  for (let i = 0; i < stmts.length; i += 100) await db.batch(stmts.slice(i, i + 100));
  return c.json({ saved: ops.length });
});

/* ----------------------------- widgets --------------------------------- */

/**
 * Dashboard cards with outside data, fetched here (not by the browser) so each answer is
 * cached for everyone and the app only ever talks to its own site. Signed-in devices only.
 *   /api/widgets/football?leagues=eng.1,uefa.champions — ESPN's public scoreboard
 *   /api/widgets/weather                                 — Open-Meteo, Malé
 */
const LEAGUES = {
  'eng.1': 'Premier League', 'esp.1': 'La Liga', 'ita.1': 'Serie A', 'ger.1': 'Bundesliga', 'fra.1': 'Ligue 1',
  'uefa.champions': 'Champions League', 'uefa.europa': 'Europa League', 'eng.fa': 'FA Cup', 'fifa.world': 'World Cup',
};

async function cachedJson(c, url, ttl) {
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  const key = new Request(url);
  if (cache) {
    const hit = await cache.match(key);
    if (hit) return hit.json();
  }
  const res = await fetch(url, { headers: { 'user-agent': 'Daybook/1 (personal dashboard)' } });
  if (!res.ok) throw new Error(`Upstream ${res.status}`);
  const data = await res.json();
  if (cache) {
    c.executionCtx?.waitUntil?.(cache.put(key, new Response(JSON.stringify(data), {
      headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${ttl}` },
    })));
  }
  return data;
}

const ymdUtc = (d) => d.toISOString().slice(0, 10).replace(/-/g, '');

function matchOf(e) {
  const comp = e.competitions?.[0] || {};
  const side = (hA) => {
    const t = (comp.competitors || []).find((x) => x.homeAway === hA) || {};
    return {
      name: t.team?.shortDisplayName || t.team?.displayName || '?',
      abbr: t.team?.abbreviation || '',
      logo: t.team?.logo || null,
      score: t.score ?? null,
      winner: !!t.winner,
    };
  };
  return {
    id: e.id,
    date: e.date,
    state: e.status?.type?.state || 'pre',          // pre | in | post
    detail: e.status?.type?.shortDetail || '',
    clock: e.status?.displayClock || '',
    home: side('home'),
    away: side('away'),
  };
}

app.get('/widgets/football', needUser, async (c) => {
  const wanted = (c.req.query('leagues') || 'eng.1').split(',').filter((l) => LEAGUES[l]).slice(0, 4);
  // ESPN takes one day at a time for football: yesterday's results through four days ahead.
  // Today's answer is cached for a minute (live scores), other days for half an hour.
  const days = Array.from({ length: 6 }, (_, i) => new Date(Date.now() + (i - 1) * 864e5));
  const leagues = await Promise.all(wanted.map(async (id) => {
    const perDay = await Promise.all(days.map(async (d, i) => {
      const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/${id}/scoreboard?dates=${ymdUtc(d)}`;
      try { return (await cachedJson(c, url, i === 1 ? 60 : 1800)).events || []; } catch { return null; }
    }));
    if (perDay.every((x) => x === null)) return { id, name: LEAGUES[id], matches: [], error: 'Scores are not available right now.' };
    const seen = new Set();
    const matches = perDay.flat().filter((e) => e && !seen.has(e.id) && seen.add(e.id))
      .map(matchOf).sort((x, y) => x.date.localeCompare(y.date));
    return { id, name: LEAGUES[id], matches };
  }));
  return c.json({ leagues, fetchedAt: nowIso() });
});

app.get('/widgets/weather', needUser, async (c) => {
  const url = 'https://api.open-meteo.com/v1/forecast?latitude=4.1755&longitude=73.5093'
    + '&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m,relative_humidity_2m,is_day'
    + '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max'
    + '&timezone=Indian%2FMaldives&forecast_days=4';
  try {
    const d = await cachedJson(c, url, 900);
    return c.json({
      place: 'Malé',
      now: {
        temp: d.current?.temperature_2m, feels: d.current?.apparent_temperature, code: d.current?.weather_code,
        wind: d.current?.wind_speed_10m, humidity: d.current?.relative_humidity_2m, day: d.current?.is_day === 1,
      },
      days: (d.daily?.time || []).map((t, i) => ({
        date: t, code: d.daily.weather_code[i], max: d.daily.temperature_2m_max[i], min: d.daily.temperature_2m_min[i],
        rain: d.daily.precipitation_probability_max[i],
      })),
    });
  } catch {
    return c.json({ error: 'Weather is not available right now.' }, 502);
  }
});

app.notFound((c) => c.json({ error: 'Not found.' }, 404));
app.onError((err, c) => {
  console.error(err);
  return c.json({ error: 'Something went wrong on the server.' }, 500);
});

export const onRequest = handle(app);
