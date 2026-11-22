/**
 * Local tool engine. Every PdfFlow tool runs here, in the browser. Nothing is sent
 * to a server: files are read from the user's device and results are kept as
 * in-memory Blob URLs (and saved to IndexedDB by the history store).
 *
 *   const result = await runLocalTool('merge', files, options);
 *
 * The result has the same fields the UI already renders: filename, downloadUrl,
 * and tool-specific stats (text, summary, wordCount, files, ...).
 */
import { readBytes, makeOutput, baseName, parsePageSpec } from './common.js';
import {
  mergePdfs, splitPdf, removePages, extractPages, organizePdf, rotatePdf, watermarkPdf,
  addPageNumbers, addText, highlightPdf, signPdf, visualEditPdf, flattenPdf, pageCount,
} from './pdfEdit.js';
import {
  extractText, extractHtml, wordStats, renderPages, rasterPdf, structuralCompress,
  repairBytes, sanitizeBytes, protectBytes, unlockBytes,
} from './pdfCore.js';
import {
  wordToText, wordToHtml, textToWord, markdownToPdf, textToPdf, wordToPdf, excelToPdf,
  pptxToPdf, pdfToCsv, pdfToExcel, pdfToWord, imagesToPdf,
} from './office.js';
import { convertImage } from './images.js';
import { ocrFile, summarizePdf } from './ocr.js';

const need = (files, n = 1) => {
  if (!files || files.length < n) {
    throw new Error(n === 1 ? 'Please select a file first.' : `Please select at least ${n} files.`);
  }
};

/** Packages several outputs into the "files" list the UI shows with a zip option. */
const multi = (outputs) => ({
  files: outputs.map((o, i) => ({ ...o, pages: o.pages ?? String(i + 1) })),
  filename: outputs[0]?.filename,
  downloadUrl: outputs[0]?.downloadUrl,
  count: outputs.length,
});

/** Compression presets. "prepress" only re-writes the file; the others rasterise pages. */
const PRESETS = {
  screen: { dpi: 72, quality: 60 },
  ebook: { dpi: 150, quality: 75 },
  printer: { dpi: 300, quality: 85 },
};

async function compress(file, { quality = 'screen' }, onProgress) {
  const bytes = await readBytes(file);
  const structural = await structuralCompress(bytes);
  let best = structural;
  let method = 'structural';
  const preset = PRESETS[quality];
  if (preset) {
    const raster = await rasterPdf(bytes, { ...preset, onProgress });
    if (raster.length < best.length) {
      best = raster;
      method = 'raster';
    }
  }
  const out = makeOutput(best, `${baseName(file.name)}-compressed.pdf`);
  const originalSize = bytes.length;
  const compressedSize = best.length;
  const reductionPct = Math.max(0, ((originalSize - compressedSize) / originalSize) * 100);
  return {
    ...out,
    originalSize,
    compressedSize,
    reduction: `${reductionPct.toFixed(1)}%`,
    method,
    note: method === 'raster'
      ? 'Pages were re-rendered as images to reduce size, so text is no longer selectable in this file.'
      : 'Only the file structure was optimised. Choose a DPI preset for stronger compression.',
  };
}

const parseAnnotations = (value) => {
  if (!value) return [];
  if (Array.isArray(value)) return value;
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    throw new Error('The annotations data could not be read. Please reload the editor.');
  }
};

/**
 * Runs a tool by id. `options` are the strings from the tool form; `files` are the
 * File objects the user selected. Resolves with the result object, or throws an
 * Error whose message is safe to show to the user.
 */
