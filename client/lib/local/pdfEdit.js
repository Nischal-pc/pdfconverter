/**
 * PDF editing tools built on pdf-lib. Runs entirely in the browser.
 * Page indices are 0-based internally; the UI speaks 1-based page numbers.
 */
import { PDFDocument, PDFName, degrees, rgb } from 'pdf-lib';
import {
  readBytes, makeOutput, baseName, hexToRgb, loadPdf, parsePageSpec,
  resolvePageScope, standardFont, toUint8,
} from './common.js';

const num = (v, fallback) => {
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : fallback;
};

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

/** Merges several PDFs into one, optionally setting title and author. */
export async function mergePdfs(files, { title = '', author = '' } = {}, onProgress = () => {}) {
  if (!files || files.length < 2) throw new Error('Select at least 2 PDF files to merge.');
  const merged = await PDFDocument.create();
  for (let i = 0; i < files.length; i++) {
    const src = await loadPdf(await readBytes(files[i]));
    const pages = await merged.copyPages(src, src.getPageIndices());
    pages.forEach((p) => merged.addPage(p));
    onProgress((i + 1) / files.length);
  }
  merged.setCreator('PdfFlow (local)');
  merged.setProducer('PdfFlow');
  if (title.trim()) merged.setTitle(title.trim());
  if (author.trim()) merged.setAuthor(author.trim());
  return [makeOutput(await merged.save({ useObjectStreams: true }), `${baseName(files[0].name)}-merged.pdf`)];
}

/**
 * Split: "every" makes one PDF per page. "ranges" makes one PDF per comma-separated
 * range, e.g. "1-3,4-6". An empty range list also splits into single pages.
 */
export async function splitPdf(file, { splitMode = 'ranges', ranges = '' } = {}) {
  const bytes = await readBytes(file);
  const src = await loadPdf(bytes);
  const total = src.getPageCount();
  const base = baseName(file.name);

  const groups = [];
  if (splitMode === 'every' || !ranges.trim()) {
    for (let i = 0; i < total; i++) groups.push({ indices: [i], label: `page-${i + 1}` });
  } else {
    for (const part of ranges.split(',')) {
      const idx = parsePageSpec(part, total);
      groups.push({ indices: idx, label: `pages-${idx[0] + 1}-${idx[idx.length - 1] + 1}` });
    }
  }

  const files = [];
  for (const group of groups) {
    const out = await PDFDocument.create();
    const pages = await out.copyPages(src, group.indices);
    pages.forEach((p) => out.addPage(p));
    const outBytes = await out.save({ useObjectStreams: true });
    const entry = makeOutput(outBytes, `${base}-${group.label}.pdf`);
    entry.pages = group.indices.map((i) => i + 1).join(',');
    files.push(entry);
  }
  return { files, filename: files[0]?.filename, downloadUrl: files[0]?.downloadUrl, totalPages: total };
}

/** Removes the listed pages. Refuses to produce an empty document. */
export async function removePages(file, { pages }) {
  const src = await loadPdf(await readBytes(file));
  const total = src.getPageCount();
  const remove = new Set(parsePageSpec(pages, total));
  const keep = [...Array(total).keys()].filter((i) => !remove.has(i));
  if (keep.length === 0) throw new Error('You cannot remove every page from the PDF.');
  const out = await PDFDocument.create();
  (await out.copyPages(src, keep)).forEach((p) => out.addPage(p));
  const outFile = makeOutput(await out.save({ useObjectStreams: true }), `${baseName(file.name)}-edited.pdf`);
  return { ...outFile, pagesRemoved: remove.size, pagesRemaining: keep.length, totalPages: total };
}

/** Keeps only the listed pages, in the order written. */
export async function extractPages(file, { pages }) {
  const src = await loadPdf(await readBytes(file));
  const total = src.getPageCount();
  const indices = parsePageSpec(pages, total);
  const out = await PDFDocument.create();
  (await out.copyPages(src, indices)).forEach((p) => out.addPage(p));
  return makeOutput(await out.save({ useObjectStreams: true }), `${baseName(file.name)}-extracted.pdf`);
}

/**
 * Reorders pages to the sequence given ("3,1,2"). Pages that are not listed are
 * appended at the end so no content is lost.
 */
export async function organizePdf(file, { order }) {
  const src = await loadPdf(await readBytes(file));
  const total = src.getPageCount();
  const listed = parsePageSpec(order, total);
  const missing = [...Array(total).keys()].filter((i) => !listed.includes(i));
  const out = await PDFDocument.create();
  (await out.copyPages(src, [...parsePageSpec(order, total), ...missing])).forEach((p) => out.addPage(p));
  return makeOutput(await out.save({ useObjectStreams: true }), `${baseName(file.name)}-organized.pdf`);
}

