import { randomUUID } from 'node:crypto';
import MailComposer from 'nodemailer/lib/mail-composer';
import { headerText } from '../messages/raw-headers';

export interface DeliveryNoticeOptions {
  kind: 'failed' | 'delayed';
  hostname: string;
  to: string;
  subject: string;
  recipients: { address: string; error: string | null }[];
  original: Buffer;
}

/**
 * What the server tells a sender of a message that could not be delivered, or not yet: a
 * delivery status notification (RFC 3464), quoting the message's header.
 */
export async function deliveryNotice({
  kind,
  hostname,
  to,
  subject,
  recipients,
  original,
}: DeliveryNoticeOptions): Promise<Buffer> {
  const failed = kind === 'failed';
  const lines = recipients.map(
    ({ address, error }) => `  ${address}${error ? `\n    ${error.replace(/\s+/g, ' ')}` : ''}`,
  );
  const text = failed
    ? `Your message could not be delivered to:\n\n${lines.join('\n')}\n\nNo further attempts will be made.\n`
    : `Your message has not been delivered yet to:\n\n${lines.join('\n')}\n\nThe server keeps trying for up to five days, and will tell you if it gives up.\n`;
  const status = recipients
    .map(
      ({ address, error }) =>
        `Final-Recipient: rfc822; ${address}\r\nAction: ${failed ? 'failed' : 'delayed'}\r\nStatus: ${failed ? '5.0.0' : '4.0.0'}${error ? `\r\nDiagnostic-Code: smtp; ${error.replace(/\s+/g, ' ')}` : ''}\r\n`,
    )
    .join('\r\n');
  const composer = new MailComposer({
    from: { name: 'Mail Delivery System', address: `mailer-daemon@${hostname}` },
    to,
    subject: `${failed ? 'Undelivered' : 'Delayed'}: ${subject}`,
    messageId: `<${randomUUID()}@${hostname}>`,
    headers: { 'Auto-Submitted': 'auto-replied' },
    text,
    attachments: [
      {
        contentType: 'message/delivery-status',
        content: `Reporting-MTA: dns; ${hostname}\r\n\r\n${status}`,
        filename: 'status.txt',
      },
      {
        contentType: 'text/rfc822-headers',
        content: headerText(original),
        filename: 'message-headers.txt',
      },
    ],
  });
  return composer.compile().build();
}
