import { describe, expect, test } from 'bun:test';
import { ENGLISH, GUITAR, MATHS, MON, RULES, SCHOOL, TUE, WED, at } from './fixtures.ts';
import { CHECK_INS_PER_DAY, alertsFor } from './alerts.ts';
import {
  addHomework,
  approveTomorrow,
  cancel,
  currentBlock,
  emptyState,
  finish,
  freshStart,
  reflow,
  runOver,
  tomorrow,
  weekSpent,
} from './state.ts';
import { clock } from './time.ts';
import type { Block } from './types.ts';
import type { State } from './state.ts';

const T = (day: number, hhmm: string) => at(day, Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3)));
const blocksOn = (s: State, day: number) => s.blocks.filter((b) => b.start >= T(day, '00:00') && b.start < T(day + 1, '00:00'));
const label = (s: State, name: string, day = MON) => blocksOn(s, day).find((b) => b.label === name);
const spanOf = (b?: Block) => (b ? `${clock(b.start)}-${clock(b.end)}` : 'none');

/** No two blocks of any kind may share a minute, whatever the day did. */
function expectNoOverlap(s: State) {
  const sorted = [...s.blocks].sort((a, b) => a.start - b.start);
  for (let i = 1; i < sorted.length; i++) {
    const [a, b] = [sorted[i - 1], sorted[i]];
    if (b.start < a.end) throw new Error(`${a.label} ${clock(a.start)}-${clock(a.end)} overlaps ${b.label} ${clock(b.start)}-${clock(b.end)}`);
  }
}

function start(): State {
  let s = emptyState(RULES);
  s = { ...s, anchors: [MATHS, ENGLISH] };
  s = addHomework(s, { title: 'Worksheet', subject: 'Maths', due: TUE, size: 'medium' }, T(MON, '06:00'));
  s = addHomework(s, { title: 'Essay', subject: 'English', due: WED, size: 'big' }, T(MON, '06:00'));
  return s;
}

describe('one-tap "running over"', () => {
  test('stretches what is running and moves everything after it, with the reason', () => {
    const s0 = start();
    const before = label(s0, 'Worksheet')!;
    const mid = T(MON, '09:40'); // in Maths
    expect(currentBlock(s0.blocks, mid)!.label).toBe('Maths');

    const s1 = runOver(s0, mid, 30);
    // English is fixed and does not move: Maths can only use the gap before it.
    expect(spanOf(label(s1, 'Maths'))).toBe('09:00-10:15');
    expect(label(s1, 'Maths')!.reason).toContain('ran 30 minutes over');
    expect(spanOf(label(s1, 'English'))).toBe('10:15-11:15');
    expect(s1.notes.join(' ')).toContain('Maths runs into English, which still starts on time.');
    expectNoOverlap(s1);
    expect(label(s1, 'Worksheet')!.start).toBeGreaterThanOrEqual(before.start);
  });

  test('is one function call and takes well under a second', () => {
    const s0 = start();
    const t = performance.now();
    for (let i = 0; i < 20; i++) runOver(s0, T(MON, '09:40'), 15);
    expect((performance.now() - t) / 20).toBeLessThan(50);
  });

  test('a task in progress that runs over becomes locked and later work moves', () => {
    let s = start();
    const ws = label(s, 'Worksheet')!;
    const mid = ws.start + 10;
    s = runOver(s, mid, 30);
    const run = label(s, 'Worksheet')!;
    expect(run.locked).toBe(true);
    expect(run.end).toBe(ws.end + 30);
    const essay = label(s, 'Essay')!;
    expect(essay.start).toBeGreaterThanOrEqual(run.end);
    expect(essay.reason).toBe('Moved because Worksheet ran 30 minutes over.');
    expectNoOverlap(s);
  });

  test('tapping twice stacks the overrun, and tapping in a free gap just re-plans', () => {
    let s = start();
    const mid = T(MON, '09:40');
    s = runOver(runOver(s, mid, 10), mid, 10);
    expect(spanOf(label(s, 'Maths'))).toBe('09:00-10:15'); // 10:20 asked, English holds 10:15
    expectNoOverlap(s);
    const free = runOver(start(), T(MON, '07:10'), 15);
    expect(free.blocks.length).toBeGreaterThan(0);
  });
});

