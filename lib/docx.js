// Editable Word (.docx) copy of a Jetpace certificate, laid out like the PDF: one section
// per certificate page, letterhead in the page header/footer, the same tables, and the
// stamp, UUC box and sign-off fixed near the foot of each page. Built from the certificate
// data (lib/certificate.js), not converted from the PDF, so nothing reflows between pages.

import {
  AlignmentType, BorderStyle, Document, Footer, Header, HeightRule, HorizontalPositionRelativeFrom,
  ImageRun, Packer, Paragraph, ShadingType, Table, TableAnchorType, TableCell, TableLayoutType,
  TableRow, TextRun, UnderlineType, VerticalAlign, VerticalPositionRelativeFrom, WidthType,
} from 'docx';
import { buildDocument } from './certificate.js';
import { letterheadBuffers } from './templates.js';

const MM_TWIP = 56.692;
const MM_PX = 3.7795; // 96 dpi
const MM_EMU = 36000;
const twip = (mm) => Math.round(mm * MM_TWIP);
const px = (mm) => Math.round(mm * MM_PX);
const mmOf = (v, fallback) => (v ? parseFloat(String(v)) : fallback);

const PAGE_W = 210;
const PAGE_H = 297;
const FONT = 'Arial';

const NONE = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' };
const NO_BORDERS = { top: NONE, bottom: NONE, left: NONE, right: NONE, insideHorizontal: NONE, insideVertical: NONE };
const line = (color, size = 4) => ({ style: BorderStyle.SINGLE, size, color });
const boxBorders = (color, size) => ({ top: line(color, size), bottom: line(color, size), left: line(color, size), right: line(color, size) });

function runs(text, opts = {}) {
  const parts = String(text ?? '').split('\n');
  return parts.map((t, i) => new TextRun({ text: t, break: i > 0 ? 1 : undefined, font: FONT, ...opts }));
}

function para(text, { size = 21, bold = false, underline = false, align = AlignmentType.LEFT, before = 0, after = 0 } = {}) {
  return new Paragraph({
    alignment: align,
    spacing: { before, after },
    children: runs(text, { size, bold, underline: underline ? { type: UnderlineType.SINGLE } : undefined }),
  });
}

function cell(children, { width, shade, borders, colSpan, rowSpan, vAlign = VerticalAlign.CENTER, margins } = {}) {
  return new TableCell({
    children,
    width: width ? { size: width, type: WidthType.DXA } : undefined,
    shading: shade ? { type: ShadingType.CLEAR, color: 'auto', fill: shade } : undefined,
    borders,
    columnSpan: colSpan > 1 ? colSpan : undefined,
    rowSpan: rowSpan > 1 ? rowSpan : undefined,
    verticalAlign: vAlign,
    margins: margins ?? { top: 40, bottom: 40, left: 80, right: 80 },
  });
}

// Two label/value pairs per row, borderless, same column positions as the PDF.
function gridTable(block, contentW, compact) {
  const w = [0.19, 0.30, 0.23, 0.28].map((f) => Math.round(contentW * f));
  const pad = compact ? 20 : 50;
  const rows = block.rows.map((row) => new TableRow({
    children: [0, 1].flatMap((i) => {
      const c = row[i];
      const label = c?.label ?? '';
      const value = c && (c.label || c.value) ? `${c.label ? ': ' : ''}${c.value}` : '';
      return [
        cell([para(label, { bold: true })], { width: w[i * 2], borders: NO_BORDERS, vAlign: VerticalAlign.TOP, margins: { top: pad, bottom: pad, left: 40, right: 40 } }),
        cell([para(value)], { width: w[i * 2 + 1], borders: NO_BORDERS, vAlign: VerticalAlign.TOP, margins: { top: pad, bottom: pad, left: 40, right: 40 } }),
      ];
    }),
  }));
  return new Table({ rows, width: { size: contentW, type: WidthType.DXA }, columnWidths: w, layout: TableLayoutType.FIXED, borders: NO_BORDERS });
}

