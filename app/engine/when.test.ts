import { describe, expect, test } from 'bun:test';
import { MON } from './fixtures.ts';
import { clockIn, dateIn, daysIn, daysLabel, durationIn, nearest, timeSpan } from './when.ts';

const h = (hh: number, mm = 0) => hh * 60 + mm;
const range = (text: string, bare = true) => {
  const c = clockIn(text, { nowMin: h(10, 45), onToday: true, bare });
  return c ? [c.startMin, c.endMin] : null;
};

describe('clock times', () => {
  test.each([
    ['8:30-3:30', [h(8, 30), h(15, 30)]],
    ['school 8:30 to 15:30', [h(8, 30), h(15, 30)]],
    ['9-10', [h(9), h(10)]],
    ['12-1', [h(12), h(13)]],
    ['11-1', [h(11), h(13)]],
    ['10-12', [h(10), h(12)]],
    ['4-9pm', [h(16), h(21)]],
    ['10:15-11:15', [h(10, 15), h(11, 15)]],
    ['9am-5', [h(9), h(17)]],
    ['10-12pm', [h(10), h(12)]],
    ['11-1pm', [h(11), h(13)]],
    ['6-7:30pm', [h(18), h(19, 30)]],
    ['16:00-17:30', [h(16), h(17, 30)]],
    ['08:30-15:30', [h(8, 30), h(15, 30)]],
    ['from 9 until 11', [h(9), h(11)]],
    ['9 to 10', [h(9), h(10)]],
    ['10pm to midnight', [h(22), h(24)]],
    ['noon to 1pm', [h(12), h(13)]],
    ['9-noon', [h(9), h(12)]],
  ])('range %s', (text, want) => {
    expect(range(text)).toEqual(want);
  });

  test.each([
    ['4pm', h(16)],
    ['at 6', h(18)],
    ['16:00', h(16)],
    ['4:30pm', h(16, 30)],
    ['4.30pm', h(16, 30)],
    ['noon', h(12)],
    ['midnight', 0],
    ['half past 3', h(15, 30)],
    ['quarter to 5', h(16, 45)],
    ['quarter past 9', h(21, 15)], // 9 am is already past at 10:45
    ['ten to 5', h(16, 50)],
    ['at 12', h(12)],
    ['at 7 pm', h(19)],
    ["6 o'clock", h(18)],
    ['at 7am', h(7)],
    ['@6', h(18)],
  ])('single %s', (text, want) => {
    expect(clockIn(text, { nowMin: h(10, 45), onToday: true })!.startMin).toBe(want);
  });

  test('a bare range is only a time when the sentence is about days', () => {
    expect(range('read pages 10-12', false)).toBeNull();
    expect(range('read pages 10-12', true)).toEqual([h(10), h(12)]);
    expect(range('from 9-10', false)).toEqual([h(9), h(10)]);
    expect(range('9-10pm', false)).toEqual([h(21), h(22)]);
  });

  test('numbers that are not times are left alone', () => {
    expect(clockIn('revise for 20 min', { nowMin: 0, onToday: false })).toBeNull();
    expect(clockIn('chapter 12', { nowMin: 0, onToday: false })).toBeNull();
    expect(clockIn('at 99', { nowMin: 0, onToday: false })).toBeNull();
  });

  test('a loose time has two readings and the nearest to the old one wins', () => {
    expect(nearest(h(7), h(18))).toBe(h(19));
    expect(nearest(h(7), h(8))).toBe(h(7));
    expect(clockIn('at 6', { nowMin: 0, onToday: false })!.loose).toBe(true);
    expect(clockIn('at 6pm', { nowMin: 0, onToday: false })!.loose).toBe(false);
  });

  test('spans read well', () => {
    expect(timeSpan(h(8, 30), h(9, 30))).toBe('8:30-9:30 am');
    expect(timeSpan(h(8, 30), h(15, 30))).toBe('8:30 am-3:30 pm');
    expect(timeSpan(h(16), h(21))).toBe('4:00-9:00 pm');
  });
});

