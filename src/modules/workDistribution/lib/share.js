/**
 * Work Distribution → Share: the day's allocation as a PDF (A4 portrait).
 * Page 1: every task, one row per line (section · does it · then · remarks), the task spanning
 * its lines. Then: the summary person by person for the same day. A key at the foot of each page.
 */
import { jsPDF } from 'jspdf';
import { applyPlugin } from 'jspdf-autotable';
import { rangeLabel } from './allocation';

applyPlugin(jsPDF);

const lineLabel = (r) => `${r.task.title}${r.line.section ? ` · ${r.line.section}` : ''}`;

/** Task groups as plain text: { no, title, remarks, lines: [{ section, everyone, doer, then, how }] }. */
export function shareRows(groups, short) {
  return groups.map(({ task, rows }) => ({
    no: task.data.no,
    title: task.title,
    remarks: task.notes || '',
    lines: rows.map((r) => {
      const backups = (r.line.secondary || []).map(short);
      const base = { section: r.line.everyone ? 'Everyone' : r.line.section || '', everyone: !!r.line.everyone };
      if (!r.primary) return { ...base, doer: 'Not assigned', then: backups.join(', '), how: 'open' };
      if (r.how === 'primary') return { ...base, doer: short(r.primary), then: r.line.everyone ? 'All should know · leads' : backups.join(', '), how: r.how };
      const away = `${short(r.primary)} on leave`;
      if (!r.who) return { ...base, doer: 'To pick', then: away, how: 'open' };
      return { ...base, doer: short(r.who), then: `${away} · ${r.how === 'secondary' ? 'secondary' : 'covering'}`, how: r.how };
    }),
  }));
}

/** `summarize` output as text for the summary page. */
export function summaryRows(people, wd, leaves, day) {
  return people.map((p) => {
    const leave = p.away ? leaves.find((l) => l.data.staff === p.id && l.data.from <= day && day <= (l.data.to || l.data.from)) : null;
    const doing = [...p.own, ...p.covering].sort((a, b) => (a.task.data.no || 0) - (b.task.data.no || 0));
    return {
      name: wd.short(p.id),
      full: wd.full(p.id),
      lead: !!wd.byId.get(p.id)?.data.lead,
      away: p.away,
      status: p.away ? `On leave${leave ? ` to ${rangeLabel(leave.data.to)}` : ''}` : 'In',
      own: p.own.length,
      covering: p.covering.length,
      secondary: p.secondary.length,
      tasks: p.away
        ? p.handedOver.map((r) => `${r.task.data.no}. ${lineLabel(r)}  ->  ${r.who ? wd.short(r.who) : 'to pick'}`)
        : doing.map((r) => `${r.task.data.no}. ${lineLabel(r)}${r.how !== 'primary' ? `  (for ${wd.short(r.primary)})` : ''}`),
      secondaryOn: p.secondary.map((r) => `${r.task.data.no}. ${lineLabel(r)}`),
    };
  });
}

/* ------------------------------- look -------------------------------- */

const INK = [28, 26, 40];
const GREY = [112, 110, 126];
const RULE = [214, 211, 226];
const BRAND = [92, 72, 182];
const BRAND_DARK = [52, 42, 104];
const WHITE = [255, 255, 255];
const ZEBRA = [247, 246, 252];
const COVER = [220, 243, 229];
const COVER_INK = [22, 110, 60];
const OPEN = [252, 225, 222];
const OPEN_INK = [176, 40, 30];
const AMBER = [253, 241, 214];
const AMBER_INK = [120, 76, 0];

/** Section colours: [fill, text]. */
const SECTION = {
  'M & GM': [[223, 234, 253], [32, 70, 150]],
  M: [[223, 234, 253], [32, 70, 150]],
  GM: [[219, 242, 244], [16, 104, 112]],
  'E & IC': [[253, 238, 210], [146, 88, 6]],
  Everyone: [[236, 230, 253], [92, 60, 180]],
};

const ABBREV = [
  'M & GM: Mechanical and General Maintenance   ·   E & IC: Electrical and Instrumentation & Control   ·   M: Mechanical   ·   GM: General Maintenance',
  'Everyone: every staff member should know the task; the person named leads it.',
];

const M = 12;

function band(doc, title, sub, right) {
  const pw = doc.internal.pageSize.getWidth();
  doc.setFillColor(...BRAND).rect(0, 0, pw, 26, 'F');
  doc.setFont('helvetica', 'bold').setFontSize(17).setTextColor(...WHITE);
  doc.text(title, M, 12.5);
  doc.setFont('helvetica', 'normal').setFontSize(10.5).setTextColor(228, 222, 250);
  doc.text(sub, M, 19.5);
  if (right) {
    doc.setFont('helvetica', 'bold').setFontSize(10).setTextColor(...WHITE);
    doc.text(right, pw - M, 12.5, { align: 'right' });
  }
}

function footer(doc) {
  const pw = doc.internal.pageSize.getWidth();
  const ph = doc.internal.pageSize.getHeight();
  const pages = doc.internal.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    let y = ph - 19;
    doc.setDrawColor(...RULE).setLineWidth(0.3).line(M, y - 4, pw - M, y - 4);
    let x = M;
    const key = (fill, label) => {
      doc.setFillColor(...fill).roundedRect(x, y - 2.7, 4, 3.3, 0.6, 0.6, 'F');
      doc.setFont('helvetica', 'normal').setFontSize(7.8).setTextColor(...INK);
      doc.text(label, x + 5.5, y);
      x += 5.5 + doc.getTextWidth(label) + 6;
    };
    key(COVER, 'Covered while someone is on leave');
    key(OPEN, 'Still to pick');
    key(AMBER, 'On leave');
    for (const name of ['M & GM', 'E & IC', 'Everyone']) key(SECTION[name][0], name);
    doc.setFontSize(7.3).setTextColor(...GREY);
    y += 4.6;
    doc.text(ABBREV[0], M, y);
    doc.text(ABBREV[1], M, y + 3.7);
    doc.text(`Page ${i} of ${pages}`, pw - M, y + 3.7, { align: 'right' });
  }
}

