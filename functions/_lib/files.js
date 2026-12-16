/**
 * Files in R2 (binding FILES): Canvas board images and the PDFs made from boards.
 *
 *   PUT    /api/files/:owner/:file   the bytes (type read from the bytes, not the header)
 *   GET    /api/files/:owner/:file   the bytes; ?download=<name> to save instead of show
 *   POST   /api/files/prune          { owner, keep: [file] } — drop an owner's files not in keep
 *   POST   /api/files/sweep          drop the files of records deleted past the trash's days
 *   GET    /api/files/usage          { bytes, count } for this account
 *
 * `owner` is the record the file belongs to. The file named `scene` is a board's drawing
 * (JSON — too big for the record, which every device keeps whole in local storage); it
 * changes, so it is never cached, and pruning never takes it.
 * Keys are <user>/<owner>/<file>, so one account
 * never reaches another's files. Deleting a record only moves it to the trash (soft delete);
 * its files stay until the sweep finds it still deleted after TRASH_DAYS, so a restore from
 * the trash brings the images back too.
 */
import { nowIso } from './session.js';

export const TRASH_DAYS = 5;          // same as the Trash screen
const ORPHAN_DAYS = 7;                // a file whose record never arrived (written offline, then lost)
const PRUNE_GRACE_MS = 10 * 60 * 1000; // a file this new may belong to a scene not saved yet
const MAX_FILE = 30 * 1024 * 1024;
const MAX_ACCOUNT = 5 * 1024 ** 3;
const ID = /^[A-Za-z0-9_-]{1,120}$/;
const SCENE = 'scene';

