// plan(day, rules, tasks, now, ctx) -> blocks
//
// A plain, deterministic function: the same inputs always give the same day,
// nothing reads a clock, and nothing here knows about screens or storage.
//
// The steps follow the project plan:
//  1. keep what is done, in progress, or fixed (anchors, sleep)
//  2. place the elastic buffers around the anchors at their normal length
//  3. sort the tasks: due date, then size, then priority
//  4. fill the free gaps, leaving short breaks after long blocks
//  5. if work does not fit, shrink buffers, then relax time, then push the
//     rest to tomorrow
//  6. never touch sleep: push work instead, and say so
//  7. give every block a reason in plain words

import { DAY, at, clock12, dayLabel, dayOf, minuteOf, minutesText, weekday } from './time.ts';
import type { Anchor, Block, Context, DayPlan, Deferral, Goal, Rules, Size, Task } from './types.ts';

export const DEFAULT_MINUTES: Record<Size, number> = { quick: 15, medium: 30, big: 60 };
const SIZE_RANK: Record<Size, number> = { big: 0, medium: 1, quick: 2 };
const MAX_BLOCK = 60;
const LONG_BLOCK = 45;
const BREAK = 10;
const MIN_PIECE = 25;
const GRANULE = 5;

const up = (n: number, step = GRANULE) => Math.ceil(n / step) * step;
const half = (n: number) => Math.ceil(n / 2);

/** The day a moment belongs to: before the wake time it is still last night. */
export function activeDay(now: number, rules: Rules): number {
  return minuteOf(now) < rules.wakeMin ? dayOf(now) - 1 : dayOf(now);
}

/** Minutes of work a task still needs. */
export function remainingMinutes(task: Task, override?: number): number {
  if (override !== undefined) return Math.max(GRANULE, up(override));
  const base = task.estMin > 0 ? task.estMin : DEFAULT_MINUTES[task.size];
  return Math.max(GRANULE, up(base - task.actualMin));
}

export function sortTasks(tasks: Task[]): Task[] {
  return [...tasks].sort(
    (a, b) =>
      a.due - b.due ||
      SIZE_RANK[a.size] - SIZE_RANK[b.size] ||
      b.priority - a.priority ||
      a.id.localeCompare(b.id),
  );
}

interface Gap {
  start: number;
  end: number;
  /** A long block ends right before this gap, so it starts with a break. */
  breakFirst: boolean;
}

interface Occurrence {
  anchor: Anchor;
  start: number;
  end: number;
  extra: number;
}

interface Layout {
  fixed: Block[];
  windowEnd: number;
  shrunk: boolean;
}

const clean = (c: Context) => ({
  anchors: c.anchors ?? [],
  goals: c.goals ?? [],
  locked: c.locked ?? [],
  extensions: c.extensions ?? {},
  cancelled: c.cancelled ?? [],
  spent: c.spent ?? {},
  previous: c.previous ?? [],
  cause: c.cause ?? '',
  rolled: new Set(c.rolled ?? []),
  remaining: c.remaining ?? {},
});