describe('finishing, cancelling, starting fresh', () => {
  test('done work stays done and is counted once', () => {
    let s = start();
    const ws = label(s, 'Worksheet')!;
    s = finish(s, ws.id, ws.end);
    expect(s.tasks.find((t) => t.title === 'Worksheet')!.status).toBe('done');
    expect(label(s, 'Worksheet')!.locked).toBe(true);
    expect(blocksOn(s, MON).filter((b) => b.label === 'Worksheet')).toHaveLength(1);
    expect(blocksOn(s, TUE).some((b) => b.label === 'Worksheet')).toBe(false);
  });

  test('finishing a class early opens the day up', () => {
    const s0 = start();
    const maths = label(s0, 'Maths')!;
    const s1 = finish(s0, maths.id, T(MON, '09:30'));
    expect(spanOf(label(s1, 'Maths'))).toBe('09:00-09:30');
  });

  test('a cancelled class is gone and the work moves earlier', () => {
    const s0 = start();
    const english = label(s0, 'English')!;
    const s1 = cancel(s0, english.id, T(MON, '08:00'));
    expect(label(s1, 'English')).toBeUndefined();
    expect(label(s1, 'Worksheet')!.start).toBeLessThan(label(s0, 'Worksheet')!.start);
    expect(label(s1, 'Worksheet')!.reason).toBe('Moved because English was cancelled.');
    expectNoOverlap(s1);
  });

  test('a wrecked afternoon is rebuilt from now, with nothing marked missed', () => {
    const s0 = start();
    const late = T(MON, '19:00');
    const s1 = freshStart(s0, late);
    for (const b of s1.blocks.filter((x) => x.kind === 'task' && x.start < late)) throw new Error(`placed in the past: ${b.label}`);
    const rest = blocksOn(s1, MON).filter((b) => b.kind === 'task');
    expect(rest.every((b) => b.start >= late)).toBe(true);
    expect(JSON.stringify(s1.blocks)).not.toMatch(/overdue|late|missed|failed/i);
    expectNoOverlap(s1);
    // Everything still needing time is somewhere in today or tomorrow.
    const minutes = [...s1.blocks].filter((b) => b.kind === 'task').reduce((n, b) => n + (b.end - b.start), 0);
    expect(minutes).toBeGreaterThanOrEqual(90);
  });

  test('a task missed earlier rolls forward quietly', () => {
    const s0 = start();
    const ws = label(s0, 'Worksheet')!;
    const s1 = reflow(s0, ws.end + 20); // the slot passed untouched
    expect(label(s1, 'Worksheet')!.reason).toBe('Rolled forward from earlier. Nothing is lost.');
    expectNoOverlap(s1);
  });
});

describe('the planned week', () => {
  test('a reason stays put across saves until the block moves again', () => {
    let s = start();
    s = runOver(s, label(s, 'Worksheet')!.start + 10, 30);
    const why = label(s, 'Essay')!.reason;
    expect(why).toContain('Moved because');
    const later = reflow(s, label(s, 'Worksheet')!.start + 20); // time passes, nothing changes
    expect(label(later, 'Essay')!.reason).toBe(why);
  });

  test('is a pure function of the inputs: throwing the blocks away changes nothing', () => {
    const s0 = start();
    const rebuilt = reflow({ ...s0, blocks: [] }, T(MON, '06:00'));
    expect(rebuilt.blocks.map((b) => b.id)).toEqual(s0.blocks.map((b) => b.id));
    expect(rebuilt.blocks.map((b) => [b.start, b.end])).toEqual(s0.blocks.map((b) => [b.start, b.end]));
  });

  test('goal progress comes from what was done this week', () => {
    let s = { ...start(), goals: [GUITAR] };
    s = reflow(s, T(MON, '17:00'));
    const g = label(s, 'Guitar')!;
    expect(g).toBeDefined();
    s = finish(s, g.id, g.end);
    expect(weekSpent(s, MON).guitar).toBe(g.end - g.start);
  });

  test('tomorrow is what the night-before preview shows, without sleep or the wake-up routine', () => {
    const s = reflow(start(), T(MON, '20:00'));
    const next = tomorrow(s, T(MON, '20:00'));
    expect(next.length).toBeGreaterThan(0);
    expect(next.every((b) => b.start >= T(TUE, '07:00') && b.sourceId !== 'sleep')).toBe(true);
    expect(approveTomorrow(s, T(MON, '20:00')).approvedDay).toBe(MON);
  });
});

