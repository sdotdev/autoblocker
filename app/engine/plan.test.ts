import { describe, expect, test } from 'bun:test';
import { ENGLISH, GUITAR, MATHS, MON, RULES, SCHOOL, THU, TUE, WED, at, task } from './fixtures.ts';
import { activeDay, plan, planRange } from './plan.ts';
import { clock, civilFromDays, daysFromCivil, formatDay, parseDay, weekday } from './time.ts';
import type { Block, DayPlan } from './types.ts';

const T = (day: number, hhmm: string) => at(day, Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3)));
const span = (b: Block) => `${clock(b.start)}-${clock(b.end)}`;
const find = (p: DayPlan, id: string) => p.blocks.find((b) => b.sourceId === id);
const tasksOf = (p: DayPlan) => p.blocks.filter((b) => b.kind === 'task');

/** The invariants every plan must keep, whatever went wrong with the day. */
function expectSound(p: DayPlan, lightsOut = T(p.day, '23:00')) {
  const sorted = [...p.blocks].sort((a, b) => a.start - b.start);
  expect(p.blocks).toEqual(sorted);
  for (const b of p.blocks) {
    expect(b.end).toBeGreaterThan(b.start);
    expect(b.reason).not.toBe('');
  }
  // Only a task, goal or elastic buffer may overlap nothing; anchors win ties by
  // having been placed first, so no two blocks of any kind may overlap.
  for (let i = 1; i < sorted.length; i++) expect(sorted[i].start).toBeGreaterThanOrEqual(sorted[i - 1].end);
  // Sleep ends at the next wake and starts at lights-out, or later if the person is up.
  const sleep = p.blocks.find((b) => b.sourceId === 'sleep')!;
  expect(sleep.end).toBe(T(p.day, '07:00') + 1440);
  expect(sleep.start).toBeGreaterThanOrEqual(lightsOut);
  for (const b of p.blocks) if (b.sourceId !== 'sleep') expect(b.end).toBeLessThanOrEqual(sleep.start);
}

describe('time', () => {
  test('civil dates round trip and the weekday is right', () => {
    expect(formatDay(parseDay('2026-11-30'))).toBe('2026-11-30');
    expect(weekday(parseDay('2026-11-30'))).toBe(1); // Monday
    expect(weekday(parseDay('1970-01-01'))).toBe(4); // Thursday
    for (const d of [-800, 0, 59, 20_000, 20_422]) {
      const { y, m, d: dd } = civilFromDays(d);
      expect(daysFromCivil(y, m, dd)).toBe(d);
    }
  });
  test('before the wake time it is still last night', () => {
    expect(activeDay(T(TUE, '01:00'), RULES)).toBe(MON);
    expect(activeDay(T(TUE, '07:00'), RULES)).toBe(TUE);
  });
});

describe('an ordinary day', () => {
  const p = plan(MON, RULES, [], T(MON, '06:00'), { anchors: [SCHOOL] });

  test('is built around the anchor, with travel, relax, wind-down and sleep', () => {
    expectSound(p);
    expect(p.blocks.map((b) => `${b.label} ${span(b)}`)).toEqual([
      'Wake up 07:00-07:30',
      'Travel to School 08:10-08:30',
      'School 08:30-15:30',
      'Travel from School 15:30-15:50',
      'Relax 15:50-16:20',
      'Wind down 22:15-23:00',
      'Sleep 23:00-07:00',
    ]);
  });

  test('anchors and sleep are locked, and every block has a reason', () => {
    expect(find(p, 'school')!.locked).toBe(true);
    expect(find(p, 'sleep')!.locked).toBe(true);
    expect(find(p, 'sleep')!.reason).toContain('8 hours');
  });

  test('a weekend has no school', () => {
    const sat = plan(MON + 5, RULES, [], T(MON + 5, '06:00'), { anchors: [SCHOOL] });
    expect(find(sat, 'school')).toBeUndefined();
    expect(find(sat, 'relax')).toBeUndefined();
    expectSound(sat);
  });

  test('is deterministic', () => {
    const again = plan(MON, RULES, [], T(MON, '06:00'), { anchors: [SCHOOL] });
    expect(again).toEqual(p);
  });
});

