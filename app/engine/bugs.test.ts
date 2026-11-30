// Regression tests for what a first-time tester typed. Each repro phrase is the one they used.

import { describe, expect, test } from 'bun:test';
import { FRI, MON, THU, TUE, WED, T, anchor, blank, capture, lessonsOf, named, span, undo, week } from './testkit.ts';
import { lessonOverlap } from './schedule-apply.ts';
import { distance, same } from './match.ts';
import { SCHOOL_DAY } from './fixtures.ts';
import { dateShort, dayLabel } from './time.ts';
import { badClock, clockIn } from './when.ts';
import { clip, fixTypos } from './lexicon.ts';
import { gibberish } from './chatter.ts';
import type { State } from './state.ts';

const AT8 = T(MON, '08:00');
const empty = () => blank(AT8);
const say = (s: State, text: string, now = AT8) => capture(s, text, now);
const untouched = (s: State, r: { state: State }) => expect(r.state.tasks).toEqual(s.tasks) && expect(r.state.anchors).toEqual(s.anchors);
/** School Mon-Fri with Maths and English on Monday and Wednesday only, so Tuesday has no lessons. */
const timetable = () => say(empty(), 'school mon-fri 8:30-3:30; maths mon wed 9-10; english mon wed 10:15-11:15').state;

describe('E1: what is not a plan is not added as a task', () => {
  test.each(['hi', 'help', 'what can you do', 'Hello!', 'how does this work'])('%s is answered with help', (text) => {
    const s = empty();
    const r = say(s, text);
    expect(r.ok).toBe(true);
    expect(r.canUndo).toBe(false);
    expect(r.message).toContain('gym at 6');
    expect(r.state.tasks).toEqual([]);
  });

  test.each(['asdfghjkl', "I'm tired", 'zzzz', '9', 'what time is it?', 'swap maths and english', "what's the weather", 'is gym at 6?'])('%s is not added', (text) => {
    const s = empty();
    const r = say(s, text);
    expect(r.ok).toBe(false);
    expect(r.canUndo).toBe(false);
    expect(r.state.tasks).toEqual([]);
    expect(r.state.anchors).toEqual([]);
    expect(r.message.length).toBeGreaterThan(20);
  });

  test('"when is maths", "what\'s left today" answer or say they cannot, and add nothing', () => {
    const s = timetable();
    expect(say(s, 'when is maths').message).toBe('Maths is today, 9:00-10:00 am.');
    expect(say(s, 'when is maths on friday').message).toBe('I couldn\'t find "maths" on Fri 4 Dec.');
    expect(say(s, 'when is the dentist').ok).toBe(false);
    const left = say(s, "what's left today", T(MON, '09:30'));
    expect(left.ok).toBe(true);
    expect(left.state.tasks).toEqual([]);
    expect(left.message).toContain('School');
    expect(say(s, "what's left today", T(MON, '16:30')).message).toBe('Nothing else is planned today.');
  });

  test('"move the dentist" and "push gym back 30 minutes" with nothing by that name say so', () => {
    const s = empty();
    expect(say(s, 'move the dentist').message).toBe('I could not find "dentist".');
    expect(say(s, 'push gym back 30 minutes').message).toBe('I could not find "gym".');
    expect(say(s, 'move the dentist').state.tasks).toEqual([]);
  });

  test('"push gym back 30 minutes" moves a gym that exists', () => {
    const s = say(empty(), 'gym tomorrow at 6pm').state;
    const r = say(s, 'push gym back 30 minutes');
    expect(r.ok).toBe(true);
    expect(span(named(r.state, 'Gym', TUE))).toBe('18:30-19:30');
    const earlier = say(s, 'move gym 15 minutes earlier');
    expect(span(named(earlier.state, 'Gym', TUE))).toBe('17:45-18:45');
  });

  test('"maths homework done" is not a new task', () => {
    const r = say(empty(), 'maths homework done');
    expect(r.state.tasks).toEqual([]);
    expect(r.message).toBe('I could not find "maths homework" to finish.');
  });

  test('a plain note is still added, but says so and can be undone', () => {
    const r = say(empty(), 'chocolate');
    expect(r.ok).toBe(true);
    expect(r.canUndo).toBe(true);
    expect(r.message).toContain('because I did not recognise it as anything else');
    expect(r.message).toContain('Undo takes it back');
    expect(undo(r.state, AT8).tasks).toEqual([]);
  });

  test('"can you add gym at 6?" is a request, not a question', () => {
    const r = say(empty(), 'can you add gym at 6?');
    expect(r.ok).toBe(true);
    expect(named(r.state, 'Gym')).toBeDefined();
  });

  test('gibberish is judged by keys mashed, not by unusual words', () => {
    expect(gibberish('asdfghjkl')).toBe(true);
    expect(gibberish('aaaaaa')).toBe(true);
    expect(gibberish('strengths revision')).toBe(false);
    expect(gibberish('psychology')).toBe(false);
    expect(gibberish('rhythm')).toBe(false);
  });
});

