/**
 * Tools built on pdf.js (reading and rendering) and qpdf (encryption, repair,
 * structural compression), plus pdf-lib for sanitising. All run in the browser.
 */
import { PDFDocument, PDFName, PDFDict } from 'pdf-lib';
import { makeOutput, baseName, toUint8 } from './common.js';
import { openPdf, extractText as readText, extractRows as readRows, extractHtml as readHtml, renderPages, pageCountOf } from './pdfReader.js';
import { encryptBytes, decryptBytes, repairWithQpdf, compressStructure } from './qpdf.js';

export { renderPages, pageCountOf, openPdf };

/** Plain text for every page, separated by blank lines. */
export function extractText(bytes, password = '') {
  return readText(toUint8(bytes), password);
}

/** Table-like rows used by CSV, Excel and Word exports. */
export function extractRows(bytes, password = '') {
  return readRows(toUint8(bytes), password);
}

/** HTML export of the document text. */
export function extractHtml(bytes, password = '') {
  return readHtml(toUint8(bytes), password);
}

/** Word count, characters and reading time for the PDF's text. */
export async function wordStats(bytes) {
  const { text, numpages } = await extractText(bytes);
  const words = text ? text.match(/\b[\w'-]+\b/g) || [] : [];
  const minutes = Math.ceil(words.length / 200);
  return {
    success: true,
    wordCount: words.length,
    charCount: text.length,
    charNoSpaces: text.replace(/\s+/g, '').length,
    pageCount: numpages,
    readingTime: `${minutes} min${minutes === 1 ? '' : 's'}`,
    avgWordsPerPage: Math.round(words.length / Math.max(numpages, 1)),
    preview: text.substring(0, 2000),
    text,
  };
}

/**
 * Converts pages to images and rebuilds the PDF from them. Used by the compression
 * presets and grayscale, where page content must be rasterised.
 */
export async function rasterPdf(bytes, { dpi = 150, quality = 75, grayscale = false, onProgress = () => {} } = {}) {
  const pages = await renderPages(toUint8(bytes), { format: 'jpg', dpi, quality, grayscale, onProgress });
  const out = await PDFDocument.create();
  for (const page of pages) {
    const img = await out.embedJpg(page.bytes);
    const p = out.addPage([page.width, page.height]);
    p.drawImage(img, { x: 0, y: 0, width: page.width, height: page.height });
  }
  return new Uint8Array(await out.save());
}

/** Structural compression with qpdf: object streams and recompressed streams. */
export function structuralCompress(bytes) {
  return compressStructure(toUint8(bytes));
}

/** Rebuilds broken cross-reference tables. */
export function repairBytes(bytes) {
  return repairWithQpdf(toUint8(bytes));
}

/**
 * Removes scripts (document-level JavaScript, open actions, additional actions) and
 * document metadata (title, author, XMP). Output is re-written by pdf-lib.
 */
export async function sanitizeBytes(bytes) {
  let pdf;
  try {
    pdf = await PDFDocument.load(toUint8(bytes));
  } catch {
    throw new Error('This PDF is password-protected or damaged. Unlock or repair it first.');
  }
  const catalog = pdf.catalog;
  catalog.delete(PDFName.of('OpenAction'));
  catalog.delete(PDFName.of('AA'));
  catalog.delete(PDFName.of('Metadata'));
  const names = catalog.lookup(PDFName.of('Names'));
  if (names instanceof PDFDict) names.delete(PDFName.of('JavaScript'));
  for (const page of pdf.getPages()) page.node.delete(PDFName.of('AA'));

  pdf.setTitle('');
  pdf.setAuthor('');
  pdf.setSubject('');
  pdf.setKeywords([]);
  pdf.setCreator('');
  pdf.setProducer('PdfFlow (local)');
  return new Uint8Array(await pdf.save());
}

/** AES-256 password protection (owner password defaults to the user password). */
export function protectBytes(bytes, userPassword, ownerPassword = '') {
  return encryptBytes(toUint8(bytes), userPassword, ownerPassword);
}

/** Removes password protection. The correct password is required. */
export function unlockBytes(bytes, password) {
  if (!password) throw new Error('Enter the password to unlock this PDF.');
  return decryptBytes(toUint8(bytes), password);
}

/** Writes output and reports size, used for the many tools that return one PDF. */
export function pdfOutput(bytes, file, suffix) {
  return makeOutput(bytes, `${baseName(file.name)}-${suffix}.pdf`);
}
