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
  DescriptionItem,
  DescriptionList,
  ErrorAlert,
  FormField,
  FormGrid,
  Inline,
  Input,
  RowListSkeleton,
  SectionLabel,
  SegmentedControl,
  SettingsSection,
  Skeleton,
  Stack,
  SwitchField,
  Text,
  toast,
} from '@ismou-workspace/ui';
import { type FormEvent, type ReactNode, useEffect, useId, useState } from 'react';
import { useMessages } from '../../translations';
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

/** One section of the server's settings: loaded, then its form (fresh after each save). */
function ServerSettingsSection({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: (settings: MailServerSettings) => ReactNode;
}) {
  const t = useMessages().administration.server;
  const server = useServer();
  return (
    <SettingsSection title={title} description={description}>
      {server.isError ? (
        <ErrorAlert title={t.loadFailed} error={server.error} />
      ) : server.data ? (
        children(server.data)
      ) : (
        <Skeleton className="h-24 w-full rounded-lg" />
      )}
    </SettingsSection>
  );
}

/** Saves a part of the settings (what it leaves out stays), saying so. */
function useSavePart() {
  const t = useMessages().administration.server;
  const save = useSaveServer();
  const run = (input: MailServerSettingsInput, onSuccess?: () => void) =>
    save.mutate(input, {
      onSuccess: () => {
        onSuccess?.();
        toast.success(t.saved);
      },
    });
  return { run, save };
}

function SaveBar({ pending, error }: { pending: boolean; error: Error | null }) {
  const t = useMessages().administration.server;
  return (
    <>
      <ErrorAlert title={t.saveFailed} error={error} />
      <Inline justify="end">
        <Button type="submit" loading={pending}>
          {t.save}
        </Button>
      </Inline>
    </>
  );
}

/** Its name: the app's own address by default, another one when that one can't take mail. */
function ServerName({ settings }: { settings: MailServerSettings }) {
  const t = useMessages().administration.server;
  const id = useId();
  const { run, save } = useSavePart();
  const [editing, setEditing] = useState(false);
  const [hostname, setHostname] = useState(
    settings.hostnameDetected ? '' : (settings.hostname ?? ''),
  );

  function submit(event: FormEvent) {
    event.preventDefault();
    if (hostname.trim()) run({ hostname: hostname.trim() }, () => setEditing(false));
  }

  const name = settings.hostname
    ? settings.hostnameDetected
      ? t.nameDetected(settings.hostname)
      : settings.hostname
    : t.noName;

  return (
    <Stack gap="md">
      <DescriptionList>
        <DescriptionItem label={t.name} emphasis>
          {name}
        </DescriptionItem>
        <DescriptionItem label={t.port}>{t.portValue(settings.smtpPort)}</DescriptionItem>
      </DescriptionList>
      {editing ? (
        <form onSubmit={submit} className="contents">
          <Stack gap="md">
            <FormField label={t.hostname} htmlFor={`${id}-hostname`} hint={t.hostnameHint}>
              <Input
                id={`${id}-hostname`}
                autoFocus
                spellCheck={false}
                placeholder="mail.example.org"
                value={hostname}
                onChange={(event) => setHostname(event.target.value)}
              />
            </FormField>
            <ErrorAlert title={t.saveFailed} error={save.error} />
            <Inline gap="sm" justify="end">
              <Button type="button" variant="outline" onClick={() => setEditing(false)}>
                {t.cancel}
              </Button>
              <Button type="submit" loading={save.isPending} disabled={!hostname.trim()}>
                {t.save}
              </Button>
            </Inline>
          </Stack>
        </form>
      ) : (
        <Inline gap="sm" wrap>
          <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
            {t.changeName}
          </Button>
          {!settings.hostnameDetected && (
            <Button
              variant="ghost"
              size="sm"
              loading={save.isPending}
              onClick={() => run({ hostname: null })}
            >
              {t.useAddress}
            </Button>
          )}
        </Inline>
      )}
    </Stack>
  );
}

/**
 * The server as it stands, first: whether it receives and sends (checked as the page opens),
 * what to fix where, its name and its port.
 */
export function ServerStatusSection() {
  const t = useMessages().administration.server;
  const checks = useCheckServer();
  const server = useServer();
  const { mutate: runChecks } = checks;
  const updatedAt = server.data?.updatedAt;

  // Checked as the page opens, and again after each change of the settings.
  useEffect(() => {
    if (updatedAt !== undefined) runChecks();
  }, [updatedAt, runChecks]);

  return (
    <ServerSettingsSection title={t.title} description={t.description}>
      {(settings) => (
        <Stack gap="lg">
          {!settings.listening && (
            <Alert variant="warning">
              <AlertTitle>{t.notListening}</AlertTitle>
              <AlertDescription>{settings.listenError ?? t.notListeningHint}</AlertDescription>
            </Alert>
          )}
          <Stack gap="md">
            <Inline gap="sm" justify="between">
              <SectionLabel>{t.checksTitle}</SectionLabel>
              <Button
                variant="outline"
                size="sm"
                loading={checks.isPending}
                onClick={() => runChecks()}
              >
                {t.runChecks}
              </Button>
            </Inline>
            <ErrorAlert title={t.checksFailed} error={checks.error} />
            {checks.data ? (
              <ServerChecks checks={checks.data} />
            ) : (
              !checks.isError && <RowListSkeleton label={t.checking} rows={3} />
            )}
          </Stack>
          <ServerName key={settings.updatedAt ?? 'none'} settings={settings} />
        </Stack>
      )}
    </ServerSettingsSection>
  );
}

