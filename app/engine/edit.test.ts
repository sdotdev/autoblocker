// Edits and deletes: the State they leave behind, and what the reply says.

import { describe, expect, test } from 'bun:test';
import { FRI, MON, NOW, T, THU, TUE, WED, anchor, blocksOn, lessonsOf, named, say, span, undo, week } from './testkit.ts';
import { parseClock } from './time.ts';

/** The school week, gym on Tuesdays and Thursdays at 6, a dentist tomorrow at 4. */
function busy() {
  let s = week(NOW);
  s = say(s, 'gym every tuesday at 6').state;
  s = say(s, 'dentist tomorrow at 4pm').state;
  return s;
}

describe('moving things', () => {
  test('"move gym to 7" moves a repeating block for every week, keeping its length', () => {
    const r = say(busy(), 'move gym to 7');
    expect(r.ok).toBe(true);
    expect(anchor(r.state, 'Gym')).toMatchObject({ startMin: parseClock('19:00'), endMin: parseClock('20:00') });
    expect(r.message).toBe('Gym is now 7:00-8:00 pm every Tue.');
    expect(span(named(r.state, 'Gym', TUE))).toBe('19:00-20:00');
  });

  test('an am or pm that was not said is the one nearest the old time', () => {
    const s = say(busy(), 'swimming mon wed fri 7am').state;
    expect(anchor(say(s, 'move swimming to 6').state, 'Swimming')!.startMin).toBe(parseClock('06:00'));
    expect(anchor(say(s, 'move gym to 5').state, 'Gym')!.startMin).toBe(parseClock('17:00'));
    expect(anchor(say(s, 'move gym to 5am').state, 'Gym')!.startMin).toBe(parseClock('05:00'));
  });

  test('"move dentist to 5pm" moves a one-off, and says the rest moved around it', () => {
    const r = say(busy(), 'move dentist to 5pm');
    expect(span(named(r.state, 'Dentist', TUE))).toBe('17:00-18:00');
    expect(r.message).toBe('Dentist is now tomorrow at 5:00 pm. The rest moved around it.');
  });

  test('a one-off can move to another day', () => {
    const r = say(busy(), 'move dentist to thursday at 4pm');
    expect(named(r.state, 'Dentist', TUE)).toBeUndefined();
    expect(span(named(r.state, 'Dentist', THU))).toBe('16:00-17:00');
  });

  test('"change maths to 9-10" retimes a lesson that stays inside School', () => {
    // English runs 9:45-10:45, so the new Maths time must be clear of it.
    const ok = say(week(NOW), 'change maths to 8:30-9:15');
    expect(lessonsOf(ok.state)[0]).toBe('Maths 08:30-09:15');
    expect(ok.message).toBe('Maths is now 8:30-9:15 am, Mon-Fri inside School.');
    const clash = say(week(NOW), 'change maths to 9-10');
    expect(clash.ok).toBe(false);
    expect(clash.message).toBe('Maths cannot go there. You are in English then, from 9:45 am to 10:45 am.');
    const outside = say(week(NOW), 'change maths to 7-8');
    expect(outside.message).toBe('Maths has to be inside School, 8:30 am-3:30 pm.');
  });

  test('moving something onto a lesson or a school free period is refused', () => {
    const lesson = say(busy(), 'move dentist to tuesday at 10');
    expect(lesson.ok).toBe(false);
    expect(lesson.message).toMatch(/^Dentist cannot go there\. You are in English then, from 9:45 am to 10:45 am\. The closest times that work /);
    const free = say(busy(), 'move dentist to 12 tomorrow');
    expect(free.message).toMatch(/^Dentist cannot go there\. That is during School, which ends at 3:30 pm\. The earliest outside it is 3:50 pm\. The closest times that work tomorrow are 3:50 pm /);
    expect(free.state.anchors).toEqual(busy().anchors);
  });

  test('moving a repeating block onto something is refused with the thing', () => {
    const s = say(busy(), 'work tue 7:30-9:30pm').state;
    const r = say(s, 'move gym to 7');
    expect(r.message).toBe('Gym cannot go there. You are in Work then, from 7:30 pm to 9:30 pm. The earliest after it is 9:30 pm.');
  });

  test('a repeating block on several days will not guess which day to move', () => {
    const s = say(busy(), 'swimming mon wed fri 7am').state;
    const r = say(s, 'move swimming to tuesday');
    expect(r.ok).toBe(false);
    expect(r.message).toContain('repeats Mon, Wed, Fri');
  });

  test('"push the essay to tomorrow" holds a task back and says when it lands', () => {
    const r = say(busy(), 'push the essay to tomorrow');
    expect(r.state.tasks.find((t) => t.title === 'English essay')).toMatchObject({ notBefore: TUE, due: FRI });
    expect(r.message).toMatch(/^English essay is pushed to tomorrow\. Still due Friday\. First slot: tomorrow at /);
    expect(r.state.blocks.filter((b) => b.sourceId === 't2' && b.start < T(TUE, '00:00'))).toEqual([]);
    expect(r.state.blocks.some((b) => b.sourceId === 't2' && b.start >= T(TUE, '00:00') && b.start < T(WED, '00:00'))).toBe(true);
  });

  test('pushing a task past its due day moves the due day too', () => {
    const r = say(busy(), 'move the worksheet to thursday');
    expect(r.state.tasks.find((t) => t.title === 'Maths worksheet')).toMatchObject({ notBefore: THU, due: THU });
    expect(r.message).toContain('It is now due Thursday.');
  });

  test('"push the essay back a day" counts from where it is planned', () => {
    const r = say(busy(), 'push the essay back a day');
    expect(r.state.tasks.find((t) => t.title === 'English essay')!.notBefore).toBe(TUE);
    const twice = say(r.state, 'push the essay back 2 days');
    expect(twice.state.tasks.find((t) => t.title === 'English essay')!.notBefore).toBe(TUE + 2);
  });

  test('a task has no fixed time, and the reply says what it can do', () => {
    const r = say(busy(), 'move the essay to 5pm');
    expect(r.ok).toBe(false);
    expect(r.message).toContain('is a task, so I choose the time');
  });

  test('a goal moves to a part of the day', () => {
    const s = say(busy(), 'guitar 3 hours a week').state;
    const r = say(s, 'move guitar to mornings');
    expect(r.state.goals[0].prefer).toBe('morning');
  });

  test('the past cannot be moved to', () => {
    const r = say(busy(), 'move the essay to yesterday');
    expect(r.ok).toBe(false);
  });
});

