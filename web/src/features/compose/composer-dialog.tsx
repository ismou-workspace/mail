import { entityKey, useAppSession } from '@ismou-workspace/app-react';
import { MAIL_RECIPIENTS_MAX } from '@ismou-workspace/mail-contracts';
import { useLocale } from '@ismou-workspace/translations/react';
import {
  Attachment,
  Button,
  DatePicker,
  Dialog,
  Field,
  More,
  Notice,
  Progress,
  Select,
  TextArea,
  useFilePicker,
} from '@ismou-workspace/ui';
import { type DragEvent, type KeyboardEvent, useState } from 'react';
import { useMessages } from '../../translations';
import { useMailDates } from '../emails/mail-dates';
import { useSettingsUrl } from '../mailboxes/settings-url';
import { type MailboxEntity, mailboxOfKey } from '../mailboxes/use-mailboxes';
import { kindOfFile } from '../reader/attachment-files';
import { fileSize } from '../reader/attachments';
import { useOnline } from '../shell/use-online';
import { AttachMenu } from './attach-menu';
import { type ComposeState, htmlText, type Refusal, refusalOf, sendingAddresses } from './compose';
import type { DriveFile } from './drive-attachments';
import { RecipientField } from './recipient-field';
import { SCHEDULE_MARGIN, type ScheduleChoice, scheduleOf } from './schedule-choices';
import { useFilesLimit } from './use-files-limit';

const SEPARATOR = '\n';

export interface ComposerDialogProps {
  title: string;
  state: ComposeState;
  /** The mailboxes it may be written from. */
  senders: readonly MailboxEntity[];
  /** A reply goes out from the mailbox that received the email. */
  reply: boolean;
  signature: string | null;
  /** Why the last sending failed. */
  error: string | null;
  /** A line under the message: the draft was saved. */
  saved: string | null;
  sending: boolean;
  /** The files going up, and the share of them sent (0 to 1). */
  upload?: { files: readonly File[]; sent: number } | undefined;
  onChange: (patch: Partial<ComposeState>) => void;
  onSend: () => void;
  onSave: () => void;
  onDiscard: () => void;
  onClose: () => void;
  onDrive: (files: DriveFile[]) => void;
  /** Offered when the files are too large and someone written to has an account. */
  onLinks?: (() => void) | undefined;
  /** Those who won't be able to open the links. */
  linkless: readonly string[];
}

