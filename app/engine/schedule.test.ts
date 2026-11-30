// Typing a timetable, repeating things, practice goals and settings: the State they leave behind.

import { describe, expect, test } from 'bun:test';
import { FRI, MON, NOW, T, TUE, WED, anchor, blank, blocksOn, lessonsOf, named, say, span, undo, week } from './testkit.ts';
import { parseClock } from './time.ts';

const FULL = `school mon-fri 8:30-3:30
maths mon wed 9-10, english tue thu 10:15-11:15`;

describe('typing a timetable', () => {
  test('"school mon-fri 8:30-3:30" makes the block, with study allowed in its free periods', () => {
    const r = say(blank(), 'school mon-fri 8:30-3:30');
    expect(r.ok).toBe(true);
    expect(r.message).toBe('Added School 8:30 am-3:30 pm Mon-Fri.');
    expect(anchor(r.state, 'School')).toMatchObject({ days: [1, 2, 3, 4, 5], startMin: parseClock('08:30'), endMin: parseClock('15:30'), type: 'class', inside: 'study', travelBefore: 0 });
  });

  test('"school 8:30 to 15:30 weekdays, travel 20 min" sets travel both ways', () => {
    const r = say(blank(), 'school 8:30 to 15:30 weekdays, travel 20 min');
    expect(anchor(r.state, 'School')).toMatchObject({ days: [1, 2, 3, 4, 5], travelBefore: 20, travelAfter: 20 });
    expect(r.message).toBe('Added School 8:30 am-3:30 pm Mon-Fri with 20 min travel each way.');
    expect(r.state.blocks.some((b) => b.label === 'Travel to School')).toBe(true);
  });

  test('lessons go inside the school block, on the days they name', () => {
    const r = say(blank(), FULL);
    expect(r.message).toBe('Added School 8:30 am-3:30 pm Mon-Fri.\nAdded Maths 9:00-10:00 am Mon, Wed inside School.\nAdded English 10:15-11:15 am Tue, Thu inside School.');
    expect(lessonsOf(r.state)).toEqual(['Maths 09:00-10:00 d13', 'English 10:15-11:15 d24']);
    expect(r.state.anchors).toHaveLength(1);
    // The plan shows Maths on Monday and Wednesday only, nested in School.
    expect(named(r.state, 'Maths', MON)?.parentId).toBe(`anchor:${anchor(r.state, 'School')!.id}:${MON}`);
    expect(named(r.state, 'Maths', TUE)).toBeUndefined();
    expect(named(r.state, 'English', TUE)).toBeDefined();
  });

  test('a lesson with a time and no days takes the days of the block that covers it', () => {
    const s = say(blank(), 'school mon-fri 8:30-3:30').state;
    const r = say(s, 'maths 9-10');
    expect(r.message).toBe('Added Maths 9:00-10:00 am Mon-Fri inside School.');
    expect(lessonsOf(r.state)).toEqual(['Maths 09:00-10:00']);
    // Something that is not a subject stays a plain task, even with numbers that look like a time.
    expect(say(s, 'read pages 10-12').state.anchors).toEqual(s.anchors);
    expect(say(s, 'read pages 10-12').message).toContain('Added "Read pages 10-12"');
  });

  test('a lesson typed before School is moved inside it when School arrives', () => {
    const first = say(blank(), 'maths mon wed 9-10, english tue thu 10:15-11:15');
    expect(first.state.anchors.map((a) => a.title)).toEqual(['Maths', 'English']);
    const r = say(first.state, 'school mon-fri 8:30-3:30');
    expect(r.state.anchors.map((a) => a.title)).toEqual(['School']);
    expect(lessonsOf(r.state)).toEqual(['Maths 09:00-10:00 d13', 'English 10:15-11:15 d24']);
    expect(r.message).toContain('Maths and English are now inside it as lessons');
  });

  test('with no school block, a lesson is a block of its own', () => {
    const r = say(blank(), 'maths mon wed 9-10, english tue thu 10:15-11:15');
    expect(r.state.anchors).toMatchObject([
      { title: 'Maths', days: [1, 3], startMin: parseClock('09:00'), endMin: parseClock('10:00'), type: 'class' },
      { title: 'English', days: [2, 4], type: 'class' },
    ]);
  });

  test('"monday: maths 9-10, english 10:15-11:15" under a header', () => {
    const r = say(say(blank(), 'school mon-fri 8:30-3:30').state, 'monday: maths 9-10, english 10:15-11:15');
    expect(lessonsOf(r.state)).toEqual(['Maths 09:00-10:00 d1', 'English 10:15-11:15 d1']);
    expect(r.message).toBe('Added Maths 9:00-10:00 am Mon inside School.\nAdded English 10:15-11:15 am Mon inside School.');
  });

  test('a multi-line paste, one lesson per line, is summarised with counts', () => {
    const paste = `School Mon-Fri 8:30-3:30, travel 20 min
Mon: Maths 8:30-9:30
Mon: English 9:45-10:45
Mon: Science 11-12
Mon: History 1-2
Mon: Art 2:15-3:15`;
    const r = say(blank(), paste);
    expect(r.message).toBe('Added School 8:30 am-3:30 pm Mon-Fri with 20 min travel each way and 5 lessons: Maths, English, Science, History, Art.');
    expect(r.lines).toHaveLength(1);
    expect(lessonsOf(r.state)).toEqual(['Maths 08:30-09:30 d1', 'English 09:45-10:45 d1', 'Science 11:00-12:00 d1', 'History 13:00-14:00 d1', 'Art 14:15-15:15 d1']);
  });

  test('a paste with a day header per block', () => {
    const paste = `Monday
Maths 9-10
English 10:15-11:15
Tuesday
Maths 9-10
Science 11-12`;
    const r = say(blank(), paste);
    expect(r.state.anchors.map((a) => [a.title, a.days])).toEqual([
      ['Maths', [1, 2]],
      ['English', [1]],
      ['Science', [2]],
    ]);
  });

  test('a line that is not a lesson is skipped and quoted; the rest is kept', () => {
    const r = say(blank(), 'school mon-fri 8:30-3:30\nmaths mon 9-10\nbring a pencil case\nenglish tue 10-11');
    expect(r.ok).toBe(true);
    expect(r.lines.some((l) => l.startsWith('Skipped "bring a pencil case"'))).toBe(true);
    expect(lessonsOf(r.state)).toEqual(['Maths 09:00-10:00 d1', 'English 10:00-11:00 d2']);
  });

  test('lunch every day is a lesson inside school on school days and its own block at the weekend', () => {
    const r = say(say(blank(), 'school mon-fri 8:30-3:30').state, 'lunch 12-1 every day');
    expect(r.lines).toEqual(['Added Lunch 12:00-1:00 pm Mon-Fri inside School.', 'Added Lunch 12:00-1:00 pm every Sat, Sun.']);
    expect(lessonsOf(r.state)).toEqual(['Lunch 12:00-13:00']);
    expect(anchor(r.state, 'Lunch')).toMatchObject({ days: [0, 6], startMin: parseClock('12:00') });
  });

  test('work tue thu sat 4-9pm is a work block', () => {
    const r = say(blank(), 'work tue thu sat 4-9pm');
    expect(r.state.anchors).toMatchObject([{ title: 'Work', days: [2, 4, 6], startMin: parseClock('16:00'), endMin: parseClock('21:00'), type: 'work' }]);
    expect(r.message).toBe('Added Work 4:00-9:00 pm Tue, Thu, Sat.');
    expect(span(named(r.state, 'Work', TUE))).toBe('16:00-21:00');
  });

  test('typing the same lesson again changes nothing and says so', () => {
    const once = say(blank(), FULL).state;
    const r = say(once, 'maths mon wed 9-10');
    expect(r.message).toBe('Maths is already in School on Mon, Wed.');
    expect(r.canUndo).toBe(false);
    expect(r.state.anchors).toEqual(once.anchors);
  });

  test('pasting the whole timetable twice changes nothing the second time', () => {
    const once = say(blank(), FULL);
    const again = say(once.state, FULL);
    expect(again.ok).toBe(true);
    expect(again.canUndo).toBe(false);
    expect(again.state.anchors).toEqual(once.state.anchors);
    expect(again.lines).toEqual(['School is already on Mon-Fri at 8:30 am.', 'Maths is already in School on Mon, Wed.', 'English is already in School on Tue, Thu.']);
  });

  test('the same lesson on another day joins the first', () => {
    const r = say(say(blank(), FULL).state, 'maths fri 9-10', NOW);
    expect(lessonsOf(r.state)[0]).toBe('Maths 09:00-10:00 d135');
  });

  test('two lessons that overlap are refused with the one in the way', () => {
    const r = say(say(blank(), FULL).state, 'science mon 9:30-10:30');
    expect(r.ok).toBe(false);
    expect(r.message).toBe('Science cannot go there. You are in Maths then, from 9:00 am to 10:00 am.');
  });

  test('a personal thing cannot go in a lesson or a free period, and the answer says when it can', () => {
    const s = say(blank(), FULL).state;
    const lesson = say(s, 'gym mon wed 9:30-10:30');
    expect(lesson.ok).toBe(false);
    expect(lesson.message).toBe('Gym cannot go there. You are in Maths then, from 9:00 am to 10:00 am. The earliest outside School is 3:30 pm.');
    const free = say(s, 'gym every monday at 12');
    expect(free.message).toBe('Gym cannot go there. That is during School, which ends at 3:30 pm. The earliest outside it is 3:30 pm.');
    expect(free.state).toBe(s);
    const after = say(s, 'gym every monday at 4pm');
    expect(after.ok).toBe(true);
    expect(span(named(after.state, 'Gym', MON))).toBe('16:00-17:00');
  });

  test('the earliest time that works includes travel home', () => {
    const s = say(blank(), 'school mon-fri 8:30-3:30 travel 20 min').state;
    expect(say(s, 'gym every monday at 12').message).toBe('Gym cannot go there. You are in School then, from 8:30 am to 3:30 pm. The earliest after it is 3:50 pm.');
  });

  test('study things may sit in a free period; they are lessons when a time range is given', () => {
    const s = say(blank(), 'school mon-fri 8:30-3:30').state;
    const r = say(s, 'science mon 11-12');
    expect(r.ok).toBe(true);
    expect(lessonsOf(r.state)).toEqual(['Science 11:00-12:00 d1']);
  });

  test('undo takes the whole timetable back', () => {
    const r = say(blank(), FULL);
    expect(r.canUndo).toBe(true);
    const back = undo(r.state, NOW);
    expect(back.anchors).toEqual([]);
    expect(back.undo).toBe('');
  });
});

