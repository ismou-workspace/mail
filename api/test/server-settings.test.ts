import { describe, expect, it } from 'vitest';
import { mailHostOf } from '../src/mail.app';
import { loadMailConfig } from '../src/mail.config';
import { proxyOf } from '../src/modules/dns/proxies';
import { describeCertificate } from '../src/modules/settings/certificate';
import { checkServer } from '../src/modules/settings/server-checks';
import { CORE_URL, createMailTest, HOSTNAME } from './support/mail-test-app';

const APP_HOST = 'work.example.org';

describe('the mail server settings', () => {
  it('take the app’s own host as the server’s name, unless it is a local one', () => {
    expect(mailHostOf('https://work.example.org')).toBe('work.example.org');
    expect(mailHostOf('https://Work.Example.org:8443/apps')).toBe('work.example.org');
    expect(mailHostOf('http://localhost:4700')).toBeNull();
    expect(mailHostOf('http://app.localhost')).toBeNull();
    expect(mailHostOf('http://nas.local')).toBeNull();
    expect(mailHostOf('http://192.168.1.20:4700')).toBeNull();
    expect(mailHostOf('http://[::1]:4700')).toBeNull();
    expect(mailHostOf('http://intranet')).toBeNull();
  });

  it('know Cloudflare’s proxy, which carries no mail', () => {
    expect(proxyOf('104.21.48.1')).toBe('Cloudflare');
    expect(proxyOf('172.67.1.1')).toBe('Cloudflare');
    expect(proxyOf('203.0.113.10')).toBeNull();
    expect(proxyOf('2606:4700::1')).toBeNull();
  });

  it('name the server after the app’s address, its certificate following', async () => {
    const config = loadMailConfig({
      PUBLIC_URL: `https://${APP_HOST}`,
      CORE_URL,
      WEB_ROOT: 'missing-web-build',
    });
    const test = await createMailTest({ config });
    const settings = test.services.settings;
    expect(settings.get()).toMatchObject({ hostname: APP_HOST, hostnameSet: false });
    expect(describeCertificate(settings.get().certificate.certificate).subject).toBe(
      `CN=${APP_HOST}`,
    );

    await settings.update({ hostname: HOSTNAME });
    expect(settings.get()).toMatchObject({ hostname: HOSTNAME, hostnameSet: true });
    expect(describeCertificate(settings.get().certificate.certificate).subject).toBe(
      `CN=${HOSTNAME}`,
    );

    // Back to the app's own address.
    await settings.update({ hostname: null });
    expect(settings.get()).toMatchObject({ hostname: APP_HOST, hostnameSet: false });
  });

  it('change only what a change names', async () => {
    const test = await createMailTest();
    const settings = test.services.settings;
    expect(settings.get().hostname).toBeNull();
    await settings.update({
      hostname: HOSTNAME,
      outbound: 'relay',
      relay: {
        host: 'smtp-relay.example.com',
        port: 587,
        security: 'starttls',
        username: 'ada',
        password: 'secret',
      },
      spamhausKey: 'key1234',
    });

    await settings.update({ dailyRecipientLimit: 50 });
    expect(settings.get()).toMatchObject({
      hostname: HOSTNAME,
      outbound: 'relay',
      dailyRecipientLimit: 50,
      spamhausKey: 'key1234',
      relay: { host: 'smtp-relay.example.com', password: 'secret' },
    });

    // The relay's password stays when left out.
    await settings.update({
      relay: { host: 'smtp-relay.example.com', port: 465, security: 'tls', username: 'ada' },
    });
    expect(settings.get().relay).toMatchObject({ port: 465, password: 'secret' });

    // A relay to send through needs one.
    await expect(settings.update({ relay: null })).rejects.toThrow(/relay/);

    const view = settings.view({ listening: false, error: null });
    expect(view).toMatchObject({ hostnameDetected: false, spamhausKeyHint: '1234' });
    expect(view.relay?.passwordHint).toBeTruthy();
  });

  it('say whether mail reaches the server: port 25 of its name, answered by it', async () => {
    const test = await createMailTest();
    await test.configureServer();
    const settings = test.services.settings.get();
    const receiving = async (greeting: string | null, listening = true) =>
      (
        await checkServer(settings, {
          dns: test.dns.resolver,
          listener: { listening, error: null },
          canConnect: async () => true,
          smtpGreeting: async () => greeting,
          smtpCheck: async () => null,
        })
      ).checks.find((check) => check.id === 'listener');

    expect(await receiving(`220 ${HOSTNAME} ESMTP Ismou Mail`)).toMatchObject({ status: 'ok' });
    // Port 25 leads nowhere: the host doesn't map it to the server.
    expect(await receiving(null)).toMatchObject({
      status: 'error',
      message: expect.stringContaining('ports "25:2525"'),
    });
    expect(await receiving('220 mx.example.org ESMTP Postfix')).toMatchObject({
      status: 'error',
      message: expect.stringContaining('Another server'),
    });
    expect(await receiving(null, false)).toMatchObject({ status: 'error' });
  });
});