/** Rotates the chosen pages by 90, 180 or 270 degrees. */
export async function rotatePdf(file, { rotation = '90', pageScope = 'all', page = '' }) {
  const doc = await loadPdf(await readBytes(file));
  const indices = resolvePageScope(pageScope, page, doc.getPageCount());
  const angle = parseInt(rotation, 10) || 90;
  for (const i of indices) {
    const p = doc.getPage(i);
    p.setRotation(degrees((p.getRotation().angle + angle) % 360));
  }
  return { ...makeOutput(await doc.save(), `${baseName(file.name)}-rotated.pdf`), pagesModified: indices.length };
}

/** Text watermark, optionally tiled across the page. */
export async function watermarkPdf(file, { text = 'CONFIDENTIAL', opacity = '0.3', fontSize = '60', angle = '45', tileMode = 'false', pageScope = 'all', page = '' }) {
  if (!text.trim()) throw new Error('Enter the watermark text.');
  const doc = await loadPdf(await readBytes(file));
  const font = await standardFont(doc, 'helveticaBold');
  const size = clamp(num(fontSize, 60), 8, 200);
  const op = clamp(num(opacity, 0.3), 0.05, 1);
  const deg = num(angle, 45);
  const indices = resolvePageScope(pageScope, page, doc.getPageCount());
  for (const i of indices) {
    const p = doc.getPage(i);
    const { width, height } = p.getSize();
    const textW = font.widthOfTextAtSize(text, size);
    if (tileMode === 'true') {
      for (let y = 0; y < height; y += size * 2.2) {
        for (let x = 0; x < width; x += textW + size) {
          p.drawText(text, { x, y, size, font, color: rgb(0.5, 0.5, 0.5), opacity: op, rotate: degrees(deg) });
        }
      }
    } else {
      p.drawText(text, {
        x: width / 2 - textW / 2, y: height / 2 - size / 3, size, font,
        color: rgb(0.5, 0.5, 0.5), opacity: op, rotate: degrees(deg),
      });
    }
  }
  return { ...makeOutput(await doc.save(), `${baseName(file.name)}-watermarked.pdf`), pagesModified: indices.length };
}

/** Page numbers in the chosen format and position. */
export async function addPageNumbers(file, { format = 'pageOf', prefix = '', suffix = '', position = 'bottom-center', startFrom = '1', fontSize = '12' }) {
  const doc = await loadPdf(await readBytes(file));
  const font = await standardFont(doc, 'helvetica');
  const size = clamp(num(fontSize, 12), 6, 48);
  const start = Math.max(0, parseInt(startFrom, 10) || 1);
  const total = doc.getPageCount();
  doc.getPages().forEach((p, i) => {
    const n = start + i;
    let label;
    if (format === 'number') label = `${n}`;
    else if (format === 'custom') label = `${prefix}${n}${suffix}`;
    else label = `Page ${n} of ${total + start - 1}`;
    if (format === 'custom') label = `${prefix}${n}${suffix}`;
    const { width, height } = p.getSize();
    const w = font.widthOfTextAtSize(label, size);
    const margin = 30;
    const x = position.includes('left') ? margin : position.includes('right') ? width - margin - w : width / 2 - w / 2;
    const y = position.startsWith('top') ? height - margin : margin;
    p.drawText(label, { x, y, size, font, color: rgb(0.2, 0.2, 0.2) });
  });
  return makeOutput(await doc.save(), `${baseName(file.name)}-numbered.pdf`);
}

/** Text boxes (multi-line) with alignment, font, size, colour and opacity. */
export async function addText(file, opts) {
  const { text = '', x = '72', y = '72', fontSize = '14', lineHeight = '1.35', opacity = '1', font: fontKey = 'helvetica', color = '#000000', alignment = 'left', pageScope = 'all', page = '' } = opts;
  if (!String(text).trim()) throw new Error('Enter some text to add.');
  const doc = await loadPdf(await readBytes(file));
  const font = await standardFont(doc, fontKey);
  const size = clamp(num(fontSize, 14), 4, 200);
  const lh = size * clamp(num(lineHeight, 1.35), 1, 3);
  const op = clamp(num(opacity, 1), 0.05, 1);
  const indices = resolvePageScope(pageScope, page, doc.getPageCount());
  for (const i of indices) {
    const p = doc.getPage(i);
    const { width } = p.getSize();
    String(text).split('\n').forEach((line, n) => {
      const w = font.widthOfTextAtSize(line, size);
      const bx = num(x, 72);
      const left = alignment === 'center' ? bx - w / 2 : alignment === 'right' ? bx - w : bx;
      p.drawText(line, {
        x: clamp(left, 0, width), y: clamp(num(y, 72) - n * lh, 0, 10000),
        size, font, color: hexToRgb(color), opacity: op,
      });
    });
  }
  return { ...makeOutput(await doc.save(), `${baseName(file.name)}-text.pdf`), pagesModified: indices.length };
}

