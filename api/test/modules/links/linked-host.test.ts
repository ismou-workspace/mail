import { describe, expect, it, vi } from 'vitest';
import {
  createLinkedHostResolver,
  guardImap,
  guardSmtpCheck,
  guardSmtpSend,
} from '../../../src/modules/links/linked-host';

const ADDRESSES: Record<string, string[]> = {
  'mail.example.org': ['203.0.114.5'],
  'inside.example.org': ['10.0.0.4'],
  'mixed.example.org': ['127.0.0.1', '203.0.114.6'],
  '169.254.169.254': ['169.254.169.254'],
  'mapped.example.org': ['::ffff:127.0.0.1'],
  'nas.local': ['192.168.1.9'],
};

const allowed: string[] = [];
const resolve = createLinkedHostResolver({
  allowedHosts: () => allowed,
  lookup: async (host) => (ADDRESSES[host] ?? []).map((address) => ({ address })),
});

const REFUSED = "This server's address is not public.";

describe('the servers of linked mailboxes', () => {
  it('are reached at public addresses only, unless an administrator allows the host', async () => {
    expect(await resolve('mail.example.org')).toBe('203.0.114.5');
    expect(await resolve('mixed.example.org')).toBe('203.0.114.6');
    for (const host of ['inside.example.org', '169.254.169.254', 'mapped.example.org']) {
      await expect(resolve(host)).rejects.toThrow(REFUSED);
    }
    await expect(resolve('nas.local')).rejects.toThrow(REFUSED);
    allowed.push('nas.local');
    expect(await resolve('nas.local')).toBe('192.168.1.9');
    allowed.length = 0;
  });

  it('are connected to at the address checked, TLS still checking their name', async () => {
    const connect = vi.fn(async () => ({}) as never);
    const imap = guardImap(connect, resolve);
    const account = { username: 'ada', password: 'secret' };

    await imap({ ...account, endpoint: { host: 'mail.example.org', port: 993, security: 'tls' } });
    expect(connect).toHaveBeenCalledWith({
      ...account,
      endpoint: { host: '203.0.114.5', port: 993, security: 'tls' },
      servername: 'mail.example.org',
    });
    await expect(
      imap({ ...account, endpoint: { host: 'inside.example.org', port: 993, security: 'tls' } }),
    ).rejects.toMatchObject({ code: 'EACCES' });
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it('are neither tried nor sent to over SMTP when inside', async () => {
    const check = vi.fn(async () => null);
    const send = vi.fn(async () => ({ accepted: [], rejected: [] }));
    const target = {
      host: 'inside.example.org',
      port: 587,
      security: 'starttls' as const,
      name: 'ismou.test',
      requireTls: true,
    };

    expect(await guardSmtpCheck(check, resolve)(target)).toBe(REFUSED);
    await expect(
      guardSmtpSend(send, resolve)(target, { from: 'a@x.test', to: [] }, Buffer.alloc(0)),
    ).rejects.toMatchObject({ message: REFUSED, permanent: false });
    expect(check).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();

    await guardSmtpCheck(check, resolve)({ ...target, host: 'mail.example.org' });
    expect(check).toHaveBeenCalledWith({
      ...target,
      host: '203.0.114.5',
      servername: 'mail.example.org',
    });
  });
});