export function plan(day: number, rules: Rules, tasks: Task[], now: number, ctx: Context = {}): DayPlan {
  const c = clean(ctx);
  const wake = at(day, rules.wakeMin);
  const nextWake = wake + DAY;
  const lightsOut = nextWake - rules.sleepHours * 60;
  const wakeEnd = wake + rules.wakeRoutineMin;
  const notes: string[] = [];

  const occurrences: Occurrence[] = c.anchors
    .filter((a) => a.days.includes(weekday(day)) && !c.cancelled.includes(`${a.id}@${day}`))
    .map((a) => ({
      anchor: a,
      start: at(day, a.startMin),
      end: at(day, a.endMin),
      extra: c.extensions[`${a.id}@${day}`] ?? 0,
    }))
    .sort((a, b) => a.start - b.start);
  // A block that runs over can use up travel and relax time, but it cannot
  // push the next fixed block: that one starts when it was always going to.
  occurrences.forEach((o, i) => {
    const next = occurrences[i + 1];
    const wanted = o.end + o.extra;
    o.end = next ? Math.min(wanted, Math.max(next.start, o.end)) : wanted;
    if (next && wanted > next.start && o.extra > 0) {
      notes.push(`${o.anchor.title} runs into ${next.anchor.title}, which still starts on time.`);
    }
  });

  // Blocks the person already lived through, or is living through now.
  const locked: Block[] = c.locked
    .filter((b) => (b.kind === 'task' || b.kind === 'goal') && b.start >= wake && b.start < nextWake)
    .map((b) => {
      const extra = c.extensions[`${b.sourceId}@${day}`] ?? 0;
      const end = b.end + extra;
      const reason =
        extra > 0
          ? `${b.label} ran ${extra} minutes over.`
          : b.reason || (end <= now ? 'Done.' : 'In progress, so it stays.');
      return { ...b, end, locked: true, reason };
    });
  const running = new Set(locked.filter((b) => b.start <= now && now < b.end).map((b) => b.sourceId));

  // Sleep is placed first and never moves. If the person is still up past
  // lights-out the block starts now and the note says what that costs.
  const sleepStart = Math.min(Math.max(lightsOut, now), nextWake);
  const sleep: Block[] = [];
  if (sleepStart < nextWake) {
    sleep.push({
      id: `rest:sleep:${day}`,
      kind: 'rest',
      label: 'Sleep',
      start: sleepStart,
      end: nextWake,
      sourceId: 'sleep',
      locked: true,
      reason:
        sleepStart > lightsOut
          ? `Sleep is protected. It starts now, so tonight is ${minutesText(nextWake - sleepStart)}.`
          : `Sleep is protected: ${rules.sleepHours} hours, lights out at ${clock12(lightsOut)}.`,
    });
    if (sleepStart > lightsOut && sleepStart - lightsOut <= 180) {
      notes.push('Past lights-out. Sleep stays put and everything else moved.');
    }
  }

  const layout = (stage: number): Layout => {
    const fixed: Block[] = [];
    let shrunk = false;
    const travel = (full: number) => (stage >= 1 ? half(full) : full);

    if (rules.wakeRoutineMin > 0) {
      fixed.push({
        id: `rest:wake:${day}`,
        kind: 'rest',
        label: 'Wake up',
        start: wake,
        end: wakeEnd,
        sourceId: 'wake',
        locked: wake < now,
        reason: 'Your wake-up routine, so the day does not start at full speed.',
      });
    }

    let cursor = wakeEnd;
    let lastEnd = wakeEnd;
    const endsAfter: number[] = [];
    occurrences.forEach((o, i) => {
      const a = o.anchor;
      const before = travel(a.travelBefore);
      const from = Math.max(cursor, o.start - before);
      if (before > 0 && from < o.start) {
        const isShort = o.start - from < a.travelBefore;
        shrunk ||= isShort;
        fixed.push({
          id: `buffer:${a.id}:before:${day}`,
          kind: 'buffer',
          label: `Travel to ${a.title}`,
          start: from,
          end: o.start,
          sourceId: `${a.id}:before`,
          locked: from < now,
          shrunk: isShort,
          reason: isShort ? `Shortened to ${o.start - from} min to fit around ${a.title}.` : `Time to get to ${a.title}.`,
        });
      }
      fixed.push({
        id: `anchor:${a.id}:${day}`,
        kind: 'anchor',
        label: a.title,
        start: o.start,
        end: o.end,
        sourceId: a.id,
        locked: true,
        reason:
          o.extra > 0
            ? `${a.title} ran ${o.extra} minutes over, so what follows moved.`
            : `${a.title} is fixed. The rest of the day is built around it.`,
      });
      cursor = o.end;
      const nextStart = occurrences[i + 1]?.start ?? Infinity;
      const after = travel(a.travelAfter);
      const to = Math.min(o.end + after, nextStart);
      if (after > 0 && to > o.end) {
        const isShort = to - o.end < a.travelAfter;
        shrunk ||= isShort;
        fixed.push({
          id: `buffer:${a.id}:after:${day}`,
          kind: 'buffer',
          label: `Travel from ${a.title}`,
          start: o.end,
          end: to,
          sourceId: `${a.id}:after`,
          locked: o.end < now,
          shrunk: isShort,
          reason: isShort ? `Shortened to ${to - o.end} min to fit the day.` : `Time to get back after ${a.title}.`,
        });
        cursor = to;
      }
      lastEnd = cursor;
      endsAfter[i] = cursor;
    });

    // Wind-down hangs off lights-out and gives way to a late anchor.
    const windFull = rules.windDownMin;
    const windLen = stage >= 1 ? half(windFull) : windFull;
    const windStart = Math.min(lightsOut, Math.max(lightsOut - windLen, lastEnd));
    if (windStart < lightsOut && windFull > 0) {
      const isShort = lightsOut - windStart < windFull;
      shrunk ||= isShort;
      fixed.push({
        id: `buffer:winddown:${day}`,
        kind: 'buffer',
        label: 'Wind down',
        start: windStart,
        end: lightsOut,
        sourceId: 'winddown',
        locked: windStart < now,
        shrunk: isShort,
        reason: isShort
          ? `Shortened to ${lightsOut - windStart} min to fit today.`
          : `Winding down so you can fall asleep at ${clock12(lightsOut)}.`,
      });
    }

    // Relax time follows the last class or work block, so the day does not
    // run straight on. It is squeezed before anything else but sleep.
    const lastIndex = occurrences.map((o) => o.anchor.type !== 'other').lastIndexOf(true);
    const lastWork = occurrences[lastIndex];
    if (lastWork && rules.unwindMin > 0) {
      const start = endsAfter[lastIndex];
      const len = stage >= 2 ? half(rules.unwindMin) : rules.unwindMin;
      const end = Math.min(start + len, windStart);
      if (end > start) {
        const isShort = end - start < rules.unwindMin;
        shrunk ||= isShort;
        fixed.push({
          id: `rest:relax:${day}`,
          kind: 'rest',
          label: 'Relax',
          start,
          end,
          sourceId: 'relax',
          locked: start < now,
          shrunk: isShort,
          reason: isShort
            ? `Shortened to ${end - start} min to fit today's work.`
            : `A breather after ${lastWork.anchor.title}, so the day does not run straight on.`,
        });
      }
    }
    return { fixed, windowEnd: windStart, shrunk };
  };

  const pool = sortTasks(tasks.filter((t) => t.status !== 'done' && !running.has(t.id)));
  const lockedTaskMinutes = locked.filter((b) => b.kind === 'task').reduce((s, b) => s + (b.end - b.start), 0);

  const attempt = (stage: number) => {
    const lay = layout(stage);
    // A day with school or work starts at its first block: the morning is for
    // getting out of the door, so homework waits for a gap after it begins.
    const firstWork = occurrences.find((o) => o.anchor.type !== 'other');
    const floor = Math.max(now, wakeEnd, firstWork ? firstWork.start : 0);
    let gaps = freeGaps(floor, lay.windowEnd, [...lay.fixed, ...locked, ...sleep]);
    const placed: Block[] = [];
    const deferred: Deferral[] = [];
    let used = lockedTaskMinutes;

    for (const t of pool) {
      const need = remainingMinutes(t, c.remaining[t.id]);
      const chunk = up(Math.ceil(need / Math.ceil(need / MAX_BLOCK)));
      const urgent = t.due <= day + 1;
      const mine: Block[] = [];
      let left = need;
      while (left > 0) {
        let len = Math.min(chunk, up(left));
        if (!urgent && used + len > rules.dailyTaskCapMin) {
          deferred.push({
            taskId: t.id,
            minutes: left,
            why: 'spread',
            reason: `Not due until ${dayLabel(t.due, day)}, so it waits for a lighter day.`,
          });
          left = 0;
          break;
        }
        const room = (g: Gap) => g.end - g.start - (g.breakFirst ? BREAK : 0);
        let g = gaps.find((x) => room(x) >= len);
        if (!g) {
          // No gap holds a whole session: use the biggest one that still holds a
          // useful piece, so homework never loses room to a goal.
          const biggest = gaps.reduce<Gap | undefined>((m, x) => (!m || room(x) > room(m) ? x : m), undefined);
          if (biggest && room(biggest) >= MIN_PIECE) {
            g = biggest;
            len = Math.floor(room(g) / GRANULE) * GRANULE;
          }
        }
        if (!g) {
          deferred.push({
            taskId: t.id,
            minutes: left,
            why: 'full',
            reason: 'Today is full, so it moved to tomorrow.',
          });
          left = 0;
          break;
        }
        const start = g.start + (g.breakFirst ? BREAK : 0);
        const block: Block = {
          id: `task:${t.id}:${day}:${mine.length}`,
          kind: 'task',
          label: t.title,
          start,
          end: start + len,
          sourceId: t.id,
          locked: false,
          reason: '',
        };
        mine.push(block);
        g.start = block.end;
        g.breakFirst = len >= LONG_BLOCK;
        used += len;
        left -= len;
      }
      if (mine.length > 1) mine.forEach((b, i) => (b.label = `${t.title} (${i + 1}/${mine.length})`));
      placed.push(...mine);
    }
    gaps = gaps.filter((g) => g.end - g.start > 0);
    return { lay, gaps, placed, deferred };
  };

  let stage = 0;
  let result = attempt(0);
  while (result.deferred.some((d) => d.why === 'full') && stage < 2) {
    stage += 1;
    result = attempt(stage);
  }
  const { lay, gaps, placed, deferred } = result;

  const byId = new Map(tasks.map((t) => [t.id, t]));
  const prevById = new Map(c.previous.map((b) => [b.id, b]));
  for (const b of placed) {
    const t = byId.get(b.sourceId)!;
    const before = prevById.get(b.id);
    const len = b.end - b.start;
    if (before && !before.locked && before.start < now) {
      // Its slot passed without it: no warning, it just goes later.
      b.reason = 'Rolled forward from earlier. Nothing is lost.';
    } else if (before && before.start !== b.start) {
      b.reason = c.cause ? `Moved because ${c.cause}.` : 'Moved to make room.';
    } else if (before && before.start === b.start && /^(Moved because|Rolled forward)/.test(before.reason)) {
      // Unchanged since it moved: keep saying why, so a save and reload agree.
      b.reason = before.reason;
    } else if (c.rolled.has(t.id)) {
      b.reason = 'Carried over from an earlier day. Nothing is lost.';
    } else {
      b.reason = `Due ${dayLabel(t.due, day)}. ${minutesText(len)} in your first free gap.`;
    }
  }

  const goalBlocks = placeGoals(day, c.goals, c.spent, locked, gaps, now, wakeEnd);

  const full = deferred.filter((d) => d.why === 'full');
  if (full.length > 0) {
    const n = new Set(full.map((d) => d.taskId)).size;
    notes.push(`${n} ${n === 1 ? 'task' : 'tasks'} moved to tomorrow. Sleep stays protected.`);
  } else if (lay.shrunk) {
    notes.push('Travel and relax time shortened so everything fits.');
  }

  const blocks = [...lay.fixed, ...locked, ...sleep, ...placed, ...goalBlocks]
    .filter((b) => b.end > b.start)
    .sort((a, b) => a.start - b.start || a.end - b.end);
  return { day, blocks, deferred, notes };
}