describe('repeating things', () => {
  test('"gym every tuesday at 6" repeats weekly', () => {
    const r = say(blank(), 'gym every tuesday at 6');
    expect(r.state.anchors).toMatchObject([{ title: 'Gym', days: [2], startMin: parseClock('18:00'), endMin: parseClock('19:00'), type: 'other', inside: 'busy' }]);
    expect(r.message).toBe('Added Gym 6:00-7:00 pm every Tue.');
    expect(span(named(r.state, 'Gym', TUE))).toBe('18:00-19:00');
    expect(named(r.state, 'Gym', MON)).toBeUndefined();
    expect(named(r.state, 'Gym', TUE + 7)).toBeDefined();
  });

  test('"swimming mon wed fri 7am"', () => {
    const r = say(blank(), 'swimming mon wed fri 7am');
    expect(r.state.anchors[0]).toMatchObject({ title: 'Swimming', days: [1, 3, 5], startMin: parseClock('07:00') });
    expect(r.message).toBe('Added Swimming 7:00-8:00 am every Mon, Wed, Fri.');
  });

  test('"gym every tuesday" with no time asks, and changes nothing', () => {
    const s = blank();
    const r = say(s, 'gym every tuesday');
    expect(r.ok).toBe(false);
    expect(r.message).toContain('When does Gym start?');
    expect(r.state).toBe(s);
  });

  test('a repeat with a length', () => {
    const r = say(blank(), 'piano tuesdays at 5 for 45 minutes');
    expect(r.state.anchors[0]).toMatchObject({ title: 'Piano', days: [2], startMin: parseClock('17:00'), endMin: parseClock('17:45') });
  });

  test('typing it again, or on more days, extends the same block', () => {
    const s = say(blank(), 'work tue thu 4-9pm').state;
    expect(say(s, 'work tue 4-9pm').message).toBe('Work is already on Tue at 4:00 pm.');
    const more = say(s, 'work sat 4-9pm');
    expect(more.state.anchors).toHaveLength(1);
    expect(more.state.anchors[0].days).toEqual([2, 4, 6]);
  });

  test('a repeat that lands on something is refused, with the thing', () => {
    const s = say(blank(), 'work tue thu sat 4-9pm').state;
    const r = say(s, 'gym every tuesday at 6');
    expect(r.ok).toBe(false);
    expect(r.message).toBe('Gym cannot go there. You are in Work then, from 4:00 pm to 9:00 pm. The earliest after it is 9:00 pm.');
  });

  test('a repeat that lands on a one-off event is refused too', () => {
    const s = say(week(NOW), 'dentist tomorrow at 4pm').state;
    const r = say(s, 'swimming every tuesday at 4pm');
    expect(r.ok).toBe(false);
    expect(r.message).toContain('You have Dentist on Tuesday 1 December');
  });

  test('a lone weekday stays a one-off', () => {
    const r = say(blank(), 'gym tuesday at 6');
    expect(r.state.anchors[0].date).toBe(TUE);
    expect(r.state.anchors[0].days).toEqual([]);
  });
});