describe('renaming', () => {
  test('"rename essay to English essay" works on tasks, lessons and events', () => {
    const t = say(busy(), 'rename essay to Big essay');
    expect(t.state.tasks.map((x) => x.title)).toContain('Big essay');
    expect(t.message).toBe('Renamed "English essay" to "Big essay".');
    const l = say(busy(), 'rename maths to Mathematics');
    expect(lessonsOf(l.state)[0]).toBe('Mathematics 08:30-09:30');
    const e = say(busy(), 'rename dentist to Dr Patel');
    expect(e.state.anchors.map((a) => a.title)).toContain('Dr Patel');
  });
});

describe('deleting', () => {
  test('"delete the essay" removes the task and its blocks', () => {
    const r = say(busy(), 'delete the essay');
    expect(r.message).toBe('Removed "English essay" from your list.');
    expect(r.state.tasks.map((t) => t.title)).toEqual(['Maths worksheet']);
    expect(r.state.blocks.some((b) => b.label.startsWith('English essay'))).toBe(false);
  });

  test('"remove maths on friday" takes Friday out of that lesson only', () => {
    const r = say(busy(), 'remove maths on friday');
    expect(lessonsOf(r.state)[0]).toBe('Maths 08:30-09:30 d1234');
    expect(r.message).toBe('Maths no longer runs on Fridays. It still runs Mon-Thu. To skip just one day say "no maths on friday".');
    expect(named(r.state, 'Maths', FRI)).toBeUndefined();
    expect(named(r.state, 'Maths', THU + 0)).toBeDefined();
  });

  test('deleting a whole lesson, a repeating block, a one-off and School itself', () => {
    expect(lessonsOf(say(busy(), 'delete maths').state).some((l) => l.startsWith('Maths'))).toBe(false);
    expect(anchor(say(busy(), 'remove gym').state, 'Gym')).toBeUndefined();
    expect(anchor(say(busy(), 'delete the dentist').state, 'Dentist')).toBeUndefined();
    const school = say(busy(), 'delete school');
    expect(school.message).toBe('Removed School and its 5 lessons (it ran Mon-Fri).');
    expect(anchor(school.state, 'School')).toBeUndefined();
  });

  test('removing one day of a block that runs several days keeps the others', () => {
    const s = say(busy(), 'swimming mon wed fri 7am').state;
    const r = say(s, 'remove swimming on wednesday');
    expect(anchor(r.state, 'Swimming')!.days).toEqual([1, 5]);
  });

  test('a goal can be deleted', () => {
    const s = say(busy(), 'guitar 3 hours a week').state;
    expect(say(s, 'delete guitar').state.goals).toEqual([]);
  });

  test('delete can be undone', () => {
    const s = busy();
    const r = say(s, 'delete the essay');
    expect(undo(r.state, NOW).tasks.map((t) => t.title)).toEqual(s.tasks.map((t) => t.title));
  });
});

