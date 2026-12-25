/**
 * The buttons on a reminder's notification (public/sw.js), pressed with the app closed.
 *
 *   POST /api/reminders/act  { id, due, action: 'done', tz } | { id, due, action: 'snooze', minutes }
 *                            → { ok, changed }  (changed false: it was already done, or moved)
 */
import { actPatch, SNOOZE_MAX_MIN } from '../../src/modules/reminders/act.js';

export function registerReminderAct(app, needUser) {
  app.post('/reminders/act', needUser, async (c) => {
    const b = await c.req.json().catch(() => null);
    const minutes = Number(b?.minutes);
    const tz = Number.isFinite(b?.tz) && Math.abs(b.tz) <= 14 * 60 ? b.tz : undefined;
    const ok = typeof b?.id === 'string' && (b.action === 'done'
      || (b.action === 'snooze' && Number.isInteger(minutes) && minutes > 0 && minutes <= SNOOZE_MAX_MIN));
    if (!ok) return c.json({ error: 'Not something a reminder can do.' }, 400);
    const { uid } = c.get('user');
    const row = await c.env.DB.prepare("SELECT body FROM records WHERE user_id = ? AND id = ? AND type = 'reminders.task'")
      .bind(uid, b.id).first();
    const rec = row && JSON.parse(row.body);
    const patch = actPatch(rec, { action: b.action, minutes, due: b.due, tz });
    if (!patch) return c.json({ ok: true, changed: false });
    const next = { ...rec, ...patch, updatedAt: new Date().toISOString() };
    await c.env.DB.prepare('UPDATE records SET body = ?, updated_at = ?, due_at = ?, snooze_until = ? WHERE user_id = ? AND id = ?')
      .bind(JSON.stringify(next), next.updatedAt, next.dueAt || null, next.data?.alarmSnoozeUntil || null, uid, rec.id).run();
    return c.json({ ok: true, changed: true });
  });
}
