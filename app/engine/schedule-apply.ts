// Putting typed schedule entries into the state: lessons inside School, blocks of their own,
// repeating events, practice goals and travel time. Personal things never go in a lesson or a
// school free period; a refusal says why and gives the earliest time that works.

import type { Applied, Entry, Intent } from './intent.ts';
import { andList, isContainerName, isPersonal } from './lexicon.ts';
import { lookup } from './match.ts';
import { activeDay } from './plan.ts';
import { reflow, type State } from './state.ts';
import { clock12, dateLabel, minutesText, weekday } from './time.ts';
import type { Anchor, Goal, Lesson } from './types.ts';
import { daysLabel, timeSpan } from './when.ts';

const overlap = (a0: number, a1: number, b0: number, b1: number): boolean => a0 < b1 && b0 < a1;
const sameSet = (a: number[], b: number[]): boolean => a.length === b.length && a.every((d) => b.includes(d));
const union = (a: number[], b: number[]): number[] => [...new Set([...a, ...b])].sort((x, y) => x - y);
const upper = (s: string): string => (s === '' ? s : s[0].toUpperCase() + s.slice(1));

interface Candidate {
  title: string;
  days: number[];
  startMin: number;
  endMin: number;
}

/** What is in the way of a repeating thing, or null. Lessons and fixed blocks are busy; School's free periods are for study. */
export function clash(state: State, c: Candidate, ignore: string | undefined, today: number): string | null {
  for (const a of state.anchors) {
    if (a.id === ignore) continue;
    if (a.date !== undefined) {
      if (a.date >= today && c.days.includes(weekday(a.date)) && overlap(c.startMin, c.endMin, a.startMin, a.endMin)) {
        return `You have ${a.title} on ${dateLabel(a.date)}, ${clock12(a.startMin)} to ${clock12(a.endMin)}.`;
      }
      continue;
    }
    const common = a.days.filter((d) => c.days.includes(d));
    if (common.length === 0) continue;
    const after = a.endMin + a.travelAfter;
    for (const l of a.lessons ?? []) {
      const own = (l.days ?? a.days).filter((d) => common.includes(d));
      if (own.length > 0 && overlap(c.startMin, c.endMin, l.startMin, l.endMin)) {
        return `You are in ${l.title} then, from ${clock12(l.startMin)} to ${clock12(l.endMin)}. The earliest outside ${a.title} is ${clock12(after)}.`;
      }
    }
    if (overlap(c.startMin, c.endMin, a.startMin, a.endMin)) {
      if ((a.lessons?.length ?? 0) > 0) {
        if (a.inside === 'any') continue;
        return `That is during ${a.title}, which ends at ${clock12(a.endMin)}. The earliest outside it is ${clock12(after)}.`;
      }
      return `You are in ${a.title} then, from ${clock12(a.startMin)} to ${clock12(a.endMin)}. The earliest after it is ${clock12(after)}.`;
    }
  }
  return null;
}

/** A block that can hold lessons: School, college, or anything that already has lessons. */
const holdsLessons = (a: Anchor): boolean => a.date === undefined && ((a.lessons?.length ?? 0) > 0 || isContainerName(a.title));

const lessonDays = (a: Anchor, l: Lesson): number[] => l.days ?? a.days;

function describe(e: Entry, where: string, extra = ''): string {
  const when = `${e.title} ${timeSpan(e.startMin, e.endMin)} ${where}`;
  return `Added ${when}${extra}.`;
}