describe('size and length', () => {
  test('"essay is big" and "the worksheet is quick" set the size', () => {
    const big = say(busy(), 'essay is big');
    expect(big.state.tasks.find((t) => t.title === 'English essay')).toMatchObject({ size: 'big', estMin: 0 });
    expect(big.message).toBe('English essay is now big: about 1 h of work, planned again.');
    const quick = say(busy(), 'the worksheet is quick');
    expect(quick.state.tasks.find((t) => t.title === 'Maths worksheet')!.size).toBe('quick');
  });

  test('"make the worksheet 45 minutes" sets its length and re-plans', () => {
    const r = say(busy(), 'make the worksheet 45 minutes');
    expect(r.state.tasks.find((t) => t.title === 'Maths worksheet')).toMatchObject({ estMin: 45, size: 'medium' });
    const total = r.state.blocks.filter((b) => b.sourceId === 't1' && b.start < T(TUE, '00:00')).reduce((n, b) => n + b.end - b.start, 0);
    expect(total).toBe(45);
    expect(r.message).toBe('Maths worksheet now takes 45 min, planned again.');
  });

  test('"make gym 90 minutes" and "change maths to 45 minutes" resize fixed things', () => {
    const gym = say(busy(), 'make gym 90 minutes');
    expect(anchor(gym.state, 'Gym')).toMatchObject({ startMin: parseClock('18:00'), endMin: parseClock('19:30') });
    const maths = say(busy(), 'change maths to 45 minutes');
    expect(lessonsOf(maths.state)[0]).toBe('Maths 08:30-09:15');
  });

  test('a lesson cannot grow into the next one', () => {
    const r = say(busy(), 'make maths 90 minutes');
    expect(r.message).toBe('Maths cannot be that long: English starts at 9:45 am.');
  });

  test('a size sentence about nothing known is a new task instead', () => {
    const r = say(busy(), 'revision takes 2 hours');
    expect(r.state.tasks.map((t) => t.title)).toContain('Revision');
    expect(r.ok).toBe(true);
  });

  test('a size for something that is not a task is explained', () => {
    const r = say(busy(), 'maths is big');
    expect(r.ok).toBe(false);
    expect(r.message).toContain('is not a task');
  });
});

