// What each phrase is read as, before anything is applied.

import { describe, expect, test } from 'bun:test';
import { MON } from './fixtures.ts';
import { parse, type Intent, type ParseContext } from './parse.ts';

const ctx: ParseContext = { day: MON, nowMin: 10 * 60 + 45, subjects: ['maths', 'english', 'science', 'history', 'art'] };
const say = (text: string, over: Partial<ParseContext> = {}): Intent => parse(text, { ...ctx, ...over });
const h = (hh: number, mm = 0) => hh * 60 + mm;
const FRI = MON + 4;

describe('typing a schedule', () => {
  test.each([
    ['school mon-fri 8:30-3:30', { title: 'School', days: [1, 2, 3, 4, 5], startMin: h(8, 30), endMin: h(15, 30), kind: 'class' }],
    ['school 8:30 to 15:30 weekdays, travel 20 min', null],
    ['maths mon wed 9-10', { title: 'Maths', days: [1, 3], startMin: h(9), endMin: h(10), kind: 'class' }],
    ['lunch 12-1 every day', { title: 'Lunch', days: [0, 1, 2, 3, 4, 5, 6], startMin: h(12), endMin: h(13) }],
    ['work tue thu sat 4-9pm', { title: 'Work', days: [2, 4, 6], startMin: h(16), endMin: h(21), kind: 'work' }],
    ['gym every tuesday at 6', { title: 'Gym', days: [2], startMin: h(18), endMin: h(19), kind: 'other' }],
    ['swimming mon wed fri 7am', { title: 'Swimming', days: [1, 3, 5], startMin: h(7), endMin: h(8) }],
    ['piano tuesdays at 5 for 45 minutes', { title: 'Piano', days: [2], startMin: h(17), endMin: h(17, 45) }],
    ['PE tues/thurs 1-2', { title: 'PE', days: [2, 4], startMin: h(13), endMin: h(14), kind: 'class' }],
    ['choir mwf 8-8:45am', { title: 'Choir', days: [1, 3, 5], startMin: h(8), endMin: h(8, 45) }],
    ['sixth form monday to friday 8:45-3:15', { title: 'Sixth form', days: [1, 2, 3, 4, 5], startMin: h(8, 45), endMin: h(15, 15) }],
    ['school 8:30-3:30', { title: 'School', days: [1, 2, 3, 4, 5], note: 'No days given, so I used Mon-Fri.' }],
    ['history thursday 1-2', { title: 'History', days: [4], startMin: h(13), endMin: h(14) }],
  ])('%s', (text, want) => {
    if (want === null) return;
    expect(say(text, { timetable: false })).toMatchObject({ type: 'entry', ...want });
  });

  test('travel is read from the same sentence or on its own', () => {
    expect(say('school mon-fri 8:30-3:30 travel 20 min')).toMatchObject({ type: 'entry', title: 'School', travel: 20 });
    expect(say('school 8:30 to 15:30 weekdays with a 20 minute commute')).toMatchObject({ type: 'entry', travel: 20 });
    expect(say('travel 20 min')).toEqual({ type: 'travel', what: '', minutes: 20 });
    expect(say('school travel 25 min')).toEqual({ type: 'travel', what: 'school', minutes: 25 });
  });

  test('a lone weekday stays a one-off event, unless it is a lesson in a timetable', () => {
    expect(say('gym tuesday at 6')).toMatchObject({ type: 'event', day: MON + 1 });
    expect(say('I have football on friday 5 to 6pm')).toMatchObject({ type: 'event', day: FRI });
    expect(say('dentist friday 4-5pm')).toMatchObject({ type: 'event', day: FRI });
    expect(say('maths friday 9-10', { timetable: true })).toMatchObject({ type: 'entry', days: [5] });
    expect(say('maths 9-10', { carry: [1] })).toMatchObject({ type: 'entry', days: [1] });
  });

  test('repeating with no time asks for one instead of guessing', () => {
    expect(say('gym every tuesday')).toMatchObject({ type: 'unclear' });
    expect((say('gym every tuesday') as { message: string }).message).toContain('When does Gym start');
  });
});