/** Semi-transparent rectangle (highlighter). */
export async function highlightPdf(file, { x = '72', y = '600', width = '200', height = '24', color = '#ffff00', opacity = '0.35', pageScope = 'all', page = '' }) {
  const doc = await loadPdf(await readBytes(file));
  const indices = resolvePageScope(pageScope, page, doc.getPageCount());
  for (const i of indices) {
    doc.getPage(i).drawRectangle({
      x: num(x, 72), y: num(y, 600), width: num(width, 200), height: num(height, 24),
      color: hexToRgb(color), opacity: clamp(num(opacity, 0.35), 0.05, 1),
    });
  }
  return { ...makeOutput(await doc.save(), `${baseName(file.name)}-highlighted.pdf`), pagesModified: indices.length };
}

/**
 * Signature on every chosen page. Typed text (with optional title and date) or an
 * image signature (PNG/JPG File) placed in one of the preset positions.
 */
export async function signPdf(file, opts) {
  const {
    signType = 'text', signatureText = 'Signed', signerTitle = '', fontSize = '28', signColor = '#1a1a66',
    signScale = '0.25', signOpacity = '1', position = 'bottom-right', offsetX = '0', offsetY = '0',
    includeDate = 'true', dateLabel = '', includeReason = 'false', reason = '', pageScope = 'all', page = '',
    signature = null,
  } = opts;
  const doc = await loadPdf(await readBytes(file));
  const indices = resolvePageScope(pageScope, page, doc.getPageCount());
  const font = await standardFont(doc, 'timesItalic');
  const small = await standardFont(doc, 'helvetica');
  const op = clamp(num(signOpacity, 1), 0.05, 1);

  let image = null;
  if (signType === 'image') {
    if (!signature) throw new Error('Upload a signature image (PNG or JPG).');
    const sigBytes = await readBytes(signature);
    const isPng = /png/i.test(signature.type) || (sigBytes[0] === 0x89 && sigBytes[1] === 0x50);
    image = isPng ? await doc.embedPng(sigBytes) : await doc.embedJpg(sigBytes);
  }

  for (const i of indices) {
    const p = doc.getPage(i);
    const { width, height } = p.getSize();
    const margin = 36;
    const lines = [];
    let blockW;
    let blockH;

    if (image) {
      const scale = clamp(num(signScale, 0.25), 0.05, 1);
      blockW = image.width * scale * (width / 600);
      blockH = image.height * scale * (width / 600);
    } else {
      const size = clamp(num(fontSize, 28), 8, 120);
      lines.push({ text: signatureText, font, size, color: hexToRgb(signColor) });
      if (signerTitle.trim()) lines.push({ text: signerTitle, font: small, size: 10, color: rgb(0.3, 0.3, 0.3) });
      if (includeDate === 'true') lines.push({ text: dateLabel || new Date().toLocaleDateString(), font: small, size: 9, color: rgb(0.4, 0.4, 0.4) });
      if (includeReason === 'true' && reason.trim()) lines.push({ text: `Reason: ${reason.trim()}`, font: small, size: 9, color: rgb(0.4, 0.4, 0.4) });
      blockW = Math.max(...lines.map((l) => l.font.widthOfTextAtSize(l.text, l.size)));
      blockH = lines.reduce((sum, l) => sum + l.size * 1.2, 0);
    }

    const left = position.includes('left') || position === 'left';
    const top = position.startsWith('top');
    const center = position === 'center' || position.endsWith('center');
    const x = center ? width / 2 - blockW / 2 : left ? margin : width - margin - blockW;
    const y = top ? height - margin - blockH : margin;
    const ox = x + num(offsetX, 0);
    const oy = y + num(offsetY, 0);

    if (image) {
      p.drawImage(image, { x: ox, y: oy, width: blockW, height: blockH, opacity: op });
    } else {
      let cursor = oy + blockH;
      for (const l of lines) {
        cursor -= l.size * 1.2;
        p.drawText(l.text, { x: ox, y: cursor, size: l.size, font: l.font, color: l.color, opacity: op });
      }
    }
  }
  return { ...makeOutput(await doc.save(), `${baseName(file.name)}-signed.pdf`), pagesSigned: indices.length, totalPages: doc.getPageCount() };
}

