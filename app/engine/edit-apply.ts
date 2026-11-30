// Applying edits and deletes. The thing meant is found by fuzzy title; if two fit equally well
// the answer lists them instead of guessing. A change that would break a rule is refused whole.

import { conflict, suggestion } from './conflict.ts';
import type { Applied, Intent } from './intent.ts';
import { STUDY, andList, sizeFromMinutes } from './lexicon.ts';
import { lookup } from './match.ts';
import { DEFAULT_MINUTES, activeDay } from './plan.ts';
import { clash } from './schedule-apply.ts';
import { reflow, removeTask, type State } from './state.ts';
import { at, clock12, dateShort, dayLabel, dayOn, minutesText, weekday } from './time.ts';
import type { Anchor, Goal, Lesson, Task } from './types.ts';
import { daysLabel, nearest, timeSpan } from './when.ts';

type Target =
  | { kind: 'anchor'; a: Anchor }
  | { kind: 'lesson'; a: Anchor; l: Lesson }
  | { kind: 'task'; t: Task }
  | { kind: 'goal'; g: Goal };
type Kind = Target['kind'];

const titleOf = (t: Target): string => (t.kind === 'task' ? t.t.title : t.kind === 'goal' ? t.g.title : t.kind === 'lesson' ? t.l.title : t.a.title);
const lessonDays = (a: Anchor, l: Lesson): number[] => l.days ?? a.days;
const sameSet = (a: number[], b: number[]): boolean => a.length === b.length && a.every((d) => b.includes(d));
const overlap = (a0: number, a1: number, b0: number, b1: number): boolean => a0 < b1 && b0 < a1;

function targetsOf(state: State, today: number): Target[] {
  const out: Target[] = [];
  for (const a of state.anchors) {
    if (a.date !== undefined && a.date < today) continue;
    out.push({ kind: 'anchor', a });
    for (const l of a.lessons ?? []) out.push({ kind: 'lesson', a, l });
  }
  for (const t of state.tasks) if (t.status !== 'done') out.push({ kind: 'task', t });
  for (const g of state.goals) out.push({ kind: 'goal', g });
  return out;
}

function occursOn(t: Target, day: number): boolean {
  if (t.kind === 'task') return t.t.due === day;
  if (t.kind === 'goal') return false;
  if (t.kind === 'lesson') return t.a.date === undefined && lessonDays(t.a, t.l).includes(weekday(day));
  return t.a.date !== undefined ? t.a.date === day : t.a.days.includes(weekday(day));
}

function describe(t: Target, today: number): string {
  switch (t.kind) {
    case 'task':
      return `${t.t.title} (task, due ${dayLabel(t.t.due, today)})`;
    case 'goal':
      return `${t.g.title} (weekly goal)`;
    case 'lesson':
      return `${t.l.title} (lesson, ${daysLabel(lessonDays(t.a, t.l))} ${timeSpan(t.l.startMin, t.l.endMin)}, in ${t.a.title})`;
    case 'anchor':
      return t.a.date !== undefined
        ? `${t.a.title} (${dayLabel(t.a.date, today)} ${timeSpan(t.a.startMin, t.a.endMin)})`
        : `${t.a.title} (${daysLabel(t.a.days)} ${timeSpan(t.a.startMin, t.a.endMin)})`;
  }
}

/** A day word to tell two things of the same name apart: "today", "thursday", "fri 4 dec". */
function dayHint(t: Target, today: number): string {
  if (t.kind === 'task') return dayLabel(t.t.due, today);
  if (t.kind === 'goal') return '';
  if (t.kind === 'anchor' && t.a.date !== undefined) return dayLabel(t.a.date, today);
  const days = t.kind === 'lesson' ? lessonDays(t.a, t.l) : t.a.days;
  return days.length > 0 ? dayName(days[0]).toLowerCase() : '';
}

type Picked = { t: Target } | { fail: string };