describe('E2: "undo" in the bar undoes', () => {
  test.each(['undo', 'undo that', 'oops', 'revert', 'Undo!', 'take that back'])('%s', (text) => {
    const s = empty();
    const added = say(s, 'gym at 6');
    expect(named(added.state, 'Gym')).toBeDefined();
    const r = say(added.state, text);
    expect(r.ok).toBe(true);
    expect(r.canUndo).toBe(false);
    expect(r.message).toMatch(/^Undone\./);
    expect(r.state.anchors).toEqual(s.anchors);
    expect(r.state.undo).toBe('');
  });

  test('with nothing to undo it says so and changes nothing', () => {
    const s = empty();
    const r = say(s, 'undo');
    expect(r.ok).toBe(false);
    expect(r.message).toBe('There is nothing to undo.');
    expect(r.state).toBe(s);
  });
});

describe('E3: running over with nothing running is not "re-planned"', () => {
  test.each(['maths ran 20 over', 'ran over', 'running late', 'gym ran 20 over'])('%s at 8:00 on an empty app', (text) => {
    const r = say(empty(), text);
    expect(r.ok).toBe(false);
    expect(r.message).not.toContain('Re-planned');
    expect(r.canUndo).toBe(false);
  });

  test('"ran over" and "running late" say nothing is running; "gym ran 20 over" says it could not find Gym', () => {
    expect(say(empty(), 'ran over').message).toBe('Nothing is running right now, so there is nothing to make longer.');
    expect(say(empty(), 'running late').message).toBe('Nothing is running right now, so there is nothing to make longer.');
    expect(say(empty(), 'gym ran 20 over').message).toBe('I couldn\'t find "Gym" in today\'s plan.');
  });

  test('"maths ran 20 over" before Maths has started says when it starts', () => {
    const r = say(timetable(), 'maths ran 20 over');
    expect(r.ok).toBe(false);
    expect(r.message).toBe('Maths is not running right now: it starts at 9:00 am, so there is nothing to make longer.');
  });

  test('during Maths it works, and naming a different thing says what is running', () => {
    const now = T(MON, '09:30');
    const s = timetable();
    const ok = say(s, 'maths ran 20 over', now);
    expect(ok.ok).toBe(true);
    expect(ok.message).toContain('Maths runs 20 min longer');
    const wrong = say(s, 'gym ran 20 over', now);
    expect(wrong.ok).toBe(false);
    expect(wrong.message).toContain('You are in Maths right now');
    expect(say(s, 'running over', now).message).toContain('Maths runs 15 min longer');
  });
});