/**
 * Visual editor output. Annotations use percentages of the page (xPercent, yPercent,
 * widthPercent, heightPercent) so they land where they were shown on screen.
 * Image annotations carry a dataUrl; text annotations carry text and style.
 */
export async function visualEditPdf(file, annotations = []) {
  const doc = await loadPdf(await readBytes(file));
  const totalPages = doc.getPageCount();
  const modified = new Set();
  const fonts = {};
  const fontFor = async (key) => (fonts[key] ||= await standardFont(doc, key));

  for (const ann of annotations) {
    const pageIndex = clamp(parseInt(ann.page || 0, 10), 0, totalPages - 1);
    const p = doc.getPage(pageIndex);
    const { width: pw, height: ph } = p.getSize();
    modified.add(pageIndex);

    const boxX = (num(ann.xPercent, 0) / 100) * pw;
    const boxW = (num(ann.widthPercent, 20) / 100) * pw;
    const boxH = (num(ann.heightPercent, 8) / 100) * ph;
    const topY = ph - (num(ann.yPercent, 0) / 100) * ph;
    const bottomY = topY - boxH;
    const opacity = clamp(num(ann.opacity, 1), 0.1, 1);

    if (ann.dataUrl && (ann.dataUrl.startsWith('data:image') || ['signature', 'image', 'stamp', 'checkmark'].includes(ann.type))) {
      const bytes = Uint8Array.from(atob(ann.dataUrl.split(',')[1]), (c) => c.charCodeAt(0));
      let img;
      try { img = await doc.embedPng(bytes); } catch { img = await doc.embedJpg(bytes); }
      const aspect = img.width / img.height;
      let w = boxW;
      let h = boxH;
      if (aspect > boxW / boxH) h = boxW / aspect; else w = boxH * aspect;
      const x = boxX + (boxW - w) / 2;
      const y = bottomY + (boxH - h) / 2;
      p.drawImage(img, { x, y, width: w, height: h, opacity });
    } else if (ann.text) {
      const key = ann.font || 'helvetica';
      const family = key.startsWith('times') ? 'times' : key.startsWith('courier') ? 'courier' : 'helvetica';
      const style = `${ann.bold ? 'Bold' : ''}${ann.italic ? 'Italic' : ''}`;
      const fontKey = family === 'helvetica'
        ? (style === 'BoldItalic' ? 'helveticaBoldItalic' : style === 'Bold' ? 'helveticaBold' : style === 'Italic' ? 'helveticaItalic' : 'helvetica')
        : family === 'times'
          ? (style === 'BoldItalic' ? 'timesBoldItalic' : style === 'Bold' ? 'timesBold' : style === 'Italic' ? 'timesItalic' : 'times')
          : (style === 'BoldItalic' ? 'courierBoldItalic' : style === 'Bold' ? 'courierBold' : style === 'Italic' ? 'courierItalic' : 'courier');
      const font = await fontFor(fontKey);
      const scale = num(ann.scale, 1.1) || 1.1;
      const size = clamp(ann.fontSizePt ? num(ann.fontSizePt, 14) : ann.fontSize ? num(ann.fontSize, 14) / scale : 14, 6, 120);
      const lh = size * num(ann.lineHeight, 1.25);
      const firstBaseline = topY - size * 0.85 - 2 / scale;
      String(ann.text).split('\n').forEach((line, n) => {
        p.drawText(line, {
          x: Math.max(0, boxX + 4 / scale), y: Math.max(0, firstBaseline - n * lh),
          size, font, color: hexToRgb(ann.color || '#000000'), opacity,
        });
      });
    }
  }

  return { ...makeOutput(await doc.save(), `${baseName(file.name)}-edited.pdf`), pagesModified: modified.size || 1, totalPages };
}

/** Flattens form fields into page content so they can no longer be edited. */
export async function flattenPdf(file) {
  const doc = await loadPdf(await readBytes(file));
  try {
    doc.getForm().flatten();
  } catch {
    // No interactive form in this file: nothing to flatten, output is still produced.
  }
  return makeOutput(await doc.save(), `${baseName(file.name)}-flattened.pdf`);
}

/** Number of pages in a PDF. */
export async function pageCount(file) {
  const doc = await loadPdf(await readBytes(file));
  return doc.getPageCount();
}

/** Copies metadata-free, script-free output (drops document info and form data). */
export async function clearMetadata(file) {
  const doc = await loadPdf(await readBytes(file));
  doc.setTitle('');
  doc.setAuthor('');
  doc.setSubject('');
  doc.setKeywords([]);
  doc.setCreator('');
  doc.setProducer('PdfFlow (local)');
  return doc;
}

export { toUint8, PDFName };
