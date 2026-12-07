import { useLocale } from '@ismou-workspace/translations/react';
import { useMemo } from 'react';

/** Dates as the list and the reader show them, in the language spoken. */
export function useMailDates() {
  const locale = useLocale();
  return useMemo(() => {
    const time = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' });
    const day = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' });
    const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' });
    const full = new Intl.DateTimeFormat(locale, { dateStyle: 'full', timeStyle: 'short' });
    return {
      /** Short, for a row: today's time, this year's day, an older date. */
      short: (iso: string, now = new Date()) => {
        const value = new Date(iso);
        if (value.toDateString() === now.toDateString()) return time.format(value);
        if (value.getFullYear() === now.getFullYear()) return day.format(value);
        return date.format(value);
      },
      /** Whole, for the reader and a quote. */
      full: (iso: string) => full.format(new Date(iso)),
    };
  }, [locale]);
}

/** A size in bytes, as people read it. */
export function useFileSize() {
  const locale = useLocale();
  return (bytes: number) => {
    const units = ['byte', 'kilobyte', 'megabyte', 'gigabyte'] as const;
    let value = bytes;
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
      value /= 1024;
      unit += 1;
    }
    return new Intl.NumberFormat(locale, {
      style: 'unit',
      unit: units[unit],
      unitDisplay: 'short',
      maximumFractionDigits: value < 10 && unit > 0 ? 1 : 0,
    }).format(value);
  };
}