/** The one thing a phrase names, among the kinds that make sense for the edit. */
function pick(state: State, what: string, on: number | undefined, kinds: Kind[], today: number, verb = ''): Picked {
  if (what === '') return { fail: 'Which one? Say its name.' };
  const pool = targetsOf(state, today).filter((t) => kinds.includes(t.kind));
  let found = lookup(pool, what, titleOf);
  if (on !== undefined) {
    const narrowed = lookup(pool.filter((t) => occursOn(t, on)), what, titleOf);
    if ('none' in narrowed && !('none' in found)) {
      const first = 'hit' in found ? found.hit : found.many[0];
      return { fail: `${titleOf(first)} is not on ${dayLabel(on, today)}.` };
    }
    found = narrowed;
  }
  if ('none' in found) return { fail: `I could not find "${what}".` };
  if ('many' in found) {
    const list = [...new Set(found.many.map((x) => describe(x, today)))];
    const days = [...new Set(found.many.map((x) => dayHint(x, today)).filter((d): d is string => d !== ''))].slice(0, 2);
    const say = (d: string) => `"${[verb, what, d === '' ? '' : /^(?:today|tomorrow|yesterday)$/.test(d) ? d : `on ${d}`].filter((w) => w !== '').join(' ')}"`;
    const example = verb === '' ? 'with more of the name' : days.length >= 2 ? `like ${say(days[0])} or ${say(days[1])}` : days.length === 1 ? `like ${say(days[0])}` : 'with more of the name';
    return { fail: `Which one: ${list.join('; ')}? Say it again with the day, ${example}.` };
  }
  return { t: found.hit };
}

const withAnchors = (state: State, anchors: Anchor[]): State => ({ ...state, anchors });
const swap = (anchors: Anchor[], id: string, f: (a: Anchor) => Anchor): Anchor[] => anchors.map((a) => (a.id === id ? f(a) : a));

// ------------------------------------------------------------------ delete

export function applyDelete(state: State, i: Extract<Intent, { type: 'delete' }>, now: number): Applied {
  const today = activeDay(now, state.rules);
  const p = pick(state, i.what, i.on, ['anchor', 'lesson', 'task', 'goal'], today, 'delete');
  if ('fail' in p) return { state, ok: false, message: p.fail };
  const t = p.t;
  const done = (next: State, message: string): Applied => ({ state: reflow(next, now, `${titleOf(t)} was removed`), ok: true, changed: true, message });

  if (t.kind === 'task') return { state: removeTask(state, t.t.id, now), ok: true, changed: true, message: `Removed "${t.t.title}" from your list.` };
  if (t.kind === 'goal') return done({ ...state, goals: state.goals.filter((g) => g.id !== t.g.id) }, `Removed the weekly goal ${t.g.title}.`);

  const wd = i.on !== undefined ? weekday(i.on) : undefined;
  if (t.kind === 'lesson') {
    const days = lessonDays(t.a, t.l);
    if (wd !== undefined && days.length > 1 && days.includes(wd)) {
      const left = days.filter((d) => d !== wd);
      const anchors = swap(state.anchors, t.a.id, (a) => ({ ...a, lessons: a.lessons!.map((l) => (l.id === t.l.id ? { ...l, days: sameSet(left, a.days) ? undefined : left } : l)) }));
      return done(withAnchors(state, anchors), `${t.l.title} no longer runs on ${dayName(wd)}s. It still runs ${daysLabel(left)}. To skip just one day say "no ${t.l.title.toLowerCase()} on ${dayName(wd).toLowerCase()}".`);
    }
    const anchors = swap(state.anchors, t.a.id, (a) => ({ ...a, lessons: a.lessons!.filter((l) => l.id !== t.l.id) }));
    return done(withAnchors(state, anchors), `Removed ${t.l.title} from ${t.a.title} (it ran ${daysLabel(days)}).`);
  }

  const a = t.a;
  if (a.date === undefined && wd !== undefined && a.days.length > 1 && a.days.includes(wd)) {
    const left = a.days.filter((d) => d !== wd);
    return done(withAnchors(state, swap(state.anchors, a.id, (x) => ({ ...x, days: left }))), `${a.title} no longer runs on ${dayName(wd)}s. It still runs ${daysLabel(left)}.`);
  }
  const n = a.lessons?.length ?? 0;
  const extra = n > 0 ? ` and its ${n} ${n === 1 ? 'lesson' : 'lessons'}` : '';
  return done(withAnchors(state, state.anchors.filter((x) => x.id !== a.id)), `Removed ${a.title}${extra}${a.date === undefined ? ` (it ran ${daysLabel(a.days)})` : ''}.`);
}