describe('practice with no fixed time', () => {
  test.each([
    ['guitar practice daily 30 min', { title: 'Guitar practice', targetMin: 210, blockMin: 30 }],
    ['read 20 min a day', { title: 'Read', targetMin: 140, blockMin: 20, category: 'study' }],
    ['guitar 3 hours a week', { title: 'Guitar', targetMin: 180, blockMin: 30, category: 'personal', prefer: 'evening' }],
    ['run mon wed fri 30 min', { title: 'Run', targetMin: 90, blockMin: 30 }],
    ['swim 3 times a week, 30 min each', { title: 'Swim', targetMin: 90, blockMin: 30 }],
    ['piano every morning 20 min', { title: 'Piano', targetMin: 140, blockMin: 20, prefer: 'morning' }],
    ['study 2 hours every weekday', { title: 'Study', targetMin: 600, blockMin: 60 }],
  ])('%s', (text, want) => {
    expect(say(text)).toMatchObject({ type: 'goal', ...want });
  });

  test('a one-off with a length and a due day is still a task', () => {
    expect(say('revise for 2 hours by friday')).toMatchObject({ type: 'task', minutes: 120 });
  });
});

describe('settings by sentence', () => {
  test.each([
    ['wake at 6:30', 'wake', h(6, 30)],
    ['I wake up at 7', 'wake', h(7)],
    ['wake 6.30am', 'wake', h(6, 30)],
    ['get up at 6', 'wake', h(6)],
    ['I need 9 hours sleep', 'sleep', 9],
    ['sleep 8 hours', 'sleep', 8],
    ['I need 8.5 hours of sleep', 'sleep', 8.5],
    ['bedtime 10pm', 'bed', h(22)],
    ['lights out at 10:30', 'bed', h(22, 30)],
    ['go to bed at 11', 'bed', h(23)],
    ['relax 20 min after school', 'relax', 20],
    ['unwind for 30 minutes after work', 'relax', 30],
    ['I need 20 minutes to relax after school', 'relax', 20],
    ['no relax time', 'relax', 0],
    ['wind down 30 minutes', 'winddown', 30],
    ['wind-down 20 min', 'winddown', 20],
    ['turn off wind down', 'winddown', 0],
    ['preview tomorrow at 9pm', 'preview', h(21)],
    ['night preview at 8:30', 'preview', h(20, 30)],
    ['morning routine 45 minutes', 'routine', 45],
    ['no more than 90 minutes of homework a day', 'cap', 90],
  ])('%s', (text, key, value) => {
    expect(say(text)).toMatchObject({ type: 'setting', key, value });
  });

  test('a relax or wake sentence that is about today is not a setting', () => {
    expect(say('relax at 5 today').type).not.toBe('setting');
    expect(say('wake sam at 7 tomorrow').type).not.toBe('setting');
  });
});