// A results table built by certificate.js: caption, optional RANGE row, header rows, body.
function dataTable(tb, contentW, colWidths) {
  const n = tb.columnCount;
  const widths = columnWidths(colWidths, n, contentW);
  const grey = boxBorders('E1E1E1', 6);
  const rows = [];
  if (tb.caption) {
    rows.push(new TableRow({ children: [cell([para(tb.caption, { size: 26, bold: true, underline: true, align: AlignmentType.CENTER })], { colSpan: n, shade: 'D9D9D9', borders: boxBorders('D9D9D9', 6) })] }));
  }
  if (tb.range) {
    rows.push(new TableRow({ children: [cell([para(`RANGE:  ${tb.range}`, { bold: true, align: AlignmentType.CENTER })], { colSpan: n, shade: 'F0F0F0', borders: grey })] }));
  }
  for (const hr of tb.headerRows) {
    rows.push(new TableRow({
      tableHeader: false,
      children: hr.map((hcell) => cell([para(hcell.label, { bold: true, align: AlignmentType.CENTER })], { colSpan: hcell.colspan, rowSpan: hcell.rowspan, shade: 'F0F0F0', borders: grey })),
    }));
  }
  for (const row of tb.rows) {
    rows.push(new TableRow({
      children: row.cells.filter((c) => !c.skip).map((c) => cell([para(c.text, { size: 20, align: AlignmentType.CENTER })], { rowSpan: c.rowspan, borders: grey })),
    }));
  }
  return new Table({ rows, width: { size: contentW, type: WidthType.DXA }, columnWidths: widths, layout: TableLayoutType.FIXED });
}

// Column widths: "36%" style widths from the template where given, the rest shared equally.
function columnWidths(given, n, total) {
  const fixed = given.map((w) => (w && String(w).endsWith('%') ? Math.round(total * parseFloat(w) / 100) : null));
  const left = total - fixed.reduce((a, b) => a + (b ?? 0), 0);
  const free = fixed.filter((f) => f === null).length;
  return Array.from({ length: n }, (_, i) => fixed[i] ?? Math.round(left / Math.max(free, 1)));
}

function floatingImage(data, wMm, hMm, xMm, yMm, behind = false) {
  return new ImageRun({
    type: 'png',
    data,
    transformation: { width: px(wMm), height: px(hMm) },
    floating: {
      horizontalPosition: { relative: HorizontalPositionRelativeFrom.PAGE, offset: Math.round(xMm * MM_EMU) },
      verticalPosition: { relative: VerticalPositionRelativeFrom.PAGE, offset: Math.round(yMm * MM_EMU) },
      behindDocument: behind,
      allowOverlap: true,
    },
  });
}

function pngSize(buf) {
  // PNG IHDR: width at byte 16, height at byte 20.
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
}

// Sign-off box and the row above it (UUC box left, stamp right), fixed near the page foot.
function footBlock(page, block, lh, options, margin, compact) {
  const contentW = twip(PAGE_W - margin.left - margin.right);
  const rowH = 6.6;
  const signRows = block.rows.length;
  const signTop = PAGE_H - margin.bottom - signRows * rowH - 2.5;
  const out = [];

  const w = [0.19, 0.31, 0.19, 0.31].map((f) => Math.round(contentW * f));
  const dark = boxBorders('444444', 6);
  const signoff = new Table({
    width: { size: contentW, type: WidthType.DXA },
    columnWidths: w,
    layout: TableLayoutType.FIXED,
    float: {
      horizontalAnchor: TableAnchorType.PAGE,
      verticalAnchor: TableAnchorType.PAGE,
      absoluteHorizontalPosition: twip(margin.left),
      absoluteVerticalPosition: twip(signTop),
    },
    rows: block.rows.map((row) => new TableRow({
      height: { value: twip(rowH), rule: HeightRule.ATLEAST },
      children: [0, 1].flatMap((i) => {
        const c = row[i] ?? { label: '', value: '' };
        return [
          cell([para(c.label, { size: 22, bold: true })], { width: w[i * 2], shade: 'ECEEED', borders: dark }),
          cell([para(c.label ? `: ${c.value}` : '', { size: 22 })], { width: w[i * 2 + 1], shade: 'ECEEED', borders: dark }),
        ];
      }),
    })),
  });

  if (options.uuc && options.uucLines.length) {
    const uucRowH = 8.6;
    const uucH = (options.uucLines.length + 1) * uucRowH;
    const uw = Math.round(twip(PAGE_W - margin.left - margin.right) * 0.46);
    const black = boxBorders('000000', 6);
    out.push(new Table({
      width: { size: uw, type: WidthType.DXA },
      columnWidths: [Math.round(uw * 0.6), Math.round(uw * 0.4)],
      layout: TableLayoutType.FIXED,
      float: {
        horizontalAnchor: TableAnchorType.PAGE,
        verticalAnchor: TableAnchorType.PAGE,
        absoluteHorizontalPosition: twip(margin.left),
        absoluteVerticalPosition: twip(signTop - 3 - uucH),
      },
      rows: [
        new TableRow({ height: { value: twip(uucRowH), rule: HeightRule.ATLEAST }, children: [cell([para('DETAILS OF THE UUC OUTPUT', { size: 22, bold: true, underline: true })], { colSpan: 2, borders: black })] }),
        ...options.uucLines.map((item) => new TableRow({
          height: { value: twip(uucRowH), rule: HeightRule.ATLEAST },
          children: [
            cell([para(item, { size: 22, bold: true })], { borders: black }),
            cell([para('OK  ✔', { size: 22, bold: true, align: AlignmentType.CENTER })], { borders: black }),
          ],
        })),
      ],
    }));
  }

  const floats = [];
  if (lh.stamp) {
    const hMm = compact ? 26 : 32;
    const { w: pw, h: ph } = pngSize(lh.stamp);
    const wMm = hMm * pw / ph;
    floats.push(floatingImage(lh.stamp, wMm, hMm, PAGE_W - margin.right - 6 - wMm, signTop - 3 - hMm));
  }
  if (floats.length) out.push(new Paragraph({ children: floats }));
  out.push(signoff);
  out.push(new Paragraph({ children: [] })); // a floating table needs a paragraph after it
  return out;
}

