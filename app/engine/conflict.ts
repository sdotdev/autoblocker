// What stops a thing at a fixed time on a day: a lesson, a fixed block, school's free periods, sleep, the past.

import { activeDay } from './plan.ts';
import type { State } from './state.ts';
import { clock12 } from './time.ts';
import type { Category } from './types.ts';

export function conflict(state: State, day: number, from: number, to: number, category: Category, now: number): string | null {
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
