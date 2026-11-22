/**
 * qpdf (Apache-2.0) compiled to WebAssembly. Used for encryption, decryption,
 * repair and structural compression. Runs in the browser; the WASM file is served
 * from /qpdf (copied from npm by scripts/copy-ocr-assets.mjs).
 *
 * qpdf can only run once per instance, so every call creates a fresh one.
 */

import { openPdf } from './pdfReader.js';

const IS_BROWSER = typeof window !== 'undefined';

async function loadModule() {
  const mod = await import('@neslinesli93/qpdf-wasm');
  return mod.default || mod;
}

function wasmLocation() {
  if (IS_BROWSER) return '/qpdf/qpdf.wasm';
  return globalThis.__PDFFLOW_QPDF_WASM;
}

/**
 * Runs qpdf with the given arguments on `input` and returns the output bytes.
 * Exit codes 0 (ok) and 3 (ok with warnings) are success; anything else throws.
 */
export async function runQpdf(input, args) {
  const createModule = await loadModule();
  const log = [];
  const qpdf = await createModule({
    locateFile: () => wasmLocation(),
    noInitialRun: true,
    print: (s) => log.push(s),
    printErr: (s) => log.push(s),
  });
  const inPath = '/input.pdf';
  const outPath = '/output.pdf';
  qpdf.FS.writeFile(inPath, input);
  const code = qpdf.callMain(buildArgs(args, inPath, outPath));
  if (code !== 0 && code !== 3) {
    const text = log.join(String.fromCharCode(10));
    if (/password/i.test(text)) throw Object.assign(new Error('PASSWORD'), { code: 'PASSWORD' });
    throw new Error(friendly(text));
  }
  return new Uint8Array(qpdf.FS.readFile(outPath));
}

/** qpdf takes the input path before options and the output path last after "--". */
function buildArgs(args, inPath, outPath) {
  return [...args, inPath, outPath];
}

function friendly(text) {
  if (/not a pdf|damaged|invalid|unable/i.test(text)) return 'This file is too damaged to process. Try "Repair PDF" first.';
  return 'The PDF could not be processed.';
}

/** Adds AES-256 encryption. The owner password defaults to the user password. */
export function encryptBytes(bytes, userPassword, ownerPassword = '') {
  if (!userPassword) throw new Error('Enter a password to protect the PDF.');
  const owner = ownerPassword || userPassword;
  return runQpdf(bytes, ['--encrypt', userPassword, owner, '256', '--']);
}

/** Removes encryption. Requires the correct password when the file is encrypted. */
export async function decryptBytes(bytes, password = '') {
  // pdf.js checks the password reliably on every platform; qpdf then writes the unlocked file
  await openPdf(bytes, password);
  const args = password ? [`--password=${password}`, '--decrypt', '--'] : ['--decrypt', '--'];
  return runQpdf(bytes, args);
}

/** Rewrites the file, rebuilding broken cross-reference tables. */
export function repairWithQpdf(bytes) {
  return runQpdf(bytes, ['--']);
}

/** Object streams and recompressed streams: smaller files with identical content. */
export function compressStructure(bytes) {
  return runQpdf(bytes, ['--object-streams=generate', '--compress-streams=y', '--recompress-flate', '--compression-level=9', '--']);
}
