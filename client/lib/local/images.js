/**
 * Image format conversions (JPG, PNG, WebP). These use the browser's own image
 * decoder and canvas, so they run only in a browser, never on a server.
 */
import { readBytes, makeOutput, baseName } from './common.js';

const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

/** Decodes any supported image into an ImageBitmap. */
async function decode(file) {
  if (typeof createImageBitmap !== 'function') {
    throw new Error('Image conversion needs a modern browser (createImageBitmap is not available).');
  }
  try {
    return await createImageBitmap(file);
  } catch {
    throw new Error(`"${file.name}" could not be read as an image.`);
  }
}

/** Draws the bitmap to a canvas and encodes it. White background is used for JPG. */
async function encode(bitmap, mime, quality) {
  const width = bitmap.width;
  const height = bitmap.height;
  let canvas;
  if (typeof OffscreenCanvas !== 'undefined') {
    canvas = new OffscreenCanvas(width, height);
  } else {
    canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
  }
  const ctx = canvas.getContext('2d');
  if (mime === 'image/jpeg') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
  }
  ctx.drawImage(bitmap, 0, 0);
  const q = Math.min(1, Math.max(0.05, (quality || 92) / 100));
  const blob = canvas.convertToBlob
    ? await canvas.convertToBlob({ type: mime, quality: q })
    : await new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Encoding failed'))), mime, q));
  if (blob.type !== mime) {
    throw new Error(`This browser cannot save ${mime.split('/')[1].toUpperCase()} images. Try a different output format.`);
  }
  return new Uint8Array(await blob.arrayBuffer());
}

/** Converts one image to another format. */
export async function convertImage(file, targetExt, quality = 92) {
  const mime = MIME[targetExt];
  if (!mime) throw new Error(`Unsupported output format: ${targetExt}`);
  const bitmap = await decode(file);
  const bytes = await encode(bitmap, mime, quality);
  bitmap.close?.();
  return makeOutput(bytes, `${baseName(file.name)}.${targetExt === 'jpeg' ? 'jpg' : targetExt}`, mime);
}

export { readBytes };
