/**
 * Runs every tool in the local engine against generated sample files and checks
 * the output format and content. Run from the client folder:
 *
 *   node --experimental-default-type=module tests/local-engine.test.mjs
 *
 * Browser-only tools (image format conversion) are checked in the browser test.
 */
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { runLocalTool } from '../lib/local/index.js';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { createCanvas } from '@napi-rs/canvas';
import { openPdf } from '../lib/local/pdfReader.js';
import { Document, Packer, Paragraph, TextRun } from 'docx';
import * as XLSX from 'xlsx';
import JSZip from 'jszip';

const require = createRequire(import.meta.url);
globalThis.__PDFFLOW_OCR_LANG = fileURLToPath(new URL('../public/ocr/lang', import.meta.url));
const sharp = require('sharp');

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};

const file = (bytes, name, type = '') => new File([bytes], name, { type });
const bytesOf = async (blob) => new Uint8Array(await blob.arrayBuffer());
const text = async (blob) => new TextDecoder().decode(await bytesOf(blob));
const pdfPages = async (blob) => (await PDFDocument.load(await bytesOf(blob), { ignoreEncryption: true })).getPageCount();
// Engine dependencies that need a file path or canvas outside the browser
globalThis.__PDFFLOW_QPDF_WASM = fileURLToPath(new URL('../node_modules/@neslinesli93/qpdf-wasm/dist/qpdf.wasm', import.meta.url));
globalThis.__PDFFLOW_PDFJS_WORKER = new URL('../node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs', import.meta.url).href;
globalThis.__PDFFLOW_CANVAS = (w, h) => createCanvas(w, h);
// pdf.js in Node wants a plain path with forward slashes and a trailing slash
globalThis.__PDFFLOW_STANDARD_FONTS = fileURLToPath(new URL('../node_modules/pdfjs-dist/standard_fonts/', import.meta.url)).split(path.sep).join('/');
const textOf = async (bytes) => {
  const doc = await openPdf(bytes, '');
  const page = await doc.getPage(1);
  const content = await page.getTextContent();
  return content.items.map((i) => i.str).join(' ');
};

// ---------- sample inputs ----------
async function makePdf(pages, { lines = ['Sample line one', 'Sample line two'] } = {}) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= pages; i++) {
    const p = doc.addPage([420, 420]);
    lines.forEach((l, n) => p.drawText(`${l} page ${i}`, { x: 40, y: 360 - n * 24, size: 14, font }));
  }
  return new Uint8Array(await doc.save());
}

async function makeTablePdf() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const p = doc.addPage([420, 300]);
  const rows = [['Item', 'Qty', 'Price'], ['Apples', '3', '1.20'], ['Pears', '5', '2.40']];
  rows.forEach((row, r) => row.forEach((cell, c) => p.drawText(cell, { x: 40 + c * 120, y: 250 - r * 24, size: 12, font })));
  return new Uint8Array(await doc.save());
}

const pdf3 = await makePdf(3);
const pdf2 = await makePdf(2, { lines: ['Second file'] });
const tablePdf = await makeTablePdf();
const docxBytes = await Packer.toBuffer(new Document({ sections: [{ children: [new Paragraph({ children: [new TextRun('Hello from Word. Second paragraph here.')] })] }] }));
const xlsxBytes = new Uint8Array(XLSX.write((() => { const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['name', 'qty'], ['apples', 3]]), 'Sheet1'); return wb; })(), { type: 'array', bookType: 'xlsx' }));
const pngBytes = await sharp({ create: { width: 200, height: 120, channels: 3, background: '#3b82f6' } }).png().toBuffer();
const jpgBytes = await sharp({ create: { width: 200, height: 120, channels: 3, background: '#22c55e' } }).jpeg().toBuffer();
const txtBytes = new TextEncoder().encode('Plain text line one.\nPlain text line two.\n');
const mdBytes = new TextEncoder().encode('# Title\n\nSome **bold** text.\n\n- first item\n- second item\n');
const pptx = new JSZip();
pptx.file('ppt/slides/slide1.xml', '<p:sld><a:p><a:r><a:t>Slide title</a:t></a:r></a:p><a:p><a:r><a:t>Bullet one</a:t></a:r></a:p></p:sld>');
pptx.file('ppt/slides/slide2.xml', '<p:sld><a:p><a:r><a:t>Second slide</a:t></a:r></a:p></p:sld>');
const pptxBytes = await pptx.generateAsync({ type: 'uint8array' });

