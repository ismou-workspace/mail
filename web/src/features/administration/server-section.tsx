import type {
  MailServerChecks,
  MailServerSettings,
  MailServerSettingsInput,
  MailTlsMode,
} from '@ismou-workspace/mail-contracts/api';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Caption,
  ErrorAlert,
  FormField,
  FormGrid,
  Inline,
  Input,
  SectionLabel,
  SegmentedControl,
  SettingsSection,
  Skeleton,
  Stack,
  SwitchField,
  Text,
  Textarea,
  toast,
} from '@ismou-workspace/ui';
import { type FormEvent, useId, useState } from 'react';
import { useMessages } from '../../translations';
import { useMailDates } from '../messages/use-mail-dates';
import { useCheckServer, useSaveServer, useServer } from './use-administration';

const MB = 1024 * 1024;

const statusVariant = {
  ok: 'success',
  warning: 'warning',
  error: 'danger',
  skipped: 'subtle',
} as const;

/** The server's checks: what was found, what to do about what fails. */
export function ServerChecks({ checks }: { checks: MailServerChecks }) {
  const t = useMessages().administration.server;
  return (
    <Stack gap="sm">
      <Caption>
        {t.addresses([...checks.addresses.ipv4, ...checks.addresses.ipv6].join(', ') || '—')}
      </Caption>
      {checks.checks.map((check) => (
        <Stack key={check.id} gap="xs">
          <Inline gap="sm">
            <Badge variant={statusVariant[check.status]}>{t.statuses[check.status]}</Badge>
            <Text strong>{t.checks[check.id]}</Text>
          </Inline>
          <Text muted>{check.message}</Text>
        </Stack>
      ))}
    </Stack>
  );
}

