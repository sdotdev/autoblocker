// What stops a thing at a fixed time on a day: a lesson, a fixed block, school's free periods, sleep, the past.

import { isContainerName } from './lexicon.ts';
import { activeDay } from './plan.ts';
import type { State } from './state.ts';
import { at, clock12, dayLabel, dayOn, minuteOf } from './time.ts';
import type { Category } from './types.ts';

export function conflict(state: State, day: number, from: number, to: number, category: Category, now: number): string | null {
  if (day < activeDay(now, state.rules)) return 'That day has already passed.';
  if (day === activeDay(now, state.rules) && from < now - 5 && to <= now) return 'That time has already passed.';
  const mine = state.blocks.filter((b) => b.start < to && b.end > from);
  for (const b of mine) {
    if (b.sourceId === 'sleep') return asleep(state, from);
    if (b.kind === 'lesson' || (b.kind === 'anchor' && !b.container)) {
      // A school day with no lessons on it is open for what the block says may go inside it.
      const host = b.kind === 'anchor' ? state.anchors.find((a) => a.id === b.sourceId) : undefined;
      if (host && host.date === undefined && isContainerName(host.title) && (host.inside === 'any' || (host.inside === 'study' && category === 'study'))) continue;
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

/** Why a time in the night is refused, in the words that fit it: before waking, or after lights-out. */
function asleep(state: State, from: number): string {
  const wake = state.rules.wakeMin;
  const lights = (wake + 1440 - state.rules.sleepHours * 60) % 1440;
  const m = minuteOf(from);
  const fix = 'Sleep stays protected; to plan something then, change your wake time or sleep hours in Settings.';
  if (lights <= wake) return `That is during your sleep, ${clock12(lights)} to ${clock12(wake)}. ${fix}`;
  if (m < wake) return `That is before you wake up at ${clock12(wake)}. ${fix}`;
  if (m >= lights) return `That is after lights-out at ${clock12(lights)}. ${fix}`;
  return `That would run past lights-out at ${clock12(lights)}. ${fix}`;
}

/**
 * The nearest times a thing of this length could go on a day, one before and one after where it was asked
 * for, so a refusal is never a dead end. Empty when nothing fits that day.
 */
export function nearestSlots(state: State, day: number, minutes: number, category: Category, now: number, near: number): number[] {
  const ok: number[] = [];
  const opens = state.rules.wakeMin + state.rules.wakeRoutineMin;
  // Travel to and from a block is time too, so a suggestion does not land inside it.
  const travel = state.blocks.filter((b) => b.kind === 'buffer' && /:(?:before|after)$/.test(b.sourceId));
  for (let start = opens; start + minutes <= 1439; start += 5) {
    const from = at(day, start);
    const to = at(day, start + minutes);
    if (travel.some((b) => b.start < to && b.end > from)) continue;
    if (conflict(state, day, from, to, category, now) === null) ok.push(start);
  }
  const byDistance = [...ok].sort((a, b) => Math.abs(a - near) - Math.abs(b - near) || a - b);
  const first = byDistance[0];
  if (first === undefined) return [];
  // The nearest, then the nearest on the other side of what was asked for, or else one a good way off.
  const other = byDistance.find((s) => (s < near) !== (first < near) && Math.abs(s - first) >= 30) ?? byDistance.find((s) => Math.abs(s - first) >= 60);
  return other === undefined ? [first] : [first, other];
}

/** "Closest times that work on Friday: 3:50 pm or 7:30 am. Say it again with one of them, like "dentist friday at 3:50pm"." */
export function suggestion(state: State, title: string, day: number, minutes: number, category: Category, now: number, near: number): string {
  const slots = nearestSlots(state, day, minutes, category, now, near);
  const today = activeDay(now, state.rules);
  const when = dayLabel(day, today);
  const on = dayOn(day, today);
  if (slots.length === 0) return ` Nothing fits ${on === 'today' ? 'the rest of today' : on}; try another day.`;
  const list = slots.map((s) => clock12(s)).join(' or ');
  const typed = `${title.toLowerCase()}${day === today ? '' : ` ${when}`} at ${clock12(slots[0]).replace(':00', '').replace(' ', '')}`;
  return ` The closest times that work ${on} are ${list}. Say it again with one of them, like "${typed}".`;
}