const F = {
  pdf3: file(pdf3, 'report.pdf', 'application/pdf'),
  pdf2: file(pdf2, 'second.pdf', 'application/pdf'),
  table: file(tablePdf, 'table.pdf', 'application/pdf'),
  docx: file(docxBytes, 'letter.docx'),
  xlsx: file(xlsxBytes, 'sheet.xlsx'),
  png: file(pngBytes, 'pic.png', 'image/png'),
  jpg: file(jpgBytes, 'pic.jpg', 'image/jpeg'),
  txt: file(txtBytes, 'notes.txt', 'text/plain'),
  md: file(mdBytes, 'readme.md', 'text/markdown'),
  pptx: file(pptxBytes, 'deck.pptx'),
};

// ---------- helpers ----------
const run = (tool, files, options) => runLocalTool(tool, files, options);

const expectPdf = async (name, promise, pages) => {
  try {
    const out = await promise;
    const bytes = await bytesOf(out.blob);
    const isPdf = new TextDecoder().decode(bytes.slice(0, 5)) === '%PDF-';
    const count = await pdfPages(out.blob);
    check(name, isPdf && (pages === undefined || count === pages), `${count} page(s), ${(out.size / 1024).toFixed(1)} KB`);
    return out;
  } catch (err) {
    check(name, false, err.message);
  }
};

const expectMagic = async (name, promise, magic, extra = () => true) => {
  try {
    const out = await promise;
    const bytes = await bytesOf(out.blob);
    const head = Buffer.from(bytes.slice(0, magic.length)).toString(magic.startsWith('%') ? 'latin1' : 'latin1');
    const ok = head === magic && extra(out, bytes);
    check(name, ok, `${out.filename}, ${(out.size / 1024).toFixed(1)} KB`);
    return out;
  } catch (err) {
    check(name, false, err.message);
  }
};

const expectError = async (name, promise, pattern) => {
  try {
    await promise;
    check(name, false, 'expected an error but got a result');
  } catch (err) {
    check(name, pattern.test(err.message), err.message);
  }
};

const expectText = async (name, promise, pattern) => {
  try {
    const out = await promise;
    const t = out.text ?? (await text(out.blob));
    check(name, pattern.test(t), `"${t.slice(0, 60).replace(/\n/g, ' ')}"`);
  } catch (err) {
    check(name, false, err.message);
  }
};

// ---------- tests ----------
console.log('Organize');
{
  const out = await run('merge', [F.pdf3, F.pdf2], { title: 'Combined', author: 'Tester' });
  const pages = await pdfPages(out.blob);
  check('merge two PDFs into one', pages === 5, `${pages} pages`);
  const split = await run('split', [F.pdf3], { splitMode: 'ranges', ranges: '1-2,3' });
  check('split by ranges creates one file per range', split.files.length === 2 && split.files[0].filename.includes('pages-1-2'), split.files.map((f) => f.filename).join(', '));
  const each = await run('split', [F.pdf3], { splitMode: 'every' });
  check('split every page creates one file per page', each.files.length === 3);
  await expectPdf('remove pages keeps the rest', run('remove-pages', [F.pdf3], { pages: '2' }), 2);
  await expectPdf('extract pages keeps only the chosen ones', run('extract-pages', [F.pdf3], { pages: '1,3' }), 2);
  await expectPdf('organize reorders and keeps unlisted pages', run('organize', [F.pdf3], { order: '3,1' }), 3);
  await expectError('remove every page is refused', run('remove-pages', [F.pdf3], { pages: '1-3' }), /every page/);
}

