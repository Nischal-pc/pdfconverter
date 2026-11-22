/**
 * OCR and summarising, both in the browser. The Tesseract worker, WebAssembly core
 * and English data are served from /ocr (copied from npm by scripts/copy-ocr-assets.mjs).
 */
import { createWorker } from 'tesseract.js';
import nlp from 'compromise';
import { readBytes, makeOutput, baseName } from './common.js';
import { extractText, renderPages } from './pdfCore.js';

const IS_BROWSER = typeof window !== 'undefined';

// Browser: assets are served from /ocr. Node tests set globalThis.__PDFFLOW_OCR_LANG to a
// folder on disk instead, so the bundler never has to analyse import.meta.url.
function ocrPaths() {
  if (IS_BROWSER) return { workerPath: '/ocr/worker.min.js', corePath: '/ocr/', langPath: '/ocr/lang' };
  return { langPath: globalThis.__PDFFLOW_OCR_LANG };
}

const LANG_NOTE = 'Only English is bundled. Other languages download their language data once from the Tesseract project; your document never leaves the browser.';

/** Creates a Tesseract worker for one language. The caller must terminate it. */
async function makeWorker(lang, onProgress) {
  const options = {
    logger: (m) => {
      if (m.status === 'recognizing text' && onProgress) onProgress(m.progress || 0);
    },
  };
  const paths = ocrPaths();
  if (paths.workerPath) options.workerPath = paths.workerPath;
  if (paths.corePath) options.corePath = paths.corePath;
  if (paths.langPath) options.langPath = paths.langPath;
  if (!IS_BROWSER) options.cacheMethod = 'none';
  return createWorker(lang, 1, options);
}

/** OCR of one image (PNG/JPG bytes). */
export async function recognizeImage(bytes, lang = 'eng', onProgress) {
  const worker = await makeWorker(lang, onProgress);
  try {
    const { data } = await worker.recognize(bytes);
    return (data.text || '').trim();
  } finally {
    await worker.terminate();
  }
}

/**
 * OCR for a PDF. If the PDF already has a text layer it is used directly; scanned
 * pages are rendered at 200 DPI and recognised one by one.
 */
export async function ocrPdf(bytes, lang = 'eng', onProgress = () => {}) {
  const digital = await extractText(bytes);
  if (digital.text.length >= 30) {
    return { text: digital.text, method: 'digital-extraction', numpages: digital.numpages };
  }
  const pages = await renderPages(bytes, { format: 'png', dpi: 200 });
  const worker = await makeWorker(lang);
  try {
    const chunks = [];
    for (let i = 0; i < pages.length; i++) {
      const { data } = await worker.recognize(pages[i].bytes);
      chunks.push((data.text || '').trim());
      onProgress((i + 1) / pages.length);
    }
    return { text: chunks.join('\n\n').trim(), method: 'ocr', numpages: pages.length };
  } finally {
    await worker.terminate();
  }
}

/** OCR tool: returns a text file plus the recognised text for display. */
export async function ocrFile(file, { lang = 'eng' } = {}, onProgress = () => {}) {
  const bytes = await readBytes(file);
  const isPdf = /\.pdf$/i.test(file.name) || file.type === 'application/pdf';
  const result = isPdf
    ? await ocrPdf(bytes, lang, onProgress)
    : { text: await recognizeImage(bytes, lang, onProgress), method: 'ocr' };
  if (!result.text) throw new Error('No text was recognised. Try a sharper scan.');
  const out = makeOutput(new TextEncoder().encode(result.text), `${baseName(file.name)}-ocr.txt`, 'text/plain');
  return { ...out, text: result.text, method: result.method, note: LANG_NOTE };
}

/** Extractive summary: the sentences with the most frequent meaningful words. */
export function summarizeText(rawText, maxSentences = 5) {
  const sentences = nlp(rawText).sentences().out('array');
  const wordFreq = {};
  for (const w of rawText.toLowerCase().match(/\b[a-z]{4,}\b/g) || []) {
    wordFreq[w] = (wordFreq[w] || 0) + 1;
  }
  const stop = new Set(['this', 'that', 'with', 'from', 'have', 'been', 'will', 'they', 'them', 'their', 'what', 'which', 'when', 'where', 'than', 'then', 'also', 'more', 'some', 'there', 'were', 'into', 'such']);
  const scored = sentences.map((sentence, idx) => {
    const words = sentence.toLowerCase().match(/\b[a-z]{4,}\b/g) || [];
    const score = words.reduce((sum, w) => (stop.has(w) ? sum : sum + (wordFreq[w] || 0)), 0) / Math.max(words.length, 1);
    return { sentence, score, idx };
  });
  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, maxSentences)
    .sort((a, b) => a.idx - b.idx)
    .map((s) => s.sentence)
    .join(' ');
}

/** Summary tool. Requires a text layer; scanned PDFs should go through OCR first. */
export async function summarizePdf(bytes, maxSentences = 5) {
  const { text } = await extractText(bytes);
  if (!text || text.trim().length < 50) {
    throw new Error('This PDF has no selectable text. Run "OCR" on it first.');
  }
  const summary = summarizeText(text, parseInt(maxSentences, 10) || 5);
  return {
    success: true,
    summary,
    originalLength: text.length,
    summaryLength: summary.length,
    compressionRatio: `${((1 - summary.length / text.length) * 100).toFixed(1)}%`,
    text: undefined,
  };
}
