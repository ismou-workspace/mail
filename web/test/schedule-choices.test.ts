import { describe, expect, it } from 'vitest';
import {
  inAnHour,
  nextMondayMorning,
  tomorrowMorning,
} from '../src/features/compose/schedule-choices';

const local = (date: Date) =>
  [date.getDate(), date.getHours(), date.getMinutes(), date.getDay()] as const;

describe('schedule choices', () => {
  it('rounds an hour from now up to five minutes', () => {
    expect(local(inAnHour(new Date(2026, 11, 28, 10, 2)))).toEqual([28, 11, 5, 1]);
    expect(local(inAnHour(new Date(2026, 11, 28, 10, 5)))).toEqual([28, 11, 5, 1]);
  });

  it('never takes today for next Monday', () => {
    // A Monday, then a Sunday.
    expect(local(nextMondayMorning(new Date(2026, 11, 28, 7)))).toEqual([4, 8, 0, 1]);
    expect(local(nextMondayMorning(new Date(2027, 0, 3, 7)))).toEqual([4, 8, 0, 1]);
  });

  it('stays at 8:00 across a change of hour', () => {
    expect(local(tomorrowMorning(new Date(2027, 2, 27, 23)))).toEqual([28, 8, 0, 0]);
    expect(local(tomorrowMorning(new Date(2027, 9, 30, 23)))).toEqual([31, 8, 0, 0]);
  });
});
