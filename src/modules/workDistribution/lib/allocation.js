/**
 * Work Distribution — who does which admin task on a given day.
 *
 * The standing allocation lives on the tasks: each task is either "everyone" (every staff
 * member should know it; its primary — `data.primary`, else the lead — leads it) or a list of lines, one per section
 * (M & GM, E & IC…, or a single line with no section), each with a primary and ordered
 * secondaries. Leave never edits that: on any day, a line whose primary is away goes to the
 * pick made on that leave, else the first secondary who is in, else it is open — waiting for
 * someone to pick, with a suggestion. When the leave ends everything is back as it was.
 *
 * Days are local 'YYYY-MM-DD' strings throughout, so comparing them as strings works.
 */

export const STAFF_TYPE = 'workdist.staff';
export const TASK_TYPE = 'workdist.task';
export const LEAVE_TYPE = 'workdist.leave';

export const LEAVE_KINDS = ['Annual', 'Medical', 'Casual', 'FRL', 'Training', 'Official trip', 'Other'];

/* ------------------------------- days -------------------------------- */

export const dayOf = (d = new Date()) => d.toLocaleDateString('en-CA');

export function addDays(day, n) {
  const d = new Date(`${day}T12:00`);
  d.setDate(d.getDate() + n);
  return dayOf(d);
}

export function daysBetween(from, to, cap = 366) {
  const out = [];
  for (let d = from; d <= to && out.length < cap; d = addDays(d, 1)) out.push(d);
  return out;
}

const fmt = (day, opts) => new Date(`${day}T12:00`).toLocaleDateString('en-GB', opts);
export const shortDay = (day) => fmt(day, { day: 'numeric', month: 'short' });
export const longDay = (day) => fmt(day, { weekday: 'short', day: 'numeric', month: 'short' });

export function rangeLabel(from, to) {
  if (!to || from === to) return shortDay(from);
  return `${shortDay(from)} – ${shortDay(to)}`;
}

/* ------------------------------- leave ------------------------------- */

export const onLeaveThatDay = (leave, day) => leave.data.from <= day && day <= (leave.data.to || leave.data.from);

export function leaveStatus(leave, today) {
  if ((leave.data.to || leave.data.from) < today) return 'past';
  if (leave.data.from > today) return 'upcoming';
  return 'now';
}

/** Staff ids away on `day`. */
export const awayOn = (leaves, day) => new Set(leaves.filter((l) => onLeaveThatDay(l, day)).map((l) => l.data.staff));

const leaveOf = (leaves, staffId, day) => leaves.find((l) => l.data.staff === staffId && onLeaveThatDay(l, day)) || null;

/* ------------------------------- tasks ------------------------------- */

export const leadOf = (staff) => staff.find((s) => s.data.lead)?.id || null;

export const lineKey = (taskId, lineId) => `${taskId}:${lineId}`;

/**
 * The task's lines. An everyone task (every staff member should know it) is one line whose
 * primary leads it — its own `data.primary`, else the lead (manager).
 */
export function linesOf(task, leadId) {
  if (task.data.everyone) return [{ id: 'all', section: '', primary: task.data.primary || leadId, secondary: [], everyone: true }];
  return task.data.lines || [];
}

export const byNo = (a, b) => (a.data.no || 0) - (b.data.no || 0) || a.title.localeCompare(b.title);

/* ----------------------------- allocation ---------------------------- */

/**
 * Every line of every task on `day`: who does it and how.
 *   how: 'primary' | 'picked' (chosen on the primary's leave) | 'secondary' | 'open'
 *   suggest: for an open line, who to give it to — the lead if in, else whoever has least.
 */
export function allocate({ staff, tasks, leaves, day }) {
  const ids = new Set(staff.map((s) => s.id));
  const away = awayOn(leaves, day);
  const isIn = (id) => id && ids.has(id) && !away.has(id);
  const lead = leadOf(staff);

  const rows = [];
  for (const task of [...tasks].sort(byNo)) {
    for (const line of linesOf(task, lead)) {
      const key = lineKey(task.id, line.id);
      const primary = ids.has(line.primary) ? line.primary : null;
      let who = null;
      let how = 'open';
      const leave = primary && away.has(primary) ? leaveOf(leaves, primary, day) : null;
      if (isIn(primary)) { who = primary; how = 'primary'; }
      else if (leave && isIn(leave.data.picks?.[key])) { who = leave.data.picks[key]; how = 'picked'; }
      else {
        const sec = (line.secondary || []).find((id) => id !== primary && isIn(id));
        if (sec) { who = sec; how = 'secondary'; }
      }
      rows.push({ task, line, key, primary, who, how, leave });
    }
  }

  const load = new Map(staff.map((s) => [s.id, 0]));
  for (const r of rows) if (r.who) load.set(r.who, load.get(r.who) + 1);

  const order = staff.filter((s) => isIn(s.id)).map((s) => s.id);
  const leastBusy = (not) => order
    .filter((id) => id !== not)
    .reduce((best, id) => (best == null || load.get(id) < load.get(best) ? id : best), null);
  for (const r of rows) {
    if (r.how !== 'open') continue;
    r.suggest = isIn(lead) && lead !== r.primary ? lead : leastBusy(r.primary);
  }

  return { rows, away, load };
}

