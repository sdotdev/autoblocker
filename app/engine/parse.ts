// Turn a sentence into one intent. Plain rules, no model: the scheduler never
// depends on guessing, and anything this cannot read is asked about, not guessed.
//
//   "maths ran 20 over"            -> over 20
//   "I didn't finish the essay"    -> unfinished "essay"
//   "done with the worksheet"      -> done "worksheet"
//   "history was cancelled"        -> cancel "history"
//   "gym at 6"                     -> event, today 18:00
//   "dentist tomorrow 4pm for 1h"  -> event
//   "I have to do the maths worksheet by thursday" -> task, due Thursday
//   "I have to revise now"         -> now
//
// Questions, settings, edits and typed schedules are read first (ask.ts, settings-input.ts,
// edit.ts, schedule-input.ts, goals-input.ts); what none of them claims falls through to the
// rules below. Nothing here reads a clock: the caller gives `now` and the day.

import { parseAsk } from './ask.ts';
import { parseEdit } from './edit.ts';
import { parseGoal } from './goals-input.ts';
import type { Intent, ParseContext } from './intent.ts';
import { FILLER, SIZE_MINUTES, categoryOf, sizeOf, strip, titleOf, whatOf } from './lexicon.ts';
import { parseEntry } from './schedule-input.ts';
import { parseSetting } from './settings-input.ts';
import { clockIn, dateIn, durationIn, norm } from './when.ts';

export type { Intent, ParseContext } from './intent.ts';

/** Lower case, no filler words in front, no full stop after. */
function tidy(input: string): string {
  let text = norm(input);
  for (let i = 0; i < 3; i++) text = text.replace(FILLER, '');
  return text.replace(/[.!?]+$/g, '').trim();
}

function parseSpecial(text: string, ctx: ParseContext): Intent | null {
  return parseAsk(text, ctx) ?? parseSetting(text, ctx) ?? parseEdit(text, ctx) ?? parseEntry(text, ctx) ?? parseGoal(text, ctx);
}

export function parse(input: string, ctx: ParseContext): Intent {
  const text = tidy(input);
  if (text === '') return { type: 'empty' };
  return parseSpecial(text, ctx) ?? plainRules(text, ctx, input);
}

/** Only the older rules: for a sentence that looked like an edit but named nothing that exists. */
export function parseLegacy(input: string, ctx: ParseContext): Intent {
  const text = tidy(input);
  return text === '' ? { type: 'empty' } : plainRules(text, ctx, input);
}

