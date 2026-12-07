/**
 * Work Distribution → Share: the day's allocation as a table, the same on screen (as text)
 * and in the PDF (A4 portrait, one row per line, the task spanning its lines).
 */
import { jsPDF } from 'jspdf';
import { applyPlugin } from 'jspdf-autotable';

applyPlugin(jsPDF);

/** Task groups as plain text: { no, title, notes, lines: [{ section, doer, then, how }] }. */
export function shareRows(groups, short) {
  return groups.map(({ task, rows }) => ({
    no: task.data.no,
    title: task.title,
    notes: task.notes || '',
    lines: rows.map((r) => {
      const backups = (r.line.secondary || []).map(short);
      const section = r.line.everyone ? 'Everyone (lead)' : r.line.section || '';
      if (!r.primary) return { section, doer: 'Not assigned', then: backups.join(', '), how: 'open' };
      if (r.how === 'primary') return { section, doer: short(r.primary), then: backups.join(', '), how: r.how };
      const away = `${short(r.primary)} on leave`;
      if (!r.who) return { section, doer: 'To pick', then: away, how: r.how };
      return { section, doer: short(r.who), then: `${away} · ${r.how === 'secondary' ? 'secondary' : 'covering'}`, how: r.how };
    }),
  }));
}

const INK = [20, 20, 24];
const GREY = [110, 110, 118];
const RULE = [200, 200, 206];
const HEAD = [236, 233, 246];
const ZEBRA = [248, 247, 251];
const COVER = [222, 242, 230];
const OPEN = [251, 226, 224];

/** The PDF as a Blob, for PdfPreviewScreen. `away` = text like "Reesha (to 14 Dec)". */
export function distributionPdf({ title, dayText, filterText, away, groups }) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const pw = doc.internal.pageSize.getWidth();
  const M = 14;

  doc.setFont('helvetica', 'bold').setFontSize(15).setTextColor(...INK);
  doc.text(title, M, 18);
  doc.setFont('helvetica', 'normal').setFontSize(10.5).setTextColor(...GREY);
  doc.text([dayText, filterText].filter(Boolean).join(' · '), M, 24.5);
  let y = 30;
  if (away.length) {
    doc.setTextColor(...INK);
    const t = doc.splitTextToSize(`On leave: ${away.join(', ')}`, pw - M * 2);
    doc.text(t, M, y);
    y += t.length * 4.6 + 1;
  }

  const body = [];
  groups.forEach((g, gi) => {
    g.lines.forEach((l, li) => {
      const fill = l.how === 'open' ? OPEN : l.how !== 'primary' ? COVER : gi % 2 ? ZEBRA : [255, 255, 255];
      const row = [];
      if (li === 0) {
        const span = { rowSpan: g.lines.length, styles: { fillColor: gi % 2 ? ZEBRA : [255, 255, 255] } };
        row.push({ ...span, content: String(g.no ?? ''), styles: { ...span.styles, halign: 'center', textColor: GREY } });
        row.push({ ...span, content: g.notes ? `${g.title}\n${g.notes}` : g.title, styles: { ...span.styles, fontStyle: 'bold' } });
      }
      row.push({ content: l.section || '–', styles: { fillColor: fill, textColor: l.section ? INK : GREY } });
      row.push({ content: l.doer, styles: { fillColor: fill, fontStyle: 'bold' } });
      row.push({ content: l.then || '–', styles: { fillColor: fill, textColor: GREY } });
      body.push(row);
    });
  });

  doc.autoTable({
    startY: y + 2,
    margin: { left: M, right: M, bottom: 16 },
    theme: 'grid',
    head: [['#', 'Task', 'Section', 'Does it', 'Then']],
    body,
    styles: {
      font: 'helvetica', fontSize: 9, textColor: INK, lineColor: RULE, lineWidth: 0.2,
      cellPadding: { top: 1.35, bottom: 1.35, left: 2, right: 2 }, valign: 'middle', overflow: 'linebreak',
    },
    headStyles: { fillColor: HEAD, textColor: INK, fontStyle: 'bold', fontSize: 9 },
    columnStyles: { 0: { cellWidth: 9 }, 1: { cellWidth: 60 }, 2: { cellWidth: 30 }, 3: { cellWidth: 28 }, 4: { cellWidth: 'auto' } },
  });

  const pages = doc.internal.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setFont('helvetica', 'normal').setFontSize(8).setTextColor(...GREY);
    doc.text(`Shaded: covered while someone is on leave · red: still to pick${pages > 1 ? ` · page ${i} of ${pages}` : ''}`, M, doc.internal.pageSize.getHeight() - 8);
  }
  return doc.output('blob');
}
