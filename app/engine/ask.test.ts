// Questions and navigation answer in plain words and change nothing.

import { describe, expect, test } from 'bun:test';
import { FRI, MON, T, TUE, say, week } from './testkit.ts';

const morning = T(MON, '09:40');
const s = week(morning);
const ask = (text: string, now = morning, state = s) => {
  const r = say(state, text, now);
  expect(r.ok).toBe(true);
  expect(r.canUndo).toBe(false);
  expect(r.state).toBe(state); // nothing changed
  return r;
};

describe("what's next", () => {
  test('inside a free period: where you are and what comes next', () => {
    expect(ask("what's next").message).toBe('Now: a free period in School until 9:45 am.\nNext: English at 9:45 am, in 5 min.');
  });
  test('in a lesson', () => {
    expect(ask('what is next', T(MON, '10:00')).message).toBe('Now: English until 10:45 am.\nNext: Science at 11:00 am, in 1 h.');
  });
  test('after everything today: the start of tomorrow', () => {
    expect(ask('next up', T(MON, '23:30')).message).toBe('Nothing else today. Tomorrow starts with Maths at 8:30 am.');
  });
  test('"next" and "what now" mean the same', () => {
    expect(ask('next').message).toBe(ask("what's next").message);
    expect(ask('what now').message).toBe(ask("what's next").message);
  });
});

describe('when am I free', () => {
  test('the open gaps today, and the free periods that only study may use', () => {
    const r = ask('when am I free');
    expect(r.lines[0]).toBe('Free today: 5:20-10:15 pm (4 h 55 min).');
    expect(r.lines).toContain('12:30-1:00 pm is a free period in School, for study only.');
  });
  test('on another day', () => {
    expect(ask('when am i free tomorrow').lines[0]).toMatch(/^Free tomorrow: 7:30-8:10 am \(40 min\)/);
    expect(ask('any free time friday').lines[0]).toMatch(/^Free Friday: /);
  });
  test('a day with no gaps says so', () => {
    expect(ask('when am i free', T(MON, '23:30')).message).toBe('Nothing is free today: everything is planned. Sleep stays protected.');
  });
});

describe('what do I have', () => {
  test('today lists what is planned, with School and its lesson count', () => {
    const r = ask('what do I have today');
    expect(r.lines).toEqual(['Today:', 'School 8:30 am-3:30 pm (5 lessons)', 'Maths worksheet 12:00-12:30 pm in a free period', 'English essay 4:20-5:20 pm']);
  });
  test('tomorrow, a named day, and a day with nothing', () => {
    expect(ask('what do I have tomorrow').lines[0]).toBe('Tomorrow:');
    expect(ask("what's on friday").lines[0]).toBe('Friday:');
    expect(ask('what do i have sunday').message).toBe('Nothing is planned Sunday.');
  });
  test('it includes things typed earlier', () => {
    const r = say(s, 'dentist tomorrow at 4pm', morning);
    expect(say(r.state, 'what do I have tomorrow', morning).message).toContain('Dentist 4:00-5:00 pm');
  });
});

describe('am I free at', () => {
  test('free, busy with a lesson, a free period, a task that can move, and sleep', () => {
    expect(ask('am I free at 6pm').message).toBe('Yes, you are free at 6:00 pm today, until 10:15 pm (Wind down).');
    expect(ask('am I free at 10').message).toBe('No. You have English, 9:45-10:45 am. You are free again from 10:45 am.');
    expect(ask('am I free at 12:45').message).toBe('That is a free period inside school, so only study fits.');
    expect(ask('am I free at 5pm').message).toBe('Mostly. English essay is planned 4:20-5:20 pm, but it can move if you want that time.');
    expect(ask('am I free at 2am tomorrow').message).toBe('No. That is sleep time: you are up at 7:00 am.');
  });
  test('a day and a range', () => {
    expect(ask('am i free tomorrow 4-5pm').message).toBe('No. You have Relax, 3:50-4:20 pm. You are free again from 4:20 pm.');
    expect(ask('am i free tomorrow 6-7pm').message).toBe('Yes, you are free at 6:00-7:00 pm tomorrow, until 10:15 pm (Wind down).');
    expect(ask('am I free at 3pm on friday').message).toMatch(/^No\. You have Art, 2:15-3:15 pm/);
  });
  test('the past', () => {
    expect(ask('am I free at 8:30am', T(MON, '09:40')).message).toBe('8:30 am has already passed.');
  });
});

describe('show a day', () => {
  test.each([
    ['show friday', 4, 'Showing Friday 4 December.'],
    ['go to tomorrow', 1, 'Showing Tuesday 1 December.'],
    ['show me next monday', 7, 'Showing Monday 7 December.'],
    ['back to today', 0, 'Showing Monday 30 November (today).'],
    ['show monday', 0, 'Showing Monday 30 November (today).'],
    ['show next week', 7, 'Showing Monday 7 December.'],
    ['tomorrow', 1, 'Showing Tuesday 1 December.'],
    ['view dec 10', 10, 'Showing Thursday 10 December.'],
  ])('%s carries a shift of %i', (text, shift, start) => {
    const r = ask(text);
    expect(r.shift).toBe(shift);
    expect(r.message.startsWith(start)).toBe(true);
  });

  test('other questions have no shift', () => {
    expect(ask('when am I free').shift).toBeUndefined();
  });

  test('the shift is days from today, also after the day has rolled over', () => {
    expect(ask('show friday', T(TUE, '10:00')).shift).toBe(3);
    expect(ask('show friday', T(FRI, '10:00')).shift).toBe(0);
  });
});
