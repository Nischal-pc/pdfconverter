// Stub for Node-only imports that bundled libraries (for example the qpdf and pdf.js glue) reference in branches the browser never runs.
export function createRequire() {
  throw new Error("Node-only API is not available in the browser.");
}
export default {};
