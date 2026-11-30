// Shared set-up for the tests of what is typed into the bar.

import { MON, RULES, SCHOOL_DAY, TUE, at } from './fixtures.ts';
import { capture, undo } from './capture.ts';
import { addHomework, emptyState, reflow, type State } from './state.ts';
import { clock } from './time.ts';
import type { Anchor, Block } from './types.ts';

export { MON, TUE, RULES, at, capture, undo };
export const WED = MON + 2;
export const THU = MON + 3;
export const FRI = MON + 4;

/** An instant: a day and "09:40". */
export const T = (day: number, hhmm: string): number => at(day, Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3)));

/** Nothing set up yet, on Monday at 07:30. */
export const blank = (now = T(MON, '07:30')): State => reflow(emptyState(RULES), now);

/** A school week with lessons, a worksheet due Tuesday and an essay due Friday, on Monday at 15:45. */
export function week(now = T(MON, '15:45')): State {
  let s: State = { ...emptyState(RULES), anchors: [SCHOOL_DAY] };
  s = addHomework(s, { title: 'Maths worksheet', subject: 'Maths', due: TUE, size: 'medium' }, T(MON, '07:30'));
  s = addHomework(s, { title: 'English essay', subject: 'English', due: FRI, size: 'big' }, T(MON, '07:30'));
  return reflow(s, now);
}

export const NOW = T(MON, '15:45');

/** Type a sentence; returns the whole result. */
export const say = (s: State, text: string, now = NOW) => capture(s, text, now);

export const anchor = (s: State, title: string): Anchor | undefined => s.anchors.find((a) => a.title.toLowerCase() === title.toLowerCase());
export const lessonsOf = (s: State, title = 'School') =>
  (anchor(s, title)?.lessons ?? []).map((l) => `${l.title} ${clock(l.startMin)}-${clock(l.endMin)}${l.days ? ` d${l.days.join('')}` : ''}`);

export const blocksOn = (s: State, day: number): Block[] => s.blocks.filter((b) => b.start >= T(day, '00:00') && b.start < T(day + 1, '00:00'));
export const named = (s: State, label: string, day = MON): Block | undefined => blocksOn(s, day).find((b) => b.label === label);
export const span = (b?: Block): string => (b ? `${clock(b.start)}-${clock(b.end)}` : 'none');
