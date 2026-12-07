import type {
  MailLink,
  MailLinkInput,
  MailServerEndpoint,
  MailTlsMode,
} from '@ismou-workspace/mail-contracts/api';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  ErrorAlert,
  FormField,
  FormGrid,
  Inline,
  Input,
  SectionLabel,
  SegmentedControl,
  Stack,
} from '@ismou-workspace/ui';
import { CheckCircleIcon, WarningCircleIcon } from '@phosphor-icons/react';
import { useMutation } from '@tanstack/react-query';
import { type FormEvent, useId, useState } from 'react';
import { discoverLink, testLink } from '../../api/mail.api';
import { useMessages } from '../../translations';
import { useSaveLink } from './use-links';

const DEFAULT_IMAP: MailServerEndpoint = { host: '', port: 993, security: 'tls' };
const DEFAULT_SMTP: MailServerEndpoint = { host: '', port: 465, security: 'tls' };

interface EndpointFieldsProps {
  id: string;
  label: string;
  value: MailServerEndpoint;
  onChange: (value: MailServerEndpoint) => void;
}

/** A server: its host, its port, and how the connection is protected. */
function EndpointFields({ id, label, value, onChange }: EndpointFieldsProps) {
  const t = useMessages().settings.link;
  return (
    <Stack gap="sm">
      <SectionLabel>{label}</SectionLabel>
      <FormGrid>
        <FormField label={t.host} htmlFor={`${id}-host`}>
          <Input
            id={`${id}-host`}
            spellCheck={false}
            value={value.host}
            onChange={(event) => onChange({ ...value, host: event.target.value.trim() })}
          />
        </FormField>
        <FormField label={t.port} htmlFor={`${id}-port`}>
          <Input
            id={`${id}-port`}
            type="number"
            min={1}
            max={65535}
            value={value.port}
            onChange={(event) => onChange({ ...value, port: Number(event.target.value) })}
          />
        </FormField>
      </FormGrid>
      <SegmentedControl<MailTlsMode>
        label={t.security}
        value={value.security}
        onValueChange={(security) => onChange({ ...value, security })}
        options={[
          { value: 'tls', label: t.tls },
          { value: 'starttls', label: t.starttls },
          { value: 'none', label: t.none },
        ]}
      />
    </Stack>
  );
}

export interface LinkDialogProps {
  /** The link changed (its password kept unless typed); a new one when left out. */
  link?: MailLink;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * Links a mailbox kept elsewhere over IMAP and SMTP: its servers found from its address, then
 * both signed in to before it is saved.
 */
export function LinkDialog({ link, open, onOpenChange }: LinkDialogProps) {
  const t = useMessages().settings.link;
  const id = useId();
  const [address, setAddress] = useState(link?.address ?? '');
  const [name, setName] = useState(link?.name ?? '');
  const [username, setUsername] = useState(link?.username ?? '');
  const [password, setPassword] = useState('');
  const [imap, setImap] = useState<MailServerEndpoint>(link?.imap ?? DEFAULT_IMAP);
  const [smtp, setSmtp] = useState<MailServerEndpoint>(link?.smtp ?? DEFAULT_SMTP);
  const [found, setFound] = useState(link !== undefined);

  const discovery = useMutation({
    mutationFn: discoverLink,
    onSuccess: (result) => {
      setFound(true);
      if (result.imap) setImap(result.imap);
      if (result.smtp) setSmtp(result.smtp);
      setUsername(result.username ?? address);
    },
  });
  const test = useMutation({ mutationFn: testLink });
  const save = useSaveLink();

  const input: MailLinkInput = {
    address: address.trim(),
    name: name.trim() || null,
    imap,
    smtp,
    username: username.trim(),
    password: password || undefined,
  };
  const complete =
    input.address !== '' &&
    input.username !== '' &&
    imap.host !== '' &&
    smtp.host !== '' &&
    (link !== undefined || password !== '');

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!found) {
      if (address.trim()) discovery.mutate(address.trim());
      return;
    }
    if (!complete) return;
    save.mutate({ linkId: link?.id ?? null, input }, { onSuccess: () => onOpenChange(false) });
  }

  const oauthOnly = discovery.data?.oauthOnly;
  const result = test.data;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>{link ? t.editTitle : t.title}</DialogTitle>
            <DialogDescription>{t.description}</DialogDescription>
          </DialogHeader>
          <Stack gap="md">
            <FormField label={t.address} htmlFor={`${id}-address`}>
              <Input
                id={`${id}-address`}
                type="email"
                autoFocus={!link}
                readOnly={link !== undefined}
                value={address}
                onChange={(event) => {
                  setAddress(event.target.value);
                  setFound(false);
                }}
              />
            </FormField>
            {oauthOnly && (
              <Alert variant="warning">
                <WarningCircleIcon />
                <AlertTitle>{t.oauthOnly(oauthOnly)}</AlertTitle>
                <AlertDescription>{t.oauthOnlyHint}</AlertDescription>
              </Alert>
            )}
            <ErrorAlert title={t.discoveryFailed} error={discovery.error} />
            {found && (
              <>
                <FormGrid>
                  <FormField label={t.name} htmlFor={`${id}-name`} hint={t.nameHint}>
                    <Input
                      id={`${id}-name`}
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                    />
                  </FormField>
                  <FormField label={t.username} htmlFor={`${id}-username`}>
                    <Input
                      id={`${id}-username`}
                      autoComplete="username"
                      spellCheck={false}
                      value={username}
                      onChange={(event) => setUsername(event.target.value)}
                    />
                  </FormField>
                </FormGrid>
                <FormField
                  label={t.password}
                  htmlFor={`${id}-password`}
                  hint={link ? t.passwordKept : t.passwordHint}
                >
                  <Input
                    id={`${id}-password`}
                    type="password"
                    autoComplete="new-password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                  />
                </FormField>
                <EndpointFields id={`${id}-imap`} label={t.imap} value={imap} onChange={setImap} />
                <EndpointFields id={`${id}-smtp`} label={t.smtp} value={smtp} onChange={setSmtp} />
                {result && (
                  <Stack gap="xs">
                    {(['imap', 'smtp'] as const).map((server) => (
                      <Inline key={server} gap="sm">
                        {result[server].ok ? <CheckCircleIcon /> : <WarningCircleIcon />}
                        {result[server].ok
                          ? t.testOk(t[server])
                          : t.testFailed(t[server], result[server].message ?? '')}
                      </Inline>
                    ))}
                  </Stack>
                )}
                <ErrorAlert title={t.testError} error={test.error} />
                <ErrorAlert title={t.saveFailed} error={save.error} />
              </>
            )}
          </Stack>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t.cancel}
            </Button>
            {found ? (
              <>
                <Button
                  type="button"
                  variant="outline"
                  loading={test.isPending}
                  disabled={!complete || password === ''}
                  onClick={() => test.mutate(input)}
                >
                  {t.test}
                </Button>
                <Button type="submit" loading={save.isPending} disabled={!complete}>
                  {link ? t.save : t.link}
                </Button>
              </>
            ) : (
              <Button type="submit" loading={discovery.isPending} disabled={!address.trim()}>
                {t.next}
              </Button>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