describe('notifications', () => {
  const s = { ...reflow(start(), T(MON, '06:00')) };
  const alerts = alertsFor(s.blocks, s.anchors, s.rules, T(MON, '06:00'));

  test('ask "Any homework?" once after a run of back-to-back classes', () => {
    // Maths ends 10:00 and English starts 10:15: one question, after English.
    const hw = alerts.filter((a) => a.tag.startsWith('homework:') && a.at < T(TUE, '00:00'));
    expect(hw).toHaveLength(1);
    expect(hw[0].title).toBe('English is over');
    expect(hw[0].actions).toEqual(['Yes', 'No']);
  });

  test('offer +15 / +30 / Done when work ends, silently', () => {
    const still = alerts.find((a) => a.tag.startsWith('still:'))!;
    expect(still.actions).toEqual(['+15', '+30', 'Done']);
    expect(still.silent).toBe(true);
  });

  test('cap the questions in a day so the app is not muted', () => {
    const many = [1, 2, 3, 4, 5, 6, 7, 8].reduce(
      (acc, i) => addHomework(acc, { title: `Task ${i}`, subject: '', due: TUE, size: 'quick' }, T(MON, '06:00')),
      s,
    );
    const a = alertsFor(many.blocks, many.anchors, many.rules, T(MON, '06:00')).filter(
      (x) => x.at < T(TUE, '00:00') && (x.tag.startsWith('homework:') || x.tag.startsWith('still:')),
    );
    expect(a.length).toBeLessThanOrEqual(CHECK_INS_PER_DAY);
  });

  test('send one preview the night before, with a single button', () => {
    const p = alerts.find((a) => a.tag === `preview:${MON}`)!;
    expect(p.at).toBe(T(MON, '20:30'));
    expect(p.actions).toEqual(['Looks good']);
  });

  test('never schedule anything in the past, and sort by time', () => {
    const later = alertsFor(s.blocks, s.anchors, s.rules, T(MON, '12:00'));
    expect(later.every((a) => a.at > T(MON, '12:00'))).toBe(true);
    expect(later.map((a) => a.at)).toEqual([...later.map((a) => a.at)].sort((a, b) => a - b));
  });
});

describe('a bad Tuesday', () => {
  test('the app has a plan for Wednesday that is lighter, not a pile of red', () => {
    let s = emptyState(RULES);
    s = { ...s, anchors: [SCHOOL] };
    for (const i of [1, 2, 3, 4, 5]) s = addHomework(s, { title: `HW ${i}`, subject: '', due: TUE, size: 'big' }, T(MON, '06:00'));
    s = reflow(s, T(TUE, '16:00'));
    s = freshStart(s, T(TUE, '21:00'));
    const wed = blocksOn(s, WED).filter((b) => b.kind === 'task');
    expect(wed.length).toBeGreaterThan(0);
    expect(s.blocks.find((b) => b.sourceId === 'sleep' && b.start === T(TUE, '23:00'))).toBeDefined();
    expectNoOverlap(s);
    expect(JSON.stringify(s)).not.toMatch(/overdue|missed|failed/i);
  });
});
