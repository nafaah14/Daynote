/**
 * Work Distribution → Share: the day's allocation as a PDF (A4 portrait), set in Inter (the app's
 * font, converted from @fontsource's latin files; OFL).
 * Page 1: every task, one row per line (section · does it · then · remarks), the task spanning
 * its lines. Then: the summary person by person for the same day. A key at the foot of each page.
 */
import { jsPDF } from 'jspdf';
import { applyPlugin } from 'jspdf-autotable';
import { rangeLabel } from './allocation';
import interRegular from './fonts/Inter-Regular.ttf?inline';
import interSemiBold from './fonts/Inter-SemiBold.ttf?inline';

applyPlugin(jsPDF);

const lineLabel = (r) => `${r.task.title}${r.line.section ? ` · ${r.line.section}` : ''}`;

/** Task groups as plain text: { no, title, remarks, lines: [{ section, doer, then, how }] }. */
export function shareRows(groups, short) {
  return groups.map(({ task, rows }) => {
    const all = rows.find((r) => r.line.everyone);
    return {
      no: task.data.no,
      title: task.title,
      remarks: [all && `All should know · ${short(all.primary)} leads`, task.notes].filter(Boolean).join('. '),
      lines: rows.map((r) => {
        const backups = (r.line.secondary || []).map(short);
        const base = { section: r.line.everyone ? '' : r.line.section || '' };
        if (!r.primary) return { ...base, doer: 'Not assigned', then: backups.join(', '), how: 'open' };
        if (r.how === 'primary') return { ...base, doer: short(r.primary), then: backups.join(', '), how: r.how };
        const away = `${short(r.primary)} on leave`;
        if (!r.who) return { ...base, doer: 'To pick', then: away, how: 'open' };
        return { ...base, doer: short(r.who), then: `${away} · ${r.how === 'secondary' ? 'secondary' : 'covering'}`, how: r.how };
      }),
    };
  });
}

/** `summarize` output as text for the summary page. */
export function summaryRows(people, wd, leaves, day) {
  return people.map((p) => {
    const leave = p.away ? leaves.find((l) => l.data.staff === p.id && l.data.from <= day && day <= (l.data.to || l.data.from)) : null;
    const doing = [...p.own, ...p.covering].sort((a, b) => (a.task.data.no || 0) - (b.task.data.no || 0));
    return {
      name: wd.short(p.id),
      lead: !!wd.byId.get(p.id)?.data.lead,
      away: p.away,
      status: p.away ? `Leave${leave ? ` to ${rangeLabel(leave.data.to)}` : ''}` : 'In',
      own: p.own.length,
      covering: p.covering.length,
      secondary: p.secondary.length,
      tasks: p.away
        ? p.handedOver.map((r) => ({ no: r.task.data.no, text: `${lineLabel(r)}  ->  ${r.who ? wd.short(r.who) : 'to pick'}` }))
        : doing.map((r) => ({ no: r.task.data.no, text: `${lineLabel(r)}${r.how !== 'primary' ? `  (for ${wd.short(r.primary)})` : ''}` })),
      secondaryOn: p.secondary.map((r) => ({ no: r.task.data.no, text: lineLabel(r) })),
    };
  });
}

/* ------------------------------- look -------------------------------- */

const F = 'Inter';
const INK = [34, 33, 44];
const GREY = [118, 117, 130];
const RULE = [224, 222, 232];
const BAND = [76, 68, 128];
const BAND_SUB = [214, 210, 236];
const HEAD = [238, 236, 245];
const HEAD_INK = [60, 54, 100];
const NUM = [104, 92, 168];
const WHITE = [255, 255, 255];
const ZEBRA = [249, 248, 252];
const COVER = [234, 246, 238];
const COVER_INK = [40, 112, 72];
const OPEN = [251, 237, 235];
const OPEN_INK = [168, 62, 52];
const AMBER = [252, 246, 232];
const AMBER_INK = [128, 92, 22];

