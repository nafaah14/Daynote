/**
 * The buttons on a reminder's notification (public/sw.js), pressed with the app closed.
 *
 *   POST /api/reminders/act  { id, due, action: 'done', tz } | { id, due, action: 'snooze', minutes }
 *                            → { ok, changed }  (changed false: it was already done, or moved)
 */
import { actPatches, SNOOZE_MAX_MIN } from '../../src/modules/todo/act.js';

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
    // One of a task's reminders: Done is for the task, so its other reminders come along.
    const taskId = b.action === 'done' && (rec?.links || []).find((l) => l.rel === 'task')?.id;
    let task = null;
    let linked = [];
    if (taskId) {
      const { results } = await c.env.DB.prepare(
        "SELECT body FROM records WHERE user_id = ?1 AND ((id = ?2 AND type = 'tasks.task') OR (type = 'reminders.task' AND instr(body, ?2) > 0))",
      ).bind(uid, taskId).all();
      const all = results.map((r) => JSON.parse(r.body));
      task = all.find((r) => r.id === taskId) || null;
      linked = all.filter((r) => (r.links || []).some((l) => l.rel === 'task' && l.id === taskId));
    }
    const patches = actPatches(rec, task, linked, { action: b.action, minutes, due: b.due, tz });
    if (!patches) return c.json({ ok: true, changed: false });
    const byId = new Map([rec, ...linked, ...(task ? [task] : [])].map((r) => [r.id, r]));
    const updatedAt = new Date().toISOString();
    await c.env.DB.batch(patches.map(({ id, patch }) => {
      const next = { ...byId.get(id), ...patch, updatedAt };
      return c.env.DB.prepare('UPDATE records SET body = ?, updated_at = ?, due_at = ?, snooze_until = ? WHERE user_id = ? AND id = ?')
        .bind(JSON.stringify(next), updatedAt, next.dueAt || null, next.data?.alarmSnoozeUntil || null, uid, id);
    }));
    return c.json({ ok: true, changed: true });
  });
}