function ServerForm({ settings }: { settings: MailServerSettings }) {
  const t = useMessages().administration.server;
  const dates = useMailDates();
  const id = useId();
  const save = useSaveServer();
  const [hostname, setHostname] = useState(settings.hostname ?? '');
  const [outbound, setOutbound] = useState(settings.outbound);
  const [relayHost, setRelayHost] = useState(settings.relay?.host ?? '');
  const [relayPort, setRelayPort] = useState(settings.relay?.port ?? 587);
  const [relaySecurity, setRelaySecurity] = useState<MailTlsMode>(
    settings.relay?.security ?? 'starttls',
  );
  const [relayUser, setRelayUser] = useState(settings.relay?.username ?? '');
  const [relayPassword, setRelayPassword] = useState('');
  const [ipv4Only, setIpv4Only] = useState(settings.ipv4Only);
  const [accountDomains, setAccountDomains] = useState(settings.accountDomains);
  const [smtpPort, setSmtpPort] = useState(settings.smtpPort);
  const [maxMegabytes, setMaxMegabytes] = useState(Math.round(settings.maxMessageBytes / MB));
  const [dailyLimit, setDailyLimit] = useState(settings.dailyRecipientLimit);
  const [blocklists, setBlocklists] = useState(settings.blocklists.join('\n'));
  const [spamhausKey, setSpamhausKey] = useState('');
  const [rspamdUrl, setRspamdUrl] = useState(settings.rspamdUrl ?? '');
  const [clamdAddress, setClamdAddress] = useState(settings.clamdAddress ?? '');
  const [certificate, setCertificate] = useState('');
  const [certificateKey, setCertificateKey] = useState('');

  function submit(event: FormEvent) {
    event.preventDefault();
    const input: MailServerSettingsInput = {
      hostname: hostname.trim() || null,
      outbound,
      relay:
        outbound === 'relay' && relayHost.trim()
          ? {
              host: relayHost.trim(),
              port: relayPort,
              security: relaySecurity,
              username: relayUser.trim() || null,
              password: relayPassword || undefined,
            }
          : null,
      ipv4Only,
      accountDomains,
      smtpPort,
      maxMessageBytes: maxMegabytes * MB,
      dailyRecipientLimit: dailyLimit,
      blocklists: blocklists
        .split(/\s+/)
        .map((line) => line.trim())
        .filter(Boolean),
      spamhausKey: spamhausKey.trim() || undefined,
      rspamdUrl: rspamdUrl.trim() || null,
      clamdAddress: clamdAddress.trim() || null,
      certificate:
        certificate.trim() && certificateKey.trim()
          ? { certificate: certificate.trim(), key: certificateKey.trim() }
          : undefined,
    };
    save.mutate(input, {
      onSuccess: () => {
        setRelayPassword('');
        setSpamhausKey('');
        setCertificate('');
        setCertificateKey('');
        toast.success(t.saved);
      },
    });
  }

  return (
    <form onSubmit={submit} className="contents">
      <Stack gap="md">
        {!settings.listening && (
          <Alert variant="warning">
            <AlertTitle>{t.notListening}</AlertTitle>
            <AlertDescription>{settings.listenError ?? t.notListeningHint}</AlertDescription>
          </Alert>
        )}
        <FormField label={t.hostname} htmlFor={`${id}-hostname`} hint={t.hostnameHint}>
          <Input
            id={`${id}-hostname`}
            spellCheck={false}
            placeholder="mail.example.org"
            value={hostname}
            onChange={(event) => setHostname(event.target.value)}
          />
        </FormField>
        <FormField
          label={t.outbound}
          htmlFor={`${id}-outbound`}
          hint={outbound === 'direct' ? t.directHint : t.relayHint}
        >
          <SegmentedControl
            id={`${id}-outbound`}
            label={t.outbound}
            value={outbound}
            onValueChange={setOutbound}
            options={[
              { value: 'direct', label: t.direct },
              { value: 'relay', label: t.relay },
            ]}
          />
        </FormField>
        {outbound === 'relay' && (
          <Stack gap="md">
            <FormGrid>
              <FormField label={t.relayHost} htmlFor={`${id}-relay-host`}>
                <Input
                  id={`${id}-relay-host`}
                  spellCheck={false}
                  value={relayHost}
                  onChange={(event) => setRelayHost(event.target.value)}
                />
              </FormField>
              <FormField label={t.relayPort} htmlFor={`${id}-relay-port`}>
                <Input
                  id={`${id}-relay-port`}
                  type="number"
                  value={relayPort}
                  onChange={(event) => setRelayPort(Number(event.target.value))}
                />
              </FormField>
              <FormField label={t.relayUser} htmlFor={`${id}-relay-user`}>
                <Input
                  id={`${id}-relay-user`}
                  autoComplete="off"
                  value={relayUser}
                  onChange={(event) => setRelayUser(event.target.value)}
                />
              </FormField>
              <FormField
                label={t.relayPassword}
                htmlFor={`${id}-relay-password`}
                hint={settings.relay?.passwordHint ? t.secretKept : undefined}
              >
                <Input
                  id={`${id}-relay-password`}
                  type="password"
                  autoComplete="new-password"
                  placeholder={
                    settings.relay?.passwordHint ? `••••${settings.relay.passwordHint}` : undefined
                  }
                  value={relayPassword}
                  onChange={(event) => setRelayPassword(event.target.value)}
                />
              </FormField>
            </FormGrid>
            <SegmentedControl<MailTlsMode>
              label={t.relaySecurity}
              value={relaySecurity}
              onValueChange={setRelaySecurity}
              options={[
                { value: 'tls', label: 'TLS' },
                { value: 'starttls', label: 'STARTTLS' },
                { value: 'none', label: t.noTls },
              ]}
            />
          </Stack>
        )}
        <SwitchField
          id={`${id}-ipv4`}
          label={t.ipv4Only}
          description={t.ipv4OnlyHint}
          checked={ipv4Only}
          onCheckedChange={setIpv4Only}
        />
        <SwitchField
          id={`${id}-account-domains`}
          label={t.accountDomains}
          description={t.accountDomainsHint}
          checked={accountDomains}
          onCheckedChange={setAccountDomains}
        />
        <FormGrid>
          <FormField label={t.smtpPort} htmlFor={`${id}-port`} hint={t.smtpPortHint}>
            <Input
              id={`${id}-port`}
              type="number"
              value={smtpPort}
              onChange={(event) => setSmtpPort(Number(event.target.value))}
            />
          </FormField>
          <FormField label={t.maxSize} htmlFor={`${id}-max`}>
            <Input
              id={`${id}-max`}
              type="number"
              min={1}
              max={35}
              suffix={t.megabytes}
              value={maxMegabytes}
              onChange={(event) => setMaxMegabytes(Number(event.target.value))}
            />
          </FormField>
          <FormField label={t.dailyLimit} htmlFor={`${id}-daily`} hint={t.dailyLimitHint}>
            <Input
              id={`${id}-daily`}
              type="number"
              min={1}
              value={dailyLimit}
              onChange={(event) => setDailyLimit(Number(event.target.value))}
            />
          </FormField>
        </FormGrid>
        <SectionLabel>{t.filtering}</SectionLabel>
        <FormField label={t.blocklists} htmlFor={`${id}-blocklists`} hint={t.blocklistsHint}>
          <Textarea
            id={`${id}-blocklists`}
            rows={3}
            spellCheck={false}
            value={blocklists}
            onChange={(event) => setBlocklists(event.target.value)}
          />
        </FormField>
        <FormGrid>
          <FormField
            label={t.spamhausKey}
            htmlFor={`${id}-spamhaus`}
            hint={settings.spamhausKeyHint ? t.secretKept : t.spamhausKeyHint}
          >
            <Input
              id={`${id}-spamhaus`}
              type="password"
              autoComplete="off"
              placeholder={settings.spamhausKeyHint ? `••••${settings.spamhausKeyHint}` : undefined}
              value={spamhausKey}
              onChange={(event) => setSpamhausKey(event.target.value)}
            />
          </FormField>
          <FormField label={t.rspamd} htmlFor={`${id}-rspamd`} hint={t.rspamdHint}>
            <Input
              id={`${id}-rspamd`}
              spellCheck={false}
              placeholder="http://rspamd:11333"
              value={rspamdUrl}
              onChange={(event) => setRspamdUrl(event.target.value)}
            />
          </FormField>
          <FormField label={t.clamd} htmlFor={`${id}-clamd`} hint={t.clamdHint}>
            <Input
              id={`${id}-clamd`}
              spellCheck={false}
              placeholder="clamav:3310"
              value={clamdAddress}
              onChange={(event) => setClamdAddress(event.target.value)}
            />
          </FormField>
        </FormGrid>
        <SectionLabel>{t.certificate}</SectionLabel>
        <Text muted>
          {settings.certificate.source === 'custom'
            ? t.customCertificate(
                settings.certificate.subject,
                dates.full(settings.certificate.expiresAt),
              )
            : t.selfSigned(settings.certificate.subject)}
        </Text>
        <FormGrid>
          <FormField label={t.certificatePem} htmlFor={`${id}-cert`}>
            <Textarea
              id={`${id}-cert`}
              code
              rows={4}
              spellCheck={false}
              value={certificate}
              onChange={(event) => setCertificate(event.target.value)}
            />
          </FormField>
          <FormField label={t.keyPem} htmlFor={`${id}-key`}>
            <Textarea
              id={`${id}-key`}
              code
              rows={4}
              spellCheck={false}
              value={certificateKey}
              onChange={(event) => setCertificateKey(event.target.value)}
            />
          </FormField>
        </FormGrid>
        <ErrorAlert title={t.saveFailed} error={save.error} />
        <Inline justify="end">
          <Button type="submit" loading={save.isPending}>
            {t.save}
          </Button>
        </Inline>
      </Stack>
    </form>
  );
}

/** The mail server: its name, how it sends, what it filters, and its checks. */
export function ServerSection() {
  const t = useMessages().administration.server;
  const server = useServer();
  const checks = useCheckServer();
  return (
    <SettingsSection title={t.title} description={t.description}>
      {server.isError ? (
        <ErrorAlert title={t.loadFailed} error={server.error} />
      ) : server.data ? (
        <Stack gap="lg">
          <ServerForm key={server.data.updatedAt ?? 'none'} settings={server.data} />
          <Stack gap="md">
            <Inline gap="sm" justify="between">
              <SectionLabel>{t.checksTitle}</SectionLabel>
              <Button
                variant="outline"
                size="sm"
                loading={checks.isPending}
                onClick={() => checks.mutate()}
              >
                {t.runChecks}
              </Button>
            </Inline>
            <ErrorAlert title={t.checksFailed} error={checks.error} />
            {checks.data ? (
              <ServerChecks checks={checks.data} />
            ) : (
              <Text muted>{t.checksHint}</Text>
            )}
          </Stack>
        </Stack>
      ) : (
        <Skeleton className="h-48 w-full rounded-lg" />
      )}
    </SettingsSection>
  );
}
