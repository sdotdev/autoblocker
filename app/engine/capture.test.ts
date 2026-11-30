import { describe, expect, test } from 'bun:test';
import { MON, RULES, SCHOOL_DAY, TUE, THU, WED, at, task } from './fixtures.ts';
import { capture, undo } from './capture.ts';
import { addHomework, emptyState, reflow, type State } from './state.ts';
import { clock } from './time.ts';
import type { Block } from './types.ts';

const T = (day: number, hhmm: string) => at(day, Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3)));
const blocksOn = (s: State, day: number) => s.blocks.filter((b) => b.start >= T(day, '00:00') && b.start < T(day + 1, '00:00'));
const named = (s: State, label: string, day = MON): Block | undefined => blocksOn(s, day).find((b) => b.label === label);
const span = (b?: Block) => (b ? `${clock(b.start)}-${clock(b.end)}` : 'none');

/** A school week, a worksheet due Tuesday and an essay due Friday, on Monday at 9:40. */
function week(now = T(MON, '09:40')): State {
  let s: State = { ...emptyState(RULES), anchors: [SCHOOL_DAY] };
  s = addHomework(s, { title: 'Maths worksheet', subject: 'Maths', due: TUE, size: 'medium' }, T(MON, '07:30'));
  s = addHomework(s, { title: 'English essay', subject: 'English', due: MON + 4, size: 'big' }, T(MON, '07:30'));
  return reflow(s, now);
}

describe('typing what changed', () => {
  test('"maths ran 20 over" extends the lesson and says what moved', () => {
    const s = week();
    const r = capture(s, 'maths ran 20 over', T(MON, '09:10'));
    expect(r.ok).toBe(true);
    expect(span(named(r.state, 'Maths'))).toBe('08:30-09:45'); // 20 over, held at English's start
    expect(r.message).toContain('Maths runs 20 min longer');
  });

  test('"running over" with nothing else is a quick fifteen', () => {
    const r = capture(week(), "I'm running over", T(MON, '10:00'));
    expect(r.message).toContain('English runs 15 min longer');
    expect(span(named(r.state, 'English'))).toBe('09:45-11:00');
  });

  test('"done with the worksheet" finishes that task and keeps it done', () => {
    const s = week();
    const r = capture(s, 'done with the maths worksheet', T(MON, '10:00'));
    expect(r.message).toBe('Maths worksheet is done.');
    expect(r.state.tasks.find((t) => t.title === 'Maths worksheet')!.status).toBe('done');
  });

  test('"didn\'t finish the essay" rolls it on and says when, with nothing marked late', () => {
    const s = week();
    const r = capture(s, "I didn't finish the essay", T(MON, '17:00'));
    expect(r.ok).toBe(true);
    expect(r.message).toMatch(/^English essay moves to .* at .*\. Nothing is lost\.$/);
    expect(JSON.stringify(r.state.blocks)).not.toMatch(/overdue|late|missed|failed/i);
  });

  test('"history was cancelled" frees the lesson', () => {
    const r = capture(week(T(MON, '07:45')), 'history was cancelled', T(MON, '07:45'));
    expect(r.ok).toBe(true);
    expect(named(r.state, 'History')).toBeUndefined();
    expect(r.message).toContain('History is off');
  });

  test('it says plainly when it cannot find what you mean, and changes nothing', () => {
    const s = week();
    const r = capture(s, 'done with the chemistry lab', T(MON, '10:00'));
    expect(r.ok).toBe(false);
    expect(r.state).toBe(s);
  });
});

