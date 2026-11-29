import { StudioData } from '../types/studio';
import {
  computeMonthlyReport,
  computeTrackedMinutes,
  countStatusActions,
  daysOverdue,
  formatDateTime,
  formatMinutesAsHours,
  formatMonthHeading,
  formatShortDate,
  getBrandName,
  getDesignerName,
  STATUS_META,
} from './studioUtils';

function sanitizeAscii(input: unknown): string {
  return String(input ?? '')
    .normalize('NFKD')
    .replace(/[—–]/g, '-')
    .replace(/→/g, '->')
    .replace(/[^\x20-\x7E]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapePdfText(input: unknown): string {
  return sanitizeAscii(input)
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function wrapText(text: string, maxChars: number): string[] {
  const clean = sanitizeAscii(text);
  if (!clean) return [''];
  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';
  for (const w of words) {
    if ((current + ' ' + w).trim().length <= maxChars) {
      current = (current + ' ' + w).trim();
    } else {
      if (current) lines.push(current);
      current = w.length > maxChars ? w.slice(0, maxChars) : w;
    }
  }
  if (current) lines.push(current);
  return lines;
}

export function downloadStudioReportPdf(data: StudioData, month: string): void {
  const report = computeMonthlyReport(data, month);
  const studioTitle = sanitizeAscii(data.settings.studioName || 'YARA OFFICIAL');
  const monthLabel = sanitizeAscii(formatMonthHeading(month));
  const generatedAt = sanitizeAscii(new Date().toLocaleString());

  const pages: string[][] = [];
  let currentPage: string[] = [];
  let y = 780;

  const pushNewPage = () => {
    currentPage = [];
    pages.push(currentPage);
    currentPage.push('1 1 1 rg 0 0 595 842 re f');
    currentPage.push('0.06 0.06 0.06 rg 36 776 523 36 re f');
    currentPage.push(
      `BT /F2 13 Tf 1 1 1 rg 48 790 Td (${escapePdfText(studioTitle)} - MONTHLY STUDIO REPORT) Tj ET`
    );
    currentPage.push(
      `BT /F1 8 Tf 0.85 0.85 0.85 rg 420 790 Td (${escapePdfText(monthLabel)}) Tj ET`
    );
    y = 752;
  };

  const ensureSpace = (needed: number) => {
    if (y - needed < 48) {
      pushNewPage();
    }
  };

  const drawText = (x: number, size: number, text: string, bold = false, gray = 0.08) => {
    const font = bold ? '/F2' : '/F1';
    currentPage.push(
      `BT ${font} ${size} Tf ${gray} ${gray} ${gray} rg ${x} ${y} Td (${escapePdfText(text)}) Tj ET`
    );
  };

  const drawRule = () => {
    currentPage.push(`0.82 0.82 0.82 RG 0.6 w 36 ${y} m 559 ${y} l S`);
    y -= 12;
  };

  pushNewPage();

  drawText(36, 8.5, `Generated: ${generatedAt}`, false, 0.35);
  y -= 18;

  // KPI strip
  const kpis = [
    ['Tasks in Month', String(report.tasksInMonth.length)],
    ['Completed', String(report.completedInMonth.length)],
    ['Active / Open', String(report.activeNow)],
    ['Overdue', String(report.overdueNow)],
    ['Tracked Hours', formatMinutesAsHours(report.totalTrackedMinutes)],
  ];
  const boxW = 99;
  kpis.forEach(([label, value], i) => {
    const bx = 36 + i * (boxW + 7);
    currentPage.push(`0.95 0.95 0.95 rg ${bx} ${y - 36} ${boxW} 40 re f`);
    currentPage.push(`0.8 0.8 0.8 RG 0.5 w ${bx} ${y - 36} ${boxW} 40 re S`);
    currentPage.push(
      `BT /F2 13 Tf 0.05 0.05 0.05 rg ${bx + 8} ${y - 16} Td (${escapePdfText(value)}) Tj ET`
    );
    currentPage.push(
      `BT /F1 7.5 Tf 0.35 0.35 0.35 rg ${bx + 8} ${y - 29} Td (${escapePdfText(label)}) Tj ET`
    );
  });
  y -= 56;

  // Designer breakdown
  ensureSpace(60);
  drawText(36, 11, 'DESIGNER WORKLOAD & DUES', true, 0.05);
  y -= 14;
  drawRule();
  for (const row of report.designerRows) {
    ensureSpace(24);
    const line = `${row.designerName}  |  Total: ${row.total}  |  Done: ${row.done}  |  Ongoing: ${row.ongoing}  |  Hold: ${row.hold}  |  Overdue: ${row.overdue}  |  Hours: ${formatMinutesAsHours(row.trackedMinutes)}`;
    drawText(36, 8.5, line, false, 0.12);
    y -= 14;
  }
  y -= 10;

  // Brand breakdown
  ensureSpace(60);
  drawText(36, 11, 'BRAND DELIVERABLES BREAKDOWN', true, 0.05);
  y -= 14;
  drawRule();
  for (const row of report.brandRows) {
    ensureSpace(24);
    const line = `${row.brandName}  |  Total: ${row.total}  |  Done: ${row.done}  |  Active: ${row.active}  |  Overdue: ${row.overdue}  |  Hours: ${formatMinutesAsHours(row.trackedMinutes)}`;
    drawText(36, 8.5, line, false, 0.12);
    y -= 14;
  }
  y -= 12;

  // Task history & updates
  ensureSpace(60);
  drawText(36, 11, 'COMPLETE TASK HISTORY & STATUS LOG', true, 0.05);
  y -= 14;
  drawRule();

  if (report.tasksInMonth.length === 0) {
    drawText(36, 9, 'No tasks recorded for this month.', false, 0.4);
    y -= 16;
  } else {
    for (const t of report.tasksInMonth) {
      const brand = getBrandName(data.brands, t.brandId);
      const designer = getDesignerName(data.designers, t.designerId);
      const statusLabel = STATUS_META[t.status]?.label || t.status;
      const overdue = daysOverdue(t);
      const tracked = formatMinutesAsHours(computeTrackedMinutes(t));
      const { holds, restarts } = countStatusActions(t);
      const lastUpdate = t.updates?.[t.updates.length - 1];

      ensureSpace(64);
      const header = `${brand} - ${t.deliverable} [${statusLabel}${overdue > 0 ? ` / ${overdue}d OVERDUE` : ''}]`;
      drawText(36, 9, header, true, 0.05);
      y -= 12;

      const meta = `Designer: ${designer}  |  Due: ${formatShortDate(t.dueDate)}  |  Assigned: ${formatShortDate(t.createdAt)}  |  Tracked: ${tracked}  |  Holds: ${holds}  |  Restarts: ${restarts}`;
      drawText(42, 8, meta, false, 0.25);
      y -= 11;

      const timeline = `Started: ${formatDateTime(t.firstStartedAt)}  |  Last Held: ${formatDateTime(t.lastHeldAt)}  |  Completed: ${formatDateTime(t.completedAt)}`;
      drawText(42, 7.5, timeline, false, 0.35);
      y -= 11;

      if (lastUpdate) {
        const lines = wrapText(`Latest comment (${lastUpdate.date}): ${lastUpdate.text}`, 95);
        for (const line of lines.slice(0, 2)) {
          ensureSpace(14);
          drawText(42, 7.5, line, false, 0.2);
          y -= 10;
        }
      }
      y -= 6;
    }
  }

  // Build valid minimal PDF document with Helvetica (/F1) & Helvetica-Bold (/F2)
  const objects: string[] = [];
  const addObj = (body: string): number => {
    objects.push(body);
    return objects.length;
  };

  const fontRegularId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const fontBoldId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');
  const pagesPlaceholderId = addObj(''); // filled later

  const pageIds: number[] = [];
  for (const streamLines of pages) {
    const stream = streamLines.join('\n');
    const contentId = addObj(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    const pageId = addObj(
      `<< /Type /Page /Parent ${pagesPlaceholderId} 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${fontRegularId} 0 R /F2 ${fontBoldId} 0 R >> >> /Contents ${contentId} 0 R >>`
    );
    pageIds.push(pageId);
  }

  objects[pagesPlaceholderId - 1] = `<< /Type /Pages /Kids [${pageIds
    .map((id) => `${id} 0 R`)
    .join(' ')}] /Count ${pageIds.length} >>`;

  const catalogId = addObj(`<< /Type /Catalog /Pages ${pagesPlaceholderId} 0 R >>`);

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  objects.forEach((obj, idx) => {
    offsets.push(pdf.length);
    pdf += `${idx + 1} 0 obj\n${obj}\nendobj\n`;
  });

  const xrefOffset = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;

  const blob = new Blob([pdf], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `YARA-Studio-Report-${month}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
