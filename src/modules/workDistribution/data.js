import { useRepo } from '../../core/db/repo';
import { personOf } from '../../core/people';
import { STAFF_TYPE, TASK_TYPE, LEAVE_TYPE, leadOf, byNo } from './lib/allocation';

const byOrder = (a, b) => (a.data.order || 0) - (b.data.order || 0) || a.title.localeCompare(b.title);

/** Everything the screens read, from the local mirror (no network). */
export function useWorkDist() {
  const repo = useRepo();
  const staff = repo.query({ type: STAFF_TYPE }).sort(byOrder);
  const tasks = repo.query({ type: TASK_TYPE }).sort(byNo);
  const leaves = repo.query({ type: LEAVE_TYPE });
  const byId = new Map(staff.map((s) => [s.id, s]));
  const fullOf = (s) => personOf(repo, s)?.title || s.title;
  return {
    repo, staff, tasks, leaves, byId,
    lead: leadOf(staff),
    /** Short name for chips — "Reesha" — falling back to the Directory name. */
    short: (id) => { const s = byId.get(id); return s ? (s.data.short || fullOf(s)) : 'Nobody'; },
    full: (id) => { const s = byId.get(id); return s ? fullOf(s) : ''; },
    fullOf,
  };
}

export const initial = (name) => (name || '?').trim().charAt(0).toUpperCase();

/** Set (or clear) the pick for one line on one leave. */
export function setPick(repo, leave, key, staffId) {
  const picks = { ...(leave.data.picks || {}) };
  if (staffId) picks[key] = staffId; else delete picks[key];
  repo.update(leave.id, { data: { ...leave.data, picks } });
}