export function ComposerDialog(props: ComposerDialogProps) {
  const {
    title,
    state,
    senders,
    reply,
    signature,
    error,
    saved,
    sending,
    onChange,
    onSend,
    onSave,
    onDiscard,
    onClose,
  } = props;
  const t = useMessages();
  const locale = useLocale();
  const dates = useMailDates();
  const online = useOnline();
  const limit = useFilesLimit();
  const settings = useSettingsUrl();
  const [refused, setRefused] = useState<Refusal>();
  const [full, setFull] = useState(false);
  const [empty, setEmpty] = useState(false);
  const [choice, setChoice] = useState<ScheduleChoice>(state.at ? 'date' : 'now');
  const picker = useFilePicker({
    onPick: (picked) => onChange({ files: [...state.files, ...picked.map(({ file }) => file)] }),
  });
  const mailbox = mailboxOfKey(senders, state.mailboxKey);

  const send = () => {
    const problem = refusalOf(state, limit);
    setRefused(problem ?? undefined);
    if (!problem && online && mailbox && !sending) onSend();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      send();
    }
  };
  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    const files = [...event.dataTransfer.files];
    if (files.length > 0) onChange({ files: [...state.files, ...files] });
  };

  const refusal = refused && refusalOf(state, limit);
  const refusalWords = (problem: Refusal) => {
    switch (problem.why) {
      case 'nobody':
        return t.compose.nobody;
      case 'wrong':
        return t.compose.wrong(problem.entry);
      case 'many':
        return t.compose.many;
      case 'empty':
        return t.compose.nothingWritten;
      case 'large':
        return t.compose.tooLargeHint(
          Math.ceil(problem.bytes / (1024 * 1024)),
          Math.floor(limit / (1024 * 1024)),
        );
    }
  };
  const large = refusal?.why === 'large';
  /** A wrong address is said under the field that holds it; nobody at all, under "To". */
  const wrongIn = (entries: readonly string[]) =>
    refusal?.why === 'wrong' && entries.includes(refusal.entry) ? refusalWords(refusal) : undefined;
  const { upload } = props;
  const choices: ScheduleChoice[] = ['now', 'hour', 'tomorrow', 'monday', 'date'];
  const chooseSchedule = (next: ScheduleChoice) => {
    setChoice(next);
    if (next !== 'date') onChange({ at: scheduleOf(next, new Date()) });
    else onChange({ at: state.at ?? new Date(Date.now() + 24 * 3_600_000) });
  };
  const atMinimum = (when: Date) =>
    new Date(Math.max(when.getTime(), Date.now() + SCHEDULE_MARGIN));
  const time = state.at
    ? `${String(state.at.getHours()).padStart(2, '0')}:${String(state.at.getMinutes()).padStart(2, '0')}`
    : '';

  const addresses = senders.flatMap((sender) =>
    sendingAddresses(sender).map((address, at) => ({
      value: `${entityKey(sender)}${SEPARATOR}${address}`,
      label: address,
      ...(at > 0 && { hint: t.compose.sameMailbox }),
    })),
  );
  const firstLine = signature ? htmlText(signature.replaceAll(/<br\s*\/?>|<\/div>/gi, '$&\n')) : '';
  // Without a signature, the writer's name stands for one.
  const { account } = useAppSession();
  const name = account.name;

  return (
    <Dialog
      open
      className="w-170 max-w-full"
      onClose={onClose}
      title={title}
      actions={
        <>
          <Button variant="danger" onClick={onDiscard}>
            {t.compose.discard}
          </Button>
          <Button
            onClick={() => {
              setEmpty(true);
              onSave();
            }}
          >
            {t.compose.save}
          </Button>
          <Button variant="ink" disabled={!mailbox || !online} busy={sending} onClick={send}>
            {sending ? t.list.sending : state.at ? t.compose.schedule : t.compose.send}
          </Button>
        </>
      }
    >
      {senders.length === 0 ? (
        <Notice
          tone="warning"
          small
          title={t.compose.noMailbox}
          action={{
            label: t.compose.addMailbox,
            onAct: () => window.location.assign(settings('main')),
          }}
        >
          {t.compose.noMailboxHint}
        </Notice>
      ) : (
        // biome-ignore lint/a11y/noStaticElementInteractions: files dropped and `Ctrl Enter`.
        <div
          className="grid gap-4"
          onKeyDown={onKeyDown}
          onDragOver={(event) => event.preventDefault()}
          onDrop={onDrop}
        >
          {picker.input}
          <RecipientField
            label={t.reader.to}
            value={state.to}
            error={refusal?.why === 'nobody' ? t.compose.nobody : wrongIn(state.to)}
            autoFocus={state.to.length === 0}
            max={MAIL_RECIPIENTS_MAX - state.cc.length - state.bcc.length}
            onFull={() => setFull(true)}
            onChange={(to) => onChange({ to })}
          />
          <Field
            label={t.compose.subject}
            value={state.subject}
            onChange={(event) => onChange({ subject: event.target.value })}
          />
          <TextArea
            label={t.compose.message}
            autoFocus={state.to.length > 0}
            value={state.text}
            onChange={(event) => onChange({ text: event.target.value })}
          />
          {!state.signed && (
            <p className="text-grey text-small">
              {t.compose.signature(firstLine ? (firstLine.split('\n')[0] ?? '') : name)}
            </p>
          )}
          {state.quote !== null && (
            <p className="text-grey text-small">
              {t.compose.quoteIncluded} ·{' '}
              <button type="button" className="underline" onClick={() => onChange({ quote: null })}>
                {t.compose.removeQuote}
              </button>
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {state.keep.map((file) => (
              <Attachment
                key={file.id}
                name={`${file.name} (${fileSize(file.size, locale)})`}
                kind={kindOfFile(file.contentType, file.name)}
                onRemove={() => onChange({ keep: state.keep.filter((one) => one !== file) })}
              />
            ))}
            {state.files.map((file) => (
              <Attachment
                key={`${file.name}-${file.size}-${file.lastModified}`}
                name={`${file.name} (${fileSize(file.size, locale)})`}
                kind={kindOfFile(file.type, file.name)}
                busy={sending || upload?.files.includes(file) === true}
                onRemove={() => onChange({ files: state.files.filter((one) => one !== file) })}
              />
            ))}
          </div>
          {upload && (
            <Progress
              value={upload.sent * 100}
              label={upload.files.map((file) => file.name).join(', ')}
            />
          )}
          <div>
            <AttachMenu onDevice={picker.open} onDrive={props.onDrive} />
          </div>
          <More label={t.compose.more}>
            <RecipientField
              label={t.reader.cc}
              value={state.cc}
              error={wrongIn(state.cc)}
              max={MAIL_RECIPIENTS_MAX - state.to.length - state.bcc.length}
              onFull={() => setFull(true)}
              onChange={(cc) => onChange({ cc })}
            />
            <RecipientField
              label={t.reader.bcc}
              value={state.bcc}
              help={t.compose.bccHelp}
              error={wrongIn(state.bcc)}
              max={MAIL_RECIPIENTS_MAX - state.to.length - state.cc.length}
              onFull={() => setFull(true)}
              onChange={(bcc) => onChange({ bcc })}
            />
            <Select
              label={t.reader.from}
              value={`${state.mailboxKey}${SEPARATOR}${state.from}`}
              options={addresses}
              {...(reply && { help: t.compose.replyFrom })}
              onChange={(value) => {
                const [mailboxKey = '', from = ''] = value.split(SEPARATOR);
                onChange({ mailboxKey, from });
              }}
            />
            <Select
              label={t.compose.when}
              value={choice}
              options={choices.map((value) => ({ value, label: t.compose.choices[value] }))}
              onChange={chooseSchedule}
            />
            {choice === 'date' && state.at && (
              <>
                <DatePicker
                  label={t.reader.date}
                  value={state.at}
                  onChange={(day) => {
                    const next = new Date(state.at as Date);
                    next.setFullYear(day.getFullYear(), day.getMonth(), day.getDate());
                    onChange({ at: atMinimum(next) });
                  }}
                />
                <Field
                  label={t.compose.time}
                  type="time"
                  value={time}
                  onChange={(event) => {
                    const [hours, minutes] = event.target.value.split(':').map(Number);
                    if (hours === undefined || minutes === undefined) return;
                    const next = new Date(state.at as Date);
                    next.setHours(hours, minutes, 0, 0);
                    onChange({ at: atMinimum(next) });
                  }}
                />
              </>
            )}
            {state.at && (
              <p className="text-grey text-small">{dates.full(state.at.toISOString())}</p>
            )}
          </More>
          {!online && (
            <Notice tone="warning" small>
              {t.compose.offline}
            </Notice>
          )}
          {full && (
            <Notice tone="warning" small>
              {t.compose.many}
            </Notice>
          )}
          {refusal && (refusal.why === 'many' || refusal.why === 'empty') && (
            <Notice tone="danger" small>
              {refusalWords(refusal)}
            </Notice>
          )}
          {(large || error === 'large') && (
            <Notice
              tone="danger"
              small
              title={t.compose.tooLarge}
              {...(props.onLinks && {
                action: { label: t.compose.useLinks, onAct: props.onLinks },
              })}
            >
              {refusal?.why === 'large' ? refusalWords(refusal) : t.compose.tooLargeServer}
            </Notice>
          )}
          {large &&
            props.linkless.map((address) => (
              <p key={address} className="text-grey text-small">
                {t.compose.noAccount(address)}
              </p>
            ))}
          {error !== null && error !== 'large' && (
            <Notice tone="danger" small title={t.reader.notSent}>
              {error}
            </Notice>
          )}
          {empty && !saved && !state.subject && !state.text && state.to.length === 0 && (
            <p className="text-small">{t.compose.writeFirst}</p>
          )}
          {saved && <p className="text-grey text-small">{saved}</p>}
        </div>
      )}
    </Dialog>
  );
}