export function applyEntry(state: State, e: Entry, now: number): Applied {
  const today = activeDay(now, state.rules);
  const refuse = (message: string): Applied => ({ state, ok: false, message });
  const title = upper(e.title);
  const days = [...new Set(e.days)].sort((a, b) => a - b);
  if (e.endMin <= e.startMin) return refuse(`${title} has to end after it starts.`);
  const note = e.note ? ` ${e.note}` : '';
  const travel = e.travel && e.travel > 0 ? ` with ${e.travel} min travel each way` : '';

  let anchors = state.anchors;
  let nextId = state.nextId;
  const pieces: string[] = [];
  let group: Applied['group'];
  let standalone = days;

  // A lesson goes inside the School (or college) block that covers it, on the days it covers.
  const host = isPersonal(title) || isContainerName(title)
    ? undefined
    : anchors.find((a) => holdsLessons(a) && e.startMin >= a.startMin && e.endMin <= a.endMin && a.days.some((d) => days.includes(d)));
  if (host) {
    const common = days.filter((d) => host.days.includes(d));
    const same = (host.lessons ?? []).find((l) => l.title.toLowerCase() === title.toLowerCase() && l.startMin === e.startMin && l.endMin === e.endMin);
    const clashing = (host.lessons ?? []).find(
      (l) => l !== same && lessonDays(host, l).some((d) => common.includes(d)) && overlap(e.startMin, e.endMin, l.startMin, l.endMin),
    );
    if (clashing) {
      return refuse(`${title} cannot go there. You are in ${clashing.title} then, from ${clock12(clashing.startMin)} to ${clock12(clashing.endMin)}.`);
    }
    let lesson: Lesson;
    if (same) {
      const merged = union(lessonDays(host, same), common);
      if (sameSet(merged, lessonDays(host, same))) {
        return { state, ok: true, message: `${title} is already in ${host.title} on ${daysLabel(common)}.` };
      }
      lesson = { ...same, days: sameSet(merged, host.days) ? undefined : merged };
    } else {
      lesson = { id: `l${nextId}`, title, days: sameSet(common, host.days) ? undefined : common, startMin: e.startMin, endMin: e.endMin };
      nextId += 1;
    }
    anchors = anchors.map((a) =>
      a.id !== host.id
        ? a
        : { ...a, inside: a.inside ?? 'study', lessons: same ? (a.lessons ?? []).map((l) => (l === same ? lesson : l)) : [...(a.lessons ?? []), lesson] },
    );
    pieces.push(describe(e, `${daysLabel(common)} inside ${host.title}`, note));
    group = { id: host.id, title: host.title, lesson: true, created: false };
    standalone = days.filter((d) => !host.days.includes(d));
  }

  // The rest, or all of it when no block covers it: a block of its own.
  if (standalone.length > 0) {
    const dup = anchors.find(
      (a) => a.date === undefined && a.title.toLowerCase() === title.toLowerCase() && a.startMin === e.startMin && a.endMin === e.endMin,
    );
    if (dup && sameSet(union(dup.days, standalone), dup.days)) {
      return { state, ok: true, message: `${title} is already on ${daysLabel(standalone)} at ${clock12(e.startMin)}.` };
    }
    // For a whole School block, lessons typed earlier on their own will sit inside it, so they are not in its way.
    const container = isContainerName(title);
    const inside = container
      ? anchors.filter(
          (a) => a.date === undefined && !a.lessons?.length && !isContainerName(a.title) && !isPersonal(a.title) && a.startMin >= e.startMin && a.endMin <= e.endMin && a.days.every((d) => standalone.includes(d)),
        )
      : [];
    const stop = clash({ ...state, anchors: anchors.filter((a) => !inside.includes(a)) }, { title, days: standalone, startMin: e.startMin, endMin: e.endMin }, dup?.id, today);
    if (stop) {
      const hint = anchors.some((a) => a.date === undefined && a.title.toLowerCase() === title.toLowerCase())
        ? ` ${title} is already set up; to change it say "change ${title.toLowerCase()} to ${timeSpan(e.startMin, e.endMin)}".`
        : '';
      return refuse(`${title} cannot go there. ${stop}${hint}`);
    }
    if (dup) {
      anchors = anchors.map((a) => (a === dup ? { ...a, days: union(a.days, standalone) } : a));
      pieces.push(`${title} now runs ${daysLabel(union(dup.days, standalone))}, ${timeSpan(e.startMin, e.endMin)}.`);
    } else {
      const t = e.travel ?? 0;
      const anchor: Anchor = {
        id: `a${nextId}`,
        title,
        days: standalone,
        startMin: e.startMin,
        endMin: e.endMin,
        travelBefore: t,
        travelAfter: t,
        type: e.kind,
        inside: container ? 'study' : 'busy',
      };
      nextId += 1;
      let absorbed = '';
      if (inside.length > 0) {
        // Lessons typed earlier on their own now sit inside it.
        anchor.lessons = inside.map((a) => ({ id: a.id, title: a.title, days: sameSet(a.days, standalone) ? undefined : a.days, startMin: a.startMin, endMin: a.endMin }));
        anchors = anchors.filter((a) => !inside.includes(a));
        absorbed = ` ${andList(inside.map((a) => a.title))} ${inside.length === 1 ? 'is' : 'are'} now inside it as ${inside.length === 1 ? 'a lesson' : 'lessons'}.`;
      }
      anchors = [...anchors, anchor];
      const every = standalone.length === 7 ? 'every day' : container || e.kind !== 'other' ? daysLabel(standalone) : `every ${daysLabel(standalone)}`;
      pieces.push(describe(e, every, `${travel}${note}${absorbed}`));
      if (!group) group = { id: anchor.id, title, lesson: false, created: true };
    }
  }
  // Inside School on some days and on its own on the rest: one sentence, not two.
  if (host && standalone.length > 0 && pieces.length === 2) {
    const inHost = days.filter((d) => host.days.includes(d));
    pieces.splice(0, pieces.length, `Added ${title} ${timeSpan(e.startMin, e.endMin)} ${daysLabel(days)}: inside ${host.title} on ${daysLabel(inHost)}, and on its own on ${daysLabel(standalone)}.${note}`);
  }
  const next = reflow({ ...state, anchors, nextId }, now, 'your timetable changed');
  return { state: next, ok: true, changed: true, message: pieces.join('\n'), group };
}

