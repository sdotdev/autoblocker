import { describe, expect, test } from 'bun:test';
import { MON, RULES, SCHOOL_DAY, TUE, WED, at, task } from './fixtures.ts';
import { plan } from './plan.ts';
import { alertsFor } from './alerts.ts';
import { cancel, currentBlock, emptyState, finish, reflow, runOver, type State } from './state.ts';
import { clock } from './time.ts';
import type { Anchor, Block } from './types.ts';

const T = (day: number, hhmm: string) => at(day, Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3)));
const span = (b?: Block) => (b ? `${clock(b.start)}-${clock(b.end)}` : 'none');
const byLabel = (blocks: Block[], label: string, day = MON) =>
  blocks.find((b) => b.label === label && b.start >= T(day, '00:00') && b.start < T(day + 1, '00:00'));
const top = (blocks: Block[]) => blocks.filter((b) => !b.parentId);
const inside = (blocks: Block[], parent: Block) => blocks.filter((b) => b.parentId === parent.id);

/** Top-level blocks never overlap; what sits inside a block stays inside it and never overlaps its siblings. */
function expectNested(blocks: Block[]) {
  const sorted = [...top(blocks)].sort((a, b) => a.start - b.start);
  for (let i = 1; i < sorted.length; i++) expect(sorted[i].start).toBeGreaterThanOrEqual(sorted[i - 1].end);
  for (const parent of blocks.filter((b) => b.container)) {
    const kids = inside(blocks, parent).sort((a, b) => a.start - b.start);
    for (const k of kids) {
      expect(k.start).toBeGreaterThanOrEqual(parent.start);
      expect(k.end).toBeLessThanOrEqual(parent.end);
    }
    // Lessons, tasks and goals are busy; a free period is only a place they may sit.
    const busy = kids.filter((k) => k.kind !== 'free');
    for (let i = 1; i < busy.length; i++) expect(busy[i].start).toBeGreaterThanOrEqual(busy[i - 1].end);
  }
}

const run = (over: Partial<Anchor> = {}, tasks = [] as ReturnType<typeof task>[], now = T(MON, '07:30'), ctx = {}) =>
  plan(MON, RULES, tasks, now, { anchors: [{ ...SCHOOL_DAY, ...over }], ...ctx });

describe('School with lessons inside', () => {
  const p = run();
  const school = byLabel(p.blocks, 'School')!;

  test('is one block with its lessons and free periods nested inside', () => {
    expect(school.container).toBe(true);
    expect(span(school)).toBe('08:30-15:30');
    expect(inside(p.blocks, school).filter((b) => b.kind === 'lesson').map((b) => `${b.label} ${span(b)}`)).toEqual([
      'Maths 08:30-09:30',
      'English 09:45-10:45',
      'Science 11:00-12:00',
      'History 13:00-14:00',
      'Art 14:15-15:15',
    ]);
    expect(inside(p.blocks, school).filter((b) => b.kind === 'free').map(span)).toEqual([
      '09:30-09:45',
      '10:45-11:00',
      '12:00-13:00',
      '14:00-14:15',
      '15:15-15:30',
    ]);
    expectNested(p.blocks);
  });

  test('the lessons are fixed and every block says why', () => {
    for (const b of inside(p.blocks, school).filter((x) => x.kind === 'lesson')) expect(b.locked).toBe(true);
    expect(byLabel(p.blocks, 'Maths')!.reason).toBe('Maths is a fixed lesson inside School.');
    expect(inside(p.blocks, school).find((b) => b.kind === 'free')!.reason).toContain('Only study fits here');
  });

  test('travel and relax time still wrap the whole of school', () => {
    expect(span(byLabel(p.blocks, 'Travel to School'))).toBe('08:10-08:30');
    expect(span(byLabel(p.blocks, 'Relax'))).toBe('15:50-16:20');
  });

  test('a day with one lesson only has the free time that is really free', () => {
    const q = run({ lessons: [{ id: 'maths', title: 'Maths', startMin: 8 * 60 + 30, endMin: 9 * 60 + 30 }] });
    const s = byLabel(q.blocks, 'School')!;
    expect(inside(q.blocks, s).filter((b) => b.kind === 'free').map(span)).toEqual(['09:30-15:30']);
  });

  test('a lesson that only some days has its own days', () => {
    const q = plan(TUE, RULES, [], T(TUE, '07:30'), {
      anchors: [{ ...SCHOOL_DAY, lessons: [{ id: 'art', title: 'Art', days: [1], startMin: 14 * 60 + 15, endMin: 15 * 60 + 15 }, ...SCHOOL_DAY.lessons!.slice(0, 1)] }],
    });
    expect(byLabel(q.blocks, 'Art', TUE)).toBeUndefined();
    expect(byLabel(q.blocks, 'Maths', TUE)).toBeDefined();
  });
});

