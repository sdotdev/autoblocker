// Several things in one sentence, one Undo, and never silently misunderstanding.

import { describe, expect, test } from 'bun:test';
import { FRI, MON, NOW, T, THU, TUE, WED, anchor, blank, named, say, span, undo, week } from './testkit.ts';
import { parseClock } from './time.ts';

describe('several things at once', () => {
  test('"gym at 6 and dentist tomorrow 4pm" does both and reports each on its own line', () => {
    const r = say(week(), 'gym at 6 and dentist tomorrow 4pm');
    expect(r.ok).toBe(true);
    expect(r.lines).toEqual(['Gym is set for today at 6:00 pm. The rest moved around it.', 'Dentist is set for tomorrow at 4:00 pm. The rest moved around it.']);
    expect(span(named(r.state, 'Gym', MON))).toBe('18:00-19:00');
    expect(span(named(r.state, 'Dentist', TUE))).toBe('16:00-17:00');
  });

  test('one Undo reverts all of it', () => {
    const s = week();
    const r = say(s, 'gym at 6; dentist tomorrow 4pm; I have to read history by wed');
    expect(r.state.anchors).toHaveLength(3);
    expect(r.canUndo).toBe(true);
    const back = undo(r.state, NOW);
    expect(back.anchors).toEqual(s.anchors);
    expect(back.tasks).toEqual(s.tasks);
    expect(back.undo).toBe('');
  });

  test('"maths ran 20 over, history reading by wed" mixes a change and a task', () => {
    const now = T(MON, '09:10');
    const r = say(week(now), 'maths ran 20 over, history reading by wed', now);
    expect(r.lines[0]).toContain('Maths runs 20 min longer');
    expect(r.lines[1]).toMatch(/^Added "History reading", due Wednesday\./);
    expect(r.state.tasks.some((t) => t.title === 'History reading' && t.due === WED)).toBe(true);
  });

  test('if one part is refused the others still happen, and the refusal is quoted', () => {
    const s = week(T(MON, '09:40'));
    const r = say(s, 'gym at 1:30pm and dentist tomorrow at 5pm', T(MON, '09:40'));
    expect(r.ok).toBe(true);
    expect(r.lines).toHaveLength(2);
    expect(r.lines[0]).toMatch(/^Skipped "gym at 1:30pm": Gym cannot go there\. You are in History then, from 1:00 pm to 2:00 pm\. The closest times that work today are /);
    expect(r.lines[1]).toBe('Dentist is set for tomorrow at 5:00 pm. The rest moved around it.');
    expect(anchor(r.state, 'Gym')).toBeUndefined();
    expect(anchor(r.state, 'Dentist')).toBeDefined();
    // Undo takes back what was done, and nothing else.
    expect(undo(r.state, NOW).anchors).toEqual(s.anchors);
  });

  test('if every part is refused nothing changes and there is nothing to undo', () => {
    const s = week(T(MON, '09:40'));
    const r = say(s, 'gym at 1:30pm; gym at 12:15 for 30 min', T(MON, '09:40'));
    expect(r.ok).toBe(false);
    expect(r.state).toBe(s);
    expect(r.canUndo).toBe(false);
    expect(r.lines).toHaveLength(2);
  });

  test('commands, questions and settings can be mixed in one go', () => {
    const r = say(week(), 'wake at 6:30; what do I have tomorrow; gym every thursday at 6pm');
    expect(r.state.rules.wakeMin).toBe(parseClock('06:30'));
    expect(anchor(r.state, 'Gym')).toBeDefined();
    expect(r.lines.some((l) => l.startsWith('Tomorrow:'))).toBe(true);
    expect(r.canUndo).toBe(true);
  });

  test('a later part sees what an earlier one did', () => {
    const r = say(blank(), 'school mon-fri 8:30-3:30; maths mon 9-10; rename maths to Mathematics; no mathematics on friday');
    const school = anchor(r.state, 'School')!;
    expect(school.lessons!.map((l) => l.title)).toEqual(['Mathematics']);
    expect(r.lines.at(-1)).toBe('Skipped "no mathematics on friday": Mathematics is not on Friday.');
  });

  test('a question mixed with a change does not hide the Undo', () => {
    const r = say(week(), 'am I free at 6pm; gym at 6pm');
    expect(r.canUndo).toBe(true);
  });

  test('words joined by "and" inside one thing are not split', () => {
    const r = say(week(), 'buy milk and eggs');
    expect(r.lines).toHaveLength(1);
    expect(r.state.tasks.some((t) => t.title === 'Buy milk and eggs')).toBe(true);
  });

  test('"done with maths and english" finishes both', () => {
    const now = T(MON, '10:00');
    const r = say(week(now), 'done with the worksheet, done with the essay', now);
    expect(r.state.tasks.every((t) => t.status === 'done')).toBe(true);
    expect(r.lines).toEqual(['Maths worksheet is done.', 'English essay is done.']);
  });
});

