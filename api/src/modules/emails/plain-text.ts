import type { MailWriteInput, ParsedMailDraft } from '@ismou-workspace/mail-contracts';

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

/** A draft from an email in plain words (`from` is the mailbox's own address unless it says). */
export function draftOfWords(
  words: Required<Pick<MailWriteInput, 'to' | 'cc' | 'bcc' | 'subject' | 'text'>> &
    Pick<MailWriteInput, 'from' | 'replyTo'>,
  mailboxAddress: string,
): ParsedMailDraft {
  const addresses = (list: readonly string[]) => list.map((address) => ({ address, name: null }));
  return {
    from: words.from ?? mailboxAddress,
    to: addresses(words.to),
    cc: addresses(words.cc),
    bcc: addresses(words.bcc),
    subject: words.subject,
    html: htmlOfText(words.text),
    replyTo: words.replyTo ?? null,
    forwardOf: null,
    keepAttachments: [],
  };
}
