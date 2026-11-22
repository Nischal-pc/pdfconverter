/**
 * Word, Excel, PowerPoint, CSV, text and Markdown conversions, all in the browser.
 * Supported input is the modern Office formats (.docx, .xlsx, .pptx). Legacy binary
 * formats (.doc, .xls, .ppt) need a desktop converter and return a clear message.
 */
import mammoth from 'mammoth';
import * as XLSX from 'xlsx';
import JSZip from 'jszip';
import { Document, Packer, Paragraph, TextRun } from 'docx';
import { PDFDocument, rgb } from 'pdf-lib';
import { readBytes, makeOutput, baseName, drawTextDocument, standardFont, wrapText } from './common.js';
import { extractRows } from './pdfCore.js';

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const extOf = (name = '') => (name.split('.').pop() || '').toLowerCase();

function requireModern(file, allowed, legacyHint) {
  const ext = extOf(file.name);
  if (!allowed.includes(ext)) {
    throw new Error(`${legacyHint} Save the file as ${allowed.map((e) => '.' + e).join(' or ')} and try again.`);
  }
}

/** mammoth reads an ArrayBuffer in the browser and a Node Buffer on the server side. */
async function mammothInput(file) {
  const bytes = await readBytes(file);
  if (typeof window !== 'undefined') return { arrayBuffer: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) };
  return { buffer: Buffer.from(bytes) };
}

/** Packs a docx Document into bytes in both browsers and Node. */
async function packDocx(doc) {
  if (typeof Packer.toBlob === 'function' && typeof window !== 'undefined') {
    return new Uint8Array(await (await Packer.toBlob(doc)).arrayBuffer());
  }
  return new Uint8Array(await Packer.toBuffer(doc));
}

/** Word (.docx) to plain text. */
export async function wordToText(file) {
  requireModern(file, ['docx'], 'Only .docx files can be converted here.');
  const { value } = await mammoth.extractRawText(await mammothInput(file));
  return makeOutput(new TextEncoder().encode(value), `${baseName(file.name)}.txt`, 'text/plain');
}

