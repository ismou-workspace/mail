import { entityKey, useAppSession } from '@ismou-workspace/app-react';
import type { EntityList } from '@ismou-workspace/contracts';
import {
  MAIL_MAX_MESSAGE_BYTES,
  MAILBOX_OPERATIONS,
  type Mailbox,
} from '@ismou-workspace/mail-contracts';
import {
  AttachmentChip,
  Button,
  Caption,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  ErrorAlert,
  FormField,
  Inline,
  Input,
  SelectButton,
  type SelectOption,
  SelectOptions,
  SelectValue,
  Stack,
  Textarea,
  toast,
  useFilePicker,
} from '@ismou-workspace/ui';
import { PaperclipIcon, PaperPlaneTiltIcon } from '@phosphor-icons/react';
import { useMutation } from '@tanstack/react-query';
import * as React from 'react';
import { useMessages } from '../../translations';
import {
  type MailboxEntity,
  mailboxOfKey,
  sortMailboxes,
  useMailboxAbility,
} from '../mailboxes/use-mailboxes';
import { useDeleteMessage, useRefreshMail } from '../messages/use-messages';
import { type ComposeState, draftInputOf, hasContent, sendingAddresses } from './compose';
import { afterSave, saveDraft } from './use-send';

/** Encoded in base64, a message grows by a third: what its files may weigh. */
const MAX_FILES_BYTES = Math.floor(MAIL_MAX_MESSAGE_BYTES * 0.73);
const SEPARATOR = '\n';

export interface ComposerDialogProps {
  initial: ComposeState;
  initialMailbox: MailboxEntity | undefined;
  mailboxes: EntityList<Mailbox> | undefined;
  /** Why the last sending failed: it came back to the composer. */
  sendError: Error | null;
  onSend: (state: ComposeState, mailbox: MailboxEntity) => void;
  onClose: () => void;
}

/**
 * Writes a message: who it goes to, its subject, its text and its files. Closed with something
 * in it, it keeps it as a draft in its mailbox.
 */
