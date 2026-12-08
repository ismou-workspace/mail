import type { MailAddressPolicy, MailDomain } from '@ismou-workspace/mail-contracts/api';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  ErrorAlert,
  FormField,
  Input,
  SegmentedControl,
  Stack,
} from '@ismou-workspace/ui';
import { type FormEvent, useId, useState } from 'react';
import { useMessages } from '../../translations';
import { useCreateDomain } from './use-domains';

/**
 * A domain as people paste it, down to its name: `https://www.example.org/contact` and
 * `ada@example.org` both mean a domain.
 */
export function domainNameOf(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
    .replace(/^[^@/]*@/, '')
    .replace(/[/?#:].*$/, '')
    .replace(/\.$/, '');
}

export interface NewDomainDialogProps {
  /** The platform's domain (administrators), rather than the account's own. */
  platform: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Added: its setup opens next. */
  onCreated: (domain: MailDomain) => void;
}

/** A domain to set up: its name only, everything else is made for it. */
export function NewDomainDialog({ platform, open, onOpenChange, onCreated }: NewDomainDialogProps) {
  const t = useMessages().domains;
  const id = useId();
  const [name, setName] = useState('');
  const [policy, setPolicy] = useState<MailAddressPolicy>('administrators');
  const create = useCreateDomain();
  const domain = domainNameOf(name);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!domain) return;
    create.mutate(
      { name: domain, platform, addressPolicy: policy },
      { onSuccess: (created) => onCreated(created) },
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>{t.newTitle}</DialogTitle>
            <DialogDescription>{t.newDescription}</DialogDescription>
          </DialogHeader>
          <Stack gap="md">
            <FormField label={t.name} htmlFor={`${id}-name`} hint={t.nameHint}>
              <Input
                id={`${id}-name`}
                autoFocus
                autoComplete="off"
                spellCheck={false}
                placeholder="example.org"
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </FormField>
            {platform && (
              <FormField label={t.policy} htmlFor={`${id}-policy`} hint={t.policyHint}>
                <SegmentedControl
                  id={`${id}-policy`}
                  label={t.policy}
                  value={policy}
                  onValueChange={setPolicy}
                  options={[
                    { value: 'administrators', label: t.policies.administrators },
                    { value: 'everyone', label: t.policies.everyone },
                  ]}
                />
              </FormField>
            )}
            <ErrorAlert title={t.createFailed} error={create.error} />
          </Stack>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t.cancel}
            </Button>
            <Button type="submit" loading={create.isPending} disabled={!domain}>
              {t.create}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