/** Word (.docx) to HTML, keeping headings, lists and tables. */
export async function wordToHtml(file) {
  requireModern(file, ['docx'], 'Only .docx files can be converted here.');
  const { value } = await mammoth.convertToHtml(await mammothInput(file));
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${baseName(file.name)}</title></head><body>${value}</body></html>`;
  return { ...makeOutput(new TextEncoder().encode(html), `${baseName(file.name)}.html`, 'text/html'), htmlPreview: value };
}

/** Plain text to a Word document, one paragraph per line. */
export async function textToWord(file) {
  const text = new TextDecoder().decode(await readBytes(file));
  const doc = new Document({
    sections: [{
      children: text.split(/\r?\n/).map((line) => new Paragraph({ children: [new TextRun(line)] })),
    }],
  });
  return makeOutput(await packDocx(doc), `${baseName(file.name)}.docx`, DOCX_MIME);
}

/** Markdown to Word: headings, bullet lists and paragraphs. */
export function markdownBlocks(markdown) {
  return String(markdown).replace(/\r/g, '').split('\n').map((raw) => {
    const line = raw.trimEnd();
    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) return { kind: 'heading', level: h[1].length, text: stripInline(h[2]) };
    const bullet = line.match(/^\s*[-*+]\s+(.*)$/);
    if (bullet) return { kind: 'bullet', text: stripInline(bullet[1]) };
    if (line === '') return { kind: 'blank' };
    return { kind: 'para', text: stripInline(line) };
  });
}

/** Removes the Markdown emphasis and link syntax we don't render. */
function stripInline(text) {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__)(.*?)\1/g, '$2')
    .replace(/(\*|_)(.*?)\1/g, '$2')
    .replace(/`([^`]+)`/g, '$1');
}

/** Markdown to PDF with headings and bullets, using standard fonts. */
export async function markdownToPdf(file) {
  const text = new TextDecoder().decode(await readBytes(file));
  const doc = await PDFDocument.create();
  const pageSize = [595.28, 841.89];
  const margin = 50;
  const maxWidth = pageSize[0] - margin * 2;
  const regular = await standardFont(doc, 'helvetica');
  const bold = await standardFont(doc, 'helveticaBold');
  let page = doc.addPage(pageSize);
  let y = pageSize[1] - margin;

  const ensure = (needed) => {
    if (y - needed < margin) {
      page = doc.addPage(pageSize);
      y = pageSize[1] - margin;
    }
  };

  for (const block of markdownBlocks(text)) {
    if (block.kind === 'blank') { y -= 8; continue; }
    const size = block.kind === 'heading' ? Math.max(14, 24 - block.level * 2) : 11;
    const font = block.kind === 'heading' ? bold : regular;
    const indent = block.kind === 'bullet' ? 16 : 0;
    const prefix = block.kind === 'bullet' ? '• ' : '';
    for (const line of wrapText(font, prefix + block.text, size, maxWidth - indent)) {
      ensure(size * 1.35);
      if (line) page.drawText(line, { x: margin + indent, y: y - size, size, font, color: rgb(0.1, 0.1, 0.1) });
      y -= size * 1.35;
    }
    if (block.kind === 'heading') y -= 4;
  }
  return makeOutput(new Uint8Array(await doc.save()), `${baseName(file.name)}.pdf`);
}

/** Plain text to PDF. */
export async function textToPdf(file) {
  const text = new TextDecoder().decode(await readBytes(file));
  const doc = await PDFDocument.create();
  await drawTextDocument(doc, text, { size: 11, font: 'courier' });
  return makeOutput(new Uint8Array(await doc.save()), `${baseName(file.name)}.pdf`);
}

/** Word (.docx) to PDF. Text and paragraph structure are kept; images and complex layout are not. */
export async function wordToPdf(file) {
  requireModern(file, ['docx'], 'Only .docx files can be converted here.');
  const { value } = await mammoth.extractRawText(await mammothInput(file));
  const doc = await PDFDocument.create();
  await drawTextDocument(doc, value, { size: 11, font: 'times' });
  return makeOutput(new Uint8Array(await doc.save()), `${baseName(file.name)}.pdf`);
}

/** Draws a table (array of rows) across A4 pages, shrinking columns to fit. */
async function tableToPdf(rows, title) {
  const doc = await PDFDocument.create();
  const font = await standardFont(doc, 'helvetica');
  const bold = await standardFont(doc, 'helveticaBold');
  const pageSize = [841.89, 595.28]; // landscape: tables are usually wide
  const margin = 36;
  const size = 9;
  const rowH = size * 1.8;
  const colCount = Math.max(1, ...rows.map((r) => r.length));
  const usable = pageSize[0] - margin * 2;
  const widths = Array.from({ length: colCount }, (_, c) => {
    const longest = Math.max(...rows.map((r) => String(r[c] ?? '').length), 3);
    return Math.min(260, Math.max(50, longest * size * 0.55 + 12));
  });
  const scale = Math.min(1, usable / widths.reduce((a, b) => a + b, 0));
  const colW = widths.map((w) => w * scale);

  let page = doc.addPage(pageSize);
  let y = pageSize[1] - margin;
  if (title) {
    page.drawText(title, { x: margin, y: y - 14, size: 14, font: bold });
    y -= 30;
  }
  rows.forEach((row, r) => {
    if (y - rowH < margin) {
      page = doc.addPage(pageSize);
      y = pageSize[1] - margin;
    }
    let x = margin;
    for (let c = 0; c < colCount; c++) {
      const text = String(row[c] ?? '');
      const fitted = fitText(font, text, size, colW[c] - 8);
      page.drawText(fitted, { x: x + 4, y: y - size - 4, size, font: r === 0 ? bold : font });
      x += colW[c];
    }
    page.drawLine({ start: { x: margin, y: y - rowH }, end: { x: margin + colW.reduce((a, b) => a + b, 0), y: y - rowH }, thickness: 0.4, color: rgb(0.8, 0.8, 0.8) });
    y -= rowH;
  });
  return new Uint8Array(await doc.save());
}

/** Trims text with an ellipsis so it fits a cell. */
function fitText(font, text, size, maxWidth) {
  if (font.widthOfTextAtSize(text, size) <= maxWidth) return text;
  let t = text;
  while (t.length > 1 && font.widthOfTextAtSize(t + '…', size) > maxWidth) t = t.slice(0, -1);
  return t + '…';
}

/** Excel (.xlsx) to PDF, one section per sheet. */
export async function excelToPdf(file) {
  requireModern(file, ['xlsx'], 'Only .xlsx files can be converted here.');
  const wb = XLSX.read(await readBytes(file), { type: 'array' });
  const doc = await PDFDocument.create();
  for (const name of wb.SheetNames) {
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: '' });
    const sheetBytes = await tableToPdf(rows.length ? rows : [['(empty sheet)']], name);
    const sheetDoc = await PDFDocument.load(sheetBytes);
    const copied = await doc.copyPages(sheetDoc, sheetDoc.getPageIndices());
    copied.forEach((p) => doc.addPage(p));
  }
  return makeOutput(new Uint8Array(await doc.save()), `${baseName(file.name)}.pdf`);
}