function SendingForm({ settings }: { settings: MailServerSettings }) {
  const t = useMessages().administration.sending;
  const id = useId();
  const { run, save } = useSavePart();
  const [outbound, setOutbound] = useState(settings.outbound);
  const [relayHost, setRelayHost] = useState(settings.relay?.host ?? '');
  const [relayPort, setRelayPort] = useState(settings.relay?.port ?? 587);
  const [relaySecurity, setRelaySecurity] = useState<MailTlsMode>(
    settings.relay?.security ?? 'starttls',
  );
  const [relayUser, setRelayUser] = useState(settings.relay?.username ?? '');
  const [relayPassword, setRelayPassword] = useState('');

  function submit(event: FormEvent) {
    event.preventDefault();
    run(
      {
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
      },
      () => setRelayPassword(''),
    );
  }

  return (
    <form onSubmit={submit} className="contents">
      <Stack gap="md">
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
                  placeholder="smtp-relay.example.com"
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
        <SaveBar pending={save.isPending} error={save.error} />
      </Stack>
    </form>
  );
}

/** How mail leaves: straight to each recipient's server, or through a relay. */
export function SendingSection() {
  const t = useMessages().administration.sending;
  return (
    <ServerSettingsSection title={t.title} description={t.description}>
      {(settings) => <SendingForm key={settings.updatedAt ?? 'none'} settings={settings} />}
    </ServerSettingsSection>
  );
}

function PoliciesForm({ settings }: { settings: MailServerSettings }) {
  const t = useMessages().administration.policies;
  const id = useId();
  const { run, save } = useSavePart();
  const [accountDomains, setAccountDomains] = useState(settings.accountDomains);
  const [maxMegabytes, setMaxMegabytes] = useState(Math.round(settings.maxMessageBytes / MB));
  const [dailyLimit, setDailyLimit] = useState(settings.dailyRecipientLimit);

  function submit(event: FormEvent) {
    event.preventDefault();
    run({
      accountDomains,
      maxMessageBytes: maxMegabytes * MB,
      dailyRecipientLimit: dailyLimit,
    });
  }

  return (
    <form onSubmit={submit} className="contents">
      <Stack gap="md">
        <SwitchField
          id={`${id}-account-domains`}
          label={t.accountDomains}
          description={t.accountDomainsHint}
          checked={accountDomains}
          onCheckedChange={setAccountDomains}
        />
        <FormGrid>
          <FormField label={t.dailyLimit} htmlFor={`${id}-daily`} hint={t.dailyLimitHint}>
            <Input
              id={`${id}-daily`}
              type="number"
              min={1}
              value={dailyLimit}
              onChange={(event) => setDailyLimit(Number(event.target.value))}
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
        </FormGrid>
        <SaveBar pending={save.isPending} error={save.error} />
      </Stack>
    </form>
  );
}

/** What accounts may set up, and how much they send. */
export function PoliciesSection() {
  const t = useMessages().administration.policies;
  return (
    <ServerSettingsSection title={t.title} description={t.description}>
      {(settings) => <PoliciesForm key={settings.updatedAt ?? 'none'} settings={settings} />}
    </ServerSettingsSection>
  );
}

function AdvancedForm({ settings }: { settings: MailServerSettings }) {
  const t = useMessages().administration.advanced;
  const id = useId();
  const { run, save } = useSavePart();
  const [spamhausKey, setSpamhausKey] = useState('');
  const [rspamdUrl, setRspamdUrl] = useState(settings.rspamdUrl ?? '');
  const [clamdAddress, setClamdAddress] = useState(settings.clamdAddress ?? '');

  function submit(event: FormEvent) {
    event.preventDefault();
    run(
      {
        spamhausKey: spamhausKey.trim() || undefined,
        rspamdUrl: rspamdUrl.trim() || null,
        clamdAddress: clamdAddress.trim() || null,
      },
      () => setSpamhausKey(''),
    );
  }

  return (
    <form onSubmit={submit} className="contents">
      <Stack gap="md">
        <FormGrid>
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
        </FormGrid>
        <SaveBar pending={save.isPending} error={save.error} />
      </Stack>
    </form>
  );
}

/** Filtering services running beside the app: for those who run them. */
export function AdvancedSection() {
  const t = useMessages().administration.advanced;
  return (
    <ServerSettingsSection title={t.title} description={t.description}>
      {(settings) => <AdvancedForm key={settings.updatedAt ?? 'none'} settings={settings} />}
    </ServerSettingsSection>
  );
}
