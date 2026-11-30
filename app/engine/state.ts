// Everything that happens to a day is a pure function from one State to the
// next. The screens call these and show the result; storage saves the State.
// Nothing here reads a clock: `now` is always passed in.

import { activeDay, planRange } from './plan.ts';
import { DAY, at, dayOf, weekday } from './time.ts';
import type { Anchor, Block, Category, DayPlan, Goal, Rules, Size, Task } from './types.ts';

/** Days planned ahead, enough for a week view and the day after. */
export const HORIZON_DAYS = 14;

export interface State {
  rules: Rules;
  anchors: Anchor[];
  tasks: Task[];
  goals: Goal[];
  /** Blocks already done or in progress. Never moved. */
  locked: Block[];
  extensions: Record<string, number>;
  cancelled: string[];
  /** The plan as last built. Output only: it can be thrown away and rebuilt. */
  blocks: Block[];
  notes: string[];
  /** The last day whose tomorrow the person approved. */
  approvedDay: number;
  nextId: number;
  /** Reminders the person turned on. Off until they ask: the app never prompts by itself. */
  alertsOn: boolean;
  /** The zone's offset in minutes east, last seen, so a save can turn a plan into clock times. */
  utcOffset: number;
  /** Tags of the notifications handed to the system, and a signature of what they say. */
  scheduled: string[];
  alertSig: string;
  /** The state before the last typed change, so "Undo" can put it back. */
  undo: string;
}

export function emptyState(rules: Rules): State {
  return {
    rules,
    anchors: [],
    tasks: [],
    goals: [],
    locked: [],
    extensions: {},
    cancelled: [],
    blocks: [],
    notes: [],
    approvedDay: -1,
    nextId: 1,
    alertsOn: false,
    utcOffset: 0,
    scheduled: [],
    alertSig: '',
    undo: '',
  };
}

/** Build the plan again from the inputs. Safe to call at any time. */
export function reflow(state: State, now: number, cause = ''): State {
  const today = activeDay(now, state.rules);
  const plans: DayPlan[] = planRange(today, HORIZON_DAYS, state.rules, state.tasks, now, {
    anchors: state.anchors,
    goals: state.goals,
    locked: state.locked,
    extensions: state.extensions,
    cancelled: state.cancelled,
    spent: weekSpent(state, today),
    previous: state.blocks,
    cause,
  });
  return {
    ...state,
    blocks: plans.flatMap((p) => p.blocks),
    notes: plans[0]?.notes ?? [],
  };
}

const RUNNABLE = ['anchor', 'lesson', 'task', 'goal'];

/**
 * The block the person is in right now, if it is one they can run over. A block that
 * holds lessons is never it: inside School the lesson, task or free period is.
 */
/** A block the person already finished: it stays in the plan as history, not as something running. */
const isDone = (b: Block): boolean => b.locked === true && b.reason === 'Done.';

export function currentBlock(blocks: Block[], now: number): Block | undefined {
  return blocks.find((b) => b.start <= now && now < b.end && RUNNABLE.includes(b.kind) && !b.container && !isDone(b));
}

/** Minutes spent on each goal since Monday, from what was actually done. */
export function weekSpent(state: State, day: number): Record<string, number> {
  const monday = day - ((weekday(day) + 6) % 7);
  const out: Record<string, number> = {};
  for (const b of state.locked) {
    if (b.kind !== 'goal') continue;
    const d = dayOf(b.start);
    if (d >= monday && d < monday + 7) out[b.sourceId] = (out[b.sourceId] ?? 0) + (b.end - b.start);
  }
  return out;
}

/** Blocks belong to the day they started in, counting from the wake time. */
function dayKey(state: State, b: Block): string {
  return `${b.sourceId}@${activeDay(b.start, state.rules)}`;
}

/** "Running over": the block in progress takes `minutes` longer and everything after it moves. */
export function runOver(state: State, now: number, minutes: number): State {
  const cur = currentBlock(state.blocks, now) ?? lastEnded(state.blocks, now);
  if (!cur) return reflow(state, now, 'the day ran differently');
  const key = dayKey(state, cur);
  // Past the planned end already: the extra counts from now.
  const slip = Math.max(0, now - cur.end);
  const extensions = { ...state.extensions, [key]: (state.extensions[key] ?? 0) + slip + minutes };
  let locked = state.locked;
  if (cur.kind !== 'anchor' && cur.kind !== 'lesson' && !locked.some((b) => b.id === cur.id)) {
    // A task or goal in progress is lived, so it stops being movable.
    locked = [...locked, { ...cur, end: cur.end - (state.extensions[key] ?? 0), locked: true }];
  }
  return reflow({ ...state, extensions, locked }, now, `${cur.label} ran ${minutes} minutes over`);
}

