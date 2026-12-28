const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };

/** A plain text as HTML: a blank line starts a paragraph, a single line break stays one. */
export function htmlOfText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .trim()
    .split(/\n{2,}/)
    .filter((paragraph) => paragraph !== '')
    .map(
      (paragraph) =>
        `<p>${paragraph.replace(/[&<>"]/g, (character) => ESCAPES[character] ?? character).replaceAll('\n', '<br>')}</p>`,
    )
    .join('');
}
