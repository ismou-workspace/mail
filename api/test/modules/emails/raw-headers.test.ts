import { describe, expect, it } from 'vitest';
import {
  headerText,
  prependHeaders,
  withoutHeaders,
} from '../../../src/modules/emails/raw-headers';

const email = (head: string, body = 'Hello\r\n') => Buffer.from(`${head}\r\n\r\n${body}`);

describe('raw email headers', () => {
  it('drops a header with its folded lines, whatever its case, and leaves the body alone', () => {
    const raw = email(
      [
        'From: ada@example.com',
        'BCC: carol@example.com,',
        '\tdave@example.com',
        'Subject: Bcc: not a header',
      ].join('\r\n'),
      'Bcc: in the body\r\n',
    );

    const text = withoutHeaders(raw, ['Bcc']).toString('latin1');

    expect(text).toBe(
      'From: ada@example.com\r\nSubject: Bcc: not a header\r\n\r\nBcc: in the body\r\n',
    );
  });

  it('finds the end of a header written with bare line feeds', () => {
    const raw = Buffer.from('From: a@x.test\nBcc: b@x.test\n\nBody\n');

    expect(withoutHeaders(raw, ['bcc']).toString()).toBe('From: a@x.test\n\nBody\n');
    expect(headerText(raw)).toBe('From: a@x.test\nBcc: b@x.test');
  });

  it('puts added headers on top, with CRLF line ends', () => {
    const raw = email('From: ada@example.com');

    const prepended = prependHeaders(raw, 'Received: by x\nAuthentication-Results: spf=pass');

    expect(prepended.toString()).toBe(
      'Received: by x\r\nAuthentication-Results: spf=pass\r\nFrom: ada@example.com\r\n\r\nHello\r\n',
    );
    expect(prependHeaders(raw, '')).toBe(raw);
  });
});
