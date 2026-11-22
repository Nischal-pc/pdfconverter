/**
 * Reading PDFs with pdf.js (Apache-2.0): text, positioned text rows, HTML export,
 * page rendering to JPG/PNG, and page counts. Runs in the browser; the worker is
 * served from /pdfjs.
 */

const IS_BROWSER = typeof window !== 'undefined';

let pdfjsPromise = null;

async function pdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = (async () => {
      const lib = await import('pdfjs-dist/legacy/build/pdf.mjs');
      if (IS_BROWSER) {
        lib.GlobalWorkerOptions.workerSrc = '/pdfjs/legacy/pdf.worker.min.mjs';
      } else if (globalThis.__PDFFLOW_PDFJS_WORKER) {
        lib.GlobalWorkerOptions.workerSrc = globalThis.__PDFFLOW_PDFJS_WORKER;
      }
      return lib;
    })();
  }
  return pdfjsPromise;
}

/** Standard PDF fonts ship with the site (no CDN lookups from visitors' browsers). */
function standardFontsLocation() {
  if (IS_BROWSER) return '/pdfjs/standard_fonts/';
  return globalThis.__PDFFLOW_STANDARD_FONTS;
}

/** Canvas used for rendering: the DOM in browsers, or a test-provided canvas in Node. */
function makeCanvas(width, height) {
  if (IS_BROWSER) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }
  if (!globalThis.__PDFFLOW_CANVAS) throw new Error('Rendering needs a browser canvas.');
  return globalThis.__PDFFLOW_CANVAS(width, height);
}

const canvasFactory = {
  create(width, height) {
    const canvas = makeCanvas(width, height);
    return { canvas, context: canvas.getContext('2d') };
  },
  reset(entry, width, height) {
    entry.canvas.width = width;
    entry.canvas.height = height;
  },
  destroy(entry) {
    entry.canvas.width = 0;
    entry.canvas.height = 0;
    entry.canvas = null;
    entry.context = null;
  },
};

/** Opens a PDF. Throws readable messages for encrypted and unreadable files. */
export async function openPdf(bytes, password = '') {
  const lib = await pdfjs();
  const task = lib.getDocument({
    data: new Uint8Array(bytes).slice(),
    password: password || undefined,
    standardFontDataUrl: standardFontsLocation(),
    canvasFactory,
    isEvalSupported: false,
  });
  try {
    return await task.promise;
  } catch (err) {
    if (err?.name === 'PasswordException') {
      throw new Error(password ? 'Wrong password. Try again.' : 'This PDF needs its password. Enter it to continue.');
    }
    console.warn('pdf.js could not open the file:', err?.message || err);
    throw new Error('This file is not a readable PDF. Try "Repair PDF" on it.');
  }
}

/** Text items on one page with their positions (PDF points, origin bottom-left). */
async function pageItems(page) {
  const content = await page.getTextContent();
  return content.items
    .filter((item) => item.str && item.str.trim() !== '')
    .map((item) => ({
      text: item.str,
      x: item.transform[4],
      y: item.transform[5],
      w: item.width || 0,
      size: Math.abs(item.transform[3]) || item.height || 10,
    }));
}

/** Groups items into lines, top of page first. */
function toLines(items) {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines = [];
  let current = null;
  for (const item of sorted) {
    if (!current || Math.abs(item.y - current.y) > item.size * 0.6) {
      current = { y: item.y, items: [] };
      lines.push(current);
    }
    current.items.push(item);
  }
  return lines.map((line) => ({ ...line, items: line.items.sort((a, b) => a.x - b.x) }));
}

/** Plain text, page by page. */
export async function extractText(bytes, password = '') {
  const doc = await openPdf(bytes, password);
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const lines = toLines(await pageItems(page)).map((line) => {
      let text = '';
      let last = null;
      for (const it of line.items) {
        if (last && it.x - (last.x + last.w) > last.size * 0.2) text += ' ';
        text += it.text;
        last = it;
      }
      return text.trim();
    });
    pages.push(lines.join('\n').trim());
  }
  return { numpages: doc.numPages, text: pages.join('\n\n').replace(/\n{3,}/g, '\n\n').trim() };
}

/** Table-like rows: each line is split into cells where the horizontal gap is large. */
export async function extractRows(bytes, password = '') {
  const doc = await openPdf(bytes, password);
  const rows = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    for (const line of toLines(await pageItems(page))) {
      const cells = [];
      let last = null;
      for (const it of line.items) {
        if (last && it.x - (last.x + last.w) < last.size * 0.8) {
          cells[cells.length - 1] += ` ${it.text}`;
        } else {
          cells.push(it.text);
        }
        last = it;
      }
      rows.push(cells.map((c) => c.trim()));
    }
  }
  return rows;
}

const escapeHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** A simple, escaped HTML version of the document's text, one section per page. */
export async function extractHtml(bytes, password = '') {
  const doc = await openPdf(bytes, password);
  const sections = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const paragraphs = toLines(await pageItems(page)).map((line) => {
      const text = line.items.map((it) => it.text).join(' ').trim();
      return `<p>${escapeHtml(text)}</p>`;
    });
    sections.push(`<section id="page-${i}">\n${paragraphs.join('\n')}\n</section>`);
  }
  return `<!doctype html><html><head><meta charset="utf-8"><title>PDF export</title></head><body>\n${sections.join('\n')}\n</body></html>`;
}

/** Number of pages. */
export async function pageCountOf(bytes, password = '') {
  const doc = await openPdf(bytes, password);
  return doc.numPages;
}

/** Encodes a rendered canvas in the requested format. */
async function encodeCanvas(canvas, format, quality) {
  if (IS_BROWSER) {
    const mime = format === 'png' ? 'image/png' : 'image/jpeg';
    const blob = await new Promise((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not encode the page'))), mime, quality / 100)
    );
    return new Uint8Array(await blob.arrayBuffer());
  }
  return new Uint8Array(canvas.encodeSync(format === 'png' ? 'png' : 'jpeg', quality));
}

/**
 * Renders one page to an image. `scale` is the zoom relative to 72 DPI.
 * Returns { width, height, bytes } in points for the page size.
 */
export async function renderPage(doc, pageNumber, { scale = 2, format = 'jpg', quality = 92, grayscale = false } = {}) {
  const page = await doc.getPage(pageNumber);
  const viewport = page.getViewport({ scale });
  const canvas = makeCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
  const context = canvas.getContext('2d');
  if (format === 'jpg') {
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
  }
  await page.render({ canvasContext: context, viewport, canvas }).promise;
  if (grayscale) {
    const img = context.getImageData(0, 0, canvas.width, canvas.height);
    const d = img.data;
    for (let p = 0; p < d.length; p += 4) {
      const g = 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2];
      d[p] = d[p + 1] = d[p + 2] = g;
    }
    context.putImageData(img, 0, 0);
  }
  const base = page.getViewport({ scale: 1 });
  const bytes = await encodeCanvas(canvas, format, quality);
  return { width: base.width, height: base.height, bytes };
}

/** Renders every page. Calls onProgress with a value from 0 to 1. */
export async function renderPages(bytes, { format = 'jpg', dpi = 150, quality = 92, grayscale = false, password = '', onProgress = () => {} } = {}, doc = null) {
  const pdf = doc || (await openPdf(bytes, password));
  const outputs = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const rendered = await renderPage(pdf, i, { scale: dpi / 72, format, quality, grayscale });
    outputs.push({ index: i - 1, ...rendered });
    onProgress(i / pdf.numPages);
  }
  return outputs;
}
