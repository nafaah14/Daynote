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
  waitingSms, saveRecord, financeChanged, financeRecords,
} from './store.js';
import { limitAlerts, SENT_ID, SENT_TYPE } from '../../../src/modules/finance/limitalert.js';
import { financeFrom } from '../../../src/modules/finance/load.js';
import { snoozedTo, snoozeDue } from '../../../src/modules/reminders/act.js';
import { unsettled, moveText } from '../../../src/modules/finance/settle.js';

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
    // Snoozed already: it is told again when the snooze ends, below.
    test: (r) => !r.doneAt && !snoozedTo(r),
    // An alarm reminder: the app makes the notification sticky and buzzing
    // (sw.js) and opening it shows the ringing alarm.
    // `remind` gives it the Done and Snooze buttons.
    notice: (r) => ({
      ...(r.data?.alarm
        ? { title: 'Alarm', url: `/reminders?alarm=${r.id}`, alarm: true }
        : { title: 'Reminder due', url: `/reminders?due=${r.id}` }),
      body: r.title,
      remind: { id: r.id, due: r.dueAt },
    }),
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

    // A snoozed reminder is told again when the snooze ends (once per snooze).
    const snoozed = (await querySnoozed(db, uid, from, now).catch(() => []))
      .filter((r) => r.type === 'reminders.task' && snoozeDue(r, now));
    for (const r of snoozed) {
      due.push({
        r,
        cfg: DUE_TYPES.find((c) => c.type === 'reminders.task'),
        mark: { ...r.data, pushedAt: r.data.pushedAt || now, alarmSnoozePushed: r.data.alarmSnoozeUntil },
      });
    }

    // Finance limits: near or passed, with the card SMS not reviewed yet counted in.
    const limits = await dueLimits(db, uid, now).catch((e) => { console.log(`limits: ${e.message}`); return null; });

    // Finance: a move between your accounts that isn't settled, told once.
    const moves = await dueMoves(db, uid, now).catch((e) => { console.log(`moves: ${e.message}`); return null; });
    if (moves && !moves.fresh.length) await saveRecord(db, uid, moves.record);

    if (!due.length && !limits?.alerts.length && !moves?.fresh.length) continue;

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
        remind: notice.remind,
      });

      await pushTo(db, uid, subs, payload);

      await patchPushed(db, uid, rec.id, mark || { ...rec.data, pushedAt: now }, now);
      sent++;
    }

    if (limits?.alerts.length) {
      for (const a of limits.alerts) {
        await pushTo(db, uid, subs, JSON.stringify({ title: a.title, body: a.body, tag: `finance-limit-${a.cat}`, url: '/finance?tab=savings' }));
        sent++;
      }
      await saveRecord(db, uid, limits.record);
    }

    if (moves?.fresh.length) {
      const n = moves.fresh.length;
      await pushTo(db, uid, subs, JSON.stringify({
        title: n === 1 ? 'A transfer isn’t settled' : `${moves.total} transfers aren’t settled`,
        body: moves.text, tag: 'finance-moves', url: '/finance',
      }));
      sent++;
      await saveRecord(db, uid, moves.record);
    }
  }

  console.log(`Pushed ${sent} notification(s).`);
}

/** One notification to every device; ones the browser dropped are retired. */
const pushTo = (db, uid, subs, payload) => Promise.all(subs.map((s) =>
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

/** Which limits to tell about now, and the record of what was told (src/modules/finance/limitalert.js). */
async function dueLimits(db, uid, now) {
  const live = (l) => l.filter((r) => !r.deletedAt).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const figures = live(await queryByType(db, uid, 'finance.widget'))[0]?.data;
  if (!figures?.limits?.length) return null;
  const settings = live(await queryByType(db, uid, 'finance.settings'))[0]?.data || {};
  if (settings.limitNotify === false) return null;
  const waiting = await waitingSms(db, uid);
  const rules = waiting.length ? live(await queryByType(db, uid, 'finance.rule')) : [];
  const before = (await queryByType(db, uid, SENT_TYPE))[0];
  const { alerts, sent } = limitAlerts({ figures, settings, rules, waiting, sent: before?.data, now });
  return {
    alerts,
    record: {
      id: SENT_ID, type: SENT_TYPE, title: 'Limits told about', createdAt: before?.createdAt || now, updatedAt: now, deletedAt: null, dueAt: null,
      doneAt: null, home: 'auto', tags: [], links: [], notes: '', schemaVersion: 1, data: sent,
    },
  };
}

const MOVES_TYPE = 'finance.movesTold';

/**
 * Unsettled moves not told about yet (src/modules/finance/settle.js). Worked out only when a
 * finance record changed since the last look: `seen` is the newest one then.
 */
async function dueMoves(db, uid, now) {
  const before = (await queryByType(db, uid, MOVES_TYPE))[0];
  const seen = await financeChanged(db, uid, MOVES_TYPE);
  if (!seen || seen === before?.data?.seen) return null;
  const fin = financeFrom(await financeRecords(db, uid));
  // Not before the app has worked the stored transfers out with today's matching (CALC in index.jsx).
  if ((fin.settingsRec?.data?.calc ?? 0) < 5) return null;
  const open = unsettled(fin);
  const told = new Set(before?.data?.told || []);
  const fresh = open.filter((m) => !told.has(m.id));
  const name = (k) => fin.settings.accounts.byKey.get(k)?.name || 'an account';
  return {
    fresh, total: open.length, text: fresh.length ? moveText(fresh[0], name) : '',
    record: {
      id: 'finance-moves-told', type: MOVES_TYPE, title: 'Moves told about', createdAt: before?.createdAt || now, updatedAt: now, deletedAt: null, dueAt: null,
      doneAt: null, home: 'auto', tags: [], links: [], notes: '', schemaVersion: 1, data: { seen, told: open.map((m) => m.id) },
    },
  };
}
