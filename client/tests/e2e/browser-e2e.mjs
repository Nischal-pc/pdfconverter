// Real-browser check of the local engine: uploads files on the actual tool pages,
// runs tools, and records every network request to prove nothing leaves the device.
import { chromium } from 'playwright-core';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import sharp from 'sharp';
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.BASE_URL || 'http://localhost:3100';
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const OUT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};

// ---------- fixtures ----------
async function makePdf(pages, lines) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= pages; i++) {
    const p = doc.addPage([420, 420]);
    lines.forEach((l, n) => p.drawText(`${l} p${i}`, { x: 40, y: 360 - n * 24, size: 14, font }));
  }
  return Buffer.from(await doc.save());
}
const reportPdf = path.join(OUT, 'report.pdf');
const secondPdf = path.join(OUT, 'second.pdf');
fs.writeFileSync(reportPdf, await makePdf(3, ['Quarterly revenue grew strongly this year.', 'Customers praised the new onboarding flow.']));
fs.writeFileSync(secondPdf, await makePdf(2, ['Appendix material for the report.']));
const scanPng = path.join(OUT, 'scan.png');
fs.writeFileSync(scanPng, await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="900" height="200"><rect width="100%" height="100%" fill="white"/><text x="40" y="120" font-family="Arial" font-size="72" fill="black">Hello OCR 2026</text></svg>')).png().toBuffer());
const photoJpg = path.join(OUT, 'photo.jpg');
fs.writeFileSync(photoJpg, await sharp({ create: { width: 240, height: 160, channels: 3, background: '#22c55e' } }).jpeg().toBuffer());
const photoWebp = path.join(OUT, 'photo.webp');
fs.writeFileSync(photoWebp, await sharp({ create: { width: 240, height: 160, channels: 3, background: '#f97316' } }).webp().toBuffer());

// ---------- browser ----------
const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const context = await browser.newContext({ acceptDownloads: true });
const page = await context.newPage();

const external = [];   // requests to anything other than the local site
const posts = [];      // any POST, which would mean data was sent
const consoleErrors = [];
page.on('request', (req) => {
  const url = req.url();
  if (!url.startsWith(BASE) && !url.startsWith('data:') && !url.startsWith('blob:')) external.push(url);
  if (req.method() === 'POST') posts.push(`${req.method()} ${url}`);
});
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message}`));

async function runTool(toolId, filePaths, { wait = 'never left', timeout = 120000, password = null } = {}) {
  await page.goto(`${BASE}/tools/${toolId}`, { waitUntil: 'networkidle' });
  await page.setInputFiles('input[type="file"]', filePaths);
  await page.waitForTimeout(800);
  if (password) await page.locator('input[type="password"]').first().fill(password);
  const submit = page.locator('form button[type="submit"]').first();
  await submit.click();
  await page.getByText(wait, { exact: false }).first().waitFor({ timeout });
}

// Tools that prove the core features, each on a real page with real files.
const cases = [
  ['merge', [reportPdf, secondPdf], 'Merge'],
  ['word-count', [reportPdf], 'Word'],
  ['pdf-to-text', [reportPdf], 'PDF to Text'],
  ['protect', [reportPdf], 'Protect', { password: 'secret123' }],
  ['image-to-text', [scanPng], 'OCR'],
  ['jpg-to-png', [photoJpg], 'JPG to PNG'],
  ['webp-to-jpg', [photoWebp], 'WebP to JPG'],
];

for (const [toolId, files, label, extra = {}] of cases) {
  const t0 = Date.now();
  try {
    await runTool(toolId, files, extra);
    check(`${label} runs in the browser`, true, `${((Date.now() - t0) / 1000).toFixed(1)} s`);
  } catch (err) {
    const toast = await page.locator('[role="status"], div[class*="toast"]').allInnerTexts().catch(() => []);
    check(`${label} runs in the browser`, false, `${err.message.split('\n')[0]} | toasts: ${toast.join(' / ').slice(0, 160)}`);
  }
}

// The OCR result panel should show the recognised words (checked before navigating away)
await runTool('image-to-text', [scanPng]);
check('OCR result shows the recognised words', (await page.locator('body').innerText()).includes('Hello'));

// History lives in IndexedDB and should list what we processed.
await page.goto(`${BASE}/history`, { waitUntil: 'networkidle' });
await page.waitForTimeout(1000);
const historyCount = await page.evaluate(async () => {
  const req = indexedDB.open('pdfflow_local_db');
  const db = await new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });
  if (!db.objectStoreNames.contains('history')) return -1;
  return await new Promise((res) => {
    const r = db.transaction('history').objectStore('history').count();
    r.onsuccess = () => res(r.result);
  });
});
check('history is stored in IndexedDB', historyCount >= cases.length, `${historyCount} entries`);
const historyText = await page.locator('body').innerText();
check('history page lists processed tools', /Merge|Word|OCR/i.test(historyText));

// Privacy: nothing about the documents may leave the browser.
const externalHosts = [...new Set(external.map((u) => { try { return new URL(u).host; } catch { return u; } }))];
check('no requests to other servers', external.length === 0, external.length ? externalHosts.join(', ') : 'none');
check('no POST requests (no uploads)', posts.length === 0, posts.length ? posts.join('; ') : 'none');

const realErrors = consoleErrors.filter((e) => !/favicon|Failed to load resource: the server responded with a status of 404/.test(e));
check('no JavaScript errors in the console', realErrors.length === 0, realErrors.slice(0, 2).join(' | ').slice(0, 200));

await browser.close();
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} browser checks passed`);
process.exit(failed ? 1 : 0);