export async function buildDocx(template, input) {
  if (template.layout !== 'jetpace') throw new Error('Word export of this layout is not supported.');
  const doc = buildDocument(template, input);
  const options = {
    letterhead: Boolean(input.options?.letterhead),
    signature: Boolean(input.options?.signature),
    uuc: Boolean(input.options?.uuc),
    uucLines: String(input.options?.uucOutput ?? '').split(/[,\n]+/).map((s) => s.trim()).filter(Boolean),
  };
  const lh = await letterheadBuffers(template, options);
  const pg = template.page ?? {};
  const margin = { top: mmOf(pg.top, 20), bottom: mmOf(pg.bottom, 15), left: mmOf(pg.left, 15), right: mmOf(pg.right, 15) };
  const contentW = twip(PAGE_W - margin.left - margin.right);
  const compact = Boolean(template.compact);
  const colWidths = (key) => (template.tables.find((t) => t.key === key)?.columns ?? []).map((c) => c.width);

  const headerH = mmOf(lh.headerHeight, 29.6);
  const footerH = mmOf(lh.footerHeight, 13);
  const header = new Header({ children: [new Paragraph({ children: lh.header ? [floatingImage(lh.header, PAGE_W, headerH, 0, 0, true)] : [] })] });
  const footer = new Footer({ children: [new Paragraph({ children: lh.footer ? [floatingImage(lh.footer, PAGE_W, footerH, 0, PAGE_H - footerH, true)] : [] })] });

  const sections = doc.pages.map((page) => {
    const children = [];
    for (const b of page.blocks) {
      switch (b.type) {
        case 'title':
          children.push(para(b.text.toUpperCase(), { size: 30, bold: true, underline: true, align: AlignmentType.CENTER, after: compact ? 120 : 200 }));
          break;
        case 'heading':
          children.push(para(b.text, { size: 27, bold: true, underline: true, align: AlignmentType.CENTER, before: compact ? 160 : 280, after: compact ? 60 : 120 }));
          break;
        case 'grid':
          children.push(gridTable(b, contentW, compact));
          break;
        case 'table':
          children.push(new Paragraph({ spacing: { before: 0, after: 0 }, children: [], keepNext: true }));
          children.push(para('', { after: compact ? 80 : 200 }));
          children.push(dataTable(b.table, contentW, colWidths(b.table.key)));
          break;
        case 'spacer':
          children.push(para('', { after: Math.round(mmOf(b.height, 5) * MM_TWIP) }));
          break;
        case 'signoff':
          children.push(...footBlock(page, b, lh, options, margin, compact));
          break;
        default:
          break;
      }
    }
    return {
      properties: {
        page: {
          size: { width: twip(PAGE_W), height: twip(PAGE_H) },
          margin: { top: twip(margin.top), bottom: twip(margin.bottom), left: twip(margin.left), right: twip(margin.right), header: 0, footer: 0 },
        },
      },
      // Header and footer parts exist only to carry the letterhead images; without a
      // letterhead the whole certificate is in the main content.
      ...(lh.header ? { headers: { default: header } } : {}),
      ...(lh.footer ? { footers: { default: footer } } : {}),
      children,
    };
  });

  const word = new Document({
    styles: { default: { document: { run: { font: FONT, size: 21 } } } },
    sections,
  });
  return Packer.toBuffer(word);
}