/** The PDF as a Blob, for PdfPreviewScreen. */
export function distributionPdf({ title, dayText, filterText, away, groups, people }) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const pw = doc.internal.pageSize.getWidth();
  const inCount = people.filter((p) => !p.away).length;

  band(doc, title, [dayText, filterText].filter(Boolean).join('  ·  '), `${groups.length} tasks  ·  ${inCount}/${people.length} staff in`);
  let y = 31;
  if (away.length) {
    const t = doc.splitTextToSize(`On leave: ${away.join(', ')}`, pw - M * 2 - 8);
    doc.setFillColor(...AMBER).roundedRect(M, y, pw - M * 2, t.length * 4.4 + 3.6, 1.5, 1.5, 'F');
    doc.setFont('helvetica', 'bold').setFontSize(9.5).setTextColor(...AMBER_INK);
    doc.text(t, M + 4, y + 5);
    y += t.length * 4.4 + 6;
  }

  const body = [];
  groups.forEach((g, gi) => {
    const zebra = gi % 2 ? ZEBRA : WHITE;
    g.lines.forEach((l, li) => {
      const row = [];
      const span = { rowSpan: g.lines.length };
      if (li === 0) {
        row.push({ ...span, content: String(g.no ?? ''), styles: { fillColor: zebra, halign: 'center', textColor: BRAND, fontStyle: 'bold' } });
        row.push({ ...span, content: g.title, styles: { fillColor: zebra, fontStyle: 'bold' } });
      }
      const [secFill, secInk] = SECTION[l.section] || [zebra, GREY];
      const tone = l.how === 'open' ? [OPEN, OPEN_INK] : l.how !== 'primary' ? [COVER, COVER_INK] : null;
      row.push({ content: l.section || '–', styles: { fillColor: secFill, textColor: secInk, fontStyle: l.section ? 'bold' : 'normal', fontSize: 8.2, halign: 'center' } });
      row.push({ content: l.doer, styles: { fillColor: tone ? tone[0] : zebra, textColor: tone ? tone[1] : INK, fontStyle: 'bold' } });
      row.push({ content: l.then || '–', styles: { fillColor: tone ? tone[0] : zebra, textColor: tone ? tone[1] : GREY, fontSize: 8.2 } });
      if (li === 0) row.push({ ...span, content: g.remarks || '', styles: { fillColor: zebra, textColor: GREY, fontStyle: 'italic', fontSize: 8.2 } });
      body.push(row);
    });
  });

  const table = (opts) => doc.autoTable({
    margin: { left: M, right: M, top: 12, bottom: 27 },
    theme: 'grid',
    styles: {
      font: 'helvetica', fontSize: 9, textColor: INK, lineColor: RULE, lineWidth: 0.2,
      cellPadding: { top: 1.45, bottom: 1.45, left: 2, right: 2 }, valign: 'middle', overflow: 'linebreak',
    },
    headStyles: { fillColor: BRAND_DARK, textColor: WHITE, fontStyle: 'bold', fontSize: 8.6, cellPadding: 2.2 },
    ...opts,
  });

  table({
    startY: y,
    head: [['#', 'Task', 'Section', 'Does it', 'Then', 'Remarks']],
    body,
    columnStyles: { 0: { cellWidth: 8 }, 1: { cellWidth: 48 }, 2: { cellWidth: 19 }, 3: { cellWidth: 21 }, 4: { cellWidth: 50 }, 5: { cellWidth: 'auto' } },
  });

  /* ---- summary by person ---- */
  doc.addPage();
  band(doc, 'Summary by person', dayText, `${people.length} staff`);
  table({
    startY: 31,
    head: [['Person', 'Primary', 'Secondary', 'What they do', 'Secondary on']],
    body: people.map((p, i) => {
      const fill = p.away ? AMBER : i % 2 ? ZEBRA : WHITE;
      return [
        { content: `${p.name}${p.lead ? '  (lead)' : ''}\n${p.full && p.full !== p.name ? `${p.full}\n` : ''}${p.status}`, styles: { fillColor: fill, fontStyle: 'bold', textColor: p.away ? AMBER_INK : INK, valign: 'top' } },
        { content: `${p.own}${p.covering ? `\n+${p.covering} cover` : ''}`, styles: { fillColor: fill, halign: 'center', fontStyle: 'bold', fontSize: p.covering ? 10 : 15, textColor: BRAND } },
        { content: String(p.secondary), styles: { fillColor: fill, halign: 'center', fontStyle: 'bold', fontSize: 15, textColor: GREY } },
        { content: p.away ? (p.tasks.length ? `Handed over:\n${p.tasks.join('\n')}` : 'Nothing to hand over') : p.tasks.join('\n') || 'No primary tasks', styles: { fillColor: fill, fontSize: 8.3, valign: 'top' } },
        { content: p.secondaryOn.join('\n') || '–', styles: { fillColor: fill, fontSize: 7.8, textColor: GREY, valign: 'top' } },
      ];
    }),
    columnStyles: { 0: { cellWidth: 32 }, 1: { cellWidth: 21 }, 2: { cellWidth: 23 }, 3: { cellWidth: 64 }, 4: { cellWidth: 'auto' } },
  });

  footer(doc);
  return doc.output('blob');
}
