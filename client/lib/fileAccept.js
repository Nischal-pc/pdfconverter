// Matches by extension or MIME type, since iOS/Android often send an empty or generic MIME type
export function isAllowedFile(file, accept) {
  if (!accept) return true;
  const name = (file.name || '').toLowerCase();
  return Object.entries(accept).some(([mime, extensions]) =>
    extensions.some((ext) => name.endsWith(ext)) ||
    (mime.endsWith('/*') ? (file.type || '').startsWith(mime.slice(0, -1)) : file.type === mime)
  );
}