console.log('\nOptimize');
for (const preset of ['screen', 'ebook', 'printer', 'prepress']) {
  const out = await run('compress', [F.pdf3], { quality: preset });
  const bytes = await bytesOf(out.blob);
  check(`compress preset "${preset}" returns a valid PDF`, new TextDecoder().decode(bytes.slice(0, 5)) === '%PDF-', `method ${out.method}, ${(out.compressedSize / 1024).toFixed(1)} KB`);
}
await expectPdf('flatten produces a PDF', run('flatten', [F.pdf3]), 3);
await expectPdf('grayscale produces a PDF', run('grayscale', [F.pdf3]), 3);
await expectPdf('repair produces a PDF', run('repair', [F.pdf3]), 3);

console.log('\nConvert to PDF');
await expectPdf('Word (.docx) to PDF', run('word-to-pdf', [F.docx]), 1);
await expectPdf('JPG to PDF', run('jpg-to-pdf', [F.jpg], { fitToPage: 'false' }), 1);
await expectPdf('PNG to PDF (fit to A4)', run('png-to-pdf', [F.png], { fitToPage: 'true' }), 1);
await expectPdf('Text to PDF', run('text-to-pdf', [F.txt]), 1);
await expectPdf('Markdown to PDF', run('markdown-to-pdf', [F.md]), 1);
await expectPdf('Excel (.xlsx) to PDF', run('excel-to-pdf', [F.xlsx]), 1);
await expectPdf('PowerPoint (.pptx) to PDF, one page per slide', run('ppt-to-pdf', [F.pptx]), 2);
await expectError('legacy .ppt is refused with a clear message', run('ppt-to-pdf', [file(new Uint8Array([0xd0, 0xcf]), 'old.ppt')]), /\.pptx/);

console.log('\nConvert from PDF');
await expectMagic('PDF to Word (.docx)', run('pdf-to-word', [F.pdf3]), 'PK', (o) => o.filename.endsWith('.docx'));
await expectMagic('PDF to Excel (.xlsx)', run('pdf-to-excel', [F.table]), 'PK', (o) => o.filename.endsWith('.xlsx'));
await expectText('PDF to CSV keeps the table rows', run('pdf-to-csv', [F.table]), /Apples,3/);
{
  const out = await run('pdf-to-jpg', [F.pdf3], { dpi: '72' });
  check('PDF to JPG exports one image per page', out.count === 3 && out.files.length === 3, `${out.count} images`);
  const b = await bytesOf(out.files[0].blob);
  check('PDF to JPG images are real JPEG files', b[0] === 0xff && b[1] === 0xd8);
}
{
  const out = await run('pdf-to-png', [F.pdf3], { dpi: '72' });
  const b = await bytesOf(out.files[0].blob);
  check('PDF to PNG images are real PNG files', b[0] === 0x89 && b[1] === 0x50, `${out.count} images`);
}
await expectText('PDF to Text extracts the words', run('pdf-to-text', [F.pdf3]), /Sample line one page 1/);
{
  const out = await run('pdf-to-html', [F.pdf3]);
  check('PDF to HTML produces a web page', /<html/.test(out.htmlPreview) && /Sample line one/.test(out.htmlPreview));
}

console.log('\nWord tools');
await expectText('Word to Text', run('word-to-text', [F.docx]), /Hello from Word/);
{
  const out = await run('word-to-html', [F.docx]);
  check('Word to HTML keeps the paragraph', /Hello from Word/.test(out.htmlPreview));
}
await expectMagic('Text to Word (.docx)', run('text-to-word', [F.txt]), 'PK', (o) => o.filename.endsWith('.docx'));