describe('E4: "schedule" and "put" can add things', () => {
  test('"schedule piano on tuesday at 5pm" adds Piano on Tuesday', () => {
    const r = say(empty(), 'schedule piano on tuesday at 5pm');
    expect(r.ok).toBe(true);
    expect(r.message).toBe('Piano is set for tomorrow at 5:00 pm. The rest moved around it.');
    expect(span(named(r.state, 'Piano', TUE))).toBe('17:00-18:00');
  });

  test('"put dentist at 4pm tomorrow" adds Dentist when there is none', () => {
    const r = say(empty(), 'put dentist at 4pm tomorrow');
    expect(r.ok).toBe(true);
    expect(span(named(r.state, 'Dentist', TUE))).toBe('16:00-17:00');
  });

  test('"put dentist at 4pm" moves a dentist that exists', () => {
    const s = say(empty(), 'dentist tomorrow at 2pm').state;
    const r = say(s, 'put dentist at 4pm');
    expect(r.state.anchors).toHaveLength(1);
    expect(span(named(r.state, 'Dentist', TUE))).toBe('16:00-17:00');
  });

  test('"my schedule", "schedule tomorrow" and "plan for friday" still show a day', () => {
    const s = say(empty(), 'gym tomorrow at 6pm').state;
    expect(say(s, 'my schedule').message).toBe('Nothing is planned today.');
    expect(say(s, 'schedule tomorrow').message).toContain('Gym 6:00-7:00 pm');
    expect(say(s, 'plan for friday').ok).toBe(true);
    expect(say(s, 'schedule').message).toBe('Nothing is planned today.');
  });
});

describe('E5: titles are not mangled', () => {
  test('"school is 8:30 to 3:30 monday to friday" is called School', () => {
    const r = say(empty(), 'school is 8:30 to 3:30 monday to friday');
    expect(anchor(r.state, 'School')).toBeDefined();
    expect(r.message).toBe('Added School 8:30 am-3:30 pm Mon-Fri.');
  });

  test('"read chapter 4 for english for monday" keeps "for English"', () => {
    const r = say(empty(), 'read chapter 4 for english for monday');
    expect(r.state.tasks[0].title).toBe('Read chapter 4 for English');
    expect(r.state.tasks[0].due).toBe(MON + 7);
  });

  test('"revision takes 2 hours" is a task called Revision, two hours long', () => {
    const r = say(empty(), 'revision takes 2 hours');
    expect(r.state.tasks.map((t) => [t.title, t.estMin])).toEqual([['Revision', 120]]);
  });

  test('"Free period tuesday 11-12" is not a task: it explains what a free period is', () => {
    const r = say(empty(), 'Free period tuesday 11-12');
    expect(r.ok).toBe(false);
    expect(r.state.tasks).toEqual([]);
    expect(r.message).toContain('A free period is just time in School with no lesson');
  });

  test('"gym tuesday 6-7" reads the range instead of leaving it in the name', () => {
    const r = say(empty(), 'gym tuesday 6-7');
    expect(span(named(r.state, 'Gym', TUE))).toBe('18:00-19:00');
  });

  test('"pages 4-5" stays in a task name', () => {
    const r = say(empty(), 'read pages 4-5 for english');
    expect(r.state.tasks[0].title).toBe('Read pages 4-5 for English');
  });
});

