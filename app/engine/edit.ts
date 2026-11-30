// Edits and deletes, read from a sentence:
//
//   "move gym to 7"            "rename essay to English essay"     "delete the essay"
//   "remove maths on friday"   "change maths to 9-10"              "push the essay to tomorrow"
//   "essay is big"             "make the worksheet 45 minutes"     "no school tomorrow"
//   "school finishes early today at 1"
//
// This only reads; which thing is meant, and whether it is allowed, is decided in edit-apply.ts.

import type { Intent, ParseContext } from './intent.ts';
import { strip, whatOf } from './lexicon.ts';
import type { Size, Window } from './types.ts';
import { NUMBERS, clockIn, dateIn, durationIn } from './when.ts';

const THE = '(?:the |my |our )?';
const SIZES: Record<string, Size> = {
  big: 'big', large: 'big', huge: 'big', long: 'big', major: 'big', heavy: 'big', bigger: 'big', longer: 'big',
  small: 'quick', tiny: 'quick', quick: 'quick', short: 'quick', little: 'quick', easy: 'quick', brief: 'quick', smaller: 'quick', shorter: 'quick', quicker: 'quick',
  medium: 'medium', normal: 'medium', average: 'medium',
};

/** The part of a phrase that names the thing, and the day the person added to pick one of several. */
function target(raw: string, ctx: ParseContext): { what: string; on?: number } {
  const d = dateIn(raw, ctx.day, { includeToday: true });
  const cleaned = raw.replace(/\b(deadline|due date|due|start time|time)\s*$/, '');
  return d ? { what: whatOf(strip(cleaned, d.matched)), on: d.day } : { what: whatOf(cleaned) };
}

/** Where something is being moved to: a day, a time, a part of the day. */
function destination(tail: string, ctx: ParseContext): Extract<Intent, { type: 'move' }> | null {
  const date = dateIn(tail, ctx.day);
  const rest = date ? strip(tail, date.matched) : tail;
  let clock = clockIn(rest, { nowMin: ctx.nowMin, onToday: false, bare: true });
  if (!clock) {
    const bare = /^(?:at |around |about |to )?(\d{1,2}(?::\d{2})?(?: ?[ap]m)?)$/.exec(rest.trim());
    if (bare) clock = clockIn(`at ${bare[1]}`, { nowMin: ctx.nowMin, onToday: false });
  }
  const win = /\b(morning|afternoon|evening)s?\b/.exec(rest);
  if (!date && !clock && !win) return null;
  return {
    type: 'move',
    what: '',
    day: date?.day,
    startMin: clock?.startMin,
    endMin: clock?.endMin,
    loose: clock?.loose,
    window: win ? (win[1] as Window) : undefined,
  };
}