/** The movable block that ended in the last half hour, for a late "still on this?". */
export function lastEnded(blocks: Block[], now: number): Block | undefined {
  return [...blocks]
    .filter((b) => RUNNABLE.includes(b.kind) && !b.container && !isDone(b) && b.end <= now && now - b.end <= 30)
    .sort((a, b) => b.end - a.end)[0];
}

/** Finish the block in progress, or the given one, now. */
export function finish(state: State, blockId: string, now: number): State {
  const b = state.blocks.find((x) => x.id === blockId);
  if (!b) return reflow(state, now);
  if (b.kind === 'anchor' || b.kind === 'lesson') {
    // The class or shift ended early; the rest of the day opens up.
    const key = dayKey(state, b);
    const extensions = { ...state.extensions, [key]: (state.extensions[key] ?? 0) + Math.min(0, now - b.end) };
    return reflow({ ...state, extensions }, now, `${b.label} finished early`);
  }
  if (b.kind !== 'task' && b.kind !== 'goal') return reflow(state, now);
  const len = b.end - b.start;
  const start = b.start <= now ? b.start : now - len;
  const end = Math.min(b.end, Math.max(now, start + 5));
  const done: Block = { ...b, start, end, locked: true, reason: 'Done.' };
  let tasks = state.tasks;
  if (b.kind === 'task') {
    tasks = tasks.map((t) => (t.id === b.sourceId ? { ...t, status: 'done', actualMin: t.actualMin + (end - start) } : t));
  }
  const locked = [...state.locked.filter((x) => x.id !== b.id), done];
  return reflow({ ...state, tasks, locked }, now, `${b.label} is done`);
}

/** "Done" from a notification: whatever is running, or ended in the last half hour. */
export function finishRunning(state: State, now: number): State {
  const cur = currentBlock(state.blocks, now) ?? lastEnded(state.blocks, now);
  return cur ? finish(state, cur.id, now) : reflow(state, now);
}

/** A class did not happen. */
export function cancel(state: State, blockId: string, now: number): State {
  const b = state.blocks.find((x) => x.id === blockId);
  if (!b || (b.kind !== 'anchor' && b.kind !== 'lesson')) return state;
  return reflow({ ...state, cancelled: [...state.cancelled, dayKey(state, b)] }, now, `${b.label} was cancelled`);
}

export interface HomeworkInput {
  title: string;
  subject: string;
  due: number;
  size: Size;
  /** Study by default; the gym and chores are personal and stay out of school's free periods. */
  category?: Category;
  /** A length the person gave, in minutes. Otherwise the size decides. */
  minutes?: number;
  priority?: 1 | 2 | 3;
}

/** The homework check-in: a task with a size and a due day. The planner finds the slot. */
export function addHomework(state: State, input: HomeworkInput, now: number): State {
  const task: Task = {
    id: `t${state.nextId}`,
    title: input.title.trim(),
    subject: input.subject.trim(),
    due: input.due,
    size: input.size,
    priority: input.priority ?? 2,
    category: input.category ?? 'study',
    estMin: input.minutes ?? 0,
    actualMin: 0,
    status: 'todo',
  };
  return reflow({ ...state, tasks: [...state.tasks, task], nextId: state.nextId + 1 }, now, `${task.title} was added`);
}

export function removeTask(state: State, taskId: string, now: number): State {
  return reflow({ ...state, tasks: state.tasks.filter((t) => t.id !== taskId) }, now, 'a task was removed');
}

/**
 * "Fresh start": whatever is running ends now, unfinished work goes back in the
 * pool, and the rest of today and tomorrow are rebuilt as if the day began here.
 */
export function freshStart(state: State, now: number): State {
  const today = activeDay(now, state.rules);
  const locked = state.locked.map((b) => (b.start < now && b.end > now ? { ...b, end: now } : b));
  const extensions = { ...state.extensions };
  for (const k of Object.keys(extensions)) if (k.endsWith(`@${today}`)) delete extensions[k];
  return reflow({ ...state, locked, extensions, blocks: [] }, now, 'you started fresh');
}

export function approveTomorrow(state: State, now: number): State {
  return { ...state, approvedDay: activeDay(now, state.rules) };
}

/** Tomorrow's waking hours, for the night-before preview. */
export function tomorrow(state: State, now: number): Block[] {
  const from = at(activeDay(now, state.rules) + 1, state.rules.wakeMin);
  return state.blocks.filter((b) => b.start >= from && b.start < from + DAY && b.sourceId !== 'sleep' && b.sourceId !== 'wake');
}
