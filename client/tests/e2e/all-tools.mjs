import { fileURLToPath } from 'node:url';
// Runs every PdfFlow tool in real Chrome on its own page, using sample files, and
// checks that each one produces a result and that nothing is sent to a server.
import { chromium } from 'playwright-core';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { Document, Packer, Paragraph, TextRun } from 'docx';
import * as XLSX from 'xlsx';
import JSZip from 'jszip';
import sharp from 'sharp';
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.BASE_URL || 'http://localhost:3100';
const CHROME_PATH = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const OUT = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), 'fixtures');
fs.mkdirSync(OUT, { recursive: true });

// ---------- fixtures ----------
const write = (name, data) => { const p = path.join(OUT, name); fs.writeFileSync(p, data); return p; };

async function makePdf(pages, lines) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= pages; i++) {
    const p = doc.addPage([420, 420]);
    lines.forEach((l, n) => p.drawText(`${l} p${i}`, { x: 40, y: 360 - n * 24, size: 14, font }));
  }
  return Buffer.from(await doc.save());
}
const F = {
  report: write('report.pdf', await makePdf(3, ['Quarterly revenue grew strongly this year.', 'Customers praised the new onboarding flow.'])),
  second: write('second.pdf', await makePdf(2, ['Appendix material for the report.'])),
  scanPng: write('scan.png', await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="900" height="200"><rect width="100%" height="100%" fill="white"/><text x="40" y="120" font-family="Arial" font-size="72" fill="black">Hello OCR 2026</text></svg>')).png().toBuffer()),
  photoJpg: write('photo.jpg', await sharp({ create: { width: 240, height: 160, channels: 3, background: '#22c55e' } }).jpeg().toBuffer()),
  photoWebp: write('photo.webp', await sharp({ create: { width: 240, height: 160, channels: 3, background: '#f97316' } }).webp().toBuffer()),
  notes: write('notes.txt', 'Plain text line one.\nPlain text line two.\n'),
  readme: write('readme.md', '# Title\n\nSome **bold** text.\n\n- first item\n- second item\n'),
  letter: write('letter.docx', await Packer.toBuffer(new Document({ sections: [{ children: [new Paragraph({ children: [new TextRun('Hello from Word. Second paragraph here.')] })] }] }))),
  sheet: write('sheet.xlsx', XLSX.write((() => { const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['name', 'qty'], ['apples', 3], ['pears', 5]]), 'Sheet1'); return wb; })(), { type: 'buffer', bookType: 'xlsx' })),
  deck: write('deck.pptx', await (async () => { const z = new JSZip(); z.file('ppt/slides/slide1.xml', '<p:sld><a:p><a:r><a:t>Slide title</a:t></a:r></a:p></p:sld>'); z.file('ppt/slides/slide2.xml', '<p:sld><a:p><a:r><a:t>Second slide</a:t></a:r></a:p></p:sld>'); return z.generateAsync({ type: 'nodebuffer' }); })()),
};
// encrypted sample for "Unlock PDF"
// Encrypted sample made with the engine's own protect tool (qpdf, AES-256)
const root = fileURLToPath(new URL('../../', import.meta.url));
globalThis.__PDFFLOW_QPDF_WASM = fileURLToPath(new URL('../../node_modules/@neslinesli93/qpdf-wasm/dist/qpdf.wasm', import.meta.url));
const { protectBytes } = await import(new URL('../../lib/local/pdfCore.js', import.meta.url).href);
void root;
F.locked = write('locked.pdf', Buffer.from(await protectBytes(new Uint8Array(fs.readFileSync(F.report)), 'pw123', 'pw123')));

// tool id -> [files, extra]
const PDF = [F.report];
const CASES = {
  merge: [[F.report, F.second]],
  split: [PDF], 'remove-pages': [PDF], 'extract-pages': [PDF], organize: [PDF],
  compress: [PDF], flatten: [PDF], grayscale: [PDF], repair: [PDF],
  'word-to-pdf': [[F.letter]], 'jpg-to-pdf': [[F.photoJpg]], 'png-to-pdf': [[F.scanPng]],
  'text-to-pdf': [[F.notes]], 'ppt-to-pdf': [[F.deck]], 'excel-to-pdf': [[F.sheet]], 'markdown-to-pdf': [[F.readme]],
  'pdf-to-word': [PDF], 'pdf-to-excel': [PDF], 'pdf-to-csv': [PDF], 'pdf-to-jpg': [PDF], 'pdf-to-png': [PDF],
  'pdf-to-text': [PDF], 'pdf-to-html': [PDF],
  'word-to-text': [[F.letter]], 'word-to-html': [[F.letter]], 'text-to-word': [[F.notes]],
  'jpg-to-png': [[F.photoJpg]], 'png-to-jpg': [[F.scanPng]], 'image-to-webp': [[F.scanPng]],
  'webp-to-jpg': [[F.photoWebp]], 'webp-to-png': [[F.photoWebp]], 'image-to-text': [[F.scanPng]],
  rotate: [PDF], watermark: [PDF], 'page-numbers': [PDF],
  protect: [PDF, { password: 'secret123' }], unlock: [[F.locked], { password: 'pw123' }], sanitize: [PDF],
  ocr: [[F.scanPng]], summarize: [PDF], 'word-count': [PDF],
};

