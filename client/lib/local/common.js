/**
 * Shared helpers for the in-browser engine. Nothing here sends data anywhere:
 * files are read with FileReader-style APIs and results are Blob URLs in memory.
 */
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

export const MB = 1024 * 1024;

/** Reads a File/Blob into a Uint8Array. */
export async function readBytes(file) {
  if (!file) throw new Error('No file selected.');
  if (file.arrayBuffer) return new Uint8Array(await file.arrayBuffer());
  return new Uint8Array(file);
}

/** Creates a result entry the UI already understands (downloadUrl + filename). */
export function makeOutput(bytes, filename, mime = 'application/pdf') {
  const blob = new Blob([bytes], { type: mime });
  return {
    filename,
    mime,
    size: blob.size,
    blob,
    downloadUrl: URL.createObjectURL(blob),
  };
}

/** Removes the extension from a filename. */
export const baseName = (name = 'document') => String(name).replace(/\.[^/.]+$/, '') || 'document';

/** "#rrggbb" -> pdf-lib rgb(). */
export function hexToRgb(hex = '#000000') {
  const clean = String(hex).replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const n = parseInt(full, 16);
  if (Number.isNaN(n)) return rgb(0, 0, 0);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

/**
 * Parses "1,3,5-7" into 0-based page indices (sorted, unique).
 * Throws a readable error for anything outside the document.
 */
export function parsePageSpec(spec, total) {
  if (!spec || !String(spec).trim()) throw new Error('Enter pages such as "1,3,5-7".');
  const picked = new Set();
  for (const raw of String(spec).split(',')) {
    const part = raw.trim();
    if (!part) continue;
    const range = part.match(/^(\d+)\s*-\s*(\d+)$/);
    if (range) {
      let from = parseInt(range[1], 10);
      let to = parseInt(range[2], 10);
      if (from > to) [from, to] = [to, from];
      if (from < 1 || to > total) throw new Error(`Range "${part}" is outside the document (pages 1-${total}).`);
      for (let p = from; p <= to; p++) picked.add(p - 1);
    } else if (/^\d+$/.test(part)) {
      const page = parseInt(part, 10);
      if (page < 1 || page > total) throw new Error(`Page ${page} is outside the document (pages 1-${total}).`);
      picked.add(page - 1);
    } else {
      throw new Error(`"${part}" is not a page number. Use values such as "1,3,5-7".`);
    }
  }
  if (picked.size === 0) throw new Error('No valid pages were entered.');
  return [...picked].sort((a, b) => a - b);
}

/** Chooses pages from the "Apply to pages" option. */
export function resolvePageScope(scope, pageSpec, total) {
  switch (scope) {
    case 'first': return [0];
    case 'last': return [total - 1];
    case 'custom': return parsePageSpec(pageSpec, total);
    default: return Array.from({ length: total }, (_, i) => i);
  }
}

/** Loads a PDF with pdf-lib, giving a clear message for encrypted or broken files. */
export async function loadPdf(bytes) {
  try {
    return await PDFDocument.load(bytes, { ignoreEncryption: false });
  } catch (err) {
    if (/encrypt/i.test(err.message)) {
      throw new Error('This PDF is password-protected. Use "Unlock PDF" first.');
    }
    throw new Error('This file is not a readable PDF. Try "Repair PDF" on it.');
  }
}

/** Standard-font lookup shared by text tools. */
const FONT_KEYS = {
  helvetica: StandardFonts.Helvetica,
  helveticaBold: StandardFonts.HelveticaBold,
  helveticaItalic: StandardFonts.HelveticaOblique,
  helveticaBoldItalic: StandardFonts.HelveticaBoldOblique,
  times: StandardFonts.TimesRoman,
  timesBold: StandardFonts.TimesRomanBold,
  timesItalic: StandardFonts.TimesRomanItalic,
  timesBoldItalic: StandardFonts.TimesRomanBoldItalic,
  courier: StandardFonts.Courier,
  courierBold: StandardFonts.CourierBold,
  courierItalic: StandardFonts.CourierOblique,
  courierBoldItalic: StandardFonts.CourierBoldOblique,
};

export async function standardFont(doc, key = 'helvetica') {
  const name = FONT_KEYS[key] || StandardFonts.Helvetica;
  return doc.embedFont(name);
}

/**
 * Splits text into lines that fit within maxWidth using the given font.
 * Works paragraph by paragraph so explicit line breaks are kept.
 */
export function wrapText(font, text, size, maxWidth) {
  const lines = [];
  for (const paragraph of String(text).replace(/\r/g, '').split('\n')) {
    if (paragraph.trim() === '') {
      lines.push('');
      continue;
    }
    let line = '';
    for (const word of paragraph.split(/(\s+)/)) {
      const candidate = line + word;
      if (font.widthOfTextAtSize(candidate, size) <= maxWidth || line === '') {
        line = candidate;
      } else {
        lines.push(line.replace(/\s+$/, ''));
        line = word.replace(/^\s+/, '');
      }
    }
    lines.push(line.replace(/\s+$/, ''));
  }
  return lines;
}

/**
 * Writes wrapped text across as many A4 pages as needed.
 * Returns the PDFDocument so callers can keep adding content.
 */
export async function drawTextDocument(doc, text, { size = 11, font: fontKey = 'helvetica', margin = 50, pageSize = [595.28, 841.89] } = {}) {
  const font = await standardFont(doc, fontKey);
  const lineHeight = size * 1.35;
  const maxWidth = pageSize[0] - margin * 2;
  const lines = wrapText(font, text, size, maxWidth);
  let page = doc.addPage(pageSize);
  let y = pageSize[1] - margin;
  for (const line of lines) {
    if (y - lineHeight < margin) {
      page = doc.addPage(pageSize);
      y = pageSize[1] - margin;
    }
    if (line) page.drawText(line, { x: margin, y: y - size, size, font });
    y -= lineHeight;
  }
  return doc;
}

/** Converts a Uint8Array to a Node/browser-neutral Buffer-like copy for libraries that need it. */
export function toUint8(bytes) {
  return bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
}
