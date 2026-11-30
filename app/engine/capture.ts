// "Tell me what changed." One sentence in, the day re-planned, one sentence back.
//
// parse.ts reads the sentence; this applies it with the events in state.ts and
// says what happened in plain words. Every change can be undone, and a sentence
// that would break a rule (the gym during school) is refused with the reason and
// the earliest time that works, never half done.

import { parse, type Intent } from './parse.ts';
import { DEFAULT_MINUTES, activeDay } from './plan.ts';
import {
  addHomework,
  cancel,
  currentBlock,
  finish,
  finishRunning,
  lastEnded,
  reflow,
  runOver,
  type State,
} from './state.ts';
import { at, clock12, dayLabel, minuteOf, minutesText } from './time.ts';
import type { Anchor, Block, Category } from './types.ts';

export interface CaptureResult {
  state: State;
  message: string;
  /** False when nothing was done: the message says why. */
  ok: boolean;
}

const STOP = new Set(['the', 'and', 'for', 'with', 'my', 'a', 'an', 'to', 'of', 'in', 'on', 'at', 'class', 'lesson']);
const words = (s: string): string[] => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1 && !STOP.has(w));

/** How well a phrase names a title: shared words, or one a prefix of the other ("maths" and "mathematics"). */
function score(what: string, title: string): number {
  const a = words(what);
  const b = words(title);
  return a.filter((w) => b.some((x) => x === w || x.startsWith(w) || w.startsWith(x))).length;
}

function best<T>(items: T[], what: string, titleOf: (x: T) => string): T | undefined {
  const ranked = items
    .map((x) => ({ x, n: score(what, titleOf(x)) }))
    .filter((r) => r.n > 0)
    .sort((p, q) => q.n - p.n || titleOf(p.x).length - titleOf(q.x).length);
  return ranked[0]?.x;
}

function when(b: Block, today: number, rules: State['rules']): string {
  const d = activeDay(b.start, rules);
  return `${dayLabel(d, today)} at ${clock12(b.start)}`;
}

const upper = (s: string) => (s === '' ? s : s[0].toUpperCase() + s.slice(1));

function notesOf(state: State): string {
  return state.notes.length > 0 ? ` ${state.notes[0]}` : '';
}

/** What stops a thing at a fixed time: a lesson, a fixed block, school's free periods, sleep, the past. */
function conflict(state: State, day: number, from: number, to: number, category: Category, now: number): string | null {
  if (day === activeDay(now, state.rules) && from < now - 5 && to <= now) return 'That time has already passed.';
  const mine = state.blocks.filter((b) => b.start < to && b.end > from);
  for (const b of mine) {
    if (b.sourceId === 'sleep') return 'That is after lights-out. Sleep stays protected.';
    if (b.kind === 'lesson' || (b.kind === 'anchor' && !b.container)) {
      return `You are in ${b.label} then, from ${clock12(b.start)} to ${clock12(b.end)}.`;
    }
  }
  const school = mine.find((b) => b.container);
  if (school) {
    const anchor = state.anchors.find((a) => a.id === school.sourceId);
    const after = school.end + (anchor?.travelAfter ?? 0);
    if ((anchor?.inside ?? 'busy') !== 'any') {
      return category === 'study' && anchor?.inside === 'study'
        ? null
        : `That is during ${school.label}, which ends at ${clock12(school.end)}. The earliest outside it is ${clock12(after)}.`;
    }
  }
  return null;
}

function addEvent(state: State, title: string, day: number, startMin: number, minutes: number, now: number): State {
  const endMin = Math.min(24 * 60 - 1, startMin + minutes);
  const anchor: Anchor = {
    id: `e${state.nextId}`,
    title,
    days: [],
    date: day,
    startMin,
    endMin,
    travelBefore: 0,
    travelAfter: 0,
    type: 'other',
    inside: 'busy',
  };
  return reflow({ ...state, anchors: [...state.anchors, anchor], nextId: state.nextId + 1 }, now, `${title} was added`);
}

/** The first place a task was planned, said as "today at 4:20 pm". */
function placed(state: State, taskId: string, now: number): Block | undefined {
  return state.blocks.find((b) => b.sourceId === taskId && b.kind === 'task' && !b.locked && b.end > now);
}