describe('three homework items on one night', () => {
  const tasks = [
    task('essay', WED, { size: 'big', title: 'English essay' }),
    task('vocab', TUE, { size: 'quick', title: 'French vocab' }),
    task('worksheet', TUE, { size: 'medium', title: 'Maths worksheet' }),
  ];
  const p = plan(MON, RULES, tasks, T(MON, '15:30'), { anchors: [SCHOOL] });

  test('go in due date order, then size, after relax time', () => {
    expectSound(p);
    expect(tasksOf(p).map((b) => `${b.label} ${span(b)}`)).toEqual([
      'Maths worksheet 16:20-16:50',
      'French vocab 16:50-17:05',
      'English essay 17:05-18:05',
    ]);
    expect(p.deferred).toEqual([]);
  });

  test('say why each one is where it is', () => {
    expect(find(p, 'worksheet')!.reason).toBe('Due tomorrow. 30 min in your first free gap.');
    expect(find(p, 'essay')!.reason).toContain('Due Wednesday');
  });

  test('a long block is followed by a short break', () => {
    const more = [...tasks, task('read', WED, { size: 'quick' })];
    const q = plan(MON, RULES, more, T(MON, '15:30'), { anchors: [SCHOOL] });
    const essay = find(q, 'essay')!;
    const read = find(q, 'read')!;
    expect(read.start - essay.end).toBe(10);
  });

  test('a task longer than an hour is split into sessions', () => {
    const q = plan(MON, RULES, [task('project', TUE, { estMin: 100 })], T(MON, '15:30'), { anchors: [SCHOOL] });
    expect(tasksOf(q).map((b) => b.label)).toEqual(['project (1/2)', 'project (2/2)']);
    expect(tasksOf(q).reduce((s, b) => s + (b.end - b.start), 0)).toBeGreaterThanOrEqual(100);
  });
});

describe('running over by 30 minutes', () => {
  const tasks = [task('worksheet', TUE), task('vocab', TUE, { size: 'quick' })];
  const before = plan(MON, RULES, tasks, T(MON, '15:00'), { anchors: [SCHOOL] });
  const after = plan(MON, RULES, tasks, T(MON, '15:20'), {
    anchors: [SCHOOL],
    extensions: { [`school@${MON}`]: 30 },
    previous: before.blocks,
    cause: 'school ran 30 minutes over',
  });

  test('the anchor grows and everything after it slides', () => {
    expectSound(after);
    expect(span(find(after, 'school')!)).toBe('08:30-16:00');
    expect(span(find(after, 'relax')!)).toBe('16:20-16:50');
    expect(tasksOf(after)[0].start).toBe(T(MON, '16:50'));
    expect(find(after, 'school')!.reason).toContain('ran 30 minutes over');
  });

  test('moved tasks carry the cause in plain words', () => {
    for (const b of tasksOf(after)) expect(b.reason).toBe('Moved because school ran 30 minutes over.');
  });

  test('a big overrun still leaves sleep alone and pushes the rest to tomorrow', () => {
    const p = plan(MON, RULES, [task('a', TUE, { size: 'big' }), task('b', TUE, { size: 'big' })], T(MON, '15:20'), {
      anchors: [SCHOOL],
      extensions: { [`school@${MON}`]: 360 },
    });
    expectSound(p);
    expect(p.deferred.length).toBeGreaterThan(0);
    expect(p.notes.join(' ')).toContain('Sleep stays protected');
  });
});