describe('weekdays', () => {
  test.each([
    ['mon-fri', [1, 2, 3, 4, 5]],
    ['monday to friday', [1, 2, 3, 4, 5]],
    ['mon - fri', [1, 2, 3, 4, 5]],
    ['weekdays', [1, 2, 3, 4, 5]],
    ['every weekday', [1, 2, 3, 4, 5]],
    ['weekends', [0, 6]],
    ['every day', [0, 1, 2, 3, 4, 5, 6]],
    ['daily', [0, 1, 2, 3, 4, 5, 6]],
    ['tues/thurs', [2, 4]],
    ['tue & thu', [2, 4]],
    ['mwf', [1, 3, 5]],
    ['mon wed fri', [1, 3, 5]],
    ['tuesday and thursday', [2, 4]],
    ['mondays', [1]],
    ['every tuesday', [2]],
    ['sat to mon', [0, 1, 6]],
    ['tue, thu, sat', [2, 4, 6]],
    ['thurs', [4]],
  ])('%s', (text, days) => {
    const hit = daysIn(`class ${text} 9-10`);
    expect(hit?.days).toEqual(days);
  });

  test('a lone weekday is one date unless it is said to repeat', () => {
    expect(daysIn('gym on friday')).toMatchObject({ recurring: false, prefix: 'on' });
    expect(daysIn('essay by friday')).toMatchObject({ recurring: false, prefix: 'by' });
    expect(daysIn('gym every friday')).toMatchObject({ recurring: true });
    expect(daysIn('gym fridays')).toMatchObject({ recurring: true });
    expect(daysIn('gym')).toBeNull();
    expect(daysIn('money')).toBeNull();
  });

  test('labels', () => {
    expect(daysLabel([1, 2, 3, 4, 5])).toBe('Mon-Fri');
    expect(daysLabel([1, 3])).toBe('Mon, Wed');
    expect(daysLabel([0, 6])).toBe('Sat, Sun');
    expect(daysLabel([0, 1, 2, 3, 4, 5, 6])).toBe('every day');
  });
});

describe('dates', () => {
  const day = (text: string, includeToday = false) => {
    const d = dateIn(text, MON, { includeToday });
    return d ? d.day - MON : null;
  };
  test.each([
    ['today', 0],
    ['tonight', 0],
    ['tomorrow', 1],
    ['day after tomorrow', 2],
    ['friday', 4],
    ['by thursday', 3],
    ['next monday', 7],
    ['monday', 7],
    ['in 3 days', 3],
    ['in a week', 7],
    ['in two weeks', 14],
    ['on the 5th', 5],
    ['the 1st', 1],
    ['dec 5', 5],
    ['december 5th', 5],
    ['5th of december', 5],
    ['5 dec', 5],
    ['jan 1', 32],
    ['next week', 7],
    ['this week', 4],
  ])('%s', (text, want) => {
    expect(day(text)).toBe(want);
  });

  test('"show monday" on a Monday is today', () => {
    expect(day('monday', true)).toBe(0);
  });

  test('words that look like months are not dates without a day number', () => {
    expect(dateIn('may be hard', MON)).toBeNull();
    expect(dateIn('meet at dec 5pm', MON)).toBeNull();
    expect(dateIn('march on', MON)).toBeNull();
  });
});

describe('lengths', () => {
  test.each([
    ['20 min', 20],
    ['for 2 hours', 120],
    ['half an hour', 30],
    ['an hour and a half', 90],
    ['1h30', 90],
    ['1h 30m', 90],
    ['90 mins', 90],
    ['1.5 hours', 90],
    ['a quarter of an hour', 15],
    ['45 minutes', 45],
    ['an hour', 60],
    ['two hours', 120],
  ])('%s', (text, minutes) => {
    expect(durationIn(text)?.minutes).toBe(minutes);
  });
  test('nothing', () => {
    expect(durationIn('maths worksheet')).toBeNull();
    expect(durationIn('at 6')).toBeNull();
  });
});
