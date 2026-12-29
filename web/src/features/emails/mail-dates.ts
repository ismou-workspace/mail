import { useFormatLocale } from '@ismou-workspace/translations/react';
import { useMemo } from 'react';
import { useMessages } from '../../translations';
import { daysBetween } from './email-groups';

/** Dates as Mail says them, in the person's language and time zone. */
export function mailDates(
  locale: string,
  words: {
    today: string;
    yesterday: string;
    tomorrow: string;
    at: (day: string, time: string) => string;
  },
) {
  const format = (options: Intl.DateTimeFormatOptions) => (date: Date) =>
    new Intl.DateTimeFormat(locale, options).format(date);
  const time = format({ hour: 'numeric', minute: '2-digit' });
  const weekday = format({ weekday: 'long' });
  const shortWeekday = format({ weekday: 'short' });
  const day = (date: Date, now: Date) =>
    format({
      day: 'numeric',
      month: 'long',
      ...(date.getFullYear() !== now.getFullYear() && { year: 'numeric' }),
    })(date);
  const capital = (text: string) => text.charAt(0).toLocaleUpperCase(locale) + text.slice(1);

  /** "today", "tomorrow", "Friday", "14 August". */
  const dayWord = (date: Date, now: Date) => {
    const ahead = daysBetween(now, date);
    if (ahead === 0) return words.today;
    if (ahead === -1) return words.yesterday;
    if (ahead === 1) return words.tomorrow;
    return Math.abs(ahead) < 7 ? weekday(date) : day(date, now);
  };

  return {
    time: (iso: string) => time(new Date(iso)),
    /** In a list: the time today, the weekday this week, else the day. */
    short(iso: string, now = new Date()) {
      const date = new Date(iso);
      const days = daysBetween(date, now);
      if (days <= 0) return time(date);
      return days < 7
        ? capital(shortWeekday(date))
        : format({
            day: 'numeric',
            month: 'short',
            ...(date.getFullYear() !== now.getFullYear() && { year: 'numeric' }),
          })(date);
    },
    /** "today at 8:12", "Friday at 16:20": within a sentence. */
    moment(iso: string, now = new Date()) {
      const date = new Date(iso);
      return words.at(dayWord(date, now), time(date));
    },
    /** In an email's head: the time alone today, else "Friday at 16:20". */
    head(iso: string, now = new Date()) {
      const date = new Date(iso);
      if (daysBetween(now, date) === 0) return time(date);
      return words.at(dayWord(date, now), time(date));
    },
    /** A day to come, as the head of a group: "Tomorrow", "Friday". */
    dayName: (iso: string, now = new Date()) => capital(dayWord(new Date(iso), now)),
    day: (iso: string, now = new Date()) => day(new Date(iso), now),
    full: (iso: string) =>
      capital(
        format({
          weekday: 'long',
          day: 'numeric',
          month: 'long',
          year: 'numeric',
          hour: 'numeric',
          minute: '2-digit',
        })(new Date(iso)),
      ),
    capital,
  };
}

export function useMailDates() {
  const locale = useFormatLocale();
  const t = useMessages();
  return useMemo(() => mailDates(locale, t.dates), [locale, t]);
}
