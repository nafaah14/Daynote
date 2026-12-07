/**
 * The Admin Works Distribution sheet (Male Power Generation Department) as it stood when the
 * module was made — loaded once from the empty screen. Staff are keys here; loading turns them
 * into staff records linked to Directory people.
 *
 * Blank rows in the sheet are everyone's tasks (the manager leads). "All (in one drive)" as a
 * secondary became every other admin staff in order; "Engineers" (not admin staff) is a note.
 */

export const SEED_STAFF = [
  { key: 'shifra', name: 'Shifra', designation: 'Manager', lead: true },
  { key: 'reesha', name: 'Reesha' },
  { key: 'siththi', name: 'Siththi' },
  { key: 'mustho', name: 'Mustho' },
];

const one = (primary, secondary = []) => [{ section: '', primary, secondary }];
const bySection = (pairs, secondary = []) => pairs.map(([section, primary]) => ({ section, primary, secondary }));
const MGM_EIC = [['M & GM', 'reesha'], ['E & IC', 'mustho']];

export const SEED_TASKS = [
  { title: 'Food Allowance', lines: bySection(MGM_EIC, ['shifra']) },
  { title: 'Staff related admin works', lines: bySection(MGM_EIC, ['shifra']) },
  { title: 'Leaves (Medical)', lines: one('reesha', ['siththi', 'mustho', 'shifra']), note: 'Secondary: all (in OneDrive).' },
  { title: 'Absent clear', everyone: true },
  { title: 'Tender / Signature', lines: bySection(MGM_EIC) },
  { title: 'Comment sheets', lines: bySection(MGM_EIC) },
  { title: 'Emergency call out', everyone: true },
  { title: 'ERP request', lines: one('siththi', ['reesha']) },
  { title: 'HRMS Roster Entry', everyone: true },
  { title: 'ERP journaling', lines: one('reesha', ['siththi']) },
  { title: 'OT justification', everyone: true },
  { title: 'Petty cash', lines: bySection([['M', 'reesha'], ['GM', 'siththi'], ['E & IC', 'mustho']]) },
  { title: 'Staff nomination and RSVP', everyone: true },
  { title: 'HRMS WS/FA', everyone: true },
  { title: 'Monthly Report', lines: one('shifra', ['mustho', 'reesha']), note: 'Engineers contribute too.' },
  { title: 'Uniform / PPE admin works', lines: one('shifra') },
  { title: 'Emnet', lines: one('shifra') },
  { title: 'Miscellaneous', lines: one('shifra') },
  { title: 'Training forms', everyone: true },
  { title: 'Procurement communication focal point', everyone: true },
  { title: 'Admins Teams Planner', lines: one('shifra') },
  { title: 'Attendance reports', everyone: true },
  { title: 'First aid', lines: one('siththi') },
];

/**
 * Records to write for the seed: staff (one per key, linked to `personFor(seed)` — a Directory
 * person found or made by the caller) and tasks with lines pointing at those staff records.
 */
export function seedRecords({ draft, personFor, newLineId }) {
  const ids = {};
  const staff = SEED_STAFF.map((s, i) => {
    const person = personFor(s);
    const rec = draft('workdist.staff', {
      title: person?.title || s.name,
      links: person ? [{ rel: 'person', id: person.id }] : [],
      data: { short: s.name, lead: !!s.lead, order: i + 1 },
    });
    ids[s.key] = rec.id;
    return rec;
  });
  const tasks = SEED_TASKS.map((t, i) => draft('workdist.task', {
    title: t.title,
    notes: t.note || '',
    data: {
      no: i + 1,
      everyone: !!t.everyone,
      lines: (t.lines || []).map((l) => ({
        id: newLineId(), section: l.section, primary: ids[l.primary], secondary: l.secondary.map((k) => ids[k]),
      })),
    },
  }));
  return [...staff, ...tasks];
}