describe('too much for one night', () => {
  const heap = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => task(id, TUE, { size: 'big' }));
  const p = plan(MON, RULES, heap, T(MON, '15:30'), { anchors: [SCHOOL] });

  test('buffers shrink first, then relax time, then tasks move on', () => {
    expectSound(p);
    expect(find(p, 'winddown')!.shrunk).toBe(true);
    expect(find(p, 'relax')!.shrunk).toBe(true);
    expect(find(p, 'school')!.shrunk).toBeUndefined();
    expect(p.deferred.length).toBeGreaterThan(0);
    expect(p.deferred.every((d) => d.why === 'full')).toBe(true);
  });

  test('sleep is never cut, whatever else gives way', () => {
    const sleep = find(p, 'sleep')!;
    expect(span(sleep)).toBe('23:00-07:00');
  });

  test('what moved is said once, without alarm', () => {
    expect(p.notes[0]).toMatch(/moved to tomorrow\. Sleep stays protected\./);
    expect(JSON.stringify(p)).not.toMatch(/overdue|late|missed|failed/i);
  });

  test('the leftovers roll into tomorrow and say so', () => {
    const [today, tomorrow] = planRange(MON, 2, RULES, heap, T(MON, '15:30'), { anchors: [SCHOOL] });
    const left = today.deferred.map((d) => d.taskId);
    expect(left.length).toBeGreaterThan(0);
    const next = tasksOf(tomorrow);
    for (const id of left) {
      const b = next.find((x) => x.sourceId === id)!;
      expect(b).toBeDefined();
      expect(b.reason).toBe('Carried over from an earlier day. Nothing is lost.');
    }
    // Nothing is placed twice or lost.
    const total = [...tasksOf(today), ...next].reduce((s, b) => s + (b.end - b.start), 0);
    expect(total).toBeGreaterThanOrEqual(6 * 60);
  });
});

describe('a cancelled class', () => {
  const classes = [MATHS, ENGLISH];
  const tasks = [task('worksheet', TUE), task('vocab', TUE, { size: 'quick' })];
  const full = plan(MON, RULES, tasks, T(MON, '06:00'), { anchors: classes });
  const gone = plan(MON, RULES, tasks, T(MON, '07:30'), {
    anchors: classes,
    cancelled: [`english@${MON}`],
    previous: full.blocks,
    cause: 'English was cancelled',
  });

  test('its block disappears and the day frees up', () => {
    expectSound(gone);
    expect(find(gone, 'english')).toBeUndefined();
    expect(find(gone, 'maths')).toBeDefined();
    expect(tasksOf(gone)[0].start).toBeLessThan(tasksOf(full)[0].start);
  });

  test('work moves earlier and says why', () => {
    expect(tasksOf(gone)[0].reason).toBe('Moved because English was cancelled.');
  });
});

describe('a late finish', () => {
  const tasks = [task('worksheet', TUE), task('essay', WED, { size: 'big' })];

  test('after wind-down has begun, work moves on and sleep holds', () => {
    const p = plan(MON, RULES, tasks, T(MON, '22:30'), { anchors: [SCHOOL] });
    expectSound(p);
    expect(tasksOf(p)).toEqual([]);
    expect(p.deferred.map((d) => d.taskId).sort()).toEqual(['essay', 'worksheet']);
    expect(span(find(p, 'sleep')!)).toBe('23:00-07:00');
  });

  test('past lights-out sleep starts now and the plan says so', () => {
    const p = plan(MON, RULES, tasks, T(MON, '23:40'), { anchors: [SCHOOL] });
    expectSound(p);
    expect(find(p, 'sleep')!.start).toBe(T(MON, '23:40'));
    expect(p.notes.join(' ')).toContain('Past lights-out');
  });

  test('a task still running at night holds its place and others wait', () => {
    const running: Block = {
      id: 'task:worksheet:1:0',
      kind: 'task',
      label: 'worksheet',
      start: T(MON, '20:30'),
      end: T(MON, '21:00'),
      sourceId: 'worksheet',
      locked: true,
      reason: '',
    };
    const p = plan(MON, RULES, tasks, T(MON, '20:50'), {
      anchors: [SCHOOL],
      locked: [running],
      extensions: { [`worksheet@${MON}`]: 30 },
    });
    expectSound(p);
    expect(span(find(p, 'worksheet')!)).toBe('20:30-21:30');
    expect(find(p, 'worksheet')!.locked).toBe(true);
    expect(tasksOf(p).filter((b) => b.sourceId === 'worksheet')).toHaveLength(1);
  });
});