describe('days off and early finishes', () => {
  test('"no school tomorrow" cancels that day only', () => {
    const r = say(busy(), 'no school tomorrow');
    expect(r.state.cancelled).toContain(`school@${TUE}`);
    expect(named(r.state, 'School', TUE)).toBeUndefined();
    expect(named(r.state, 'School', WED)).toBeDefined();
    expect(r.message).toMatch(/^No School tomorrow\. Its 5 lessons are off too\./);
  });

  test('"no maths on friday" cancels one lesson on one day', () => {
    const r = say(busy(), 'no maths on friday');
    expect(r.state.cancelled).toContain(`maths@${FRI}`);
    expect(named(r.state, 'Maths', FRI)).toBeUndefined();
    expect(named(r.state, 'Maths', THU)).toBeDefined();
    expect(r.message).toMatch(/^No Maths on Fri 4 Dec\./);
  });

  test('"cancel gym on tuesday" and a one-off removed on its day', () => {
    expect(say(busy(), 'cancel gym on tuesday').state.cancelled).toContain(`${anchor(busy(), 'Gym')!.id}@${TUE}`);
    const r = say(busy(), 'no dentist tomorrow');
    expect(anchor(r.state, 'Dentist')).toBeUndefined();
  });

  test('it says when the thing is not on that day', () => {
    const r = say(busy(), 'no gym on friday');
    expect(r.ok).toBe(false);
    expect(r.message).toBe('Gym is not on Friday.');
  });

  test('"school finishes early today at 1" cuts the day and drops the lessons after it', () => {
    const now = T(MON, '09:40');
    const r = say(week(now), 'school finishes early today at 1', now);
    expect(r.ok).toBe(true);
    expect(span(named(r.state, 'School', MON))).toBe('08:30-13:00');
    expect(named(r.state, 'History', MON)).toBeUndefined();
    expect(named(r.state, 'Art', MON)).toBeUndefined();
    expect(named(r.state, 'Science', MON)).toBeDefined();
    expect(r.message).toMatch(/^School ends at 1:00 pm today\. History and Art are off\./);
    expect(span(named(r.state, 'Relax', MON))).toBe('13:20-13:50');
    expect(span(named(r.state, 'School', TUE))).toBe('08:30-15:30');
  });

  test('a lesson that spans the new end stops there', () => {
    const now = T(MON, '09:40');
    const r = say(week(now), 'school ends early today at 11:30', now);
    expect(span(named(r.state, 'Science', MON))).toBe('11:00-11:30');
    expect(span(named(r.state, 'School', MON))).toBe('08:30-11:30');
  });

  test('an early finish must be earlier than the end, and after the start', () => {
    const now = T(MON, '09:40');
    expect(say(week(now), 'school finishes early at 4pm', now).message).toBe('School already ends at 3:30 pm, which is earlier than that.');
    expect(say(week(now), 'school finishes early at 8am', now).ok).toBe(false);
  });
});

describe('finding the right thing', () => {
  test('two things that fit equally well are listed, not guessed', () => {
    let s = busy();
    s = say(s, 'history essay by friday').state;
    const r = say(s, 'delete the essay');
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/^Which one: English essay \(task, due Friday\); History essay \(task, due Friday\)\?/);
    expect(r.state.tasks).toHaveLength(3);
  });

  test('more of the name picks one', () => {
    let s = say(busy(), 'history essay by friday').state;
    expect(say(s, 'delete the english essay').message).toBe('Removed "English essay" from your list.');
  });

  test('the same name on different days is told apart by the day', () => {
    let s = say(busy(), 'gym every thursday at 7pm').state;
    const ask = say(s, 'move gym to 8');
    expect(ask.ok).toBe(false);
    expect(ask.message).toContain('Gym (Tue');
    expect(ask.message).toContain('Gym (Thu');
    const r = say(s, 'move gym on thursday to 8');
    expect(r.ok).toBe(true);
    expect(r.state.anchors.filter((a) => a.title === 'Gym').map((a) => a.startMin)).toEqual([parseClock('18:00'), parseClock('20:00')]);
  });

  test('an exact name beats a longer one', () => {
    // "maths" is the lesson, not "Maths worksheet".
    const r = say(busy(), 'rename maths to Math');
    expect(lessonsOf(r.state)[0].startsWith('Math ')).toBe(true);
    expect(r.state.tasks.map((t) => t.title)).toContain('Maths worksheet');
  });

  test('something that does not exist is said so, and nothing changes', () => {
    const s = busy();
    const r = say(s, 'delete the chemistry lab');
    expect(r.ok).toBe(false);
    expect(r.message).toBe('I could not find "chemistry lab".');
    expect(r.state).toBe(s);
  });
});