describe('what may use a free period', () => {
  test('study fits inside school, in the free periods, and says it is inside it', () => {
    const p = run({}, [task('worksheet', TUE, { size: 'quick', title: 'Maths worksheet' }), task('essay', WED, { size: 'medium', title: 'Essay' })]);
    const school = byLabel(p.blocks, 'School')!;
    const placed = inside(p.blocks, school).filter((b) => b.kind === 'task');
    expect(placed.length).toBe(2);
    const free = inside(p.blocks, school).filter((b) => b.kind === 'free');
    for (const b of placed) expect(free.some((f) => b.start >= f.start && b.end <= f.end)).toBe(true);
    expectNested(p.blocks);
  });

  test('the gym does not: personal things wait until school is over', () => {
    const p = run({}, [task('gym', TUE, { title: 'Gym', category: 'personal', size: 'medium' })]);
    const gym = byLabel(p.blocks, 'Gym')!;
    expect(gym.start).toBeGreaterThanOrEqual(T(MON, '16:20'));
    expect(gym.parentId).toBeUndefined();
    expectNested(p.blocks);
  });

  test('when only school time is left, a personal task says why it waits', () => {
    // Everything after school is taken by a late shift, so the only gaps are inside school.
    const late: Anchor = { id: 'shift', title: 'Shift', days: [1], startMin: 15 * 60 + 30, endMin: 22 * 60, travelBefore: 0, travelAfter: 0, type: 'work' };
    const p = plan(MON, RULES, [task('gym', TUE, { title: 'Gym', category: 'personal', size: 'medium' })], T(MON, '07:30'), {
      anchors: [SCHOOL_DAY, late],
    });
    expect(byLabel(p.blocks, 'Gym')).toBeUndefined();
    expect(p.deferred[0].reason).toBe('Free periods in school are for study, so this waits until you are out.');
  });

  test('"anything" lets a personal task use a free period too', () => {
    const p = run({ inside: 'any' }, [task('gym', TUE, { title: 'Walk', category: 'personal', size: 'medium' })]);
    const school = byLabel(p.blocks, 'School')!;
    expect(byLabel(p.blocks, 'Walk')!.parentId).toBe(school.id);
  });

  test('"busy" means nothing fits inside at all', () => {
    const p = run({ inside: 'busy' }, [task('hw', TUE, { size: 'quick' })]);
    const school = byLabel(p.blocks, 'School')!;
    expect(inside(p.blocks, school).some((b) => b.kind === 'free' || b.kind === 'task')).toBe(false);
    expect(byLabel(p.blocks, 'hw')!.start).toBeGreaterThanOrEqual(T(MON, '16:20'));
  });
});

