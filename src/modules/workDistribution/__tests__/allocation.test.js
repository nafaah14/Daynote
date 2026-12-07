import { describe, it, expect } from 'vitest';
import {
  allocate, summarize, groupBySections, coverPlan, toPick, handOver, holdings, addDays, daysBetween, leaveStatus,
} from '../lib/allocation';
import { seedRecords, SEED_TASKS } from '../lib/seed';

let n = 0;
const draft = (type, fields) => ({ id: `${type}-${++n}`, type, links: [], notes: '', data: {}, ...fields });
const records = seedRecords({ draft, personFor: () => null, newLineId: () => `l${++n}` });
const staff = records.filter((r) => r.type === 'workdist.staff');
const tasks = records.filter((r) => r.type === 'workdist.task');
const id = Object.fromEntries(staff.map((s) => [s.data.short.toLowerCase(), s.id]));
const task = (title) => tasks.find((t) => t.title === title);
const leave = (who, from, to, picks = {}) => ({ id: `lv-${who}-${from}`, data: { staff: id[who], from, to, picks } });

const DAY = '2026-12-10';
const rowsFor = (title, leaves, day = DAY) => allocate({ staff, tasks, leaves, day }).rows.filter((r) => r.task.title === title);

describe('seed', () => {
  it('loads every row of the sheet with the right people', () => {
    expect(tasks).toHaveLength(SEED_TASKS.length);
    expect(tasks.filter((t) => t.data.everyone)).toHaveLength(9);
    const petty = task('Petty cash').data.lines.map((l) => [l.section, l.primary]);
    expect(petty).toEqual([['M', id.reesha], ['GM', id.siththi], ['E & IC', id.mustho]]);
  });
});

describe('allocate', () => {
  it('everyone is in: primaries, and the lead holds everyone tasks', () => {
    const { rows, load } = allocate({ staff, tasks, leaves: [], day: DAY });
    expect(rows.every((r) => r.how === 'primary')).toBe(true);
    expect(rowsFor('Absent clear', [])[0].who).toBe(id.shifra);
    expect(load.get(id.shifra)).toBe(9 + 5); // everyone tasks + her own
  });

  it('primary on leave → first secondary who is in', () => {
    const [r] = rowsFor('ERP journaling', [leave('reesha', DAY, DAY)]);
    expect(r).toMatchObject({ who: id.siththi, how: 'secondary' });
  });

  it('skips a secondary who is also away', () => {
    const [r] = rowsFor('Monthly Report', [leave('shifra', DAY, DAY), leave('mustho', DAY, DAY)]);
    expect(r).toMatchObject({ who: id.reesha, how: 'secondary' });
  });

  it('no secondary → open, suggesting the lead', () => {
    const [mgm] = rowsFor('Tender / Signature', [leave('reesha', DAY, DAY)]);
    expect(mgm).toMatchObject({ who: null, how: 'open', suggest: id.shifra });
  });

  it('lead away → everyone tasks open, suggesting whoever has least', () => {
    const rows = rowsFor('Absent clear', [leave('shifra', DAY, DAY)]);
    expect(rows[0].how).toBe('open');
    // Siththi holds 3 lines (ERP request, Petty cash GM, First aid) — the fewest.
    expect(rows[0].suggest).toBe(id.siththi);
  });

  it('a pick on the leave wins over the secondary, and only while that person is in', () => {
    const picks = { [`${task('ERP journaling').id}:${task('ERP journaling').data.lines[0].id}`]: id.mustho };
    expect(rowsFor('ERP journaling', [leave('reesha', DAY, DAY, picks)])[0]).toMatchObject({ who: id.mustho, how: 'picked' });
    expect(rowsFor('ERP journaling', [leave('reesha', DAY, DAY, picks), leave('mustho', DAY, DAY)])[0])
      .toMatchObject({ who: id.siththi, how: 'secondary' });
  });

  it('back to normal once the leave is over', () => {
    expect(rowsFor('ERP journaling', [leave('reesha', DAY, DAY)], addDays(DAY, 1))[0].how).toBe('primary');
  });
});

