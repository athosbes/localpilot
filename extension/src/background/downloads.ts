/**
 * chrome.downloads.download rejects absolute paths, parent traversal and characters
 * that are illegal on the host filesystem. Filenames reach us from free-form prompts
 * and from the editor, so they are normalised into a safe relative path first.
 */
export function sanitizeDownloadFilename(raw: string | undefined): string {
  const BACKSLASH = 92;
  const ILLEGAL = '<>:"|?*';

  const segments: string[] = [];
  let current = '';
  const flush = () => {
    const segment = current.replace(/^\.+$/, '').trim();
    if (segment) segments.push(segment);
    current = '';
  };

  for (const char of (raw ?? '').trim()) {
    const code = char.charCodeAt(0);
    if (char === '/' || code === BACKSLASH) flush();
    else if (code >= 32 && !ILLEGAL.includes(char)) current += char;
  }
  flush();

  const filename = segments.join('/') || `screenshot-${Date.now()}`;
  return /\.(png|jpe?g)$/i.test(filename) ? filename : `${filename}.png`;
}
