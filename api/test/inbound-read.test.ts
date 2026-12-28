import { EMAIL_TYPE_ID, EmailSchema } from '@ismou-workspace/mail-contracts';
import { describe, expect, it } from 'vitest';
import {
  createMailTest,
  DOMAIN,
  GRACE,
  json,
  PROVIDED_EMAILS,
  providedEntity,
} from './support/mail-test-app';

const RAW = [
  'Return-Path: <someone@gmail.com>',
  'DKIM-Signature: v=1; a=rsa-sha256; c=relaxed/relaxed; d=gmail.com; s=20230601; t=1765150000; x=1765754800; darn=example.org; h=to:subject:message-id:date:from:mime-version:from:to:cc:subject:date:message-id:reply-to; bh=abc=; b=abc',
  'MIME-Version: 1.0',
  'From: =?UTF-8?Q?Isma=C3=ABl_L?= <someone@gmail.com>',
  'Date: Mon, 8 Dec 2026 02:10:11 +0100',
  'Message-ID: <CAJx=abc+def@mail.gmail.com>',
  'Subject: Test',
  `To: grace@${DOMAIN}`,
  'Content-Type: multipart/alternative; boundary="000000000000a1b2c3"',
  '',
  '--000000000000a1b2c3',
  'Content-Type: text/plain; charset="UTF-8"',
  '',
  'Hello',
  '',
  '--000000000000a1b2c3',
  'Content-Type: text/html; charset="UTF-8"',
  '',
  '<div dir="ltr">Hello</div>',
  '',
  '--000000000000a1b2c3--',
  '',
].join('\r\n');

describe('an email received from another server', () => {
  it('reads back, one by one as in lists', async () => {
    const test = await createMailTest();
    await test.configureServer();
    const grace = await test.hostedMailbox(GRACE, `grace@${DOMAIN}`);
    const refusal = await test.services.inbound.receive({
      raw: Buffer.from(RAW),
      ip: '209.85.128.1',
      helo: 'mail-wm1-f41.google.com',
      envelopeFrom: 'someone@gmail.com',
      recipients: [grace],
      envelopeTo: [`grace@${DOMAIN}`],
      secure: true,
    });
    expect(refusal).toBeNull();
    const [listed] =
      (
        await json<{ entities: { id: string; data: unknown }[] }>(
          test.provider('GET', `${PROVIDED_EMAILS}?folder=inbox`, { ownerId: GRACE }),
        )
      ).entities ?? [];
    expect(listed).toBeDefined();
    const response = await test.provider('GET', providedEntity(EMAIL_TYPE_ID, listed?.id ?? ''), {
      ownerId: GRACE,
    });
    const read = (await response.json()) as { data: unknown };
    expect(response.status).toBe(200);
    const parsed = EmailSchema.safeParse(read.data);
    expect(parsed.error?.issues ?? []).toEqual([]);
  });
});