/** Section colours: [fill, text] — soft tints. */
const SECTION = {
  'M & GM': [[237, 242, 251], [56, 86, 140]],
  M: [[237, 242, 251], [56, 86, 140]],
  GM: [[235, 246, 246], [44, 108, 114]],
  'E & IC': [[251, 245, 233], [136, 98, 38]],
};

const ABBREV = [
  'M & GM: Mechanical and General Maintenance   ·   E & IC: Electrical and Instrumentation & Control   ·   M: Mechanical   ·   GM: General Maintenance',
];

const M = 12;
const b64 = (url) => url.slice(url.indexOf(',') + 1);

function fonts(doc) {
  doc.addFileToVFS('Inter-Regular.ttf', b64(interRegular));
  doc.addFont('Inter-Regular.ttf', F, 'normal');
  doc.addFileToVFS('Inter-SemiBold.ttf', b64(interSemiBold));
  doc.addFont('Inter-SemiBold.ttf', F, 'bold');
}

function band(doc, title, sub, right) {
  const pw = doc.internal.pageSize.getWidth();
  doc.setFillColor(...BAND).rect(0, 0, pw, 25, 'F');
  doc.setFont(F, 'bold').setFontSize(16).setTextColor(...WHITE);
  doc.text(title, M, 12);
  doc.setFont(F, 'normal').setFontSize(10).setTextColor(...BAND_SUB);
  doc.text(sub, M, 18.8);
  if (right) {
    doc.setFont(F, 'bold').setFontSize(9.5).setTextColor(...WHITE);
    doc.text(right, pw - M, 12, { align: 'right' });
  }
}

function footer(doc) {
  const pw = doc.internal.pageSize.getWidth();
  const ph = doc.internal.pageSize.getHeight();
  const pages = doc.internal.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    let y = ph - 16;
    doc.setDrawColor(...RULE).setLineWidth(0.3).line(M, y - 4, pw - M, y - 4);
    let x = M;
    const key = (fill, label) => {
      doc.setFillColor(...fill).setDrawColor(...RULE).setLineWidth(0.2).roundedRect(x, y - 2.7, 4, 3.3, 0.6, 0.6, 'FD');
      doc.setFont(F, 'normal').setFontSize(7.6).setTextColor(...INK);
      doc.text(label, x + 5.5, y);
      x += 5.5 + doc.getTextWidth(label) + 6;
    };
    key(COVER, 'Covered while someone is on leave');
    key(OPEN, 'Still to pick');
    key(AMBER, 'On leave');
    key(SECTION['M & GM'][0], 'M & GM');
    key(SECTION['E & IC'][0], 'E & IC');
    doc.setFontSize(7.2).setTextColor(...GREY);
    y += 4.8;
    doc.text(ABBREV[0], M, y);
    doc.text(`${i} / ${pages}`, pw - M, y, { align: 'right' });
  }
}

/* A list cell (numbered task lines): wrapped here so the numbers line up and wrapped lines indent. */
const NUM_W = 5;
const GAP = 1.8;
function listCell(doc, items, width, fontSize, styles, empty = '–') {
  doc.setFont(F, 'normal').setFontSize(fontSize);
  const list = items.map((it) => ({ no: String(it.no ?? ''), lines: doc.splitTextToSize(it.text, width - NUM_W - GAP) }));
  const text = list.length ? list.flatMap((l) => l.lines).join('\n') : empty;
  return { content: text, list: list.length ? list : null, styles: { fontSize, valign: 'top', ...styles } };
}
function drawList(doc, c) {
  const list = c.cell.raw?.list;
  if (!list) return;
  const k = doc.internal.scaleFactor;
  const fs = c.cell.styles.fontSize / k;
  const lh = fs * doc.getLineHeightFactor();
  const x = c.cell.x + c.cell.padding('left');
  let y = c.cell.y + c.cell.padding('top') + fs * (2 - 1.15);
  doc.setFontSize(c.cell.styles.fontSize);
  for (const it of list) {
    doc.setFont(F, 'bold').setTextColor(...NUM);
    doc.text(it.no, x + NUM_W, y, { align: 'right' });
    doc.setFont(F, 'normal').setTextColor(...c.cell.styles.textColor);
    it.lines.forEach((ln, i) => doc.text(ln, x + NUM_W + GAP, y + i * lh));
    y += it.lines.length * lh;
  }
}

