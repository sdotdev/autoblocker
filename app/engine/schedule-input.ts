// Typing a schedule: "school mon-fri 8:30-3:30", "maths mon wed 9-10", "work tue thu sat 4-9pm",
// "gym every tuesday at 6". Each sentence is one entry that repeats on some weekdays.
//
// A weekday alone ("gym tuesday at 6") is one date and stays the old event. It repeats when the
// person says so (every, a list, a range, weekdays, daily), when a header such as "monday:" came
// first, or when it is a lesson with a time range ("maths mon 9-10") in a timetable.

import type { Intent, ParseContext } from './intent.ts';
import { isContainerName, isSubject, nameOf, strip, typeOf } from './lexicon.ts';
import { clockIn, daysIn, daysLabel, durationIn, guessNote } from './when.ts';

const WEEKDAYS = [1, 2, 3, 4, 5];

/** "travel 20 min", "20 minute commute": the minutes and the words to take out. */
export function travelIn(text: string): { minutes: number; matched: string } | null {
  const w = /\b(?:travel(?:l?ing)?|commute|journey)(?: time)?\b/.exec(text);
  if (!w) return null;
  const end = w.index + w[0].length;
  const after = text.slice(end);
  const d = durationIn(after);
  if (d && after.indexOf(d.matched) <= 14) {
    return { minutes: d.minutes, matched: text.slice(w.index, end + after.indexOf(d.matched) + d.matched.length) };
  }
  const before = text.slice(0, w.index);
  const b = durationIn(before);
  if (b) {
    const at = before.indexOf(b.matched);
    if (['', 'of'].includes(before.slice(at + b.matched.length).trim())) return { minutes: b.minutes, matched: text.slice(at, end) };
  }
  return null;
}

/** A time range and some days in one sentence, whatever else it says: a line of a timetable. */
export function looksLikeSlot(text: string): boolean {
  const d = daysIn(text);
  const c = clockIn(d ? text.replace(d.matched, ' ') : text, { nowMin: 0, onToday: false, bare: true });
  return d !== null && c !== null && c.endMin !== null;
}

export function parseEntry(text: string, ctx: ParseContext): Intent | null {
  const travel = travelIn(text);
  const rest = travel ? text.replace(travel.matched, ' ') : text;
  const dh = daysIn(rest);
  const afterDays = dh ? rest.replace(dh.matched, ' ') : rest;
  // Days on their own do nothing: "mon-fri", "tue thu".
  if (dh && dh.days.length > 1 && afterDays.trim() === '' && !ctx.carry) {
    return { type: 'unclear', message: `${daysLabel(dh.days)} on its own does nothing. Say what happens then, like "gym ${dh.matched} at 6".` };
  }
  const school = /\b(school|college|university|uni|sixth form)\b/.test(text);
  const clock = clockIn(afterDays, { nowMin: ctx.nowMin, onToday: false, bare: !!(dh || ctx.carry || school || ctx.hosts?.length) });

  if (!clock) {
    if (travel) {
      const what = nameOf(strip(afterDays, ' to ', ' for ')).toLowerCase();
      return { type: 'travel', what: what === 'time' ? '' : what, minutes: travel.minutes };
    }
    // "gym every tuesday" says when but not at what time: ask, do not guess.
    if (dh?.recurring && !durationIn(afterDays)) {
      const title = nameOf(afterDays);
      if (title === '') return null;
      return { type: 'unclear', message: `When does ${title} start? Say a time, like "${title.toLowerCase()} ${dh.matched} at 6", or a length like "${title.toLowerCase()} ${dh.matched} 30 min".` };
    }
    return null;
  }

  const len = clock.endMin === null ? durationIn(strip(afterDays, clock.matched)) : null;
  const title = nameOf(strip(afterDays, clock.matched, len?.matched));
  let days = dh?.days ?? ctx.carry;
  let note: string | undefined;
  if (!days && clock.endMin !== null && isContainerName(title)) {
    days = WEEKDAYS;
    note = 'No days given, so I used Mon-Fri.';
  }
  // A subject with a time and no days, under a school block that covers it, takes the block's days.
  if (!days && clock.endMin !== null) {
    const host = ctx.hosts?.find((h) => clock.startMin >= h.startMin && clock.endMin! <= h.endMin);
    if (host && isSubject(title, host.lessons)) days = host.days;
  }
  if (!days) return null;
  note ??= guessNote(clock, text);

  const kind = typeOf(title);
  // A lone weekday is one date, unless it is a lesson or a shift ("work tue 4-9pm"), is in a timetable, or is said to repeat.
  const repeats =
    ctx.carry !== undefined || note !== undefined || !dh || dh.recurring || (clock.endMin !== null && dh.prefix === '' && (ctx.timetable === true || kind !== 'other'));
  if (!repeats) return null;
  if (title === '') return { type: 'unclear', message: 'What is it called? Put a name with the time, like "maths mon wed 9-10".' };

  const endMin = clock.endMin ?? Math.min(24 * 60 - 1, clock.startMin + (len?.minutes ?? 60));
  return {
    type: 'entry',
    title,
    days,
    startMin: clock.startMin,
    endMin,
    kind,
    travel: travel?.minutes,
    said: text,
    ...(note ? { note } : {}),
  };
}