/** PowerPoint (.pptx) to PDF: each slide's text becomes one page. Images and shapes are not kept. */
export async function pptxToPdf(file) {
  requireModern(file, ['pptx'], 'PowerPoint 97-2003 (.ppt) files cannot be converted in the browser.');
  const zip = await JSZip.loadAsync(await readBytes(file));
  const slideNames = Object.keys(zip.files)
    .filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))
    .sort((a, b) => parseInt(a.match(/\d+/)[0], 10) - parseInt(b.match(/\d+/)[0], 10));
  if (slideNames.length === 0) throw new Error('No slides were found in this presentation.');

  const doc = await PDFDocument.create();
  const font = await standardFont(doc, 'helvetica');
  const bold = await standardFont(doc, 'helveticaBold');
  const pageSize = [841.89, 595.28];
  for (let i = 0; i < slideNames.length; i++) {
    const xml = await zip.files[slideNames[i]].async('string');
    const paragraphs = [...xml.matchAll(/<a:p>([\s\S]*?)<\/a:p>/g)]
      .map((m) => [...m[1].matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)].map((t) => decodeXml(t[1])).join(''))
      .filter((t) => t.trim());
    const page = doc.addPage(pageSize);
    let y = pageSize[1] - 60;
    page.drawText(`Slide ${i + 1}`, { x: 50, y, size: 12, font, color: rgb(0.5, 0.5, 0.5) });
    y -= 36;
    paragraphs.forEach((text, idx) => {
      const size = idx === 0 ? 26 : 16;
      for (const line of wrapText(idx === 0 ? bold : font, text, size, pageSize[0] - 100)) {
        if (y < 50) break;
        page.drawText(line, { x: 50, y: y - size, size, font: idx === 0 ? bold : font });
        y -= size * 1.4;
      }
      y -= 8;
    });
  }
  return makeOutput(new Uint8Array(await doc.save()), `${baseName(file.name)}.pdf`);
}

const decodeXml = (s) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'");

/** Table rows from a PDF, used by CSV, Excel and Word exports. */
export async function pdfRows(bytes) {
  const rows = await extractRows(bytes);
  if (rows.length === 0) throw new Error('No text was found. Scanned PDFs need "OCR" first.');
  return rows;
}

/** PDF to CSV, with quoting for commas, quotes and line breaks. */
export async function pdfToCsv(bytes, file) {
  const rows = await pdfRows(bytes);
  const csv = rows.map((cells) => cells.map((c) => {
    const s = String(c);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }).join(',')).join('\n');
  return makeOutput(new TextEncoder().encode(csv), `${baseName(file.name)}.csv`, 'text/csv');
}

/** PDF to Excel (.xlsx). */
export async function pdfToExcel(bytes, file) {
  const rows = await pdfRows(bytes);
  const ws = XLSX.utils.aoa_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'PDF data');
  const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
  return makeOutput(new Uint8Array(out), `${baseName(file.name)}.xlsx`, XLSX_MIME);
}

/** PDF to Word (.docx): one paragraph per text line, tables as tab-separated lines. */
export async function pdfToWord(bytes, file) {
  const rows = await pdfRows(bytes);
  const doc = new Document({
    sections: [{
      children: rows.map((cells) => new Paragraph({
        children: [new TextRun(cells.join('    '))],
      })),
    }],
  });
  return makeOutput(await packDocx(doc), `${baseName(file.name)}.docx`, DOCX_MIME);
}

/**
 * Image files to a PDF. "fit" puts each image on an A4 page; otherwise each page is
 * the image's own size.
 */
export async function imagesToPdf(files, { fitToPage = 'false' } = {}) {
  if (!files || files.length === 0) throw new Error('Select at least one image.');
  const doc = await PDFDocument.create();
  for (const file of files) {
    const bytes = await readBytes(file);
    const isPng = extOf(file.name) === 'png' || (bytes[0] === 0x89 && bytes[1] === 0x50);
    let img;
    try {
      img = isPng ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
    } catch {
      throw new Error(`"${file.name}" is not a valid ${isPng ? 'PNG' : 'JPG'} image.`);
    }
    if (fitToPage === 'true') {
      const A4 = [595.28, 841.89];
      const page = doc.addPage(A4);
      const scale = Math.min((A4[0] - 40) / img.width, (A4[1] - 40) / img.height);
      const w = img.width * scale;
      const h = img.height * scale;
      page.drawImage(img, { x: (A4[0] - w) / 2, y: (A4[1] - h) / 2, width: w, height: h });
    } else {
      const page = doc.addPage([img.width, img.height]);
      page.drawImage(img, { x: 0, y: 0, width: img.width, height: img.height });
    }
  }
  const name = files.length === 1 ? `${baseName(files[0].name)}.pdf` : 'images-combined.pdf';
  return makeOutput(new Uint8Array(await doc.save()), name);
}