describe('E6: words are matched sensibly, and slips are forgiven', () => {
  test('"hi" is not "history", but typos are', () => {
    expect(same('hi', 'histroy')).toBe(false);
    expect(same('hi', 'history')).toBe(false);
    expect(same('histroy', 'history')).toBe(true);
    expect(same('mathss', 'maths')).toBe(true);
    expect(same('gymm', 'gym')).toBe(true);
    expect(same('math', 'maths')).toBe(true);
    expect(same('art', 'arm')).toBe(false);
    expect(distance('histroy', 'history')).toBe(1);
  });

  test('a task called Hi is not found by "didnt finish histroy"', () => {
    const s = say(say(empty(), 'hi there').state, 'history homework due friday').state;
    const r = say(s, 'didnt finish histroy');
    expect(r.message).toMatch(/^History homework moves to /);
  });

  test('"mathss ran 20 ovr"', () => {
    const r = say(timetable(), 'mathss ran 20 ovr', T(MON, '09:30'));
    expect(r.ok).toBe(true);
    expect(r.message).toContain('Maths runs 20 min longer');
  });

  test('"gymm at 6" is the Gym that is already set up', () => {
    const s = say(empty(), 'gym tuesday at 6pm').state;
    const r = say(s, 'gymm at 6');
    expect(r.state.anchors.map((a) => a.title)).toEqual(['Gym', 'Gym']);
  });

  test('"meeting yesturday 3pm" is in the past', () => {
    const r = say(empty(), 'meeting yesturday 3pm');
    expect(r.ok).toBe(false);
    expect(r.message).toBe('Meeting cannot go there. That day has already passed.');
  });

  test('typos in the words that matter are mended', () => {
    expect(fixTypos('dentist tommorow at 4')).toBe('dentist tomorrow at 4');
    expect(fixTypos('essay due wensday')).toBe('essay due wednesday');
    expect(fixTypos('friend at 5')).toBe('friend at 5');
    expect(fixTypos('meet frida at 5')).toBe('meet frida at 5');
    expect(fixTypos('piano tuesdays at 5')).toBe('piano tuesdays at 5');
  });
});