describe('spreading work out', () => {
  test('work due later waits once the day has enough, so a week does not pile on Monday', () => {
    const tasks = [1, 2, 3, 4, 5].map((i) => task(`t${i}`, THU + 7, { size: 'big' }));
    const p = plan(MON, RULES, tasks, T(MON, '15:30'), { anchors: [SCHOOL] });
    const placed = tasksOf(p).reduce((s, b) => s + (b.end - b.start), 0);
    expect(placed).toBeLessThanOrEqual(RULES.dailyTaskCapMin);
    expect(p.deferred.every((d) => d.why === 'spread')).toBe(true);
    expect(p.notes).toEqual([]); // spreading is not news
  });

  test('work due tomorrow ignores the cap', () => {
    const tasks = [1, 2, 3].map((i) => task(`t${i}`, TUE, { size: 'big' }));
    const p = plan(MON, RULES, tasks, T(MON, '15:30'), { anchors: [SCHOOL] });
    expect(tasksOf(p).reduce((s, b) => s + (b.end - b.start), 0)).toBe(180);
  });
});

describe('goals', () => {
  const guitar = { ...GUITAR };

  test('fill leftover room in their preferred part of the day', () => {
    const p = plan(MON, RULES, [], T(MON, '15:30'), { anchors: [SCHOOL], goals: [guitar] });
    expectSound(p);
    const g = find(p, 'guitar')!;
    expect(g.start).toBeGreaterThanOrEqual(T(MON, '17:00'));
    expect(g.reason).toContain('0 min of 2 h 30 min this week');
  });

  test('never take room from homework', () => {
    const heap = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => task(id, TUE, { size: 'big' }));
    const p = plan(MON, RULES, heap, T(MON, '15:30'), { anchors: [SCHOOL], goals: [guitar] });
    expect(find(p, 'guitar')).toBeUndefined();
  });

  test('stop once the week is met, with no streak to break', () => {
    const p = plan(MON, RULES, [], T(MON, '15:30'), {
      anchors: [SCHOOL],
      goals: [guitar],
      spent: { guitar: 150 },
    });
    expect(find(p, 'guitar')).toBeUndefined();
  });

  test('a missed day just makes the next one slightly longer', () => {
    const lean = plan(MON, RULES, [], T(MON, '15:30'), { anchors: [SCHOOL], goals: [guitar], spent: { guitar: 120 } });
    const behind = plan(WED, RULES, [], T(WED, '15:30'), { anchors: [SCHOOL], goals: [guitar], spent: { guitar: 0 } });
    const a = find(lean, 'guitar')!;
    const b = find(behind, 'guitar')!;
    expect(b.end - b.start).toBeGreaterThanOrEqual(a.end - a.start);
  });
});

describe('what is done stays done', () => {
  test('a finished block is never moved or duplicated', () => {
    const done: Block = {
      id: 'task:worksheet:1:0',
      kind: 'task',
      label: 'worksheet',
      start: T(MON, '16:20'),
      end: T(MON, '16:50'),
      sourceId: 'worksheet',
      locked: true,
      reason: 'Done.',
    };
    const p = plan(MON, RULES, [task('worksheet', TUE, { status: 'done', actualMin: 30 }), task('vocab', TUE)], T(MON, '17:00'), {
      anchors: [SCHOOL],
      locked: [done],
    });
    expectSound(p);
    expect(span(find(p, 'worksheet')!)).toBe('16:20-16:50');
    expect(tasksOf(p).filter((b) => b.sourceId === 'worksheet')).toHaveLength(1);
    expect(find(p, 'vocab')!.start).toBeGreaterThanOrEqual(T(MON, '17:00'));
  });

  test('work already begun only needs its remainder', () => {
    const p = plan(MON, RULES, [task('essay', TUE, { size: 'big', actualMin: 40 })], T(MON, '15:30'), { anchors: [SCHOOL] });
    const b = tasksOf(p)[0];
    expect(b.end - b.start).toBe(20);
  });
});