describe('practice with no fixed time becomes a goal', () => {
  test('"guitar 3 hours a week" and the reply explains the choice', () => {
    const r = say(blank(), 'guitar 3 hours a week');
    expect(r.state.goals).toMatchObject([{ title: 'Guitar', targetMin: 180, blockMin: 30, prefer: 'evening', category: 'personal' }]);
    expect(r.message).toBe('Added goal Guitar: 3 h a week, in blocks of up to 30 min. It has no fixed time, so I place it in evening time and each block says why.');
    expect(r.state.blocks.some((b) => b.kind === 'goal' && b.label === 'Guitar')).toBe(true);
  });

  test('"read 20 min a day" and "guitar practice daily 30 min"', () => {
    const a = say(blank(), 'read 20 min a day');
    expect(a.state.goals[0]).toMatchObject({ title: 'Read', targetMin: 140, blockMin: 20, category: 'study', prefer: 'any' });
    const b = say(blank(), 'guitar practice daily 30 min');
    expect(b.state.goals[0]).toMatchObject({ title: 'Guitar practice', targetMin: 210, blockMin: 30 });
  });

  test('saying it again updates the goal instead of adding another', () => {
    const s = say(blank(), 'guitar 3 hours a week').state;
    const r = say(s, 'guitar 4 hours a week');
    expect(r.state.goals).toHaveLength(1);
    expect(r.state.goals[0].targetMin).toBe(240);
    expect(r.message.startsWith('Updated goal Guitar')).toBe(true);
  });

  test('"run mon wed fri 30 min" is 90 minutes a week', () => {
    expect(say(blank(), 'run mon wed fri 30 min').state.goals[0]).toMatchObject({ title: 'Run', targetMin: 90, blockMin: 30 });
  });
});