describe('overruns and cancellations on a lesson', () => {
  test('a lesson that runs over eats the free period after it, not the next lesson', () => {
    const p = run({}, [], T(MON, '10:30'), { extensions: { [`english@${MON}`]: 10 } });
    expect(span(byLabel(p.blocks, 'English'))).toBe('09:45-10:55');
    expect(byLabel(p.blocks, 'Science')!.start).toBe(T(MON, '11:00')); // unmoved
    const school = byLabel(p.blocks, 'School')!;
    expect(inside(p.blocks, school).filter((b) => b.kind === 'free').map(span)).not.toContain('10:45-11:00');
    expectNested(p.blocks);
  });

  test('a lesson that runs into the next one says so and the next still starts on time', () => {
    const p = run({}, [], T(MON, '09:00'), { extensions: { [`maths@${MON}`]: 30 } });
    expect(span(byLabel(p.blocks, 'Maths'))).toBe('08:30-09:45');
    expect(p.notes.join(' ')).toContain('Maths runs into English, which still starts on time.');
  });

  test('a cancelled lesson becomes free time inside school', () => {
    const p = run({}, [], T(MON, '07:30'), { cancelled: [`science@${MON}`] });
    expect(byLabel(p.blocks, 'Science')).toBeUndefined();
    const school = byLabel(p.blocks, 'School')!;
    expect(inside(p.blocks, school).filter((b) => b.kind === 'free').map(span)).toContain('10:45-13:00');
    expectNested(p.blocks);
  });
});

describe('events on the day', () => {
  function start(): State {
    return { ...emptyState(RULES), anchors: [SCHOOL_DAY] };
  }

  test('"running over" in a lesson extends that lesson, not School', () => {
    const s = reflow(start(), T(MON, '07:30'));
    const maths = byLabel(s.blocks, 'Maths')!;
    expect(currentBlock(s.blocks, T(MON, '09:00'))!.label).toBe('Maths');
    const s2 = runOver(s, T(MON, '09:00'), 10);
    expect(span(byLabel(s2.blocks, 'Maths'))).toBe('08:30-09:40');
    expect(byLabel(s2.blocks, 'School')!.reason).toContain('is fixed');
    expect(maths.id).toBe(byLabel(s2.blocks, 'Maths')!.id);
  });

  test('inside a free period nothing is "running", so the tap just re-plans', () => {
    const s = reflow(start(), T(MON, '07:30'));
    expect(currentBlock(s.blocks, T(MON, '12:30'))).toBeUndefined();
    const s2 = runOver(s, T(MON, '12:30'), 15);
    expect(span(byLabel(s2.blocks, 'History'))).toBe('13:00-14:00');
  });

  test('cancelling and finishing a lesson early both work', () => {
    const s = reflow(start(), T(MON, '07:30'));
    const sci = byLabel(s.blocks, 'Science')!;
    const cancelled = cancel(s, sci.id, T(MON, '08:00'));
    expect(byLabel(cancelled.blocks, 'Science')).toBeUndefined();
    const early = finish(s, sci.id, T(MON, '11:40'));
    expect(span(byLabel(early.blocks, 'Science'))).toBe('11:00-11:40');
  });

  test('a one-off event only happens on its day', () => {
    const dentist: Anchor = { id: 'dentist', title: 'Dentist', days: [], date: TUE, startMin: 16 * 60, endMin: 17 * 60, travelBefore: 15, travelAfter: 15, type: 'other' };
    const mon = plan(MON, RULES, [], T(MON, '07:30'), { anchors: [dentist] });
    const tue = plan(TUE, RULES, [], T(TUE, '07:30'), { anchors: [dentist] });
    expect(byLabel(mon.blocks, 'Dentist')).toBeUndefined();
    expect(span(byLabel(tue.blocks, 'Dentist', TUE))).toBe('16:00-17:00');
  });

  test('homework check-ins follow each lesson, merging ones back to back', () => {
    const s = reflow(start(), T(MON, '07:30'));
    const a = alertsFor(s.blocks, s.anchors, s.rules, T(MON, '07:30')).filter((x) => x.tag.startsWith('homework:') && x.at < T(TUE, '00:00'));
    // Maths, English and Science are 15 minutes apart: one question, after the last of them.
    // History and Art are another run. Lunch sits between the two.
    expect(a.map((x) => x.title)).toEqual(['Science is over', 'Art is over']);
  });
});