/** "school travel 20 min": the time to get there and back, on a block that is already set up. */
export function applyTravel(state: State, i: Extract<Intent, { type: 'travel' }>, now: number): Applied {
  const nothing = (message: string): Applied => ({ state, message, ok: false });
  if (i.what === '') return nothing('Travel for what? Say it with the name, like "school travel 20 min".');
  const found = lookup(state.anchors.filter((a) => a.date === undefined), i.what, (a) => a.title);
  if ('none' in found) return nothing(`I could not find "${i.what}" to add travel to.`);
  if ('many' in found) return nothing(`Which one: ${found.many.map((a) => a.title).join(', ')}? Say the name, like "${found.many[0].title.toLowerCase()} travel ${i.minutes} min".`);
  const a = found.hit;
  const next = reflow(
    { ...state, anchors: state.anchors.map((x) => (x.id === a.id ? { ...x, travelBefore: i.minutes, travelAfter: i.minutes } : x)) },
    now,
    'your timetable changed',
  );
  return { state: next, ok: true, changed: true, message: `Travel to and from ${a.title} is now ${minutesText(i.minutes)} each way.` };
}

/** Practice with no fixed time: a weekly goal the planner finds room for. */
export function applyGoal(state: State, i: Extract<Intent, { type: 'goal' }>, now: number): Applied {
  const title = upper(i.title);
  const old = state.goals.find((g) => g.title.toLowerCase() === title.toLowerCase());
  const goal: Goal = { id: old?.id ?? `g${state.nextId}`, title, targetMin: i.targetMin, blockMin: i.blockMin, prefer: i.prefer, category: i.category === 'study' ? 'study' : 'personal' };
  const goals = old ? state.goals.map((g) => (g === old ? goal : g)) : [...state.goals, goal];
  const next = reflow({ ...state, goals, nextId: old ? state.nextId : state.nextId + 1 }, now, `${title} was added`);
  const where = i.prefer === 'any' ? 'any free time' : `${i.prefer} time`;
  return {
    state: next,
    ok: true,
    changed: true,
    message: `${old ? 'Updated' : 'Added'} goal ${title}: ${minutesText(i.targetMin)} a week${i.note ? ` (${i.note})` : ''}, in blocks of up to ${minutesText(i.blockMin)}. It has no fixed time, so I place it in ${where} and each block says why.`,
  };
}

/**
 * The message for a lesson that would overlap another in the same block on a shared day, or null.
 * Used when a lesson is saved from the timetable screen; typed lessons are refused the same way in applyEntry.
 */
export function lessonOverlap(parent: Anchor, lessonId: string, days: number[], startMin: number, endMin: number): string | null {
  const hit = (parent.lessons ?? []).find((l) => l.id !== lessonId && lessonDays(parent, l).some((d) => days.includes(d)) && overlap(startMin, endMin, l.startMin, l.endMin));
  return hit ? `That overlaps ${hit.title}, which is ${timeSpan(hit.startMin, hit.endMin)}. Change one of the times so they do not overlap.` : null;
}