describe('coverPlan / toPick', () => {
  it('splits a line into runs when cover changes during the leave', () => {
    const long = leave('reesha', '2026-12-10', '2026-12-14');
    const plan = coverPlan({ staff, tasks, leaves: [long, leave('siththi', '2026-12-12', '2026-12-13')], leave: long, today: '2026-12-01' });
    const erp = plan.find((p) => p.task.title === 'ERP journaling');
    expect(erp.runs.map((r) => [r.from, r.to, r.how])).toEqual([
      ['2026-12-10', '2026-12-11', 'secondary'],
      ['2026-12-12', '2026-12-13', 'open'],
      ['2026-12-14', '2026-12-14', 'secondary'],
    ]);
  });

  it('lists only lines that still need a pick, and not past leave', () => {
    const now = leave('reesha', '2026-12-10', '2026-12-11');
    const old = leave('mustho', '2026-11-01', '2026-11-02');
    const out = toPick({ staff, tasks, leaves: [now, old], today: '2026-12-09' });
    expect(out).toHaveLength(1);
    expect(out[0].lines.map((p) => `${p.task.title} ${p.line.section}`).sort())
      .toEqual(['Comment sheets M & GM', 'Petty cash M', 'Tender / Signature M & GM']);
  });
});

describe('handOver / holdings', () => {
  it('moves primary lines, and secondary ones when asked, without duplicates', () => {
    const patches = handOver(tasks, id.reesha, id.siththi, { secondary: true });
    const erp = patches.find((p) => p.id === task('ERP journaling').id);
    expect(erp.data.lines[0]).toMatchObject({ primary: id.siththi, secondary: [] });
    const req = patches.find((p) => p.id === task('ERP request').id);
    expect(req.data.lines[0]).toMatchObject({ primary: id.siththi, secondary: [] });
  });

  it('counts what someone holds', () => {
    const h = holdings(tasks, id.mustho, id.shifra);
    expect(h.primary.length).toBe(5);
    expect(h.secondary.map((x) => x.task.title)).toEqual(['Leaves (Medical)', 'Monthly Report']);
  });
});

describe('days', () => {
  it('walks ranges and months', () => {
    expect(daysBetween('2026-12-30', '2027-01-02')).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
    expect(leaveStatus({ data: { from: '2026-12-01', to: '2026-12-03' } }, '2026-12-03')).toBe('now');
  });
});

describe('everyone tasks', () => {
  it('lead by default, or the primary picked for the task', () => {
    expect(rowsFor('Absent clear', [])[0].who).toBe(id.shifra);
    const t = { ...task('Absent clear'), data: { ...task('Absent clear').data, primary: id.siththi } };
    const { rows } = allocate({ staff, tasks: tasks.map((x) => (x.id === t.id ? t : x)), leaves: [], day: DAY });
    expect(rows.find((r) => r.task.id === t.id)).toMatchObject({ who: id.siththi, how: 'primary' });
  });

  it("a hand-over moves an everyone task's own primary too", () => {
    const t = { ...task('Absent clear'), data: { ...task('Absent clear').data, primary: id.siththi } };
    expect(handOver([t], id.siththi, id.mustho)).toEqual([{ id: t.id, data: { ...t.data, primary: id.mustho } }]);
  });
});

describe('summarize', () => {
  it('counts primary / secondary per person, and follows leave', () => {
    const day = (leaves) => {
      const { rows, away } = allocate({ staff, tasks, leaves, day: DAY });
      return Object.fromEntries(summarize({ staff, rows, away }).map((p) => [p.id, p]));
    };
    const all = day([]);
    const lines = allocate({ staff, tasks, leaves: [], day: DAY }).rows.length;
    expect(Object.values(all).reduce((n, p) => n + p.own.length, 0)).toBe(lines);
    expect(all[id.reesha].covering).toHaveLength(0);

    const off = day([leave('reesha', DAY, DAY)]);
    expect(off[id.reesha].away).toBe(true);
    expect(off[id.reesha].own).toHaveLength(0);
    expect(off[id.reesha].handedOver).toHaveLength(all[id.reesha].own.length);
    expect(off[id.siththi].covering.map((r) => r.task.title)).toContain('ERP journaling');
    expect(off[id.siththi].secondary.some((r) => r.task.title === 'ERP journaling')).toBe(false);
  });
});

describe('groupBySections', () => {
  it('two-section tasks first (same sections together), then one, none, everyone', () => {
    const out = groupBySections(tasks);
    const kinds = out.map((t) => (t.data.everyone ? 3 : Math.min(2, (t.data.lines || []).filter((l) => l.section).length) === 0 ? 2 : (t.data.lines || []).filter((l) => l.section).length > 1 ? 0 : 1));
    expect([...kinds].sort()).toEqual(kinds);
    expect(out).toHaveLength(tasks.length);
    expect(out.slice(0, 4).map((t) => t.title)).toEqual(['Food Allowance', 'Staff related admin works', 'Tender / Signature', 'Comment sheets']);
  });
});