describe('adding things', () => {
  test('"I have to do the history reading by thursday" becomes a task with a slot', () => {
    const r = capture(week(), 'I have to do the history reading by thursday', T(MON, '09:40'));
    expect(r.ok).toBe(true);
    const t = r.state.tasks.find((x) => x.title === 'History reading')!;
    expect(t.due).toBe(THU);
    expect(t.category).toBe('study');
    expect(r.message).toMatch(/^Added "History reading", due Thursday\. First slot: /);
  });

  test('study is offered a free period inside school, so it lands there', () => {
    const r = capture(week(T(MON, '09:40')), 'quick vocab test revision by tuesday', T(MON, '09:40'));
    const b = r.state.blocks.find((x) => x.label === 'Vocab test revision' && x.start < T(TUE, '00:00'))!;
    expect(b.parentId).toBe('anchor:school:' + MON);
  });

  test('"gym at 6" is a fixed block this evening and everything else moves around it', () => {
    const s = week(T(MON, '15:45'));
    const r = capture(s, 'gym at 6', T(MON, '15:45'));
    expect(r.ok).toBe(true);
    expect(span(named(r.state, 'Gym'))).toBe('18:00-19:00');
    expect(r.message).toBe('Gym is set for today at 6:00 pm. The rest moved around it.');
    const clash = blocksOn(r.state, MON).filter((b) => b.kind === 'task' && b.start < T(MON, '19:00') && b.end > T(MON, '18:00'));
    expect(clash).toEqual([]);
  });

  test('"dentist tomorrow at 4pm for 1h" lands on tomorrow only', () => {
    const r = capture(week(), 'dentist tomorrow at 4pm for 1h', T(MON, '09:40'));
    expect(span(named(r.state, 'Dentist', TUE))).toBe('16:00-17:00');
    expect(named(r.state, 'Dentist', MON)).toBeUndefined();
  });

  test('"I have to do the worksheet now" starts at this minute', () => {
    const r = capture(week(T(MON, '16:40')), 'I have to revise for the essay now for 30 minutes', T(MON, '16:42'));
    expect(r.ok).toBe(true);
    expect(span(named(r.state, 'Revise for essay'))).toBe('16:45-17:15');
    expect(r.message).toContain('starts now');
  });
});

describe('what school does not allow', () => {
  test('"gym at 1" is refused: you are in a lesson then, and it says so', () => {
    const s = week(T(MON, '09:40'));
    const r = capture(s, 'gym at 1:30pm', T(MON, '09:40'));
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/^Gym cannot go there\. You are in History then, from 1:00 pm to 2:00 pm\. The closest times that work today are /);
    expect(r.state).toBe(s);
  });

  test('"gym at 12:15" is refused too: free periods in school are for study, with the earliest time that works', () => {
    const r = capture(week(T(MON, '09:40')), 'gym at 12:15 for 30 min', T(MON, '09:40'));
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/^Gym cannot go there\. That is during School, which ends at 3:30 pm\. The earliest outside it is 3:50 pm\. The closest times that work today are 3:50 pm/);
  });

  test('"project work at 12:15" is accepted, as study placed in the free period', () => {
    const r = capture(week(T(MON, '09:40')), 'project work at 12:15 for 30 min', T(MON, '09:40'));
    expect(r.ok).toBe(true);
    expect(r.message).toContain('is set for today at 12:15 pm, in a free period at School');
    const b = named(r.state, 'Project work')!;
    expect(b.parentId).toBe('anchor:school:' + MON);
  });

  test('"do gym now" in the middle of a lesson is refused', () => {
    const r = capture(week(T(MON, '10:00')), 'I have to go gym now', T(MON, '10:00'));
    expect(r.ok).toBe(false);
    expect(r.message).toContain('cannot start now');
  });

  test('after school, the gym is fine', () => {
    const r = capture(week(T(MON, '16:00')), 'gym at 5:30pm', T(MON, '16:00'));
    expect(r.ok).toBe(true);
  });
});

describe('undo', () => {
  test('puts the plan back exactly as it was', () => {
    const s = week(T(MON, '15:45'));
    const r = capture(s, 'gym at 6', T(MON, '15:45'));
    expect(named(r.state, 'Gym')).toBeDefined();
    const back = undo(r.state, T(MON, '15:45'));
    expect(named(back, 'Gym')).toBeUndefined();
    expect(back.tasks).toEqual(s.tasks);
    expect(back.anchors).toEqual(s.anchors);
    expect(back.undo).toBe('');
  });

  test('a refused sentence leaves nothing to undo', () => {
    const r = capture(week(), 'gym at 1:30pm', T(MON, '09:40'));
    expect(r.state.undo).toBe('');
  });

  test('undoing a finished task reopens it', () => {
    const s = week();
    const r = capture(s, 'done with the maths worksheet', T(MON, '10:00'));
    const back = undo(r.state, T(MON, '10:00'));
    expect(back.tasks.find((t) => t.title === 'Maths worksheet')!.status).toBe('todo');
  });
});

describe('speed', () => {
  test('a sentence re-plans a two-week school calendar in well under a second', () => {
    const s = week();
    const t = performance.now();
    for (let i = 0; i < 10; i++) capture(s, 'maths ran 15 over', T(MON, '09:10'));
    expect((performance.now() - t) / 10).toBeLessThan(100);
  });
});
