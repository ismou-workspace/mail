import { type MailSearch, mailSearchOf } from '@ismou-workspace/mail-contracts';

/** What the advanced search's form holds; everything else of a search is words. */
export interface SearchForm {
  from: string;
  to: string;
  subject: string;
  words: string;
  after: string;
  before: string;
  /** '' looks everywhere but the trash and the spam. */
  folder: string;
  unread: boolean;
  flagged: boolean;
  attachments: boolean;
}

const quoted = (word: string) => (/\s/.test(word) ? `"${word}"` : word);

export function formOf(text: string): SearchForm {
  const search = mailSearchOf(text);
  return {
    from: search.from.join(' '),
    to: search.to.join(' '),
    subject: search.subject.join(' '),
    words: [...search.words.map(quoted), ...search.excluded.map((word) => `-${quoted(word)}`)].join(
      ' ',
    ),
    after: search.after ?? '',
    before: search.before ?? '',
    folder: search.folder ?? '',
    unread: search.unread === true,
    flagged: search.flagged === true,
    attachments: search.hasAttachment,
  };
}

export function searchOf(form: SearchForm): MailSearch {
  // The words are read as the bar reads them: "exact words" and -excluded ones.
  const typed = mailSearchOf(form.words);
  const one = (value: string) => (value.trim() ? [value.trim()] : []);
  return {
    words: typed.words,
    excluded: typed.excluded,
    from: one(form.from),
    to: one(form.to),
    subject: one(form.subject),
    hasAttachment: form.attachments,
    unread: form.unread || undefined,
    flagged: form.flagged || undefined,
    folder: form.folder || undefined,
    after: form.after || undefined,
    before: form.before || undefined,
  };
}