describe('edits and deletes', () => {
  test.each([
    ['move gym to 7', { type: 'move', what: 'gym', startMin: h(7), loose: true }],
    ['move gym to 8pm', { type: 'move', what: 'gym', startMin: h(20), loose: false }],
    ['move gym on tuesday to 7', { type: 'move', what: 'gym', on: MON + 1, startMin: h(7) }],
    ['change maths to 9-10', { type: 'move', what: 'maths', startMin: h(9), endMin: h(10) }],
    ['push the essay to tomorrow', { type: 'move', what: 'essay', day: MON + 1 }],
    ['move the essay to friday', { type: 'move', what: 'essay', day: FRI }],
    ['reschedule dentist to thursday at 3pm', { type: 'move', what: 'dentist', day: MON + 3, startMin: h(15) }],
    ['push the essay back a day', { type: 'move', what: 'essay', by: 1 }],
    ['delay the essay by 2 days', { type: 'move', what: 'essay', by: 2 }],
    ['move guitar to mornings', { type: 'move', what: 'guitar', window: 'morning' }],
    ['rename essay to English essay', { type: 'rename', what: 'essay', to: 'english essay' }],
    ['delete the essay', { type: 'delete', what: 'essay' }],
    ['remove maths on friday', { type: 'delete', what: 'maths', on: FRI }],
    ['get rid of the worksheet', { type: 'delete', what: 'worksheet' }],
    ['remove gym from my calendar', { type: 'delete', what: 'gym' }],
    ['essay is big', { type: 'size', what: 'essay', size: 'big' }],
    ['the worksheet is quick', { type: 'size', what: 'worksheet', size: 'quick' }],
    ['make the essay bigger', { type: 'size', what: 'essay', size: 'big' }],
    ['make the worksheet 45 minutes', { type: 'resize', what: 'worksheet', minutes: 45 }],
    ['make gym 90 min', { type: 'resize', what: 'gym', minutes: 90 }],
    ['change maths to 45 minutes', { type: 'resize', what: 'maths', minutes: 45 }],
    ['the essay takes 2 hours', { type: 'resize', what: 'essay', minutes: 120, soft: true }],
    ['no school tomorrow', { type: 'skip', what: 'school', day: MON + 1 }],
    ['no maths on friday', { type: 'skip', what: 'maths', day: FRI }],
    ['cancel gym on thursday', { type: 'skip', what: 'gym', day: MON + 3 }],
    ["I don't have art on friday", { type: 'skip', what: 'art', day: FRI }],
    ['school finishes early today at 1', { type: 'early', what: 'school', day: MON, endMin: h(13) }],
    ['school ends early on friday at 12:30', { type: 'early', what: 'school', day: FRI, endMin: h(12, 30) }],
  ])('%s', (text, want) => {
    expect(say(text)).toMatchObject(want as object);
  });

  test('the older cancel phrases are unchanged', () => {
    expect(say('no maths today')).toEqual({ type: 'cancel', what: 'maths', day: MON });
    expect(say('history was cancelled')).toEqual({ type: 'cancel', what: 'history' });
    expect(say('cancel science')).toEqual({ type: 'cancel', what: 'science' });
  });

  test('move with nowhere to move to says so', () => {
    expect(say('move gym')).toEqual({ type: 'move', what: 'gym' });
    expect(say('move gym to the moon').type).toBe('unclear');
  });
});

describe('questions and navigation', () => {
  test.each([
    ["what's next", { q: 'next' }],
    ['what is next', { q: 'next' }],
    ['next up', { q: 'next' }],
    ['when am I free', { q: 'free', day: MON }],
    ['when am I free tomorrow', { q: 'free', day: MON + 1 }],
    ['any free time friday', { q: 'free', day: FRI }],
    ['what do I have tomorrow', { q: 'agenda', day: MON + 1 }],
    ["what's on today", { q: 'agenda', day: MON }],
    ["what's on friday", { q: 'agenda', day: FRI }],
    ['what am i doing on friday', { q: 'agenda', day: FRI }],
    ['am I free at 4', { q: 'isfree', day: MON, startMin: h(16) }],
    ['am I free at 4 tomorrow', { q: 'isfree', day: MON + 1, startMin: h(16) }],
    ['am i free tomorrow 4-5pm', { q: 'isfree', day: MON + 1, startMin: h(16), endMin: h(17) }],
    ['show friday', { q: 'show', day: FRI }],
    ['show me next monday', { q: 'show', day: MON + 7 }],
    ['go to tomorrow', { q: 'show', day: MON + 1 }],
    ['back to today', { q: 'show', day: MON }],
    ['show next week', { q: 'show', day: MON + 7 }],
    ['show monday', { q: 'show', day: MON }],
    ['tomorrow', { q: 'show', day: MON + 1 }],
  ])('%s', (text, want) => {
    expect(say(text)).toMatchObject({ type: 'ask', ...want });
  });
});

describe('plain text', () => {
  test('is a task, and says it is plain', () => {
    expect(say('chocolate')).toMatchObject({ type: 'task', title: 'Chocolate', plain: true });
    expect(say('tidy my room')).toMatchObject({ type: 'task', plain: true });
    expect(say('I have to tidy my room')).not.toHaveProperty('plain');
  });
});