describe('never silently misunderstanding', () => {
  test('plain text still becomes a task, and the reply says so', () => {
    const r = say(week(), 'chocolate');
    expect(r.ok).toBe(true);
    expect(r.message).toMatch(/^Added "Chocolate" as a task, because I did not recognise it as anything else\. First slot: .* Undo takes it back\.$/);
    expect(r.state.tasks.some((t) => t.title === 'Chocolate')).toBe(true);
  });

  test('a sentence that says what it is does not get the "did not recognise" note', () => {
    expect(say(week(), 'I have to tidy my room').message).not.toContain('did not recognise');
    expect(say(week(), 'history reading by thursday').message).not.toContain('did not recognise');
  });

  test('the same task typed again updates it instead of listing it twice', () => {
    const s = say(week(), 'history reading by thursday').state;
    const r = say(s, 'history reading by friday');
    expect(r.state.tasks.filter((t) => t.title === 'History reading')).toHaveLength(1);
    expect(r.state.tasks.find((t) => t.title === 'History reading')!.due).toBe(FRI);
    expect(r.message).toBe('"History reading" is already on your list, so I updated it: due Friday.');
  });

  test('every change says what it understood', () => {
    const phrases: [string, RegExp][] = [
      ['gym at 6', /^Gym is set for today at 6:00 pm/],
      ['gym every tuesday at 6', /^Added Gym 6:00-7:00 pm every Tue\./],
      ['guitar 3 hours a week', /^Added goal Guitar: 3 h a week/],
      ['wake at 6:30', /^Wake-up is now 6:30 am/],
      ['delete the essay', /^Removed "English essay"/],
      ['no school tomorrow', /^No School tomorrow/],
      ['essay is big', /^English essay is now big/],
    ];
    for (const [text, re] of phrases) expect(say(week(), text).message).toMatch(re);
  });

  test('an empty bar tells you what to type', () => {
    expect(say(week(), '   ').message).toContain('Tell me what changed');
  });

  test('a sentence it half understood says what is missing', () => {
    expect(say(week(), 'gym every tuesday').message).toContain('When does Gym start?');
    expect(say(week(), 'move gym to the moon').message).toContain('Move it to when?');
  });
});

describe('speed', () => {
  test('a whole timetable paste is applied in well under a second', () => {
    const paste = ['School Mon-Fri 8:30-3:30, travel 20 min']
      .concat(['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].flatMap((d) => [`${d}: Maths 8:30-9:30`, `${d}: English 9:45-10:45`, `${d}: Science 11-12`, `${d}: History 1-2`, `${d}: Art 2:15-3:15`]))
      .join('\n');
    const t = performance.now();
    const r = say(blank(), paste);
    expect(performance.now() - t).toBeLessThan(1000);
    expect(r.state.anchors).toHaveLength(1);
    expect(r.state.anchors[0].lessons).toHaveLength(5);
    expect(r.message).toBe('Added School 8:30 am-3:30 pm Mon-Fri with 20 min travel each way and 5 lessons: Maths, English, Science, History, Art.');
  });
});