function freeGaps(from: number, to: number, obstacles: Block[]): Gap[] {
  if (to <= from) return [];
  const gaps: Gap[] = [];
  const sorted = [...obstacles].sort((a, b) => a.start - b.start);
  let cursor = from;
  let breakFirst = false;
  for (const o of sorted) {
    if (o.end <= cursor) continue;
    if (o.start >= to) break;
    if (o.start > cursor) gaps.push({ start: cursor, end: o.start, breakFirst });
    cursor = Math.max(cursor, o.end);
    breakFirst = o.kind === 'task' && o.end - o.start >= LONG_BLOCK;
  }
  if (cursor < to) gaps.push({ start: cursor, end: to, breakFirst });
  return gaps;
}

const WINDOWS: Record<string, [number, number]> = {
  morning: [0, 12 * 60],
  afternoon: [12 * 60, 17 * 60],
  evening: [17 * 60, 24 * 60],
};

function placeGoals(
  day: number,
  goals: Goal[],
  spent: Record<string, number>,
  locked: Block[],
  gaps: Gap[],
  now: number,
  floor: number,
): Block[] {
  const out: Block[] = [];
  const mondayIndex = (weekday(day) + 6) % 7;
  const daysLeft = 7 - mondayIndex;
  const todo = goals
    .map((g) => ({ g, left: g.targetMin - (spent[g.id] ?? 0) }))
    .filter(({ g, left }) => left > 0 && !locked.some((b) => b.kind === 'goal' && b.sourceId === g.id))
    .sort((a, b) => b.left - a.left || a.g.id.localeCompare(b.g.id));

  for (const { g, left } of todo) {
    const want = up(Math.ceil(left / daysLeft));
    const len = Math.min(Math.max(want, g.blockMin), MAX_BLOCK, up(left));
    const win = g.prefer === 'any' ? null : WINDOWS[g.prefer];
    const tryPlace = (restrict: boolean): Block | null => {
      for (const gap of gaps) {
        let start = gap.start + (gap.breakFirst ? BREAK : 0);
        if (restrict && win) start = Math.max(start, at(day, win[0]));
        start = Math.max(start, now, floor);
        const end = start + len;
        if (end > gap.end) continue;
        if (restrict && win && minuteOf(start) >= win[1]) continue;
        // Carve the block out of the gap.
        const rest: Gap = { start: end, end: gap.end, breakFirst: false };
        const head: Gap = { start: gap.start, end: start, breakFirst: gap.breakFirst };
        gaps.splice(gaps.indexOf(gap), 1, ...[head, rest].filter((x) => x.end - x.start > 0));
        return {
          id: `goal:${g.id}:${day}`,
          kind: 'goal',
          label: g.title,
          start,
          end,
          sourceId: g.id,
          locked: false,
          reason: `${g.title}: ${minutesText(spent[g.id] ?? 0)} of ${minutesText(g.targetMin)} this week, so ${minutesText(len)} fits here.`,
        };
      }
      return null;
    };
    const block = tryPlace(true) ?? (win ? tryPlace(false) : null);
    if (block) out.push(block);
  }
  return out;
}

/**
 * Plan several days in a row. What does not fit on one day rolls to the next,
 * quietly: nothing is marked late.
 */
export function planRange(
  firstDay: number,
  days: number,
  rules: Rules,
  tasks: Task[],
  now: number,
  ctx: Context = {},
): DayPlan[] {
  const out: DayPlan[] = [];
  let pool = tasks.filter((t) => t.status !== 'done');
  let remaining = { ...(ctx.remaining ?? {}) };
  let rolled = [...(ctx.rolled ?? [])];
  for (let i = 0; i < days; i++) {
    const day = firstDay + i;
    const result = plan(day, rules, pool, now, { ...ctx, remaining, rolled });
    out.push(result);
    const next: Task[] = [];
    const nextRemaining: Record<string, number> = {};
    const nextRolled: string[] = [];
    for (const d of result.deferred) {
      const t = pool.find((x) => x.id === d.taskId);
      if (!t) continue;
      next.push(t);
      nextRemaining[t.id] = d.minutes;
      if (d.why === 'full') nextRolled.push(t.id);
    }
    pool = next;
    remaining = nextRemaining;
    rolled = nextRolled;
  }
  return out;
}