const dayName = (d: number): string => ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][d];

// ------------------------------------------------------------------ rename

export function applyRename(state: State, i: Extract<Intent, { type: 'rename' }>, now: number): Applied {
  const p = pick(state, i.what, i.on, ['anchor', 'lesson', 'task', 'goal'], activeDay(now, state.rules), 'rename');
  if ('fail' in p) return { state, ok: false, message: p.fail };
  const to = i.to.trim();
  if (to === '') return { state, ok: false, message: 'Rename it to what?' };
  const t = p.t;
  const from = titleOf(t);
  let next: State;
  if (t.kind === 'task') next = { ...state, tasks: state.tasks.map((x) => (x.id === t.t.id ? { ...x, title: to } : x)) };
  else if (t.kind === 'goal') next = { ...state, goals: state.goals.map((x) => (x.id === t.g.id ? { ...x, title: to } : x)) };
  else if (t.kind === 'lesson') next = withAnchors(state, swap(state.anchors, t.a.id, (a) => ({ ...a, lessons: a.lessons!.map((l) => (l.id === t.l.id ? { ...l, title: to } : l)) })));
  else next = withAnchors(state, swap(state.anchors, t.a.id, (a) => ({ ...a, title: to })));
  return { state: reflow(next, now, `${from} was renamed`), ok: true, changed: true, message: `Renamed "${from}" to "${to}".` };
}

// -------------------------------------------------------------------- size

export function applySize(state: State, i: Extract<Intent, { type: 'size' }>, now: number): Applied {
  const p = pick(state, i.what, undefined, ['task', 'lesson', 'anchor', 'goal'], activeDay(now, state.rules));
  if ('fail' in p) return { state, ok: false, message: p.fail };
  if (p.t.kind !== 'task') return { state, ok: false, message: `${titleOf(p.t)} is not a task, so it has no size. Say how long it is instead, like "make ${titleOf(p.t).toLowerCase()} 45 minutes".` };
  const task = p.t.t;
  const next = reflow({ ...state, tasks: state.tasks.map((x) => (x.id === task.id ? { ...x, size: i.size, estMin: 0 } : x)) }, now, `${task.title} changed size`);
  return { state: next, ok: true, changed: true, message: `${task.title} is now ${i.size}: about ${minutesText(DEFAULT_MINUTES[i.size])} of work, planned again.` };
}

// ------------------------------------------------------------------ resize

export function applyResize(state: State, i: Extract<Intent, { type: 'resize' }>, now: number): Applied {
  const today = activeDay(now, state.rules);
  const p = pick(state, i.what, i.on, ['task', 'lesson', 'anchor', 'goal'], today);
  if ('fail' in p) return { state, ok: false, message: p.fail };
  const t = p.t;
  const m = i.minutes;
  if (m < 5 || m > 600) return { state, ok: false, message: 'A length has to be between 5 minutes and 10 hours.' };

  if (t.kind === 'task') {
    const next = reflow({ ...state, tasks: state.tasks.map((x) => (x.id === t.t.id ? { ...x, estMin: m, size: sizeFromMinutes(m) } : x)) }, now, `${t.t.title} changed length`);
    return { state: next, ok: true, changed: true, message: `${t.t.title} now takes ${minutesText(m)}, planned again.` };
  }
  if (t.kind === 'goal') {
    const blockMin = Math.min(60, Math.max(5, Math.round(m / 5) * 5));
    const next = reflow({ ...state, goals: state.goals.map((x) => (x.id === t.g.id ? { ...x, blockMin } : x)) }, now, `${t.g.title} changed`);
    return { state: next, ok: true, changed: true, message: `${t.g.title} blocks are now ${minutesText(blockMin)} (the most one block is is 1 h).` };
  }
  if (t.kind === 'lesson') {
    const end = t.l.startMin + m;
    if (end > t.a.endMin) return { state, ok: false, message: `${t.l.title} cannot be that long: ${t.a.title} ends at ${clock12(t.a.endMin)}.` };
    const hit = (t.a.lessons ?? []).find((l) => l.id !== t.l.id && lessonDays(t.a, l).some((d) => lessonDays(t.a, t.l).includes(d)) && overlap(t.l.startMin, end, l.startMin, l.endMin));
    if (hit) return { state, ok: false, message: `${t.l.title} cannot be that long: ${hit.title} starts at ${clock12(hit.startMin)}.` };
    const anchors = swap(state.anchors, t.a.id, (a) => ({ ...a, lessons: a.lessons!.map((l) => (l.id === t.l.id ? { ...l, endMin: end } : l)) }));
    return { state: reflow(withAnchors(state, anchors), now, `${t.l.title} changed length`), ok: true, changed: true, message: `${t.l.title} is now ${timeSpan(t.l.startMin, end)}, ${daysLabel(lessonDays(t.a, t.l))} inside ${t.a.title}.` };
  }
  return moveAnchor(state, t.a, { startMin: t.a.startMin, endMin: Math.min(1439, t.a.startMin + m) }, undefined, now, 'length');
}

