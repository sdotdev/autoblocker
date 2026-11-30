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
import { parseChatter, parseQuestion, parseTalk } from './chatter.ts';
import { FILLER, PERSONAL, SIZE_MINUTES, categoryOf, fixTypos, isPersonal, sizeOf, strip, titleOf, whatOf } from './lexicon.ts';
import { parseEntry } from './schedule-input.ts';
import { parseSetting } from './settings-input.ts';
import { badClock, clock12Plain, clockIn, dateIn, durationIn, guessNote, norm } from './when.ts';

export type { Intent, ParseContext } from './intent.ts';

/** Lower case, no filler words in front, no full stop after. */
function tidy(input: string): string {
  let text = fixTypos(norm(input));
  for (let i = 0; i < 3; i++) text = text.replace(FILLER, '').replace(POLITE, '');
  return text.replace(/[.!?]+$/g, '').trim();
}

/** "can you add gym at 6", "could you please ...": a polite way to say a statement. */
const POLITE = /^(?:can|could|would|will) you (?:please )?/;

/** "free period tuesday 11-12": a free period is the time between lessons, not something to add. */
const FREE_PERIOD = /^(?:a |my |the |an? extra )?(?:free (?:period|lesson)|spare (?:period|lesson)|study (?:period|hall)|frees?\b)/;

/** Bare numbers after a day or a chapter are not times: "pages 4-5", "chapter 3-4". */
const PAGEISH = /\b(?:pages?|pp?|chapters?|ch|exercises?|ex|questions?|qs?|unit|units|section|sections|problems?|lines?|slides?|numbers?)\b/;

function parseSpecial(text: string, ctx: ParseContext): Intent | null {
  return parseAsk(text, ctx) ?? parseSetting(text, ctx) ?? parseEdit(text, ctx) ?? parseEntry(text, ctx) ?? parseGoal(text, ctx);
}

export function parse(input: string, ctx: ParseContext): Intent {
  const text = tidy(input);
  if (text === '') return { type: 'empty' };
  const talk = parseTalk(input);
  if (talk) return talk;
  if (FREE_PERIOD.test(text)) {
    return {
      type: 'unclear',
      message: 'A free period is just time in School with no lesson in it, so there is nothing to add. To have one then, leave that time out of your lessons. To use it, add something to do, like "revise tuesday 11-12".',
    };
  }
  const bad = badClock(text);
  if (bad) {
    const t = bad.replace(/^(?:at|from|@) ?/, '');
    return { type: 'unclear', message: `I couldn't read the time "${t}". Try something like "gym at 6pm", "gym at 6:30" or "gym at 18:00".` };
  }
  return parseSpecial(text, ctx) ?? plainRules(text, ctx, input);
}

/** Only the older rules: for a sentence that looked like an edit but named nothing that exists. */
export function parseLegacy(input: string, ctx: ParseContext): Intent {
  const text = tidy(input);
  return text === '' ? { type: 'empty' } : plainRules(text, ctx, input);
}