/* The person cell: name (semibold), then "lead · status" smaller and grey. */
function drawPerson(doc, c) {
  const p = c.cell.raw?.person;
  if (!p) return;
  const x = c.cell.x + c.cell.padding('left');
  const y = c.cell.y + c.cell.padding('top');
  doc.setFont(F, 'bold').setFontSize(10).setTextColor(...(p.away ? AMBER_INK : INK));
  doc.text(p.name, x, y + 3.6);
  doc.setFont(F, 'normal').setFontSize(7.8).setTextColor(...(p.away ? AMBER_INK : GREY));
  doc.text([p.lead ? 'Lead' : '', p.status].filter(Boolean).join(' · '), x, y + 7.6);
}

/* A count: the number, and under it a small note (covering). */
function drawCount(doc, c) {
  const n = c.cell.raw?.count;
  if (!n) return;
  const x = c.cell.x + c.cell.width / 2;
  const y = c.cell.y + c.cell.padding('top');
  doc.setFont(F, 'bold').setFontSize(13).setTextColor(...n.ink);
  doc.text(String(n.n), x, y + 4.4, { align: 'center' });
  if (n.sub) {
    doc.setFont(F, 'normal').setFontSize(7.2).setTextColor(...COVER_INK);
    doc.text(n.sub, x, y + 8.2, { align: 'center' });
  }
}

