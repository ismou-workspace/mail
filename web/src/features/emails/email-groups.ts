import type { EmailEntity } from './use-emails';

export type DateGroup = 'today' | 'yesterday' | 'week' | 'earlier';

const DAY = 24 * 60 * 60 * 1000;

const startOfDay = (date: Date) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

/** The calendar days from `from` to `to`, in the person's time zone (a change of hour is a day). */
export function daysBetween(from: Date, to: Date): number {
  return Math.round((startOfDay(to) - startOfDay(from)) / DAY);
}

export function dateGroupOf(iso: string, now: Date): DateGroup {
  const days = daysBetween(new Date(iso), now);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  return days < 7 ? 'week' : 'earlier';
}

export interface EmailGroup<Id extends string = string> {
  id: Id;
  emails: EmailEntity[];
}

/** Emails in the order given, cut where the group changes. */
export function groupEmails<Id extends string>(
  emails: readonly EmailEntity[],
  idOf: (email: EmailEntity) => Id,
): EmailGroup<Id>[] {
  const groups: EmailGroup<Id>[] = [];
  for (const email of emails) {
    const id = idOf(email);
    const last = groups.at(-1);
    if (last?.id === id) last.emails.push(email);
    else groups.push({ id, emails: [email] });
  }
  return groups;
}