// -------------------------------------------------------------------- move

interface NewTime {
  startMin: number;
  endMin: number;
}

/** A fixed block at a new time or on a new day. Repeating ones change for every week; one-offs for their day. */
function moveAnchor(state: State, a: Anchor, time: NewTime, day: number | undefined, now: number, what: 'time' | 'length'): Applied {
  const today = activeDay(now, state.rules);
  const refuse = (message: string): Applied => ({ state, ok: false, message });
  const title = a.title;
  if (time.endMin <= time.startMin) return refuse(`${title} has to end after it starts.`);

  if (a.date !== undefined) {
    const d = day ?? a.date;
    if (d < today) return refuse('That day has already passed.');
    const without = reflow(withAnchors(state, state.anchors.filter((x) => x.id !== a.id)), now);
    const category = STUDY.test(title.toLowerCase()) ? 'study' : 'personal';
    const stop = conflict(without, d, at(d, time.startMin), at(d, time.endMin), category, now);
    if (stop) return refuse(`${title} cannot go there. ${stop}${suggestion(without, title, d, time.endMin - time.startMin, category, now, time.startMin)}`);
    const next = reflow(withAnchors(state, swap(state.anchors, a.id, (x) => ({ ...x, date: d, ...time }))), now, `${title} was moved`);
    return { state: next, ok: true, changed: true, message: `${title} is now ${dayLabel(d, today)} at ${clock12(at(d, time.startMin))}${what === 'length' ? `, for ${minutesText(time.endMin - time.startMin)}` : ''}. The rest moved around it.` };
  }

  let days = a.days;
  if (day !== undefined) {
    if (a.days.length !== 1) return refuse(`${title} repeats ${daysLabel(a.days)}, so I cannot tell which day to move. Say "no ${title.toLowerCase()} on ${dayName(weekday(day)).toLowerCase()}" to skip one, or remove it and add it again.`);
    days = [weekday(day)];
  }
  for (const l of a.lessons ?? []) {
    if (l.startMin < time.startMin || l.endMin > time.endMin) return refuse(`${l.title} would fall outside ${title}, which would then be ${timeSpan(time.startMin, time.endMin)}.`);
  }
  const stop = clash(state, { title, days, ...time }, a.id, today);
  if (stop) return refuse(`${title} cannot go there. ${stop}`);
  const next = reflow(withAnchors(state, swap(state.anchors, a.id, (x) => ({ ...x, days, ...time }))), now, `${title} was moved`);
  return { state: next, ok: true, changed: true, message: `${title} is now ${timeSpan(time.startMin, time.endMin)} ${a.type === 'other' ? 'every ' : ''}${daysLabel(days)}.` };
}