/**
 * For one leave: each line the person is primary on, and who does it across the leave's
 * days (from `today` on, for leave already started), as runs of days with the same outcome.
 */
export function coverPlan({ staff, tasks, leaves, leave, today }) {
  const from = leave.data.from < today && (leave.data.to || leave.data.from) >= today ? today : leave.data.from;
  const days = daysBetween(from, leave.data.to || leave.data.from, 120);
  const plan = new Map();
  for (const day of days) {
    const { rows } = allocate({ staff, tasks, leaves, day });
    for (const r of rows) {
      if (r.primary !== leave.data.staff) continue;
      if (!plan.has(r.key)) plan.set(r.key, { key: r.key, task: r.task, line: r.line, runs: [] });
      const runs = plan.get(r.key).runs;
      const last = runs[runs.length - 1];
      if (last && last.who === r.who && last.how === r.how) last.to = day;
      else runs.push({ from: day, to: day, who: r.who, how: r.how, suggest: r.suggest });
    }
  }
  return [...plan.values()];
}

/** Lines still waiting for a pick on leave now or coming up. */
export function toPick({ staff, tasks, leaves, today }) {
  const out = [];
  for (const leave of leaves) {
    if (leaveStatus(leave, today) === 'past') continue;
    const open = coverPlan({ staff, tasks, leaves, leave, today })
      .filter((p) => p.runs.some((r) => r.how === 'open'));
    if (open.length) out.push({ leave, lines: open });
  }
  return out.sort((a, b) => a.leave.data.from.localeCompare(b.leave.data.from));
}

/**
 * Person by person for one day (from `allocate`'s rows): what each one does (their own lines,
 * and any they cover for someone on leave), what they back up, and — when they're away —
 * who has their lines instead.
 */
export function summarize({ staff, rows, away }) {
  return staff.map((s) => {
    const does = rows.filter((r) => r.who === s.id);
    return {
      id: s.id,
      away: away.has(s.id),
      own: does.filter((r) => r.how === 'primary'),
      covering: does.filter((r) => r.how !== 'primary'),
      secondary: rows.filter((r) => r.who !== s.id && (r.line.secondary || []).includes(s.id)),
      handedOver: rows.filter((r) => r.primary === s.id && r.how !== 'primary'),
    };
  });
}

/**
 * Tasks grouped by how they're split, keeping their order within each group: those with two or
 * more sections first (the same sections together), then one section, then no section, then
 * everyone's tasks.
 */
export function groupBySections(tasks) {
  const secs = (t) => (t.data.lines || []).map((l) => l.section).filter(Boolean);
  const rank = (t) => (t.data.everyone ? 3 : secs(t).length > 1 ? 0 : secs(t).length === 1 ? 1 : 2);
  const firstAt = new Map();
  tasks.forEach((t, i) => { const k = `${rank(t)}|${secs(t).join('/')}`; if (!firstAt.has(k)) firstAt.set(k, i); });
  const key = (t) => `${rank(t)}|${secs(t).join('/')}`;
  return tasks
    .map((t, i) => ({ t, i }))
    .sort((a, b) => rank(a.t) - rank(b.t) || firstAt.get(key(a.t)) - firstAt.get(key(b.t)) || a.i - b.i)
    .map((x) => x.t);
}

/* ------------------------------ editing ------------------------------ */

/** Patches that give everything `fromId` holds to `toId` (primary; secondary too if asked). */
export function handOver(tasks, fromId, toId, { secondary = false } = {}) {
  const patches = [];
  for (const task of tasks) {
    if (task.data.everyone) {
      if (task.data.primary === fromId) patches.push({ id: task.id, data: { ...task.data, primary: toId } });
      continue;
    }
    let changed = false;
    const lines = (task.data.lines || []).map((line) => {
      let next = line;
      if (line.primary === fromId) { next = { ...next, primary: toId }; changed = true; }
      if (secondary && line.secondary?.includes(fromId)) {
        next = { ...next, secondary: [...new Set(line.secondary.map((id) => (id === fromId ? toId : id)))] };
        changed = true;
      }
      // Nobody is their own backup.
      if (next.secondary?.includes(next.primary)) next = { ...next, secondary: next.secondary.filter((id) => id !== next.primary) };
      return next;
    });
    if (changed) patches.push({ id: task.id, data: { ...task.data, lines } });
  }
  return patches;
}

/** What someone holds in the standing allocation. */
export function holdings(tasks, staffId, leadId) {
  const primary = [];
  const secondary = [];
  for (const task of [...tasks].sort(byNo)) {
    for (const line of linesOf(task, leadId)) {
      if (line.primary === staffId) primary.push({ task, line });
      else if (line.secondary?.includes(staffId)) secondary.push({ task, line });
    }
  }
  return { primary, secondary };
}

export const newLineId = () => Math.random().toString(36).slice(2, 9);
