/** The soonest a chosen date may be. */
export const SCHEDULE_MARGIN = 5 * 60_000;

const at8 = (day: Date) => {
  const result = new Date(day);
  result.setHours(8, 0, 0, 0);
  return result;
};

const daysAfter = (now: Date, days: number) => {
  const result = new Date(now);
  result.setDate(result.getDate() + days);
  return result;
};

/** In an hour, rounded up to five minutes. */
export function inAnHour(now: Date): Date {
  const step = 5 * 60_000;
  return new Date(Math.ceil((now.getTime() + 3_600_000) / step) * step);
}

export const tomorrowMorning = (now: Date) => at8(daysAfter(now, 1));

/** The Monday to come, never today. */
export const nextMondayMorning = (now: Date) => at8(daysAfter(now, (8 - now.getDay()) % 7 || 7));

export type ScheduleChoice = 'now' | 'hour' | 'tomorrow' | 'monday' | 'date';

export function scheduleOf(choice: Exclude<ScheduleChoice, 'date'>, now: Date): Date | null {
  if (choice === 'now') return null;
  if (choice === 'hour') return inAnHour(now);
  return choice === 'tomorrow' ? tomorrowMorning(now) : nextMondayMorning(now);
}
