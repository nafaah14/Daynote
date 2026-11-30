/**
 * Accounts and sessions on D1 — shared by the API (functions/api/[[path]].js) and the Drive
 * functions. Replaces Firebase Auth: the browser holds an HttpOnly cookie with a random token,
 * D1 holds only its SHA-256, so a session can really be ended from another device.
 */

export const COOKIE = 'daybook_session';
const SESSION_DAYS = 365;
const TOUCH_EVERY_MS = 5 * 60 * 1000;
const ITERATIONS = 100_000; // the Workers PBKDF2 ceiling
const enc = new TextEncoder();

const toB64 = (bytes) => btoa(String.fromCharCode(...bytes));
const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

export const nowIso = () => new Date().toISOString();
export const randomId = (bytes = 16) => hex(crypto.getRandomValues(new Uint8Array(bytes)));
export const sha256 = async (text) => hex(await crypto.subtle.digest('SHA-256', enc.encode(text)));

async function derive(password, salt, iterations) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256));
}

export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${ITERATIONS}$${toB64(salt)}$${toB64(await derive(password, salt, ITERATIONS))}`;
}

export async function verifyPassword(password, stored) {
  const [scheme, iter, salt, hash] = String(stored || '').split('$');
  if (scheme !== 'pbkdf2' || !iter || !salt || !hash) return false;
  const expected = fromB64(hash);
  const actual = await derive(password, fromB64(salt), Number(iter));
  if (actual.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i++) diff |= actual[i] ^ expected[i];
  return diff === 0;
}

export function readCookie(request, name = COOKIE) {
  const raw = request.headers.get('cookie') || '';
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

const isLocal = (url) => ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname);

export function sessionCookie(request, token) {
  const secure = isLocal(request.url) ? '' : '; Secure';
  return `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secure}`;
}

export function clearCookie(request) {
  const secure = isLocal(request.url) ? '' : '; Secure';
  return `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
}

/** New session row; returns the cookie token (never stored as is). */
export async function startSession(db, userId, { deviceId, label } = {}) {
  const token = randomId(32);
  const now = nowIso();
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5).toISOString();
  // One row per device: signing in again on the same device replaces its old session.
  const stmts = [];
  if (deviceId) stmts.push(db.prepare('DELETE FROM sessions WHERE user_id = ? AND device_id = ?').bind(userId, String(deviceId).slice(0, 80)));
  stmts.push(db.prepare(
    `INSERT INTO sessions (id, token_hash, user_id, device_id, label, created_at, last_seen_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(randomId(), await sha256(token), userId, deviceId ? String(deviceId).slice(0, 80) : null,
    label ? String(label).slice(0, 120) : null, now, now, expires));
  await db.batch(stmts);
  return token;
}

/** The signed-in account for this request, or null. Keeps last_seen_at roughly current. */
export async function currentUser(request, env) {
  const token = readCookie(request);
  if (!token) return null; // (a missing DB binding throws below — never mistaken for "signed out")
  const row = await env.DB.prepare(
    `SELECT s.id AS sid, s.last_seen_at, s.expires_at, u.id, u.email
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ?`,
  ).bind(await sha256(token)).first();
  if (!row) return null;
  const now = Date.now();
  if (Date.parse(row.expires_at) < now) {
    await env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(row.sid).run();
    return null;
  }
  if (now - Date.parse(row.last_seen_at) > TOUCH_EVERY_MS) {
    await env.DB.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?').bind(nowIso(), row.sid).run();
  }
  return { uid: row.id, email: row.email, sessionId: row.sid };
}

export const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers } });
