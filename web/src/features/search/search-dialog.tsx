import { formatMailSearch, isEmptyMailSearch } from '@ismou-workspace/mail-contracts';
import { useLocale } from '@ismou-workspace/translations/react';
import { Button, DatePicker, Dialog, Field, Select } from '@ismou-workspace/ui';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { MAIL_WEB_PARAMS, MAIL_WEB_PATHS } from '../../app.paths';
import { useMessages } from '../../translations';
import { useMailFolders } from '../actions/use-folders';
import { RecipientField } from '../compose/recipient-field';
import { parseRecipients } from '../compose/recipients';
import { commonFolders } from '../folders/folder-paths';
import { useMailboxes } from '../mailboxes/use-mailboxes';
import { formOf, type SearchForm, searchOf } from './search-form';

const FOLDERS = ['inbox', 'sent', 'archive', 'spam', 'trash'] as const;

const dayOf = (value: string) => (value ? new Date(`${value}T12:00:00`) : undefined);
const written = (day: Date) =>
  `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;

/** A form over the search's text: opening it on a search fills it back. */
export function SearchDialog({ search, onClose }: { search: string; onClose: () => void }) {
  const t = useMessages();
  const locale = useLocale();
  const navigate = useNavigate();
  const { mailboxes } = useMailboxes();
  const foldersOf = useMailFolders(mailboxes);
  const [form, setForm] = useState<SearchForm>(() => formOf(search));
  const change = (patch: Partial<SearchForm>) => setForm((current) => ({ ...current, ...patch }));
  const own = commonFolders(mailboxes.map((mailbox) => ({ mailbox, folders: foldersOf(mailbox) })));
  const backwards = form.after !== '' && form.before !== '' && form.after >= form.before;
  const asked = searchOf(form);

  const submit = () => {
    if (backwards || isEmptyMailSearch(asked)) return;
    onClose();
    const params = new URLSearchParams({
      [MAIL_WEB_PARAMS.search]: formatMailSearch(asked, locale),
    });
    navigate(`${MAIL_WEB_PATHS.search}?${params}`);
  };

  const person = (field: 'from' | 'to', label: string) => (
    <RecipientField
      label={label}
      value={form[field] ? [form[field]] : []}
      max={1}
      onChange={(entries) => {
        const last = entries.at(-1) ?? '';
        change({ [field]: parseRecipients(last).addresses[0]?.address ?? last });
      }}
    />
  );
  const pill = (field: 'unread' | 'flagged' | 'attachments', label: string) => (
    <Button
      size="small"
      variant={form[field] ? 'ink' : 'mist'}
      aria-pressed={form[field]}
      onClick={() => change({ [field]: !form[field] })}
    >
      {label}
    </Button>
  );

  return (
    <Dialog
      open
      wide
      onClose={onClose}
      title={t.search.title}
      actions={
        <>
          <Button onClick={onClose}>{t.common.cancel}</Button>
          <Button variant="ink" disabled={backwards || isEmptyMailSearch(asked)} onClick={submit}>
            {t.search.submit}
          </Button>
        </>
      }
    >
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <div className="grid grid-cols-2 gap-4">
          {person('from', t.reader.from)}
          {person('to', t.reader.to)}
        </div>
        <Field
          label={t.search.subject}
          value={form.subject}
          onChange={(event) => change({ subject: event.target.value })}
        />
        <Field
          label={t.search.words}
          help={t.search.wordsHelp}
          value={form.words}
          onChange={(event) => change({ words: event.target.value })}
        />
        <div className="grid grid-cols-2 gap-4">
          <DatePicker
            label={t.search.after}
            value={dayOf(form.after)}
            onChange={(day) => change({ after: written(day) })}
          />
          <DatePicker
            label={t.search.before}
            value={dayOf(form.before)}
            onChange={(day) => change({ before: written(day) })}
            {...(backwards && { error: t.search.backwards })}
          />
        </div>
        <Select
          label={t.search.folder}
          value={form.folder}
          options={[
            { value: '', label: t.search.everywhere },
            ...FOLDERS.map((id) => ({ value: id, label: t.places[id] })),
            ...own.map((folder) => ({
              value: folder.path,
              label: folder.path.split('/').join(' / '),
            })),
          ]}
          onChange={(folder) => change({ folder })}
        />
        <div className="flex flex-wrap gap-2">
          {pill('unread', t.display.unread)}
          {pill('flagged', t.search.starred)}
          {pill('attachments', t.display.attachments)}
        </div>
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