function plainRules(text: string, ctx: ParseContext, input: string): Intent {
  const question = parseQuestion(text, input, ctx);
  if (question) return question;

  // Cancelled: "maths was cancelled", "cancel history", "no maths today".
  const cancelled = /^(.+?) (?:was|is|got|has been|been) (?:cancel(?:l?ed)|called off)\b/.exec(text) ?? /^(?:cancel(?:l?ed)?|skip(?:ped)?|drop(?:ped)?) (.+)$/.exec(text) ?? /^no (.+?) (?:today|tomorrow|this \w+)$/.exec(text);
  if (cancelled) {
    // "no school today": today is meant, and only today.
    return { type: 'cancel', what: whatOf(cancelled[1]), ...(/\btoday\b/.test(text) ? { day: ctx.day } : {}) };
  }

  // Did not finish: "didn't finish the essay", "didn't get to the worksheet", "ran out of time for maths".
  const unfinished = /\b(?:didn'?t|did not|haven'?t|have not|hasn'?t|couldn'?t|could not|wasn'?t able to|failed to|never) (?:get to |manage to |have time (?:to|for) |finish |do |complete |get round to |get around to )?(?:finish(?:ing)? |doing |do |complete |completing )?(.*)$/.exec(text) ?? /\bran out of time(?: for| to| on)?(.*)$/.exec(text) ?? /^(.+?) (?:isn'?t|is not|wasn'?t|not) (?:finished|done|complete)\b/.exec(text);
  if (unfinished && !/\b(?:over|late)\b/.test(unfinished[1] ?? '')) {
    return { type: 'unfinished', what: whatOf(unfinished[1] ?? '') };
  }

  // Running over: "running over", "maths ran 20 over", "need 15 more minutes", "taking longer".
  const overRe = /\b(?:running|ran|run|runs|going|went|am|im|i'm|it's|its|we're|were)(?: a bit| a little| quite| way)?(?: \d+(?: ?(?:min|mins|minutes?))?)? (?:over|late|behind)\b|\boverr[au]n\w*|\bneed (?:another |an extra |some )?(?:\d+|an?|few|couple of)? ?(?:more|extra|another)\b|\btaking (?:longer|ages)\b|\bstill (?:on|working|doing|at)\b|\b\d+ ?(?:min|mins|minutes?) (?:over|longer|more|late)\b|(?:^|\s)(?:\+|plus )\d+\b/;
  const over = overRe.exec(text);
  if (over) {
    const plus = /(?:\+|plus )(\d+)/.exec(text);
    const bare = /\b(\d{1,3})\b/.exec(text);
    const m = plus ? Number(plus[1]) : (durationIn(text)?.minutes ?? (bare ? Number(bare[1]) : 15));
    // What ran over, if it was said: "maths ran 20 over" (before it) or "still on the essay" (after it).
    const rest = `${text.slice(0, over.index)} ${text.slice(over.index + over[0].length)}`.replace(durationIn(text)?.matched ?? '\u0000', ' ');
    const what = whatOf(rest.replace(/\b(?:i'm|it's|we're|i've|i'll|they're)\b/g, ' ').replace(/\b(?:\d+|minutes?|mins?|more|extra|longer|late|over|behind|still|it|its|this|that|we|they|i|me|am|im|are|were|was|running|going|taking|ages|and|but|so|because)\b/g, ' '));
    return { type: 'over', minutes: Math.min(120, Math.max(5, m)), ...(what === '' ? {} : { what }) };
  }

  // Done: "done", "finished the worksheet", "did the essay".
  const done = /^(?:i'?m |i am |i'?ve |ive |just |all )?(?:done|finished|completed|did)(?: with| the| my)? ?(.*)$/.exec(text);
  if (done && !/\b(?:to|by|due|before)\b/.test(done[1] ?? '')) {
    return { type: 'done', what: whatOf(done[1] ?? '') };
  }

  // "maths homework done", "the essay is finished": the same, said the other way round.
  const doneAfter = /^(.+?) (?:is |are |was |has been |have been |got |is all |all )?(?:done|finished|completed?)$/.exec(text);
  if (doneAfter && !/\b(?:to|by|due|before|not|never|nearly|almost)\b/.test(doneAfter[1])) {
    const what = whatOf(doneAfter[1]);
    return { type: 'done', what: /^(?:it|its|it's|that|this|all|everything|i|i'm|im|we|they)$/.test(what) ? '' : what };
  }

  const hasDue = /\b(?:by|due|before|deadline|until|for) (?:the )?(?:today|tonight|tomorrow|tmrw|tmw|mon|tue|wed|thu|fri|sat|sun|next|end|this|in \d)/.test(text) || /\bdue\b/.test(text);
  const dayHit = dateIn(text, ctx.day);
  const day = dayHit?.day ?? ctx.day;
  // "tuesday 11-12" is a time range; "pages 4-5" is not.
  const clock = clockIn(text, { nowMin: ctx.nowMin, onToday: day === ctx.day, bare: dayHit !== null && !PAGEISH.test(text) });
  const minutes = durationIn(strip(text, clock?.matched))?.minutes ?? null;

  // "gym 6": a bare number after a name is not a time it dares to guess.
  const bareNumber = /^([a-z][a-z' ]*?) (\d{1,2})$/.exec(text);
  if (!clock && bareNumber && isPersonal(bareNumber[1]) && !PAGEISH.test(text)) {
    const name = bareNumber[1].trim();
    return { type: 'unclear', message: `Is that ${bareNumber[2]} o'clock? Put "at" before the time, like "${name} at ${bareNumber[2]}" (or "${name} at ${bareNumber[2]}am" for the morning).` };
  }

  // "gym tonight": an evening thing with no time is set for the evening, and says so.
  const evening = /\b(tonight|this evening|tomorrow (?:night|evening)|(?:on )?\w+ (?:night|evening))\b/.exec(text);
  if (!clock && !hasDue && evening && isPersonal(text)) {
    const startMin = day === ctx.day ? Math.max(18 * 60, Math.ceil((ctx.nowMin + 15) / 5) * 5) : 18 * 60;
    const title = titleOf(strip(text, dayHit?.matched, evening[0], durationIn(text)?.matched).replace(/\b(?:night|evening|tonight)\b/g, ' '));
    const at = clock12Plain(startMin);
    return {
      type: 'event',
      title: title || 'Something this evening',
      day,
      startMin,
      minutes: minutes ?? 60,
      category: 'personal',
      guess: `You gave no time, so I put it in the evening (${at}). Say "${(title || 'it').toLowerCase()} at 7" to change it.`,
    };
  }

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
    // "gym at midnight" with no day is the midnight that is coming: the start of tomorrow.
    const midnight = /\bmidnight\b/.test(clock.matched) && !dayHit;
    return {
      ...(guessNote(clock, text) ? { guess: guessNote(clock, text) } : {}),
      type: 'event',
      title: title || 'Something at a set time',
      day: midnight ? day + 1 : day,
      startMin: clock.startMin,
      minutes: length > 0 ? length : 60,
      category: categoryOf(text, ctx.subjects),
    };
  }

  // Not a plan at all: a command it does not have, a feeling, mashed keys. Said so, not added.
  const chatter = parseChatter(text, input, ctx);
  if (chatter) return chatter;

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