export function applyMove(state: State, i: Extract<Intent, { type: 'move' }>, now: number): Applied {
  const today = activeDay(now, state.rules);
  const p = pick(state, i.what, i.on, ['anchor', 'lesson', 'task', 'goal'], today, 'move');
  if ('fail' in p) return { state, ok: false, message: p.fail };
  const t = p.t;
  const refuse = (message: string): Applied => ({ state, ok: false, message });

  if (t.kind === 'task') {
    if (i.startMin !== undefined || i.window || i.byMin !== undefined) {
      return refuse(`${t.t.title} is a task, so I choose the time. Say a day, like "push ${t.t.title.toLowerCase()} to friday", or add it at a fixed time, like "${t.t.title.toLowerCase()} at 4pm".`);
    }
    const planned = state.blocks.find((b) => b.sourceId === t.t.id && b.kind === 'task' && !b.locked && b.end > now);
    const from = Math.max(today, t.t.notBefore ?? today, planned ? activeDay(planned.start, state.rules) : today);
    if (i.by === undefined && i.day === undefined) return refuse(`Push ${t.t.title} to when? Say a day, like "push ${t.t.title.toLowerCase()} to friday".`);
    const day = i.by !== undefined ? from + i.by : i.day!;
    if (day < today) return refuse('That day has already passed.');
    const due = Math.max(t.t.due, day);
    const task: Task = { ...t.t, notBefore: day > today ? day : undefined, due };
    const next = reflow({ ...state, tasks: state.tasks.map((x) => (x.id === task.id ? task : x)) }, now, `${task.title} was pushed`);
    const b = next.blocks.find((x) => x.sourceId === task.id && x.kind === 'task' && !x.locked && x.end > now);
    const slot = b ? ` First slot: ${dayLabel(activeDay(b.start, next.rules), today)} at ${clock12(b.start)}.` : '';
    const dueText = due !== t.t.due ? ` It is now due ${dayLabel(due, today)}.` : ` Still due ${dayLabel(due, today)}.`;
    return { state: next, ok: true, changed: true, message: `${task.title} is pushed to ${dayLabel(day, today)}.${dueText}${slot}` };
  }

  if (t.kind === 'goal') {
    if (!i.window) return refuse(`${t.g.title} is a weekly goal with no fixed time. Say when in the day, like "move ${t.g.title.toLowerCase()} to mornings".`);
    const next = reflow({ ...state, goals: state.goals.map((g) => (g.id === t.g.id ? { ...g, prefer: i.window! } : g)) }, now, `${t.g.title} changed`);
    return { state: next, ok: true, changed: true, message: `${t.g.title} will be planned in ${i.window} time where it can.` };
  }

  const a = t.a;
  const old = t.kind === 'lesson' ? t.l : a;
  if (i.byMin !== undefined) {
    const to = { startMin: old.startMin + i.byMin, endMin: old.endMin + i.byMin };
    if (to.startMin < 0 || to.endMin > 1439) return refuse(`${old.title} cannot move that far: it would go past the end of the day.`);
    i = { ...i, startMin: to.startMin, endMin: to.endMin, loose: false };
  }
  if (i.startMin === undefined && (i.day === undefined || t.kind === 'lesson')) {
    return refuse(
      t.kind === 'lesson'
        ? `${old.title} repeats ${daysLabel(lessonDays(a, t.l))}. Say a new time, like "change ${old.title.toLowerCase()} to 9-10", or "no ${old.title.toLowerCase()} on friday" to skip a day.`
        : 'Say when: a time, like "to 7", or a day.',
    );
  }
  let startMin = old.startMin;
  let endMin = old.endMin;
  if (i.startMin !== undefined) {
    startMin = i.loose ? nearest(i.startMin, old.startMin) : i.startMin;
    endMin = i.endMin !== null && i.endMin !== undefined ? i.endMin : startMin + (old.endMin - old.startMin);
    endMin = Math.min(1439, endMin);
  }

  if (t.kind === 'lesson') {
    const l = t.l;
    if (startMin < a.startMin || endMin > a.endMin) {
      return refuse(`${l.title} has to be inside ${a.title}, ${timeSpan(a.startMin, a.endMin)}.`);
    }
    const hit = (a.lessons ?? []).find((x) => x.id !== l.id && lessonDays(a, x).some((d) => lessonDays(a, l).includes(d)) && overlap(startMin, endMin, x.startMin, x.endMin));
    if (hit) return refuse(`${l.title} cannot go there. You are in ${hit.title} then, from ${clock12(hit.startMin)} to ${clock12(hit.endMin)}.`);
    const anchors = swap(state.anchors, a.id, (x) => ({ ...x, lessons: x.lessons!.map((y) => (y.id === l.id ? { ...y, startMin, endMin } : y)) }));
    return { state: reflow(withAnchors(state, anchors), now, `${l.title} was moved`), ok: true, changed: true, message: `${l.title} is now ${timeSpan(startMin, endMin)}, ${daysLabel(lessonDays(a, l))} inside ${a.title}.` };
  }
  return moveAnchor(state, a, { startMin, endMin }, i.day, now, 'time');
}

