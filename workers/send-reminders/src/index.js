/**
 * Scheduled push sender — originally a Netlify Function (since removed once
 * this Worker replaced it). Runs on a Cron Trigger (see wrangler.toml)
 * instead of Netlify's `export const config = { schedule }`.
 *
 * Same job as the original: every few minutes, look for records that have
 * just come due and push them to devices notifications are enabled on.
 * Reminders and payment items both just have a top-level `dueAt`, so one
 * sweep covers both — DUE_TYPES is the only thing a future due-date-bearing
 * module needs to add itself to.
 *
 * Reads and writes the app's own D1 database (binding DB — the same `daynote`
 * database as the Pages app; see store.js). It read Firestore until v1.0.0;
 * the lookback window, filter, push, prune and pushedAt write-back logic are
 * unchanged.
 *
 * Needs, in this Worker's environment variables (wrangler secret put, or
 * .dev.vars locally — see .dev.vars.example):
 *   VITE_VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT
 * and the DB binding in wrangler.toml.
 *
 * Until those exist it exits quietly. The in-app bell works regardless, and
 * so do notifications raised while the app is open.
 */
import webpush from 'web-push';
import {
  listUserIds, queryDue, querySnoozed, queryByType, patchDeletedAt, patchPushed,
} from './store.js';

/* Comfortably wider than the schedule, so a slow or skipped run doesn't drop a
   reminder. pushedAt prevents the overlap from sending twice. */
const LOOKBACK_MS = 60 * 60 * 1000;

const SUB = 'system.pushSubscription';

/**
 * One entry per module that wants a due-date push. `test` filters the raw
 * record beyond the dueAt window (e.g. skip a completed reminder or a paused
 * payment); `notice` builds the title/body/link for whichever record matched.
 */
const DUE_TYPES = [
  {
    type: 'reminders.task',
    test: (r) => !r.doneAt,
    // An alarm reminder: the app makes the notification sticky and buzzing
    // (sw.js) and opening it shows the ringing alarm.
    notice: (r) => (r.data?.alarm
      ? { title: 'Alarm', url: `/reminders?alarm=${r.id}`, body: r.title, alarm: true }
      : { title: 'Reminder due', url: '/reminders', body: r.title }),
  },
  {
    type: 'payments.item',
    test: (r) => r.data?.active !== false && r.data?.remind !== false,
    notice: (r) => ({
      title: r.data?.kind === 'pay' ? 'Payment due' : 'Payment expected',
      url: '/payments',
      body: r.title,
    }),
  },
];

// A bare `export async function scheduled(...)` isn't enough for Wrangler's
// bundler to recognize this as an ES Module Worker — it specifically looks
// for a default export. Without it, it falls back to the legacy "Service
// Worker" format, which doesn't support nodejs_compat's Node built-in
// polyfills (crypto, buffer, ...) at all, and the build fails before this
// code ever runs.
export default {
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(run(env));
  },
};

async function run(env) {
  const pub = env.VITE_VAPID_PUBLIC_KEY;
  const priv = env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) { console.log('VAPID keys not set — skipping.'); return; }
  if (!env.DB) { console.log('No DB binding — skipping.'); return; }
  const db = env.DB;

  webpush.setVapidDetails(env.VAPID_SUBJECT || 'mailto:you@example.com', pub, priv);

  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();
  const from = new Date(nowMs - LOOKBACK_MS).toISOString();

  const userIds = await listUserIds(db);
  let sent = 0;

  for (const uid of userIds) {
    const windowed = await queryDue(db, uid, from, now);

    const due = windowed
      .filter((r) => !r.deletedAt && !r.data?.pushedAt)
      .map((r) => ({ r, cfg: DUE_TYPES.find((c) => c.type === r.type) }))
      .filter(({ r, cfg }) => cfg && cfg.test(r));

    // A snoozed alarm rings again when the snooze ends (once per snooze).
    const snoozed = (await querySnoozed(db, uid, from, now).catch(() => []))
      .filter((r) => r.type === 'reminders.task' && !r.deletedAt && !r.doneAt && r.data?.alarm
        && r.data.alarmSnoozePushed !== r.data.alarmSnoozeUntil && r.data.alarmStopped !== r.dueAt);
    for (const r of snoozed) {
      due.push({
        r,
        cfg: { type: 'reminders.task', notice: () => ({ title: 'Alarm', url: `/reminders?alarm=${r.id}`, body: r.title, alarm: true }) },
        mark: { ...r.data, alarmSnoozePushed: r.data.alarmSnoozeUntil },
      });
    }

    if (!due.length) continue;

    const subRecords = await queryByType(db, uid, SUB);
    const subs = subRecords.filter((r) => !r.deletedAt && r.data?.endpoint);

    if (!subs.length) continue;

    for (const { r: rec, cfg, mark } of due) {
      const notice = cfg.notice(rec);
      const payload = JSON.stringify({
        title: notice.title,
        body: notice.body,
        tag: `${cfg.type}-${rec.id}`,
        url: notice.url,
        alarm: !!notice.alarm,
      });

      await Promise.all(subs.map((s) =>
        webpush
          .sendNotification({ endpoint: s.data.endpoint, keys: s.data.keys }, payload)
          .catch(async (err) => {
            // 404/410 means the browser dropped it — retiring dead endpoints
            // stops us retrying them every five minutes forever
            if (err.statusCode === 404 || err.statusCode === 410) {
              await patchDeletedAt(db, uid, s.id, new Date().toISOString()).catch(() => {});
            }
          })
      ));

      await patchPushed(db, uid, rec.id, mark || { ...rec.data, pushedAt: now }, now);
      sent++;
    }
  }

  console.log(`Pushed ${sent} notification(s).`);
}
