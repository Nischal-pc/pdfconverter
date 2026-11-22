/** Page count of a PDF, read in the browser with the local engine. */
export async function getPdfPageCount(file) {
  if (!file || file.type !== 'application/pdf') return null;
  try {
    const { pageCount } = await import('./local/pdfEdit.js');
    return await pageCount(file);
  } catch (err) {
    console.warn('Could not read PDF page count:', err);
    return null;
  }
}
