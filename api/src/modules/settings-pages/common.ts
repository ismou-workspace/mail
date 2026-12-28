import type { CoreActivityClient } from '@ismou-workspace/app-server';
import type {
  Locale,
  SettingsAction,
  SettingsField,
  SettingsForm,
} from '@ismou-workspace/contracts';
import { FieldError } from '@ismou-workspace/server-kit';
import { HTTPException } from 'hono/http-exception';
import { WORDS } from '../../translations';
import type { MailboxRow, MailboxService } from '../mailboxes/mailbox.service';

export const wordsOf = ({ locale }: { locale: Locale }) => WORDS[locale];

/** A title as long as the core takes one. */
export const labelOf = (text: string) => (text.length > 200 ? `${text.slice(0, 199)}…` : text);

export const dateOf = (date: Date, locale: Locale) =>
  new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(date);

export const dateTimeOf = (date: Date, locale: Locale) =>
  new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(date);

export const MB = 1024 * 1024;
export const GB = 1024 * MB;

export function sizeOf(bytes: number, locale: Locale): string {
  const [amount, unit] =
    bytes >= GB
      ? [bytes / GB, 'gigabyte']
      : bytes >= MB
        ? [bytes / MB, 'megabyte']
        : [bytes / 1024, 'kilobyte'];
  return new Intl.NumberFormat(locale, {
    style: 'unit',
    unit,
    maximumFractionDigits: 1,
  }).format(amount);
}

/** The text an action's form sent for a field; empty when it sent none. */
export function textOf(input: Record<string, unknown>, id: string): string {
  const value = input[id];
  return typeof value === 'string' ? value.trim() : '';
}

/** The same, of a secret: as typed, spaces and all. */
export function secretOf(input: Record<string, unknown>, id: string): string {
  const value = input[id];
  return typeof value === 'string' ? value : '';
}

/** A refused value, said under its field. */
export const refuse = (field: string, why: string) => new FieldError({ [field]: why }, why);

/** The mailbox a page is about, or the call acts on: the account's own, or none. */
export function ownedMailbox(
  mailboxes: MailboxService,
  accountId: string,
  id: string | undefined,
  locale: Locale,
): MailboxRow {
  const row = id ? mailboxes.find(id) : undefined;
  if (!row || row.ownerId !== accountId) {
    throw new HTTPException(404, { message: WORDS[locale].gone.mailbox });
  }
  return row;
}

/** An action opening a form of these fields. */
export function formAction(
  action: Pick<SettingsAction, 'id' | 'label' | 'icon' | 'disabled'>,
  fields: SettingsField[],
  form: Pick<SettingsForm, 'submit'> & Partial<Pick<SettingsForm, 'title' | 'text'>>,
): SettingsAction {
  return { ...action, form: { ...form, blocks: [{ block: 'section', fields }] } };
}

/** Says in the activity log that a setting changed: its name, never its value. */
export function settingsChanged(
  activity: CoreActivityClient,
  accountId: string,
  field: string,
): void {
  void activity.record({
    level: 'info',
    action: 'mail:settings-changed',
    accountId,
    details: { field },
  });
}