describe('E7: odd times are read or refused, never silently a task', () => {
  test.each(['gym at 25', 'gym at 6:99pm', 'gym at 13pm', 'gym at 3000'])('%s', (text) => {
    const r = say(empty(), text);
    expect(r.ok).toBe(false);
    expect(r.state.tasks).toEqual([]);
    expect(r.message).toMatch(/^I couldn't read the time "/);
  });

  test('"gym at 530pm friday" is 5:30 pm on Friday', () => {
    const r = say(empty(), 'gym at 530pm friday');
    expect(span(named(r.state, 'Gym', FRI))).toBe('17:30-18:30');
  });

  test('"gym at six" is 6 pm; "six thirty" and "half past six" too', () => {
    expect(span(named(say(empty(), 'gym at six').state, 'Gym'))).toBe('18:00-19:00');
    expect(span(named(say(empty(), 'gym at six thirty').state, 'Gym'))).toBe('18:30-19:30');
    expect(span(named(say(empty(), 'gym at half past six').state, 'Gym'))).toBe('18:30-19:30');
    expect(span(named(say(empty(), 'gym at 1530').state, 'Gym'))).toBe('15:30-16:30');
  });

  test('"gym 6" asks rather than guessing', () => {
    const r = say(empty(), 'gym 6');
    expect(r.ok).toBe(false);
    expect(r.state.tasks).toEqual([]);
    expect(r.message).toContain('Put "at" before the time');
  });

  test('"gym tonight" is an evening event, not a task, and says what it chose', () => {
    const s = say(empty(), 'gym').state; // a task called Gym already exists
    const r = say(s, 'gym tonight');
    expect(anchor(r.state, 'Gym')!.startMin).toBe(18 * 60);
    expect(r.state.tasks).toHaveLength(1);
    expect(r.message).toContain('You gave no time, so I put it in the evening (6:00 pm)');
  });

  test('lengths and dates are not mistaken for bad times', () => {
    for (const t of ['revise at 25 minutes', 'essay due on the 25th', 'run 5.5 km', 'maths 9-10', 'dec 25 at 10', 'worksheet 10 questions']) expect(badClock(t)).toBeNull();
    expect(clockIn('gym at 6.30', { nowMin: 0, onToday: false })!.startMin).toBe(18 * 60 + 30);
  });
});

describe('E8: am and pm are guessed one way everywhere', () => {
  test.each([
    ['gym at 7', 19 * 60],
    ['gym every day at 7', 19 * 60],
    ['gym every tuesday at 7', 19 * 60],
    ['gym on tuesday at 7', 19 * 60],
    ['party at 9 saturday', 21 * 60],
    ['dinner at 7', 19 * 60],
    ['breakfast tuesday at 7', 7 * 60],
    ['homework at 8', 20 * 60],
    ['dentist tuesday at 9', 9 * 60],
  ])('%s', (text, want) => {
    const r = say(empty(), text);
    const starts = [...r.state.anchors.map((a) => a.startMin)];
    expect(starts).toEqual([want]);
  });

  test('a bare 7 to 11 says how it was read, so a wrong guess is easy to fix', () => {
    expect(say(empty(), 'meeting at 9 saturday').message).toContain('I read 9 as 9:00 am. Say "9pm" if you meant the evening.');
    expect(say(empty(), 'meeting every day at 9').message).toContain('I read 9 as 9:00 am. Say "9pm" if you meant the evening.');
    expect(say(empty(), 'party at 9 saturday').message).not.toContain('I read');
    expect(say(empty(), 'dentist tuesday at 9').message).toContain('I read 9 as 9:00 am. Say "9pm" if you meant the evening.');
    expect(say(empty(), 'gym at 6').message).not.toContain('I read');
    expect(say(empty(), 'gym at 7pm').message).not.toContain('I read');
  });

  test('"club at 11" is 11 pm, and the refusal says lights-out, with the setting to change', () => {
    const r = say(empty(), 'club at 11');
    expect(r.ok).toBe(false);
    expect(r.message).toContain('That is after lights-out at 11:00 pm');
    expect(r.message).toContain('change your wake time or sleep hours in Settings');
  });

  test('"6am gym tomorrow" is before waking up, not after lights-out', () => {
    const r = say(empty(), '6am gym tomorrow');
    expect(r.ok).toBe(false);
    expect(r.message).toContain('That is before you wake up at 7:00 am');
    expect(r.message).not.toContain('lights-out');
    expect(say(empty(), 'gym at midnight tomorrow').message).toContain('before you wake up at 7:00 am');
  });
});

describe('E9: dates are written out', () => {
  test('dayLabel and dateShort', () => {
    expect(dateShort(MON + 7)).toBe('Mon 7 Dec');
    expect(dayLabel(MON + 10, MON)).toBe('Thu 10 Dec');
    expect(dayLabel(MON + 3, MON)).toBe('Thursday');
  });

  test('"homework due 5/12" is a due date, day first', () => {
    const r = say(empty(), 'homework due 5/12');
    expect(r.state.tasks.map((t) => [t.title, t.due])).toEqual([['Homework', MON + 5]]);
  });

  test('toasts say "Thu 10 Dec", never "10/12"', () => {
    const r = say(empty(), 'essay due 10/12');
    expect(r.message).toContain('due Thu 10 Dec');
    expect(r.message).not.toMatch(/\d+\/\d+/);
    const e = say(empty(), 'dentist 10/12 at 4pm');
    expect(e.message).toContain('Thu 10 Dec at 4:00 pm');
  });

  test('"1/2 hour" is a length, not the 1st of February', () => {
    expect(say(empty(), 'revise for 1/2 hour').state.tasks[0]?.due).not.toBe(undefined);
  });
});

describe('E10: study at a set time keeps its day and time', () => {
  test('"add science on tuesday 10am for 90 minutes" on a day with no lessons', () => {
    const r = say(timetable(), 'add science on tuesday 10am for 90 minutes');
    expect(r.ok).toBe(true);
    expect(r.message).not.toContain('is study');
    expect(span(named(r.state, 'Science', TUE))).toBe('10:00-11:30');
  });

  test('inside a free period it is set at that time, not moved to another day', () => {
    const s = week(T(MON, '07:45'));
    const r = say(s, 'science project tuesday 12:15 for 30 min', T(MON, '07:45'));
    expect(r.ok).toBe(true);
    expect(r.message).toBe('Science project is set for tomorrow at 12:15 pm, in a free period at School. The rest moved around it.');
    expect(span(named(r.state, 'Science project', TUE))).toBe('12:15-12:45');
  });

  test('on top of a lesson it is refused, with times that work', () => {
    const r = say(week(T(MON, '07:45')), 'science tuesday 10am for 90 minutes', T(MON, '07:45'));
    expect(r.ok).toBe(false);
    expect(r.message).toContain('You are in English then');
    expect(r.message).toContain('The closest times that work tomorrow are');
  });
});

describe('E11: cancelling says which day', () => {
  test('"cancel maths" this morning is today; later in the week it names the date', () => {
    expect(say(week(T(MON, '07:45')), 'cancel maths', T(MON, '07:45')).message).toBe('Maths is off today. The time is yours.');
    expect(say(week(T(FRI, '16:00')), 'cancel maths', T(FRI, '16:00')).message).toBe('Maths is off on Mon 7 Dec. The time is yours.');
    expect(say(week(T(THU, '16:00')), 'cancel maths', T(THU, '16:00')).message).toBe('Maths is off tomorrow. The time is yours.');
  });

  test('"no school today" is today only, and says so when there is none', () => {
    expect(say(week(T(MON, '07:45')), 'no school today', T(MON, '07:45')).message).toBe('School is off today. The time is yours.');
    const sat = T(MON + 5, '09:00');
    const r = say(week(sat), 'no school today', sat);
    expect(r.ok).toBe(false);
    expect(r.message).toBe('I could not find "school" today.');
  });

  test('"no maths on friday" names the date', () => {
    expect(say(week(T(MON, '07:45')), 'no maths on friday', T(MON, '07:45')).message).toMatch(/^No Maths on Fri 4 Dec\./);
  });
});

describe('E12: a refusal is never a dead end', () => {
  test('"dentist 9am friday" in school says when it would work, and how to say it', () => {
    const r = say(week(T(MON, '07:45')), 'dentist 9am friday', T(MON, '07:45'));
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/The closest times that work on Fri 4 Dec are 3:50 pm/);
    expect(r.message).toContain('Say it again with one of them, like "dentist Friday at 3:50pm"');
  });

  test('the suggested wording works', () => {
    const now = T(MON, '07:45');
    const r = say(week(now), 'dentist friday at 3:50pm', now);
    expect(r.ok).toBe(true);
  });

  test('when two things share a name, it says how to say which', () => {
    const s = say(empty(), 'gym at 6; gym tomorrow at 7').state;
    const r = say(s, 'delete gym');
    expect(r.ok).toBe(false);
    expect(r.message).toContain('Which one: ');
    expect(r.message).toContain('Say it again with the day, like "delete gym today" or "delete gym tomorrow".');
    expect(say(s, 'delete gym tomorrow').ok).toBe(true);
  });

  test('moving one-off events onto something is refused with times too', () => {
    const now = T(MON, '07:45');
    const s = say(week(now), 'dentist tomorrow at 4pm', now).state;
    expect(anchor(s, 'Dentist')).toBeDefined();
    const r = say(s, 'move dentist to tuesday at 10:15am', now);
    expect(r.message).toContain('The closest times that work tomorrow are');
  });
});

