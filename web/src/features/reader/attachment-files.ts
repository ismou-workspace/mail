import type { MailAttachment } from '@ismou-workspace/mail-contracts';
import type { KindIconProps } from '@ismou-workspace/ui';

import { attachmentUrl, type EmailEntity } from '../emails/use-emails';

type Kind = KindIconProps['kind'];

const BY_EXTENSION: Record<string, Kind> = {
  pdf: 'pdf',
  doc: 'document',
  docx: 'document',
  odt: 'document',
  txt: 'document',
  rtf: 'document',
  md: 'markdown',
  xls: 'spreadsheet',
  xlsx: 'spreadsheet',
  ods: 'spreadsheet',
  csv: 'spreadsheet',
  ppt: 'presentation',
  pptx: 'presentation',
  odp: 'presentation',
  zip: 'archive',
  '7z': 'archive',
  gz: 'archive',
  tar: 'archive',
  rar: 'archive',
  json: 'code',
  js: 'code',
  html: 'code',
  xml: 'code',
};

/** The icon of a file. */
export function kindOfFile(contentType: string, name: string): Kind {
  const family = contentType.split('/')[0];
  if (family === 'image') return 'image';
  if (family === 'video') return 'video';
  if (family === 'audio') return 'audio';
  return BY_EXTENSION[name.slice(name.lastIndexOf('.') + 1).toLowerCase()] ?? 'document';
}

/**
 * What the viewer may be told a file is. Only types that can't run anything: a sender's HTML or
 * SVG is never shown as a page of this app.
 */
const SHOWN = /^(image\/(png|jpeg|gif|webp|avif)|application\/pdf|text\/plain)$/;

export function viewableType(contentType: string): string {
  const type = contentType.split(';')[0]?.trim().toLowerCase() ?? '';
  return SHOWN.test(type) ? type : 'application/octet-stream';
}

/** The files of an email: what it holds that its text doesn't show. */
export const filesOf = (email: EmailEntity): MailAttachment[] =>
  email.data.attachments.filter((attachment) => !attachment.inline);

/** Saves a file of this server on the device. */
export function download(url: string, name: string) {
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
}

export function downloadAll(email: EmailEntity) {
  for (const file of filesOf(email)) download(attachmentUrl(email, file.id), file.name);
}