function plainRules(text: string, ctx: ParseContext, input: string): Intent {
  // Cancelled: "maths was cancelled", "cancel history", "no maths today".
  const cancelled = /^(.+?) (?:was|is|got|has been|been) (?:cancel(?:l?ed)|called off)\b/.exec(text) ?? /^(?:cancel(?:l?ed)?|skip(?:ped)?|drop(?:ped)?) (.+)$/.exec(text) ?? /^no (.+?) (?:today|tomorrow|this \w+)$/.exec(text);
  if (cancelled) return { type: 'cancel', what: whatOf(cancelled[1]) };

  // Did not finish: "didn't finish the essay", "didn't get to the worksheet", "ran out of time for maths".
  const unfinished = /\b(?:didn'?t|did not|haven'?t|have not|hasn'?t|couldn'?t|could not|wasn'?t able to|failed to|never) (?:get to |manage to |have time (?:to|for) |finish |do |complete |get round to |get around to )?(?:finish(?:ing)? |doing |do |complete |completing )?(.*)$/.exec(text) ?? /\bran out of time(?: for| to| on)?(.*)$/.exec(text) ?? /^(.+?) (?:isn'?t|is not|wasn'?t|not) (?:finished|done|complete)\b/.exec(text);
  if (unfinished && !/\b(?:over|late)\b/.test(unfinished[1] ?? '')) {
    return { type: 'unfinished', what: whatOf(unfinished[1] ?? '') };
  }

  // Running over: "running over", "maths ran 20 over", "need 15 more minutes", "taking longer".
  const over = /\b(?:running|ran|run|runs|going|went|am|im|i'm|it's|its|we're|were)(?: a bit| a little| quite| way)?(?: \d+(?: ?(?:min|mins|minutes?))?)? (?:over|late|behind)\b|\boverr[au]n\w*|\bneed (?:another |an extra |some )?(?:\d+|an?|few|couple of)? ?(?:more|extra|another)\b|\btaking (?:longer|ages)\b|\bstill (?:on|working|doing|at)\b|\b\d+ ?(?:min|mins|minutes?) (?:over|longer|more|late)\b|(?:^|\s)(?:\+|plus )\d+\b/.test(text);
  if (over) {
    const plus = /(?:\+|plus )(\d+)/.exec(text);
    const bare = /\b(\d{1,3})\b/.exec(text);
    const m = plus ? Number(plus[1]) : (durationIn(text)?.minutes ?? (bare ? Number(bare[1]) : 15));
    return { type: 'over', minutes: Math.min(120, Math.max(5, m)) };
  }

  // Done: "done", "finished the worksheet", "did the essay".
  const done = /^(?:i'?m |i am |i'?ve |ive |just |all )?(?:done|finished|completed|did)(?: with| the| my)? ?(.*)$/.exec(text);
  if (done && !/\b(?:to|by|due|before)\b/.test(done[1] ?? '')) {
    return { type: 'done', what: whatOf(done[1] ?? '') };
  }

  const hasDue = /\b(?:by|due|before|deadline|until|for) (?:the )?(?:today|tonight|tomorrow|tmrw|tmw|mon|tue|wed|thu|fri|sat|sun|next|end|this|in \d)/.test(text) || /\bdue\b/.test(text);
  const dayHit = dateIn(text, ctx.day);
  const day = dayHit?.day ?? ctx.day;
  const clock = clockIn(text, { nowMin: ctx.nowMin, onToday: day === ctx.day });
  const minutes = durationIn(strip(text, clock?.matched))?.minutes ?? null;

  // Do this now: it starts at this minute and everything else moves around it.
  if (/\b(?:right now|now|straight away|immediately|asap)\b/.test(text) && !clock) {
    const title = titleOf(strip(text, dayHit?.matched, durationIn(text)?.matched));
    const category = categoryOf(text, ctx.subjects);
    return { type: 'now', title: title || 'Something that came up', minutes: minutes ?? SIZE_MINUTES[sizeOf(text, null)], category };
  }

  // Something at a fixed time: "gym at 6", "dentist tomorrow 4pm for 1h", "4 to 5pm project".
  if (clock && !hasDue) {
    const length = clock.endMin !== null ? clock.endMin - clock.startMin : (minutes ?? 60);
    const title = titleOf(strip(text, clock.matched, dayHit?.matched, durationIn(strip(text, clock.matched))?.matched));
    return {
      type: 'event',
      title: title || 'Something at a set time',
      day,
      startMin: clock.startMin,
      minutes: length > 0 ? length : 60,
      category: categoryOf(text, ctx.subjects),
    };
  }

  // Otherwise it is something to do. With no due day it is for tomorrow.
  const title = titleOf(strip(text, dayHit?.matched, durationIn(text)?.matched));
  const size = sizeOf(text, minutes);
  const cue = /\b(have to|need to|gotta|must|should|got to|remind me|to do|todo|to-do|finish|complete|work on|add|put|schedule)\b/.test(text);
  return {
    type: 'task',
    title: title || input.trim(),
    due: hasDue || dayHit ? day : null,
    size,
    minutes: minutes ?? SIZE_MINUTES[size],
    category: categoryOf(text, ctx.subjects),
    ...(!hasDue && !dayHit && minutes === null && !cue && size === 'medium' ? { plain: true } : {}),
  };
}