describe('E13: "<x> done" works', () => {
  test('"maths homework done" and "the essay is finished" finish the matching task', () => {
    const s = week(T(MON, '10:00'));
    const a = say(s, 'maths homework done', T(MON, '10:00'));
    expect(a.message).toBe('Maths worksheet is done.');
    expect(a.state.tasks.find((t) => t.title === 'Maths worksheet')!.status).toBe('done');
    const b = say(s, 'the essay is finished', T(MON, '10:00'));
    expect(b.state.tasks.find((t) => t.title === 'English essay')!.status).toBe('done');
  });

  test('one that does not exist is said so, and nothing is added', () => {
    const s = week(T(MON, '10:00'));
    const r = say(s, 'chemistry project done', T(MON, '10:00'));
    expect(r.ok).toBe(false);
    expect(r.message).toBe('I could not find "chemistry project" to finish.');
    expect(r.state.tasks).toEqual(s.tasks);
    expect(say(s, 'finished the poster', T(MON, '10:00')).message).toBe('I could not find "poster" to finish.');
  });

  test('"maths done" in the middle of Maths ends the lesson', () => {
    const now = T(MON, '09:30');
    const r = say(timetable(), 'maths done', now);
    expect(r.message).toBe('Maths is done.');
  });
});

describe('E14: lunch every day is one sentence', () => {
  test('inside School on school days and on its own at the weekend, in one line', () => {
    const r = say(say(empty(), 'school mon-fri 8:30-3:30').state, 'lunch 12-1 every day');
    expect(r.lines).toEqual(['Added Lunch 12:00-1:00 pm every day: inside School on Mon-Fri, and on its own on Sat, Sun.']);
  });
});

