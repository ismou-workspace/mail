import {
  createEntity,
  entityTarget,
  invalidateEntities,
  updateEntity,
} from '@ismou-workspace/app-react';
import { MAILBOX_TYPE_ID, MailboxSchema } from '@ismou-workspace/mail-contracts';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  ErrorAlert,
  FormField,
  FormGrid,
  Input,
  SelectButton,
  SelectOptions,
  SelectValue,
  Stack,
  Textarea,
} from '@ismou-workspace/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useId, useState } from 'react';
import { useMessages } from '../../translations';
import { escapeHtml } from '../composer/compose';
import type { MailboxEntity } from '../mailboxes/use-mailboxes';

/** A signature as people type it: its lines, as HTML. */
function signatureHtml(text: string): string | null {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\r?\n/).map(escapeHtml).join('<br>') : null;
}

/** A signature as HTML, back to the lines people typed. */
function signatureText(html: string | null): string {
  if (!html) return '';
  const document = new DOMParser().parseFromString(html.replace(/<br\s*\/?>/gi, '\n'), 'text/html');
  return document.body.textContent ?? '';
}

export interface MailboxDialogProps {
  mailbox: MailboxEntity;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** What a mailbox sends as: the name with its address, and the signature under each message. */
export function MailboxDialog({ mailbox, open, onOpenChange }: MailboxDialogProps) {
  const t = useMessages().settings.mailbox;
  const id = useId();
  const queryClient = useQueryClient();
  const [name, setName] = useState(mailbox.data.name ?? '');
  const [signature, setSignature] = useState(signatureText(mailbox.data.signature));
  const save = useMutation({
    mutationFn: () =>
      updateEntity(
        entityTarget(mailbox),
        { body: { name: name.trim() || null, signature: signatureHtml(signature) } },
        MailboxSchema,
      ),
    onSuccess: async () => {
      await invalidateEntities(queryClient, MAILBOX_TYPE_ID);
      onOpenChange(false);
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    save.mutate();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>{t.title}</DialogTitle>
            <DialogDescription>{mailbox.data.address}</DialogDescription>
          </DialogHeader>
          <Stack gap="md">
            <FormField label={t.name} htmlFor={`${id}-name`} hint={t.nameHint}>
              <Input
                id={`${id}-name`}
                maxLength={200}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </FormField>
            <FormField label={t.signature} htmlFor={`${id}-signature`} hint={t.signatureHint}>
              <Textarea
                id={`${id}-signature`}
                rows={5}
                value={signature}
                onChange={(event) => setSignature(event.target.value)}
              />
            </FormField>
            <ErrorAlert title={t.saveFailed} error={save.error} />
          </Stack>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t.cancel}
            </Button>
            <Button type="submit" loading={save.isPending}>
              {t.save}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export interface AddressDialogProps {
  /** The mail app, providing mailboxes on the platform's domains. */
  providerId: string;
  /** The verified domains the account may create its address on. */
  domains: readonly { id: string; name: string }[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Creates the account's own address on a domain of the platform open to everyone. */
export function AddressDialog({ providerId, domains, open, onOpenChange }: AddressDialogProps) {
  const t = useMessages().settings.address;
  const id = useId();
  const queryClient = useQueryClient();
  const [local, setLocal] = useState('');
  const [domain, setDomain] = useState(domains[0]?.name ?? '');
  const [name, setName] = useState('');
  const create = useMutation({
    mutationFn: () =>
      createEntity(
        {
          type: MAILBOX_TYPE_ID,
          providerId,
          body: { address: `${local.trim().toLowerCase()}@${domain}`, name: name.trim() || null },
        },
        MailboxSchema,
      ),
    onSuccess: async () => {
      await invalidateEntities(queryClient, MAILBOX_TYPE_ID);
      onOpenChange(false);
    },
  });

  const options = domains.map((item) => ({ value: item.name, label: `@${item.name}` }));
  const current = options.find((option) => option.value === domain);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (local.trim() && domain) create.mutate();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>{t.title}</DialogTitle>
            <DialogDescription>{t.description}</DialogDescription>
          </DialogHeader>
          <Stack gap="md">
            <FormGrid>
              <FormField label={t.local} htmlFor={`${id}-local`}>
                <Input
                  id={`${id}-local`}
                  autoFocus
                  spellCheck={false}
                  value={local}
                  onChange={(event) => setLocal(event.target.value)}
                />
              </FormField>
              <FormField label={t.domain} htmlFor={`${id}-domain`}>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <SelectButton id={`${id}-domain`} className="self-start">
                      {current && <SelectValue option={current} />}
                    </SelectButton>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start">
                    <SelectOptions value={domain} options={options} onValueChange={setDomain} />
                  </DropdownMenuContent>
                </DropdownMenu>
              </FormField>
            </FormGrid>
            <FormField label={t.name} htmlFor={`${id}-name`} hint={t.nameHint}>
              <Input
                id={`${id}-name`}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </FormField>
            <ErrorAlert title={t.failed} error={create.error} />
          </Stack>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t.cancel}
            </Button>
            <Button type="submit" loading={create.isPending} disabled={!local.trim() || !domain}>
              {t.create}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
