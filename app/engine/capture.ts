// "Tell me what changed." One sentence in, the day re-planned, one sentence back.
//
// parse.ts reads the sentence; this applies it with the events in state.ts and
// says what happened in plain words. Every change can be undone, and a sentence
// that would break a rule (the gym during school) is refused with the reason and
// the earliest time that works, never half done.

import { answer } from './ask.ts';
import { conflict, suggestion } from './conflict.ts';
import { applyDelete, applyEarly, applyMove, applyRename, applyResize, applySize, applySkip } from './edit-apply.ts';
import type { Applied, Intent, ParseContext } from './intent.ts';
import { clip, isContainerName, original } from './lexicon.ts';
import { best, collapse, distance, score } from './match.ts';
import { parse, parseLegacy } from './parse.ts';
import { DEFAULT_MINUTES, activeDay } from './plan.ts';
import { containersFirst, reportLines, type Item } from './report.ts';
import { applyEntry, applyGoal, applyTravel } from './schedule-apply.ts';
import { looksLikeSlot } from './schedule-input.ts';
import { applySetting } from './settings-input.ts';
import { splitInput } from './split.ts';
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
import { at, clock12, dayLabel, dayOn, minuteOf, minutesText } from './time.ts';
import type { Anchor, Block } from './types.ts';
import { norm } from './when.ts';

export interface CaptureResult {
  state: State;
  /** One line per thing it did or refused, joined with newlines. */
  message: string;
  /** False when nothing was done: the message says why. */
  ok: boolean;
  /** True when this changed the plan, so Undo has something to put back. Questions leave it false. */
  canUndo: boolean;
  /** The message split at its line breaks, for a screen that wants rows. */
  lines: string[];
  /** For "show friday": days from today the screen should move to. */
  shift?: number;
}

function when(b: Block, today: number, rules: State['rules']): string {
  const d = activeDay(b.start, rules);
  return `${dayLabel(d, today)} at ${clock12(b.start)}`;
}

const upper = (s: string) => (s === '' ? s : s[0].toUpperCase() + s.slice(1));