export function parseEdit(text: string, ctx: ParseContext): Intent | null {
  let m: RegExpExecArray | null;

  m = new RegExp(`^(?:rename|retitle|re-title|relabel) ${THE}(.+?) (?:to|as|into) (.+)$`).exec(text);
  if (m) return { type: 'rename', ...target(m[1], ctx), to: m[2].trim() };

  // "school finishes early today at 1": the day is cut short, nothing else.
  m = new RegExp(`^${THE}(.+?) (?:finish(?:es)?|ends?|ending|stops?|is over|lets? out|gets? out|closes?)\\b(.*)$`).exec(text);
  if (m && /\b(?:at|by|around)\b/.test(m[2]) && (/\bearly\b/.test(m[2]) || dateIn(m[2], ctx.day))) {
    const clock = clockIn(m[2].replace(/\b(?:by|around)\b/, 'at'), { nowMin: ctx.nowMin, onToday: false });
    const date = dateIn(m[2], ctx.day, { includeToday: true });
    if (clock && clock.endMin === null) return { type: 'early', what: whatOf(m[1]), day: date?.day ?? ctx.day, endMin: clock.startMin };
  }

  // "no school tomorrow", "cancel maths on friday", "gym is off on thursday": one day off, not forever.
  const off =
    new RegExp(`^no ${THE}(.+?) (.+)$`).exec(text) ??
    new RegExp(`^(?:cancel|skip|drop|scrap)(?:ped)? ${THE}(.+?) (?:on |for )?((?:today|tomorrow|tmrw|tmw|this |next |on |in |the |sun|mon|tue|wed|thu|fri|sat|\\d).*)$`).exec(text) ??
    new RegExp(`^${THE}(.+?) (?:is|are|got|gets|will be) (?:off|cancel(?:l?ed)|called off) (?:on |for )?(.+)$`).exec(text) ??
    new RegExp(`^(?:i )?(?:don'?t|do not) have ${THE}(.+?) (?:on |for )?(.+)$`).exec(text);
  if (off) {
    const d = dateIn(off[2], ctx.day, { includeToday: true });
    // "no maths today" is the old cancel; only another day needs to be told apart.
    if (d && d.day !== ctx.day && strip(off[2], d.matched).trim() === '') return { type: 'skip', what: whatOf(off[1]), day: d.day };
  }

  m = new RegExp(`^(?:delete|remove|get rid of|scrap|forget(?: about)?|erase|ditch) ${THE}(.+?)(?: from (?:my |the )?(?:list|calendar|schedule|timetable|plan|week|day))?$`).exec(text);
  if (m) return { type: 'delete', ...target(m[1].replace(/^(?:all|every) /, ''), ctx) };

  // A length: "make the worksheet 45 minutes", "the worksheet takes 45 min", "change maths to 45 minutes".
  const len = durationIn(text);
  const atEnd = len !== null && text.endsWith(len.matched);
  if (len && atEnd) {
    const head = text.slice(0, text.length - len.matched.length).trim();
    m = new RegExp(`^(?:make|set|change|update|extend|shorten|lengthen|resize) ${THE}(.+?)(?: to| be| take| last| for| about| around)*$`).exec(head);
    if (m) return { type: 'resize', ...target(m[1], ctx), minutes: len.minutes };
    m = new RegExp(`^${THE}(.+?) (?:is|should be|takes?|should take|will take|lasts?|runs? for)(?: (?:about|around|only|just))*$`).exec(head);
    if (m) return { type: 'resize', ...target(m[1], ctx), minutes: len.minutes, soft: true };
  }

  // A size: "essay is big", "make the essay bigger".
  m = new RegExp(`^${THE}(.+?) (?:is|are|should be|will be|looks?|seems?) (?:a )?(?:really |very |quite |pretty |so )?(${Object.keys(SIZES).join('|')})(?: one| job| task)?$`).exec(text);
  if (m) return { type: 'size', what: whatOf(m[1]), size: SIZES[m[2]], soft: true };
  m = new RegExp(`^make ${THE}(.+?) (${Object.keys(SIZES).join('|')})$`).exec(text);
  if (m) return { type: 'size', what: whatOf(m[1]), size: SIZES[m[2]] };

  // "push gym back 30 minutes", "move maths 15 minutes earlier": a fixed block shifted by minutes.
  {
    const dir = /\b(earlier|sooner|before|forward)\s*$/.test(text) && !/^(?:push|postpone|delay|defer)\b/.test(text) ? -1 : /\bearlier\s*$|\bsooner\s*$/.test(text) ? -1 : 1;
    const bare = text.replace(/\s+(?:later|earlier|sooner|ahead|forward|back|out)\s*$/, '');
    const dur = durationIn(bare);
    if (dur && bare.endsWith(dur.matched)) {
      const head = bare.slice(0, bare.length - dur.matched.length).replace(/\s+by\s*$/, '').trim();
      m = new RegExp(`^(?:push|postpone|delay|defer|bump|move|shift)(?: back| forward)? ${THE}(.+?)(?: back| forward| out)?$`).exec(head);
      if (m && dur.minutes >= 1 && dur.minutes <= 600 && !/\b(?:to|until|till|onto|at)\b/.test(m[1])) return { type: 'move', ...target(m[1], ctx), byMin: dir * dur.minutes };
    }
  }

  // "push the essay back a day", "delay it by 2 days".
  m = new RegExp(`^(?:push|postpone|delay|defer|bump)(?: back)? ${THE}(.+?)(?: back| forward| out)? (?:by )?(an? day|an? week|\\w+ days?|\\w+ weeks?)$`).exec(text);
  if (m) {
    const n = /(\d+|an?|one|two|three|four|five|six|seven)/.exec(m[2]);
    const k = n ? (/^\d/.test(n[1]) ? Number(n[1]) : NUMBERS[n[1]]) : null;
    if (k !== null) return { type: 'move', ...target(m[1], ctx), by: k * (/week/.test(m[2]) ? 7 : 1) };
  }

  // "move gym to 7", "change maths to 9-10", "push the essay to tomorrow".
  m = new RegExp(`^(move|push|postpone|delay|defer|reschedule|bump|shift|change|set|put|switch|make)(?: back| forward| out)? ${THE}(.+?)(?: back| forward| out)? (?:to|until|till|onto|for|at) (.+)$`).exec(text);
  if (m) {
    const dest = destination(m[3], ctx);
    // "put dentist at 4pm tomorrow" is a new event unless there is a dentist to move.
    const soft = /^(?:set|put|make)$/.test(m[1]);
    if (dest) return { ...dest, ...target(m[2], ctx), ...(soft ? { soft: true } : {}) };
    if (/^(?:move|push|postpone|delay|reschedule|bump)\b/.test(text)) {
      return { type: 'unclear', message: `Move it to when? Say a day or a time, like "${text.split(' ')[0]} ${m[2]} to tomorrow" or "to 7".` };
    }
  }
  // "move the dentist": it names a thing but not where. If there is no such thing, apply says so.
  m = new RegExp(`^(?:move|push|postpone|reschedule|delay|bump|shift)(?: back| forward| out)? ${THE}(.+)$`).exec(text);
  if (m && !/^(?:it|that|this)$/.test(m[1].trim())) return { type: 'move', ...target(m[1], ctx) };
  if (/^(?:delete|remove|rename|move|push|postpone|reschedule|delay)(?: it| that| this)?$/.test(text)) {
    return { type: 'unclear', message: `${text.split(' ')[0][0].toUpperCase()}${text.split(' ')[0].slice(1)} what? Say it with a name, like "move gym to 7", "rename essay to English essay" or "delete the essay".` };
  }
  return null;
}

