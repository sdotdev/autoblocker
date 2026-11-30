import { describe, expect, test } from 'bun:test';
import { MON, THU, TUE, WED } from './fixtures.ts';
import { parse, type Intent, type ParseContext } from './parse.ts';

// Monday, a quarter to eleven in the morning.
const ctx: ParseContext = { day: MON, nowMin: 10 * 60 + 45, subjects: ['maths', 'english', 'science', 'history', 'art'] };
const say = (text: string, over: Partial<ParseContext> = {}): Intent => parse(text, { ...ctx, ...over });
const FRI = MON + 4;

describe('running over', () => {
  test.each([
    ['running over', 15],
    ['maths ran 20 over', 20],
    ["I'm running a bit late", 15],
    ['need 15 more minutes', 15],
    ['need another 30 minutes', 30],
    ['still on this', 15],
    ['+30', 30],
    ['taking longer, 45 minutes more', 45],
    ['ran over by half an hour', 30],
    ['oh running over by an hour', 60],
  ])('%s', (text, minutes) => {
    expect(say(text)).toMatchObject({ type: 'over', minutes });
  });

  test('it says what ran over, when it was said', () => {
    expect(say('maths ran 20 over')).toEqual({ type: 'over', minutes: 20, what: 'maths' });
    expect(say('mathss ran 20 ovr')).toEqual({ type: 'over', minutes: 20, what: 'mathss' });
    expect(say('running over')).toEqual({ type: 'over', minutes: 15 });
    expect(say("I'm running a bit late")).toEqual({ type: 'over', minutes: 15 });
  });

  test('is capped, so a typo cannot move the whole day', () => {
    expect(say('running 900 minutes over')).toEqual({ type: 'over', minutes: 120 });
  });
});

describe('done, unfinished and cancelled', () => {
  test('done, with or without what', () => {
    expect(say('done')).toEqual({ type: 'done', what: '' });
    expect(say("i'm done")).toEqual({ type: 'done', what: '' });
    expect(say('finished the maths worksheet')).toEqual({ type: 'done', what: 'maths worksheet' });
    expect(say('done with my essay')).toEqual({ type: 'done', what: 'essay' });
  });

  test("didn't finish", () => {
    expect(say("I didn't finish the essay")).toEqual({ type: 'unfinished', what: 'essay' });
    expect(say("didn't get to the worksheet")).toEqual({ type: 'unfinished', what: 'worksheet' });
    expect(say('I didnt finish my maths homework')).toEqual({ type: 'unfinished', what: 'maths homework' });
    expect(say('ran out of time for the essay')).toEqual({ type: 'unfinished', what: 'essay' });
    expect(say("couldn't do the reading")).toEqual({ type: 'unfinished', what: 'reading' });
    expect(say('the essay is not finished')).toEqual({ type: 'unfinished', what: 'essay' });
  });

  test('cancelled', () => {
    expect(say('history was cancelled')).toEqual({ type: 'cancel', what: 'history' });
    expect(say('cancel science')).toEqual({ type: 'cancel', what: 'science' });
    expect(say('no maths today')).toEqual({ type: 'cancel', what: 'maths', day: MON });
  });

  test('"didn\'t finish" is never taken for running over', () => {
    expect(say("didn't finish maths, ran out of time").type).toBe('unfinished');
  });
});

describe('something at a fixed time', () => {
  test('gym at 6 is this evening', () => {
    expect(say('gym at 6')).toEqual({ type: 'event', title: 'Gym', day: MON, startMin: 18 * 60, minutes: 60, category: 'personal' });
  });

  test('a day, a time and a length', () => {
    expect(say('dentist tomorrow at 4pm for 1h')).toEqual({ type: 'event', title: 'Dentist', day: TUE, startMin: 16 * 60, minutes: 60, category: 'personal' });
    expect(say('I have football on friday 5 to 6pm')).toEqual({ type: 'event', title: 'Football', day: FRI, startMin: 17 * 60, minutes: 60, category: 'personal' });
    expect(say('piano lesson 18:30 for 45 minutes')).toMatchObject({ type: 'event', startMin: 18 * 60 + 30, minutes: 45 });
    expect(say('call nan at 7:15pm tomorrow')).toMatchObject({ type: 'event', day: TUE, startMin: 19 * 60 + 15 });
  });

  test('an hour with no am or pm is guessed, and later today if the morning is gone', () => {
    expect(say('meet sam at 9')).toMatchObject({ startMin: 21 * 60 }); // 9 am is already past at 10:45
    expect(say('meet sam at 9 tomorrow')).toMatchObject({ day: TUE, startMin: 9 * 60 });
    expect(say('lunch at 12')).toMatchObject({ startMin: 12 * 60 });
    expect(say('club at 4')).toMatchObject({ startMin: 16 * 60 });
  });

  test('study at a time is still read as study', () => {
    expect(say('project work at 12:15 for 30 min')).toMatchObject({ type: 'event', category: 'study', startMin: 12 * 60 + 15, minutes: 30 });
  });
});

describe('something to do', () => {
  test('a task with a due day', () => {
    expect(say('I have to do the maths worksheet by thursday')).toEqual({
      type: 'task', title: 'Maths worksheet', due: THU, size: 'medium', minutes: 30, category: 'study',
    });
    expect(say('essay due friday')).toMatchObject({ type: 'task', title: 'Essay', due: FRI, size: 'big', category: 'study' });
    expect(say('need to finish the history reading before tomorrow')).toMatchObject({ type: 'task', due: TUE, category: 'study' });
  });

  test('size comes from the words, or from a length', () => {
    expect(say('quick vocab test revision by wed')).toMatchObject({ size: 'quick', due: WED });
    expect(say('science project by friday')).toMatchObject({ size: 'big' });
    expect(say('do the worksheet, 20 minutes, by tomorrow')).toMatchObject({ size: 'quick', minutes: 20 });
    expect(say('revise for 2 hours by friday')).toMatchObject({ size: 'big', minutes: 120 });
  });

  test('with no due day, it is open and the planner picks', () => {
    expect(say('I have to tidy my room')).toMatchObject({ type: 'task', title: 'Tidy my room', due: null, category: 'personal' });
  });

  test('anything it cannot place is still kept, as a task', () => {
    expect(say('chocolate')).toMatchObject({ type: 'task', title: 'Chocolate', due: null });
  });
});

describe('do this now', () => {
  test('starts at this minute', () => {
    expect(say('I have to do my maths worksheet now')).toEqual({ type: 'now', title: 'Maths worksheet', minutes: 30, category: 'study' });
    expect(say('oh I need to call mum now for 15 minutes')).toEqual({ type: 'now', title: 'Call mum', minutes: 15, category: 'personal' });
  });
});

describe('edges', () => {
  test('empty and filler only', () => {
    expect(say('')).toEqual({ type: 'empty' });
    expect(say('   ')).toEqual({ type: 'empty' });
    expect(say('oh, ')).toEqual({ type: 'empty' });
  });

  test('is case and punctuation tolerant', () => {
    expect(say('GYM AT 6!!!')).toMatchObject({ type: 'event', title: 'Gym' });
    expect(say("I'm Running Over.")).toEqual({ type: 'over', minutes: 15 });
  });
});