function run(state: State, intent: Intent, now: number, raw: string): CaptureResult {
  const day = activeDay(now, state.rules);
  const nothing = (message: string): CaptureResult => ({ state, message, ok: false });
  const subjects = subjectsOf(state);

  switch (intent.type) {
    case 'empty':
      return nothing('Tell me what changed, like "gym at 6" or "didn\'t finish the essay".');

    case 'over': {
      const cur = currentBlock(state.blocks, now) ?? lastEnded(state.blocks, now);
      const next = runOver(state, now, intent.minutes);
      return {
        state: next,
        ok: true,
        message: cur
          ? `${cur.label} runs ${intent.minutes} min longer. Everything after it moved.${notesOf(next)}`
          : `Re-planned from now.${notesOf(next)}`,
      };
    }

    case 'done': {
      if (intent.what === '') {
        const cur = currentBlock(state.blocks, now) ?? lastEnded(state.blocks, now);
        if (!cur) return nothing('Nothing is running. Say what you finished, like "done with the worksheet".');
        return { state: finishRunning(state, now), ok: true, message: `${cur.label} is done.` };
      }
      const task = best(state.tasks.filter((t) => t.status !== 'done'), intent.what, (t) => `${t.title} ${t.subject}`);
      if (!task) return nothing(`I could not find "${intent.what}" to finish.`);
      const block = state.blocks.find((b) => b.sourceId === task.id && b.kind === 'task' && !b.locked);
      const next = block
        ? finish(state, block.id, now)
        : reflow({ ...state, tasks: state.tasks.map((t) => (t.id === task.id ? { ...t, status: 'done' as const } : t)) }, now, `${task.title} is done`);
      return { state: next, ok: true, message: `${task.title} is done.` };
    }

    case 'unfinished': {
      const pool = [...state.tasks.filter((t) => t.status !== 'done'), ...state.tasks.filter((t) => t.status === 'done')];
      const task = intent.what === '' ? undefined : best(pool, intent.what, (t) => `${t.title} ${t.subject}`);
      if (!task) {
        if (intent.what === '') return nothing('Say what you did not finish, like "didn\'t finish the essay".');
        // Not something it knows: keep it, so it is not lost.
        const next = addHomework(state, { title: upper(intent.what), subject: '', due: day + 1, size: 'medium', priority: 3 }, now);
        const b = placed(next, `t${state.nextId}`, now);
        return { state: next, ok: true, message: `Added "${upper(intent.what)}" to finish${b ? `, ${when(b, day, state.rules)}` : ''}.` };
      }
      // Done, but not really: put a little more time back. Not done: it just rolls on.
      const more = task.size === 'big' ? 30 : 15;
      const base = task.estMin > 0 ? task.estMin : DEFAULT_MINUTES[task.size];
      const reopened = {
        ...state,
        tasks: state.tasks.map((t) =>
          t.id === task.id ? { ...t, status: 'todo' as const, estMin: t.status === 'done' ? t.actualMin + more : base } : t,
        ),
        locked: state.locked.filter((b) => !(b.sourceId === task.id && b.end > now)),
      };
      const next = reflow(reopened, now, `you did not finish ${task.title}`);
      const b = placed(next, task.id, now);
      return {
        state: next,
        ok: true,
        message: b ? `${task.title} moves to ${when(b, day, state.rules)}. Nothing is lost.` : `${task.title} stays on your list.`,
      };
    }

    case 'cancel': {
      const today = state.blocks.filter(
        (b) => (b.kind === 'anchor' || b.kind === 'lesson') && !b.container && activeDay(b.start, state.rules) >= day && b.end > now,
      );
      const hit = best(today, intent.what, (b) => b.label);
      if (!hit) return nothing(`I could not find "${intent.what}" coming up.`);
      const next = cancel(state, hit.id, now);
      return { state: next, ok: true, message: `${hit.label} is off. The time is yours.${notesOf(next)}` };
    }

    case 'event': {
      const from = at(intent.day, intent.startMin);
      const to = from + intent.minutes;
      const stop = conflict(state, intent.day, from, to, intent.category, now);
      if (stop) {
        if (intent.category === 'study' && stop.includes('during')) return nothing(stop);
        return nothing(`${upper(intent.title)} cannot go there. ${stop}`);
      }
      // Study at a time inside a free period is a task the planner puts there, not a fixed block.
      const school = state.blocks.find((b) => b.container && b.start < to && b.end > from);
      if (school && intent.category === 'study') {
        const next = addHomework(state, { title: intent.title, subject: '', due: intent.day, size: 'medium', minutes: intent.minutes, category: 'study', priority: 3 }, now);
        const b = placed(next, `t${state.nextId}`, now);
        return { state: next, ok: true, message: `${intent.title} is study, so it goes in a free period${b ? `: ${when(b, day, state.rules)}` : ''}.` };
      }
      const next = addEvent(state, intent.title, intent.day, intent.startMin, intent.minutes, now);
      return {
        state: next,
        ok: true,
        message: `${intent.title} is set for ${dayLabel(intent.day, day)} at ${clock12(from)}. The rest moved around it.${notesOf(next)}`,
      };
    }

    case 'now': {
      const start = Math.ceil(minuteOf(now) / 5) * 5;
      const from = at(day, start);
      const stop = conflict(state, day, from, from + intent.minutes, intent.category, now);
      if (stop && !(intent.category === 'study' && stop.includes('during'))) {
        return nothing(`${upper(intent.title)} cannot start now. ${stop}`);
      }
      if (stop) {
        // Study during school waits for the next free period, but first.
        const next = addHomework(state, { title: intent.title, subject: '', due: day, size: 'medium', minutes: intent.minutes, category: 'study', priority: 3 }, now);
        const b = placed(next, `t${state.nextId}`, now);
        return { state: next, ok: true, message: `${intent.title} goes in the next free period${b ? `: ${when(b, day, state.rules)}` : ''}.` };
      }
      const next = addEvent(state, intent.title, day, start, intent.minutes, now);
      return { state: next, ok: true, message: `${intent.title} starts now, for ${minutesText(intent.minutes)}. The rest moved after it.${notesOf(next)}` };
    }

    case 'task': {
      const subject = subjects.find((s) => raw.toLowerCase().includes(s)) ?? '';
      const due = intent.due ?? day + 1;
      const next = addHomework(
        state,
        {
          title: intent.title,
          subject: upper(subject),
          due,
          size: intent.size,
          // A length the person said; the size's usual length is not one.
          minutes: intent.minutes === DEFAULT_MINUTES[intent.size] ? undefined : intent.minutes,
          category: intent.category,
        },
        now,
      );
      const b = placed(next, `t${state.nextId}`, now);
      const dueText = intent.due === null ? '' : `, due ${dayLabel(due, day)}`;
      return {
        state: next,
        ok: true,
        message: b
          ? `Added "${intent.title}"${dueText}. First slot: ${when(b, day, state.rules)}.`
          : `Added "${intent.title}"${dueText}. It will be planned when there is room.`,
      };
    }
  }
}

/** The words that mean study for this person: their lessons, subjects and classes. */
function subjectsOf(state: State): string[] {
  const names = [
    ...state.anchors.flatMap((a) => [a.title, ...(a.lessons ?? []).map((l) => l.title)]),
    ...state.tasks.map((t) => t.subject),
  ];
  return [...new Set(names.map((n) => n.toLowerCase().trim()).filter((n) => n !== ''))];
}

export function capture(state: State, text: string, now: number): CaptureResult {
  const intent = parse(text, { day: activeDay(now, state.rules), nowMin: minuteOf(now), subjects: subjectsOf(state) });
  const result = run(state, intent, now, text);
  if (!result.ok) return result;
  // Keep what it was, so one tap puts it back.
  return { ...result, state: { ...result.state, undo: JSON.stringify({ ...state, undo: '' }) } };
}

/** Put back what the last typed change replaced. */
export function undo(state: State, now: number): State {
  if (state.undo === '') return state;
  const before = JSON.parse(state.undo) as State;
  return reflow({ ...before, undo: '' }, now);
}