/** What the bytes are — only pictures and PDFs are kept. */
export function sniffType(bytes) {
  const b = bytes;
  const at = (i, ...xs) => xs.every((x, k) => b[i + k] === x);
  if (at(0, 0x89, 0x50, 0x4e, 0x47)) return 'image/png';
  if (at(0, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp';
  if (at(0, 0x47, 0x49, 0x46, 0x38)) return 'image/gif';
  if (at(0, 0x25, 0x50, 0x44, 0x46)) return 'application/pdf';
  const head = new TextDecoder().decode(b.slice(0, 512)).trimStart().toLowerCase();
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) return 'image/svg+xml';
  return null;
}

const keyOf = (uid, owner, file) => `${uid}/${owner}/${file}`;

async function dropFiles(env, uid, rows) {
  if (!rows.length) return 0;
  const keys = rows.map((r) => keyOf(uid, r.owner_id, r.file_id));
  for (let i = 0; i < keys.length; i += 1000) await env.FILES.delete(keys.slice(i, i + 1000));
  const stmts = rows.map((r) => env.DB.prepare('DELETE FROM user_files WHERE user_id = ? AND owner_id = ? AND file_id = ?')
    .bind(uid, r.owner_id, r.file_id));
  for (let i = 0; i < stmts.length; i += 100) await env.DB.batch(stmts.slice(i, i + 100));
  return rows.length;
}

export function registerFiles(app, needUser) {
  const ready = (c) => (c.env.FILES ? null : c.json({ error: 'File storage is not set up on the server.' }, 503));

  app.put('/files/:owner/:file', needUser, async (c) => {
    const off = ready(c); if (off) return off;
    const u = c.get('user');
    const owner = c.req.param('owner');
    const file = c.req.param('file');
    if (!ID.test(owner) || !ID.test(file)) return c.json({ error: 'Bad file name.' }, 400);
    const len = Number(c.req.header('content-length') || 0);
    if (len > MAX_FILE) return c.json({ error: 'That file is too large (30 MB at most).' }, 413);
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    if (!bytes.length) return c.json({ error: 'The file is empty.' }, 400);
    if (bytes.length > MAX_FILE) return c.json({ error: 'That file is too large (30 MB at most).' }, 413);
    const mime = file === SCENE ? (bytes[0] === 0x7b ? 'application/json' : null) : sniffType(bytes);
    if (!mime) return c.json({ error: 'Only pictures and PDFs can be kept.' }, 415);
    const used = await c.env.DB.prepare('SELECT COALESCE(SUM(size), 0) AS n FROM user_files WHERE user_id = ?').bind(u.uid).first();
    if ((used?.n ?? 0) + bytes.length > MAX_ACCOUNT) return c.json({ error: 'Your file storage is full (5 GB).' }, 507);
    await c.env.FILES.put(keyOf(u.uid, owner, file), bytes, { httpMetadata: { contentType: mime } });
    await c.env.DB.prepare(
      `INSERT INTO user_files (user_id, owner_id, file_id, mime, size, created_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (user_id, owner_id, file_id) DO UPDATE SET mime = excluded.mime, size = excluded.size`,
    ).bind(u.uid, owner, file, mime, bytes.length, nowIso()).run();
    return c.json({ ok: true, size: bytes.length, mime });
  });

  app.get('/files/usage', needUser, async (c) => {
    const u = c.get('user');
    const row = await c.env.DB.prepare('SELECT COALESCE(SUM(size), 0) AS bytes, COUNT(*) AS count FROM user_files WHERE user_id = ?')
      .bind(u.uid).first();
    return c.json({ bytes: row?.bytes ?? 0, count: row?.count ?? 0, limit: MAX_ACCOUNT });
  });

  app.get('/files/:owner/:file', needUser, async (c) => {
    const off = ready(c); if (off) return off;
    const u = c.get('user');
    const owner = c.req.param('owner');
    const file = c.req.param('file');
    if (!ID.test(owner) || !ID.test(file)) return c.json({ error: 'Bad file name.' }, 400);
    const obj = await c.env.FILES.get(keyOf(u.uid, owner, file));
    if (!obj) return c.json({ error: 'File not found.' }, 404);
    const mime = obj.httpMetadata?.contentType || 'application/octet-stream';
    const headers = {
      'content-type': mime,
      // A picture or PDF never changes under its name (pictures are named by their content, PDFs
      // are new each time); the scene does.
      'cache-control': file === SCENE ? 'no-store' : 'private, max-age=31536000, immutable',
      'x-content-type-options': 'nosniff',
    };
    if (mime === 'image/svg+xml') headers['content-security-policy'] = "sandbox; default-src 'none'; style-src 'unsafe-inline'";
    const name = c.req.query('download');
    if (name) headers['content-disposition'] = `attachment; filename="${name.replace(/[^\w .()-]/g, '_').slice(0, 120)}"`;
    return new Response(obj.body, { headers });
  });

  app.post('/files/prune', needUser, async (c) => {
    const off = ready(c); if (off) return off;
    const u = c.get('user');
    const { owner, keep } = await c.req.json().catch(() => ({}));
    if (!ID.test(owner || '') || !Array.isArray(keep)) return c.json({ error: 'Bad request.' }, 400);
    const kept = new Set(keep.map(String));
    const since = new Date(Date.now() - PRUNE_GRACE_MS).toISOString();
    const { results } = await c.env.DB.prepare(
      'SELECT owner_id, file_id FROM user_files WHERE user_id = ? AND owner_id = ? AND created_at < ?',
    ).bind(u.uid, owner, since).all();
    const removed = await dropFiles(c.env, u.uid, results.filter((r) => r.file_id !== SCENE && !kept.has(r.file_id)));
    return c.json({ removed });
  });

  app.post('/files/sweep', needUser, async (c) => {
    const off = ready(c); if (off) return off;
    const u = c.get('user');
    const trashed = new Date(Date.now() - TRASH_DAYS * 864e5).toISOString();
    const orphan = new Date(Date.now() - ORPHAN_DAYS * 864e5).toISOString();
    const { results } = await c.env.DB.prepare(
      `SELECT f.owner_id, f.file_id FROM user_files f
         LEFT JOIN records r ON r.user_id = f.user_id AND r.id = f.owner_id
        WHERE f.user_id = ?1
          AND ((r.id IS NULL AND f.created_at < ?2)
            OR (json_extract(r.body, '$.deletedAt') IS NOT NULL AND json_extract(r.body, '$.deletedAt') < ?3))`,
    ).bind(u.uid, orphan, trashed).all();
    return c.json({ removed: await dropFiles(c.env, u.uid, results) });
  });
}