/** The PDF as a Blob, for PdfPreviewScreen. */
/** `parts`: 'both' (tasks, then the summary), 'tasks' or 'people'. */
export function distributionPdf({ title, dayText, filterText, away, groups, people, parts = 'both' }) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  fonts(doc);
  const pw = doc.internal.pageSize.getWidth();
  const inCount = people.filter((p) => !p.away).length;

  const table = (opts) => doc.autoTable({
    margin: { left: M, right: M, top: 12, bottom: 22 },
    theme: 'grid',
    styles: {
      font: F, fontSize: 8.6, textColor: INK, lineColor: RULE, lineWidth: 0.2,
      cellPadding: { top: 1.3, bottom: 1.3, left: 2.2, right: 2.2 }, valign: 'middle', overflow: 'linebreak',
    },
    headStyles: { fillColor: HEAD, textColor: HEAD_INK, fontStyle: 'bold', fontSize: 8.4, cellPadding: { top: 2.4, bottom: 2.4, left: 2.2, right: 2.2 } },
    ...opts,
  });

  if (parts !== 'people') {
    band(doc, title, [dayText, filterText].filter(Boolean).join('  ·  '), `${groups.length} tasks  ·  ${inCount}/${people.length} staff in`);
    let y = 31;
    if (away.length) {
      doc.setFont(F, 'bold').setFontSize(9.2);
      const t = doc.splitTextToSize(`On leave: ${away.join(', ')}`, pw - M * 2 - 8);
      doc.setFillColor(...AMBER).roundedRect(M, y, pw - M * 2, t.length * 4.3 + 3.6, 1.5, 1.5, 'F');
      doc.setTextColor(...AMBER_INK);
      doc.text(t, M + 4, y + 5);
      y += t.length * 4.3 + 6;
    }


    const body = [];
    groups.forEach((g, gi) => {
      const zebra = gi % 2 ? ZEBRA : WHITE;
      g.lines.forEach((l, li) => {
        const row = [];
        const span = { rowSpan: g.lines.length };
        if (li === 0) {
          row.push({ ...span, content: String(g.no ?? ''), styles: { fillColor: zebra, halign: 'center', textColor: NUM, fontStyle: 'bold' } });
          row.push({ ...span, content: g.title, styles: { fillColor: zebra, fontStyle: 'bold' } });
        }
        const [secFill, secInk] = SECTION[l.section] || [zebra, GREY];
        const tone = l.how === 'open' ? [OPEN, OPEN_INK] : l.how !== 'primary' ? [COVER, COVER_INK] : null;
        row.push({ content: l.section || '', styles: { fillColor: secFill, textColor: secInk, fontStyle: 'bold', fontSize: 8, halign: 'center' } });
        row.push({ content: l.doer, styles: { fillColor: tone ? tone[0] : zebra, textColor: tone ? tone[1] : INK, fontStyle: 'bold' } });
        row.push({ content: l.then || '', styles: { fillColor: tone ? tone[0] : zebra, textColor: tone ? tone[1] : GREY, fontSize: 8.2 } });
        if (li === 0) row.push({ ...span, content: g.remarks || '', styles: { fillColor: zebra, textColor: GREY, fontSize: 8 } });
        body.push(row);
      });
    });

    table({
      startY: y,
      head: [['#', 'Task', 'Section', 'Does it', 'Then', 'Remarks']],
      body,
      columnStyles: { 0: { cellWidth: 8 }, 1: { cellWidth: 48 }, 2: { cellWidth: 17 }, 3: { cellWidth: 20 }, 4: { cellWidth: 38 }, 5: { cellWidth: 'auto' } },
    });

  }

  /* ---- summary by person ---- */
  if (parts !== 'tasks') {
    if (parts === 'both') doc.addPage();
    band(doc, 'Summary by person', dayText, `${people.length} staff`);
    const W = { person: 27, n: 18, sec: 20, what: 69 };
    const onW = pw - M * 2 - W.person - W.n - W.sec - W.what;
    const pad = 4.4;
    table({
      startY: 31,
      head: [['Person', 'Primary', 'Secondary', 'What they do', 'Secondary on']],
      body: people.map((p, i) => {
        const fill = p.away ? AMBER : i % 2 ? ZEBRA : WHITE;
        const what = p.away
          ? [{ no: '', text: p.tasks.length ? 'Handed over:' : 'Nothing to hand over' }, ...p.tasks]
          : p.tasks.length ? p.tasks : [{ no: '', text: 'No primary tasks' }];
        return [
          { content: 'x\nx', person: p, styles: { fillColor: fill, valign: 'top', textColor: fill, fontSize: 9.5 } },
          { content: 'x\nx', count: { n: p.own, sub: p.covering ? `+${p.covering} covering` : '', ink: NUM }, styles: { fillColor: fill, valign: 'top', fontSize: 9.5 } },
          { content: 'x\nx', count: { n: p.secondary, sub: '', ink: GREY }, styles: { fillColor: fill, valign: 'top', fontSize: 9.5 } },
          listCell(doc, what, W.what - pad, 8.4, { fillColor: fill, textColor: INK }),
          listCell(doc, p.secondaryOn, onW - pad, 8, { fillColor: fill, textColor: GREY }),
        ];
      }),
      columnStyles: { 0: { cellWidth: W.person }, 1: { cellWidth: W.n }, 2: { cellWidth: W.sec }, 3: { cellWidth: W.what }, 4: { cellWidth: onW } },
      willDrawCell: (c) => { if (c.section === 'body' && (c.cell.raw?.list || c.cell.raw?.person || c.cell.raw?.count)) c.cell.text = []; },
      didDrawCell: (c) => { if (c.section === 'body') { drawList(doc, c); drawPerson(doc, c); drawCount(doc, c); } },
    });

  }

  footer(doc);
  return doc.output('blob');
}