function notesOf(state: State): string {
  return state.notes.length > 0 ? ` ${state.notes[0]}` : '';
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

function run(state: State, intent: Intent, now: number, raw: string): Applied {
  const day = activeDay(now, state.rules);
  const nothing = (message: string): Applied => ({ state, message, ok: false });
  const subjects = subjectsOf(state);

  switch (intent.type) {
    case 'empty':
      return nothing('Tell me what changed, like "gym at 6" or "didn\'t finish the essay".');

    case 'unclear':
      return nothing(intent.message);

    case 'help':
      return { state, ok: true, message: intent.message };

    case 'over': {
      const cur = currentBlock(state.blocks, now) ?? lastEnded(state.blocks, now);
      const said = intent.what ?? '';
      const parentLabel = (b: Block): string => state.blocks.find((x) => x.id === b.parentId)?.label ?? '';
      const named = (b: Block): boolean => score(said, b.label) > 0 || score(said, parentLabel(b)) > 0;
      if (said !== '' && !(cur && named(cur))) {
        const label = upper(said);
        const today = state.blocks
          .filter((b) => (b.kind === 'anchor' || b.kind === 'lesson' || b.kind === 'task' || b.kind === 'goal') && activeDay(b.start, state.rules) === day && named(b))
          .sort((a, b) => a.start - b.start);
        const hit = today.find((b) => b.end > now) ?? today[today.length - 1];
        if (hit && hit.start > now) return nothing(`${hit.label} is not running right now: it starts at ${clock12(hit.start)}, so there is nothing to make longer.`);
        if (hit) return nothing(`${hit.label} ended at ${clock12(hit.end)}, so I cannot make it longer now.`);
        return nothing(`I couldn't find "${label}" in today's plan${cur ? `. You are in ${cur.label} right now; say "running over" to make that one longer` : ''}.`);
      }
      if (!cur) return nothing('Nothing is running right now, so there is nothing to make longer.');
      const next = runOver(state, now, intent.minutes);
      return { state: next, ok: true, message: `${cur.label} runs ${intent.minutes} min longer. Everything after it moved.${notesOf(next)}` };
    }

    case 'done': {
      if (intent.what === '') {
        const cur = currentBlock(state.blocks, now) ?? lastEnded(state.blocks, now);
        if (!cur) return nothing('Nothing is running. Say what you finished, like "done with the worksheet".');
        return { state: finishRunning(state, now), ok: true, message: `${cur.label} is done.` };
      }
      const task = best(state.tasks.filter((t) => t.status !== 'done'), intent.what, (t) => `${t.title} ${t.subject}`);
      if (!task) {
        // "maths done" while Maths is on (or just ended): the lesson finished early.
        const cur = currentBlock(state.blocks, now) ?? lastEnded(state.blocks, now);
        if (cur && score(intent.what, cur.label) > 0) return { state: finishRunning(state, now), ok: true, message: `${cur.label} is done.` };
        return nothing(`I could not find "${intent.what}" to finish.`);
      }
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
      // Whole school days count too: "school was cancelled" takes its lessons with it.
      const coming = state.blocks
        .filter((b) => (b.kind === 'anchor' || b.kind === 'lesson') && activeDay(b.start, state.rules) >= day && b.end > now && (intent.day === undefined || activeDay(b.start, state.rules) === intent.day))
        .sort((a, b) => a.start - b.start);
      const hit = best(coming, intent.what, (b) => b.label);
      if (!hit) return nothing(intent.day !== undefined ? `I could not find "${intent.what}" today.` : `I could not find "${intent.what}" coming up.`);
      const next = cancel(state, hit.id, now);
      return { state: next, ok: true, message: `${hit.label} is off ${dayOn(activeDay(hit.start, state.rules), day)}. The time is yours.${notesOf(next)}` };
    }

    case 'event': {
      const from = at(intent.day, intent.startMin);
      const to = from + intent.minutes;
      const stop = conflict(state, intent.day, from, to, intent.category, now);
      if (stop) {
        const idea = intent.day < day ? '' : suggestion(state, intent.title, intent.day, intent.minutes, intent.category, now, intent.startMin);
        return nothing(`${upper(intent.title)} cannot go there. ${stop}${idea}`);
      }
      // Study can sit in a school free period, at the time asked for.
      const school = state.blocks.find((b) => b.container && b.start < to && b.end > from);
      const next = addEvent(state, intent.title, intent.day, intent.startMin, intent.minutes, now);
      const where = school && intent.category === 'study' ? `, in a free period at ${school.label}` : '';
      return {
        state: next,
        ok: true,
        message: `${intent.title} is set for ${dayLabel(intent.day, day)} at ${clock12(from)}${where}. The rest moved around it.${notesOf(next)}${intent.guess ? ` ${intent.guess}` : ''}`,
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
      // The same words again are the same task: update it rather than list it twice.
      const twin = state.tasks.find((t) => t.status !== 'done' && t.title.toLowerCase() === intent.title.toLowerCase());
      if (twin) {
        const tasks = state.tasks.map((t) => (t.id === twin.id ? { ...t, due: intent.due ?? t.due, size: intent.plain ? t.size : intent.size } : t));
        const next = reflow({ ...state, tasks }, now, `${twin.title} was updated`);
        return { state: next, ok: true, message: `"${twin.title}" is already on your list, so I updated it${intent.due === null ? '' : `: due ${dayLabel(due, day)}`}.` };
      }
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
      // Not recognised as anything else: said plainly, so a wrong guess is easy to spot and undo.
      const why = intent.plain ? ' as a task, because I did not recognise it as anything else' : '';
      const undo = intent.plain ? ' Not what you meant? Undo takes it back.' : '';
      return {
        state: next,
        ok: true,
        message: b
          ? `Added "${intent.title}"${dueText}${why}. First slot: ${when(b, day, state.rules)}.${undo}`
          : `Added "${intent.title}"${dueText}${why}. It will be planned when there is room.${undo}`,
      };
    }

    case 'entry':
      return applyEntry(state, intent, now);
    case 'travel':
      return applyTravel(state, intent, now);
    case 'goal':
      return applyGoal(state, intent, now);
    case 'setting':
      return applySetting(state, intent, now);
    case 'ask':
      return answer(state, intent, now);
    case 'rename':
      return applyRename(state, intent, now);
    case 'skip':
      return applySkip(state, intent, now);
    case 'early':
      return applyEarly(state, intent, now);
    case 'delete':
      return applyDelete(state, intent, now);
    case 'move': {
      const r = applyMove(state, intent, now);
      // "put dentist at 4pm tomorrow" with no dentist to move is a new event.
      if (!r.ok && intent.soft && r.message.startsWith('I could not find')) return run(state, parseLegacy(raw, contextOf(state, now)), now, raw);
      return r;
    }
    case 'resize':
    case 'size': {
      const r = intent.type === 'resize' ? applyResize(state, intent, now) : applySize(state, intent, now);
      // "revision takes 2 hours" with no such thing yet is a new task, not an edit. "essay is big" is not one.
      if (!r.ok && intent.soft && intent.type === 'resize' && r.message.startsWith('I could not find')) {
        return run(state, parseLegacy(raw, contextOf(state, now)), now, raw);
      }
      return r;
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

const contextOf = (state: State, now: number): ParseContext => ({
  day: activeDay(now, state.rules),
  nowMin: minuteOf(now),
  subjects: subjectsOf(state),
  hosts: state.anchors
    .filter((a) => a.date === undefined && ((a.lessons?.length ?? 0) > 0 || isContainerName(a.title)))
    .map((a) => ({ days: a.days, startMin: a.startMin, endMin: a.endMin, lessons: (a.lessons ?? []).map((l) => l.title.toLowerCase()) })),
});

/** "gymm" when there is a "Gym": a one-word name one slip away from a name already in use is that name. */
function known(state: State, intent: Intent): Intent {
  if (intent.type !== 'event' && intent.type !== 'task' && intent.type !== 'entry' && intent.type !== 'now') return intent;
  const t = intent.title.toLowerCase();
  if (/\s/.test(t) || t.length < 4) return intent;
  const names = new Set(
    [...state.anchors.flatMap((a) => [a.title, ...(a.lessons ?? []).map((l) => l.title)]), ...state.goals.map((g) => g.title), ...state.tasks.map((x) => x.title)].filter((n) => n !== '' && !/\s/.test(n)),
  );
  if ([...names].some((n) => n.toLowerCase() === t)) return intent;
  const close = [...names].filter((n) => {
    const k = n.toLowerCase();
    return n.length >= 3 && (collapse(t) === collapse(k) || (t.length >= 5 && k.length >= 5 && distance(t, k) <= 1));
  });
  return close.length === 1 ? { ...intent, title: close[0] } : intent;
}

/** Put back the capitals the person typed in names. */
function cased(intent: Intent, raw: string): Intent {
  switch (intent.type) {
    case 'entry':
    case 'goal':
    case 'task':
    case 'event':
    case 'now':
      return { ...intent, title: clip(original(raw, intent.title)) };
    case 'rename':
      return { ...intent, to: clip(original(raw, intent.to, true)) };
    default:
      return intent;
  }
}

const UNDO = /^(?:undo(?: (?:that|it|this|the last (?:change|thing)|last (?:change|thing)|my last (?:change|thing)|please))?|oops+|whoops|revert(?: (?:that|it|the last (?:change|thing)))?|take that back|scratch that|ctrl ?\+? ?z)[.! ]*$/;

/** The most a typed sentence, a line of the reply or the whole reply may be: past this it is cut, not shown whole. */
const MAX_TEXT = 4000;
const MAX_CLAUSE = 300;
const MAX_LINE = 320;
const MAX_LINES = 12;

const plain = (state: State, message: string, ok = false): CaptureResult => ({ state, message, ok, canUndo: false, lines: message.split('\n') });

const shorten = (line: string, max = MAX_LINE): string => (line.length <= max ? line : `${line.slice(0, max - 1).replace(/\s+\S*$/, '')}…`);

export function capture(state: State, text: string, now: number): CaptureResult {
  // "undo", "oops", "revert": put back what the last change replaced.
  if (UNDO.test(norm(text))) {
    if (state.undo === '') return plain(state, 'There is nothing to undo.');
    return plain(undo(state, now), 'Undone. Everything is back as it was before your last change.', true);
  }
  if (text.length > MAX_TEXT) {
    return plain(state, `That is too long for me to read (${text.length} characters). Tell me one thing at a time, or paste a timetable a few lines at a time.`);
  }
  const base = contextOf(state, now);
  const clauses = splitInput(text);
  if (clauses.length === 0) clauses.push({ text });
  // A paste with day headers, or two or more lines of "name days time-range", is a timetable.
  const timetable = clauses.some((c) => c.days) || clauses.filter((c) => looksLikeSlot(norm(c.text))).length >= 2;

  let items: Item[] = clauses.map((c) => ({
    said: c.text.trim(),
    intent:
      c.text.length > MAX_CLAUSE
        ? ({ type: 'unclear', message: `That is too long to be one change (${c.text.trim().length} characters). Say one thing at a time, like "gym at 6".` } as Intent)
        : known(state, cased(parse(c.text, { ...base, carry: c.days, timetable }), c.text)),
  }));
  if (timetable) {
    // In a timetable, a line that is not a lesson is skipped and quoted, not turned into a task.
    items = items.map((x) =>
      x.intent.type === 'task' && x.intent.plain
        ? { ...x, intent: { type: 'unclear', message: 'I could not read a day and a time in that line, so I left it out.' } as Intent }
        : x,
    );
  }
  // "travel 20 min" after a block belongs to that block.
  const merged: Item[] = [];
  for (const x of items) {
    const prev = merged[merged.length - 1];
    if (x.intent.type === 'travel' && prev?.intent.type === 'entry' && (x.intent.what === '' || norm(prev.intent.title).includes(x.intent.what))) {
      prev.intent = { ...prev.intent, travel: x.intent.minutes };
    } else merged.push(x);
  }
  items = containersFirst(merged);

  let cur = state;
  for (const x of items) {
    x.result = run(cur, x.intent, now, x.said);
    if (x.result.ok) cur = x.result.state;
  }

  const ok = items.some((x) => x.result!.ok);
  const all = reportLines(items, cur).map((l) => shorten(l));
  // A reply that runs to dozens of lines is cut, with a count of what was left out.
  const out = all.length > MAX_LINES ? [...all.slice(0, MAX_LINES), `…and ${all.length - MAX_LINES} more.`] : all;
  const changed = cur !== state;
  const shift = [...items].reverse().find((x) => x.result!.shift !== undefined)?.result!.shift;
  // Keep what it was, so one tap puts it all back. A refused or answered sentence leaves nothing to undo.
  const next = changed ? { ...cur, undo: JSON.stringify({ ...state, undo: '' }) } : ok ? cur : state;
  return {
    state: next,
    message: out.join('\n'),
    ok,
    canUndo: changed,
    lines: out.join('\n').split('\n'),
    ...(shift === undefined ? {} : { shift }),
  };
}

/** Put back what the last typed change replaced. */
export function undo(state: State, now: number): State {
  if (state.undo === '') return state;
  const before = JSON.parse(state.undo) as State;
  return reflow({ ...before, undo: '' }, now);
}