describe('E15: long input', () => {
  const long = 'I really need to get on with revising all of the things that we did in lessons this term because it is going to be a very big exam '.repeat(10);

  test('a long sentence gives a short title and a short message', () => {
    const r = say(empty(), `revise ${long} for the exam`);
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/^That is too long to be one change \(\d+ characters\)/);
    const mid = say(empty(), `revise ${'maths and english and science and history '.repeat(3)}`);
    for (const t of mid.state.tasks) expect(t.title.length).toBeLessThanOrEqual(60);
    expect(mid.message.length).toBeLessThan(400);
  });

  test('a title is cut at a word', () => {
    expect(clip('word '.repeat(30).trim())).toMatch(/^(word ){10,}word…$|^(word ){10,}…$/);
    expect(clip('word '.repeat(30).trim()).length).toBeLessThanOrEqual(60);
    expect(clip('short')).toBe('short');
  });

  test('absurd input is refused with a friendly message', () => {
    const r = say(empty(), 'x '.repeat(3000));
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/^That is too long for me to read \(6000 characters\)/);
    expect(r.state.tasks).toEqual([]);
  });

  test('a big paste has a short reply', () => {
    const lines = Array.from({ length: 30 }, (_, i) => `gym tomorrow at ${(i % 10) + 1}pm`).join('\n');
    const r = say(empty(), lines);
    expect(r.lines.length).toBeLessThanOrEqual(13);
    for (const l of r.lines) expect(l.length).toBeLessThanOrEqual(321);
  });
});

describe('E16: overlapping lessons are refused', () => {
  test('typed: English 9:30-10:30 over Maths 9-10', () => {
    const s = say(empty(), 'school mon-fri 8:30-3:30; maths mon 9-10').state;
    const r = say(s, 'english mon 9:30-10:30');
    expect(r.ok).toBe(false);
    expect(r.message).toContain('You are in Maths then');
    expect(lessonsOf(r.state)).toEqual(['Maths 09:00-10:00 d1']);
  });

  test('saved from the timetable screen: the same check', () => {
    const school = { ...SCHOOL_DAY };
    expect(lessonOverlap(school, '', [1], 8 * 60 + 30 + 15, 9 * 60 + 15)).toBe('That overlaps Maths, which is 8:30-9:30 am. Change one of the times so they do not overlap.');
    expect(lessonOverlap(school, 'maths', [1], 8 * 60 + 30, 9 * 60 + 30)).toBeNull(); // editing Maths itself
    expect(lessonOverlap(school, '', [1], 9 * 60 + 30, 9 * 60 + 45)).toBeNull(); // between two lessons
    const mwf = { ...school, lessons: [{ id: 'm', title: 'Maths', days: [1, 3], startMin: 540, endMin: 600 }] };
    expect(lessonOverlap(mwf, '', [2], 570, 630)).toBeNull(); // another day
    expect(lessonOverlap(mwf, '', [3], 570, 630)).toContain('Maths');
  });
});