// ---------- browser ----------
const browser = await chromium.launch({ executablePath: CHROME_PATH, headless: true });
const context = await browser.newContext({ acceptDownloads: true });
const page = await context.newPage();
const external = [];
const posts = [];
const pageErrors = [];
page.on('request', (req) => {
  const url = req.url();
  if (!url.startsWith(BASE) && !url.startsWith('data:') && !url.startsWith('blob:')) external.push(url);
  if (req.method() === 'POST') posts.push(url);
});
page.on('pageerror', (e) => pageErrors.push(e.message));

const toasts = () => page.locator('[role="status"]').allInnerTexts().catch(() => []);

async function runOne(toolId, [files, extra = {}]) {
  await page.goto(`${BASE}/tools/${toolId}`, { waitUntil: 'networkidle', timeout: 60000 });
  await page.setInputFiles('input[type="file"]', files);
  await page.waitForTimeout(600);
  // Fill required text fields with a sensible default (page list, order, text)
  const required = page.locator('form input[required]:not([type="password"]):not([type="file"]), form textarea[required]');
  const n = await required.count();
  for (let i = 0; i < n; i++) {
    const el = required.nth(i);
    if (!(await el.inputValue().catch(() => ''))) {
      const tag = await el.evaluate((e) => e.tagName);
      await el.fill(tag === 'TEXTAREA' ? 'Hello' : '1');
    }
  }
  if (extra.password) await page.locator('input[type="password"]').first().fill(extra.password);
  await page.locator('form button[type="submit"]').first().click();
  const ok = page.getByText('never left this device', { exact: false });
  const fail = page.locator('[role="status"]').filter({ hasText: /error|wrong|not|could|no |please|needs|cannot|only|enter|invalid|too|failed|select|refused/i });
  const deadline = Date.now() + 90000;
  while (Date.now() < deadline) {
    if (await ok.count()) return { ok: true };
    if (await fail.count()) return { ok: false, msg: (await fail.first().innerText()).replace(/\s+/g, ' ').slice(0, 160) };
    await page.waitForTimeout(400);
  }
  return { ok: false, msg: 'timed out waiting for a result' };
}

const results = [];
const ids = Object.keys(CASES);
for (const id of ids) {
  const t0 = Date.now();
  let r;
  try { r = await runOne(id, CASES[id][0] ? [CASES[id][0], CASES[id][1]] : []); }
  catch (err) { r = { ok: false, msg: err.message.split('\n')[0].slice(0, 160) }; }
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  results.push({ id, ok: r.ok });
  console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${id.padEnd(16)} ${secs.padStart(5)}s  ${r.ok ? '' : r.msg}`);
}

// Visual tools: the editor is the default view. Test both the editor and the batch form.
for (const id of ['sign-pdf', 'add-text']) {
  for (const mode of ['visual', 'batch']) {
    const t0 = Date.now();
    let r;
    try {
      await page.goto(`${BASE}/tools/${id}`, { waitUntil: 'networkidle', timeout: 60000 });
      await page.setInputFiles('input[type="file"]', [F.report]);
      await page.waitForTimeout(1200);
      if (mode === 'visual') {
        await page.getByRole('button', { name: /Type Text/ }).first().click();
        await page.locator('canvas').first().click({ position: { x: 120, y: 160 } });
        await page.waitForTimeout(400);
        const [dl] = await Promise.all([
          page.waitForEvent('download', { timeout: 60000 }),
          page.getByRole('button', { name: /Apply & Download PDF/ }).first().click(),
        ]);
        const dlPath = await dl.path();
        const size = fs.statSync(dlPath).size;
        if (!dl.suggestedFilename().endsWith('.pdf') || size < 500) throw new Error(`bad download ${dl.suggestedFilename()} ${size} bytes`);
        r = { ok: true };
      } else {
        await page.getByRole('button', { name: /Batch Options/ }).first().click();
        await page.waitForTimeout(400);
        const required = page.locator('form input[required], form textarea[required]');
        for (let i = 0; i < (await required.count()); i++) {
          const el = required.nth(i);
          if (!(await el.inputValue().catch(() => ''))) await el.fill('Hello');
        }
        await page.locator('form button[type="submit"]').first().click();
        await page.getByText('never left this device', { exact: false }).first().waitFor({ timeout: 60000 });
        r = { ok: true };
      }
    } catch (err) {
      const msg = await page.locator('[role="status"]').allInnerTexts().catch(() => []);
      r = { ok: false, msg: (msg.join(' / ') || err.message.split(String.fromCharCode(10))[0]).slice(0, 160) };
    }
    const label = `${id} (${mode})`;
    results.push({ id: label, ok: r.ok });
    console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${label.padEnd(16)} ${(((Date.now() - t0) / 1000).toFixed(1)).padStart(5)}s  ${r.ok ? '' : r.msg}`);
  }
}

// visual editor placement check handled above; now privacy checks across the whole run
const hosts = [...new Set(external.map((u) => { try { return new URL(u).host; } catch { return u; } }))];
console.log(`\nthird-party requests during all runs: ${external.length} ${hosts.length ? '(' + hosts.join(', ') + ')' : ''}`);
console.log(`POST requests (uploads): ${posts.length}`);
console.log(`page errors: ${pageErrors.length}${pageErrors.length ? ' - ' + pageErrors.slice(0, 3).join(' | ').slice(0, 300) : ''}`);

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} tools passed in the browser`);
process.exit(failed.length ? 1 : 0);
