import type { MailWriteInput, ParsedMailDraft } from '@ismou-workspace/mail-contracts';
import { htmlOfText } from '@ismou-workspace/mail-contracts/mime';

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