export async function runLocalTool(toolId, files = [], options = {}, { onProgress = () => {} } = {}) {
  const first = files[0];
  switch (toolId) {
    // Organize
    case 'merge':
      need(files, 2);
      return (await mergePdfs(files, options, onProgress))[0];
    case 'split':
      need(files);
      return splitPdf(first, options);
    case 'remove-pages':
      need(files);
      return removePages(first, options);
    case 'extract-pages':
      need(files);
      return extractPages(first, options);
    case 'organize':
      need(files);
      return organizePdf(first, options);

    // Optimize
    case 'compress':
      need(files);
      return compress(first, options, onProgress);
    case 'flatten':
      need(files);
      return flattenPdf(first);
    case 'grayscale': {
      need(files);
      const bytes = await readBytes(first);
      const out = await rasterPdf(bytes, { dpi: 144, quality: 85, grayscale: true, onProgress });
      return { ...makeOutput(out, `${baseName(first.name)}-grayscale.pdf`), note: 'Pages were re-rendered in grayscale, so text is no longer selectable.' };
    }
    case 'repair':
      need(files);
      return makeOutput(await repairBytes(await readBytes(first)), `${baseName(first.name)}-repaired.pdf`);

    // Convert to PDF
    case 'word-to-pdf':
      need(files);
      return wordToPdf(first);
    case 'jpg-to-pdf':
    case 'png-to-pdf':
      need(files);
      return imagesToPdf(files, options);
    case 'text-to-pdf':
      need(files);
      return textToPdf(first);
    case 'ppt-to-pdf':
      need(files);
      return pptxToPdf(first);
    case 'excel-to-pdf':
      need(files);
      return excelToPdf(first);
    case 'markdown-to-pdf':
      need(files);
      return markdownToPdf(first);

    // Convert from PDF
    case 'pdf-to-word':
      need(files);
      return pdfToWord(await readBytes(first), first);
    case 'pdf-to-excel':
      need(files);
      return pdfToExcel(await readBytes(first), first);
    case 'pdf-to-csv':
      need(files);
      return pdfToCsv(await readBytes(first), first);
    case 'pdf-to-jpg':
    case 'pdf-to-png': {
      need(files);
      const format = toolId === 'pdf-to-png' ? 'png' : 'jpg';
      const pages = await renderPages(await readBytes(first), {
        format, dpi: parseInt(options.dpi, 10) || 150, quality: parseInt(options.quality, 10) || 92, onProgress,
      });
      const outs = pages.map((p) => makeOutput(p.bytes, `${baseName(first.name)}-page-${p.index + 1}.${format}`, format === 'png' ? 'image/png' : 'image/jpeg'));
      return outs.length === 1 ? outs[0] : multi(outs);
    }
    case 'pdf-to-text': {
      need(files);
      const { text } = await extractText(await readBytes(first));
      return { ...makeOutput(new TextEncoder().encode(text), `${baseName(first.name)}.txt`, 'text/plain'), text };
    }
    case 'pdf-to-html': {
      need(files);
      const html = await extractHtml(await readBytes(first));
      return { ...makeOutput(new TextEncoder().encode(html), `${baseName(first.name)}.html`, 'text/html'), htmlPreview: html };
    }

    // Word tools
    case 'word-to-text':
      need(files);
      return wordToText(first);
    case 'word-to-html':
      need(files);
      return wordToHtml(first);
    case 'text-to-word':
      need(files);
      return textToWord(first);

    // Images
    case 'jpg-to-png':
      need(files);
      return convertImage(first, 'png');
    case 'png-to-jpg':
      need(files);
      return convertImage(first, 'jpg', parseInt(options.quality, 10) || 92);
    case 'image-to-webp':
      need(files);
      return convertImage(first, 'webp', parseInt(options.quality, 10) || 85);
    case 'webp-to-jpg':
      need(files);
      return convertImage(first, 'jpg', parseInt(options.quality, 10) || 92);
    case 'webp-to-png':
      need(files);
      return convertImage(first, 'png');
    case 'image-to-text':
      need(files);
      return ocrFile(first, { lang: options.language || 'eng' }, onProgress);

    // Edit
    case 'sign-pdf':
      need(files);
      return signPdf(first, options);
    case 'add-text':
      need(files);
      return addText(first, options);
    case 'highlight':
      need(files);
      return highlightPdf(first, options);
    case 'rotate':
      need(files);
      return rotatePdf(first, options);
    case 'watermark':
      need(files);
      return watermarkPdf(first, options);
    case 'page-numbers':
      need(files);
      return addPageNumbers(first, options);
    case 'visual-edit':
      need(files);
      return visualEditPdf(first, parseAnnotations(options.annotations));

    // Security
    case 'protect':
      need(files);
      return makeOutput(await protectBytes(await readBytes(first), options.userPassword, options.ownerPassword), `${baseName(first.name)}-protected.pdf`);
    case 'unlock':
      need(files);
      return makeOutput(await unlockBytes(await readBytes(first), options.password), `${baseName(first.name)}-unlocked.pdf`);
    case 'sanitize':
      need(files);
      return makeOutput(await sanitizeBytes(await readBytes(first)), `${baseName(first.name)}-sanitized.pdf`);

    // AI and analysis
    case 'ocr':
      need(files);
      return ocrFile(first, { lang: options.lang || 'eng' }, onProgress);
    case 'summarize':
      need(files);
      return await summarizePdf(await readBytes(first), options.maxSentences || 5);
    case 'word-count':
      need(files);
      return wordStats(await readBytes(first));
    case 'page-count':
      need(files);
      return { success: true, pageCount: await pageCount(first) };

    default:
      throw new Error(`"${toolId}" is not available.`);
  }
}

export { parsePageSpec };