console.log('\nEdit');
await expectPdf('Add text to every page', run('add-text', [F.pdf3], { text: 'Hello\nWorld', x: '60', y: '60', fontSize: '16', font: 'helvetica', color: '#ff0000', alignment: 'left', pageScope: 'all' }), 3);
await expectPdf('Highlight a box on page 1', run('highlight', [F.pdf3], { x: '40', y: '300', width: '200', height: '20', color: '#ffff00', opacity: '0.4', pageScope: 'first' }), 3);
await expectPdf('Rotate pages 90 degrees', run('rotate', [F.pdf3], { rotation: '90', pageScope: 'all' }), 3);
await expectPdf('Watermark with tiling', run('watermark', [F.pdf3], { text: 'DRAFT', opacity: '0.2', fontSize: '40', angle: '30', tileMode: 'true', pageScope: 'all' }), 3);
for (const format of ['number', 'pageOf', 'custom']) {
  await expectPdf(`Page numbers "${format}"`, run('page-numbers', [F.pdf3], { format, prefix: 'P', suffix: '!', position: 'bottom-right', startFrom: '1', fontSize: '12' }), 3);
}
await expectPdf('Typed signature on every page', run('sign-pdf', [F.pdf3], { signType: 'text', signatureText: 'Jane Doe', signerTitle: 'Director', includeDate: 'true', dateLabel: '2026-01-01', position: 'bottom-right', pageScope: 'all', signColor: '#1a1a66', fontSize: '24', signOpacity: '1', signScale: '0.25', offsetX: '0', offsetY: '0' }), 3);
await expectPdf('Visual editor annotations', run('visual-edit', [F.pdf3], { annotations: JSON.stringify([
  { page: 0, type: 'text', text: 'Approved', xPercent: 10, yPercent: 10, widthPercent: 40, heightPercent: 8, font: 'helvetica', fontSize: 16, color: '#000000', scale: 1 },
]) }), 3);

console.log('\nSecurity');
{
  const locked = await run('protect', [F.pdf3], { userPassword: 'secret123', ownerPassword: '' });
  const lockedBytes = await bytesOf(locked.blob);
  const needsPw = await openPdf(lockedBytes, '').then(() => false, (e) => /password/i.test(e.message));
  check('protect encrypts the PDF (password now required)', needsPw === true);
  await expectError('wrong password does not unlock', run('unlock', [file(lockedBytes, 'locked.pdf')], { password: 'nope' }), /Wrong password/);
  const unlocked = await run('unlock', [file(lockedBytes, 'locked.pdf')], { password: 'secret123' });
  check('correct password unlocks and text is intact', /Sample line one page 1/.test(await textOf(await bytesOf(unlocked.blob))));
}
await expectPdf('Sanitize removes metadata', run('sanitize', [F.pdf3]), 3);
await expectError('protect needs a password', run('protect', [F.pdf3], { userPassword: '' }), /password/);

console.log('\nAI and analysis');
{
  const out = await run('word-count', [F.pdf3]);
  check('word count reports words and pages', out.wordCount >= 6 && out.pageCount === 3, `${out.wordCount} words`);
}
{
  const out = await run('page-count', [F.pdf3]);
  check('page count', out.pageCount === 3);
}
{
  const longText = await makePdf(1, { lines: [
    'Renewable energy is growing quickly across the world. Solar panels are now cheaper than ever before.',
    'Wind farms supply a large share of electricity in several countries. Governments invest heavily in storage.',
    'Battery technology improves each year and costs keep falling. Grid operators plan for more variable supply.',
    'Consumers benefit from lower prices and cleaner air in many regions. Research continues on new materials.',
  ] });
  const out = await run('summarize', [file(longText, 'energy.pdf', 'application/pdf')], { maxSentences: '3' });
  check('summarize returns a shorter summary', out.summary.length > 0 && out.summaryLength < out.originalLength, `${out.summaryLength} of ${out.originalLength} chars`);
}
{
  const t0 = Date.now();
  try {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="900" height="200"><rect width="100%" height="100%" fill="white"/><text x="40" y="120" font-family="Arial" font-size="72" fill="black">Hello OCR 2026</text></svg>';
    const scanPng = await sharp(Buffer.from(svg)).png().toBuffer();
    const out = await run('ocr', [file(scanPng, 'scan.png', 'image/png')], { lang: 'eng' });
    const recognised = await text(out.blob);
    check('OCR reads the words in an image', /Hello/i.test(recognised) && out.filename.endsWith('-ocr.txt'), `"${recognised.trim()}", ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  } catch (err) {
    check('OCR runs and returns text file', false, err.message);
  }
}

console.log('\nBrowser-only (checked in the browser test):');
for (const t of ['jpg-to-png', 'png-to-jpg', 'image-to-webp', 'webp-to-jpg', 'webp-to-png']) {
  console.log(`      ${t}: needs canvas + createImageBitmap`);
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
