// Copies Tesseract's worker, WebAssembly core and English language data into public/ocr
// so OCR runs entirely from this site. No document or model request goes to a CDN.
import { cpSync, mkdirSync, copyFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = join(dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const out = join(root, 'public', 'ocr');
const lang = join(out, 'lang');
mkdirSync(lang, { recursive: true });

const tessDir = dirname(require.resolve('tesseract.js/package.json'));
copyFileSync(join(tessDir, 'dist', 'worker.min.js'), join(out, 'worker.min.js'));

const coreDir = dirname(require.resolve('tesseract.js-core/package.json'));
for (const f of readdirSync(coreDir)) {
  // Only the LSTM builds: tesseract.js v7 uses them, the legacy builds are not needed
  if (/^tesseract-core.*lstm.*\.(js|wasm)$/.test(f)) copyFileSync(join(coreDir, f), join(out, f));
}

const dataDir = dirname(require.resolve('@tesseract.js-data/eng/package.json'));
const traineddata = join(dataDir, '4.0.0', 'eng.traineddata.gz');
if (!existsSync(traineddata)) throw new Error('English language data not found: ' + traineddata);
copyFileSync(traineddata, join(lang, 'eng.traineddata.gz'));
// pdf.js worker for on-page previews, served from this site instead of a CDN
const pdfjsBuild = join(dirname(require.resolve('pdfjs-dist/package.json')), 'build');
mkdirSync(join(root, 'public', 'pdfjs'), { recursive: true });
copyFileSync(join(pdfjsBuild, 'pdf.worker.min.mjs'), join(root, 'public', 'pdfjs', 'pdf.worker.min.mjs'));
// Legacy build worker: used by the engine's reader (must match the library build it serves)
mkdirSync(join(root, 'public', 'pdfjs', 'legacy'), { recursive: true });
copyFileSync(join(dirname(require.resolve('pdfjs-dist/package.json')), 'legacy', 'build', 'pdf.worker.min.mjs'), join(root, 'public', 'pdfjs', 'legacy', 'pdf.worker.min.mjs'));
// pdf.js standard font files, so text in non-embedded fonts renders without a CDN
const stdFonts = join(dirname(require.resolve('pdfjs-dist/package.json')), 'standard_fonts');
mkdirSync(join(root, 'public', 'pdfjs', 'standard_fonts'), { recursive: true });
for (const f of readdirSync(stdFonts)) copyFileSync(join(stdFonts, f), join(root, 'public', 'pdfjs', 'standard_fonts', f));
// qpdf WebAssembly module
const qpdfDir = dirname(require.resolve('@neslinesli93/qpdf-wasm/package.json'));
mkdirSync(join(root, 'public', 'qpdf'), { recursive: true });
copyFileSync(join(qpdfDir, 'dist', 'qpdf.wasm'), join(root, 'public', 'qpdf', 'qpdf.wasm'));
console.log('OCR assets copied to', out);