export function ComposerDialog({
  initial,
  initialMailbox,
  mailboxes,
  sendError,
  onSend,
  onClose,
}: ComposerDialogProps) {
  const t = useMessages().composer;
  const ids = React.useId();
  const { account } = useAppSession();
  const can = useMailboxAbility(mailboxes?.providers);
  const refresh = useRefreshMail();
  const discard = useDeleteMessage();

  // An answer, a forward or a draft stays in its mailbox: its headers and files are there.
  const locked = initial.replyTo !== null || initial.forwardOf !== null || initial.draft !== null;
  const senders = React.useMemo(() => {
    const all = sortMailboxes(mailboxes?.entities ?? [], account.id).filter(
      (mailbox) => mailbox.data.capabilities.send && can(mailbox, MAILBOX_OPERATIONS.send),
    );
    return locked && initialMailbox
      ? all.filter((mailbox) => entityKey(mailbox) === entityKey(initialMailbox))
      : all;
  }, [mailboxes, account.id, can, locked, initialMailbox]);

  const [state, setState] = React.useState<ComposeState>(() => {
    const first = initialMailbox ?? senders[0];
    return first && !initial.mailboxKey
      ? { ...initial, mailboxKey: entityKey(first), from: first.data.address }
      : initial;
  });
  const [dirty, setDirty] = React.useState(false);
  const [checked, setChecked] = React.useState(false);
  const mailbox = mailboxOfKey(senders, state.mailboxKey);

  const change = (patch: Partial<ComposeState>) => {
    setState((current) => ({ ...current, ...patch }));
    setDirty(true);
  };

  const filePicker = useFilePicker({
    onPick: (picked) => {
      setState((current) => ({
        ...current,
        files: [...current.files, ...picked.map(({ file }) => file)],
      }));
      setDirty(true);
    },
  });

  const save = useMutation({
    mutationFn: (current: ComposeState) => {
      if (!mailbox) throw new Error(t.noMailbox);
      return saveDraft(current, mailbox);
    },
    onSuccess: (draft) => {
      setState((current) => afterSave(current, draft));
      setDirty(false);
      void refresh();
    },
  });

  const { problem } = draftInputOf(state, mailbox?.data.signature ?? null);
  const filesBytes = [...state.files, ...state.keep].reduce((total, file) => total + file.size, 0);
  const tooLarge = filesBytes > MAX_FILES_BYTES;

  const fieldError = (field: 'to' | 'cc' | 'bcc') => {
    if (!checked || !problem) return undefined;
    if (problem.field === field) return t.invalidRecipients(problem.invalid.join(', '));
    if (field === 'to' && problem.field === 'none') return t.noRecipient;
    return undefined;
  };

  function send() {
    setChecked(true);
    if (!mailbox || problem || tooLarge) return;
    onSend(state, mailbox);
  }

  /** Closing keeps what was written as a draft, unless nothing changed since the last save. */
  function close() {
    if (!mailbox || !dirty || !hasContent(state)) {
      onClose();
      return;
    }
    const keeping = state;
    onClose();
    saveDraft(keeping, mailbox).then(
      () => {
        toast(t.draftSaved);
        void refresh();
      },
      () => toast.error(t.draftFailed),
    );
  }

  function discardDraft() {
    if (state.draft) discard.mutate(state.draft);
    onClose();
  }

  const options: SelectOption[] = senders.flatMap((sender) =>
    sendingAddresses(sender).map((address) => ({
      value: `${entityKey(sender)}${SEPARATOR}${address}`,
      label: address,
      group: senders.length > 1 ? sender.data.address : undefined,
    })),
  );
  const fromValue = `${state.mailboxKey}${SEPARATOR}${state.from}`;
  const fromOption = options.find((option) => option.value === fromValue);

  const title = state.draft
    ? t.titles.draft
    : state.replyTo
      ? t.titles.reply
      : state.forwardOf
        ? t.titles.forward
        : t.titles.new;

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        {filePicker.input}
        <Stack gap="md">
          {senders.length === 0 ? (
            <ErrorAlert title={t.noMailbox} error={new Error(t.noMailboxHint)} />
          ) : (
            <FormField label={t.from} htmlFor={`${ids}-from`}>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <SelectButton id={`${ids}-from`} className="self-start">
                    {fromOption ? <SelectValue option={fromOption} /> : t.pickFrom}
                  </SelectButton>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  <SelectOptions
                    value={fromValue}
                    options={options}
                    onValueChange={(value) => {
                      const [key = '', address = ''] = value.split(SEPARATOR);
                      change({ mailboxKey: key, from: address });
                    }}
                  />
                </DropdownMenuContent>
              </DropdownMenu>
            </FormField>
          )}
          <FormField label={t.to} htmlFor={`${ids}-to`} error={fieldError('to')}>
            <Input
              id={`${ids}-to`}
              autoFocus={!state.to}
              autoComplete="email"
              placeholder={t.recipientsPlaceholder}
              value={state.to}
              onChange={(event) => change({ to: event.target.value })}
            />
          </FormField>
          {state.copies ? (
            <>
              <FormField label={t.cc} htmlFor={`${ids}-cc`} error={fieldError('cc')}>
                <Input
                  id={`${ids}-cc`}
                  value={state.cc}
                  onChange={(event) => change({ cc: event.target.value })}
                />
              </FormField>
              <FormField
                label={t.bcc}
                htmlFor={`${ids}-bcc`}
                hint={t.bccHint}
                error={fieldError('bcc')}
              >
                <Input
                  id={`${ids}-bcc`}
                  value={state.bcc}
                  onChange={(event) => change({ bcc: event.target.value })}
                />
              </FormField>
            </>
          ) : (
            <Button
              variant="ghost"
              size="sm"
              className="self-start"
              onClick={() => setState((current) => ({ ...current, copies: true }))}
            >
              {t.addCopies}
            </Button>
          )}
          <FormField label={t.subject} htmlFor={`${ids}-subject`}>
            <Input
              id={`${ids}-subject`}
              value={state.subject}
              onChange={(event) => change({ subject: event.target.value })}
            />
          </FormField>
          <Textarea
            aria-label={t.text}
            autoFocus={Boolean(state.to)}
            rows={10}
            value={state.text}
            onChange={(event) => change({ text: event.target.value })}
          />
          {state.quote && (
            <Inline gap="sm" justify="between">
              <Caption>{state.forwardOf ? t.forwardIncluded : t.quoteIncluded}</Caption>
              <Button variant="ghost" size="sm" onClick={() => change({ quote: null })}>
                {t.removeQuote}
              </Button>
            </Inline>
          )}
          {(state.keep.length > 0 || state.files.length > 0) && (
            <Inline gap="sm" wrap>
              {state.keep.map((attachment) => (
                <AttachmentChip
                  key={attachment.id}
                  name={attachment.name}
                  contentType={attachment.contentType}
                  onRemove={() =>
                    change({ keep: state.keep.filter((kept) => kept.id !== attachment.id) })
                  }
                />
              ))}
              {state.files.map((file, index) => (
                <AttachmentChip
                  // Files have no id: their place in the list names them.
                  key={`${file.name}-${index}`}
                  name={file.name}
                  contentType={file.type}
                  invalid={tooLarge}
                  onRemove={() => change({ files: state.files.filter((_, at) => at !== index) })}
                />
              ))}
            </Inline>
          )}
          {tooLarge && <ErrorAlert title={t.tooLarge} error={new Error(t.tooLargeHint)} />}
          <ErrorAlert title={t.sendFailed} error={sendError} />
          <ErrorAlert title={t.draftFailed} error={save.error} />
        </Stack>
        <DialogFooter>
          <Button variant="ghost" onClick={discardDraft}>
            {t.discard}
          </Button>
          <Button variant="outline" onClick={filePicker.open}>
            <PaperclipIcon />
            {t.attach}
          </Button>
          <Button
            variant="outline"
            loading={save.isPending}
            disabled={!mailbox || !hasContent(state)}
            onClick={() => save.mutate(state)}
          >
            {t.saveDraft}
          </Button>
          <Button disabled={!mailbox} onClick={send}>
            <PaperPlaneTiltIcon />
            {t.send}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