// -------------------------------------------------------- one day off, early

/** "no school tomorrow", "cancel maths on friday": one day, nothing else changes. */
export function applySkip(state: State, i: Extract<Intent, { type: 'skip' }>, now: number): Applied {
  const today = activeDay(now, state.rules);
  if (i.day < today) return { state, ok: false, message: 'That day has already passed.' };
  const p = pick(state, i.what, i.day, ['anchor', 'lesson'], today, 'cancel');
  if ('fail' in p) return { state, ok: false, message: p.fail };
  const t = p.t;
  if (t.kind === 'task' || t.kind === 'goal') return { state, ok: false, message: 'That is not something with a day.' };
  const when = dayOn(i.day, today);
  if (t.kind === 'anchor' && t.a.date !== undefined) {
    const next = reflow(withAnchors(state, state.anchors.filter((a) => a.id !== t.a.id)), now, `${t.a.title} was cancelled`);
    return { state: next, ok: true, changed: true, message: `${t.a.title} ${when} is removed. The time is yours.` };
  }
  const id = t.kind === 'lesson' ? t.l.id : t.a.id;
  const key = `${id}@${i.day}`;
  if (state.cancelled.includes(key)) return { state, ok: true, message: `${titleOf(t)} is already off ${when}.` };
  const next = reflow({ ...state, cancelled: [...state.cancelled, key] }, now, `${titleOf(t)} was cancelled`);
  const n = t.kind === 'anchor' ? (t.a.lessons ?? []).filter((l) => lessonDays(t.a, l).includes(weekday(i.day))).length : 0;
  const lessons = n > 0 ? ` Its ${n} ${n === 1 ? 'lesson is' : 'lessons are'} off too.` : '';
  return { state: next, ok: true, changed: true, message: `No ${titleOf(t)} ${when}.${lessons} The time is yours, and everything is re-planned.${next.notes.length > 0 ? ` ${next.notes[0]}` : ''}` };
}

/** "school finishes early today at 1": lessons after that are off, the one that spans it stops there. */
export function applyEarly(state: State, i: Extract<Intent, { type: 'early' }>, now: number): Applied {
  const today = activeDay(now, state.rules);
  const refuse = (message: string): Applied => ({ state, ok: false, message });
  if (i.day < today) return refuse('That day has already passed.');
  const p = pick(state, i.what, i.day, ['anchor'], today);
  if ('fail' in p) return refuse(p.fail);
  if (p.t.kind !== 'anchor') return refuse('That does not have an end time.');
  const a = p.t.a;
  const when = dayOn(i.day, today);
  if (i.endMin <= a.startMin) return refuse(`${a.title} starts at ${clock12(a.startMin)}, so it cannot end at ${clock12(i.endMin)}. To skip the day say "no ${a.title.toLowerCase()} ${when}".`);
  if (i.endMin >= a.endMin) return refuse(`${a.title} already ends at ${clock12(a.endMin)}${a.endMin === i.endMin ? '' : ', which is earlier than that'}.`);
  const d = weekday(i.day);
  const extensions = { ...state.extensions, [`${a.id}@${i.day}`]: i.endMin - a.endMin };
  const cancelled = [...state.cancelled];
  const off: string[] = [];
  for (const l of a.lessons ?? []) {
    if (!lessonDays(a, l).includes(d)) continue;
    if (l.startMin >= i.endMin) {
      cancelled.push(`${l.id}@${i.day}`);
      off.push(l.title);
    } else if (l.endMin > i.endMin) {
      extensions[`${l.id}@${i.day}`] = i.endMin - l.endMin;
    }
  }
  const next = reflow({ ...state, extensions, cancelled }, now, `${a.title} finished early`);
  const lessons = off.length > 0 ? ` ${andList(off)} ${off.length === 1 ? 'is' : 'are'} off.` : '';
  return { state: next, ok: true, changed: true, message: `${a.title} ends at ${clock12(i.endMin)} ${when}.${lessons} The rest of the day is re-planned.${next.notes.length > 0 ? ` ${next.notes[0]}` : ''}` };
}