describe('settings by sentence', () => {
  const rules = (text: string, s = blank()) => say(s, text).state.rules;

  test.each([
    ['wake at 6:30', { wakeMin: parseClock('06:30') }],
    ['I need 9 hours sleep', { sleepHours: 9 }],
    ['bedtime 10pm', { sleepHours: 9 }],
    ['relax 20 min after school', { unwindMin: 20 }],
    ['wind down 30 minutes', { windDownMin: 30 }],
    ['preview tomorrow at 9pm', { checkInMin: parseClock('21:00') }],
    ['morning routine 45 minutes', { wakeRoutineMin: 45 }],
    ['no more than 90 minutes of homework a day', { dailyTaskCapMin: 90 }],
    ['no relax time', { unwindMin: 0 }],
  ])('%s', (text, want) => {
    expect(rules(text)).toMatchObject(want);
  });

  test('the reply says what changed, and the plan follows', () => {
    const r = say(week(T(MON, '07:30')), 'wake at 6:30', T(MON, '07:30'));
    expect(r.message).toBe('Wake-up is now 6:30 am. With 8 hours of sleep, lights-out is 10:30 pm. The days ahead are re-planned.');
    expect(blocksOn(r.state, TUE).find((b) => b.sourceId === 'wake')!.start).toBe(T(TUE, '06:30'));
    expect(r.canUndo).toBe(true);
  });

  test('sleep and bedtime are checked against what is healthy', () => {
    const s = blank();
    expect(say(s, 'I need 3 hours sleep').ok).toBe(false);
    expect(say(s, 'I need 14 hours sleep').message).toBe('Sleep needs 4 to 12 hours.');
    expect(say(s, 'relax 500 min after school').message).toBe('Relax time is 0 to 120 minutes.');
  });

  test('every setting can be undone', () => {
    const s = blank();
    const r = say(s, 'wind down 20 minutes');
    expect(undo(r.state, NOW).rules).toEqual(s.rules);
  });

  test('a shorter wind-down and later wake-up show in the plan', () => {
    const r = say(blank(), 'wind down 20 minutes');
    const wind = r.state.blocks.find((b) => b.label === 'Wind down')!;
    expect(wind.end - wind.start).toBe(20);
  });

  test('"wake at 7 on weekdays" says the wake time is the same every day', () => {
    expect(say(blank(), 'wake at 7 on weekdays').message).toContain('The wake time is the same every day.');
  });
});
