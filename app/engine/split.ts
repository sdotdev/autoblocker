// One bar, several things: split what was typed into sentences.
//
// Lines and ';' always split. "and", "then", "," and ". " split only where both sides stand on
// their own, so "buy milk and eggs" and "work tue, thu 4-9pm" stay whole while
// "gym at 6 and dentist tomorrow 4pm" becomes two. A header such as "monday:" gives the days to
// every sentence after it until the next header.

import { DAY_RUN, clockIn, dateIn, daysIn, durationIn, norm } from './when.ts';

export interface Clause {
  text: string;
  /** Days from a header ("monday:") or from the first sentence of the same line. */
  days?: number[];
}

const BULLET = /^\s*(?:[-*•·]|\d+[.)])\s+/;
const SEPARATOR = /(,\s*(?:and |then )?|\s+and then\s+|\s+then\s+|\s+and\s+|\s+&\s+|\.\s+(?=[a-zA-Z]))/i;

/** Words that only make sense as an order: they start a command or say something about a time. */
const COMMAND = /^(?:move|rename|delete|remove|push|postpone|delay|make|change|cancel|skip|drop|done|finished|completed|no|show|go to|what|when|am i|wake|relax|wind|preview|set)\b|\b(?:ran|running|run|went|going) (?:\d+ )?(?:min\w* )?(?:over|late)\b|\b(?:didn'?t|did not|haven'?t|couldn'?t) (?:finish|get|do|manage)|\bis (?:big|small|quick|long|short|huge|tiny)\b|\bcancel(?:l?ed)\b/;
const CONTINUES = /^(?:it|that|which|because|so|as|but|too|then|if|when|while|ran out|run out|out of time)\b/;

/** What is left of a piece once days, times, lengths and joining words are taken out. */
function titleWords(piece: string): string {
  let t = norm(piece);
  const d = daysIn(t);
  if (d) t = t.replace(d.matched, ' ');
  const dt = dateIn(t, 0);
  if (dt) t = t.replace(dt.matched, ' ');
  const c = clockIn(t, { nowMin: 0, onToday: false, bare: true });
  if (c) t = t.replace(c.matched, ' ');
  const len = durationIn(t);
  if (len) t = t.replace(len.matched, ' ');
  return t.replace(/\b(and|at|on|from|to|every|each|until|till|the|a|for|then|also|by|due|in|of)\b/g, ' ').replace(/[^a-z]+/g, ' ').trim();
}

/** Says something definite on its own: a time, a day, a length or a command. */
function specific(piece: string, bare: boolean): boolean {
  const t = norm(piece);
  return (
    daysIn(t) !== null ||
    dateIn(t, 0) !== null ||
    clockIn(t, { nowMin: 0, onToday: false, bare }) !== null ||
    durationIn(t) !== null ||
    COMMAND.test(t)
  );
}

function softSplit(line: string, bare: boolean): string[] {
  const chunks = line.split(SEPARATOR);
  const parts: string[] = [];
  let cur = chunks[0];
  for (let k = 1; k < chunks.length; k += 2) {
    const sep = chunks[k];
    const next = chunks[k + 1] ?? '';
    const left = norm(cur);
    const right = norm(next);
    // Both sides must say something; "tue" and "thu 4-9pm" are one sentence cut in the middle.
    const standing = right !== '' && !CONTINUES.test(right) && titleWords(next) !== '' && titleWords(cur) !== '' && specific(cur, bare) && left !== '';
    if (standing) {
      parts.push(cur);
      cur = next;
    } else cur += sep + next;
  }
  parts.push(cur);
  return parts.map((p) => p.trim()).filter((p) => p !== '');
}

/** "Monday: maths 9-10" or "Mon-Fri -" or "Tuesday": the days and the rest of the line. */
function header(line: string): { days: number[]; rest: string } | null {
  const m = new RegExp(`^(${DAY_RUN})`, 'i').exec(line.trim());
  if (!m) return null;
  const after = line.trim().slice(m[0].length);
  const sep = /^\s*[:\-–]\s*(.*)$/.exec(after) ?? (/^\s*$/.test(after) ? [after, ''] : null);
  if (!sep) return null;
  const days = daysIn(norm(m[0]))?.days;
  return days ? { days, rest: (sep[1] ?? '').trim() } : null;
}

export function splitInput(raw: string): Clause[] {
  const lines = raw.split(/\r?\n|;/).map((l) => l.replace(BULLET, '').trim()).filter((l) => l !== '');
  const out: Clause[] = [];
  let carry: number[] | undefined;
  for (let line of lines) {
    const h = header(line);
    if (h && (lines.length > 1 || h.rest !== '')) {
      carry = h.days;
      line = h.rest;
      if (line === '') continue;
    }
    const parts = softSplit(line, carry !== undefined);
    // "monday maths 9-10, english 10:15-11:15": the days of the first carry to the rest of the line.
    const first = parts.length > 1 ? daysIn(norm(parts[0])) : null;
    parts.forEach((text, i) => {
      const own = daysIn(norm(text)) !== null;
      const slot = clockIn(norm(text), { nowMin: 0, onToday: false, bare: true })?.endMin != null;
      const lineDays = i > 0 && !own && slot && first && !carry ? first.days : undefined;
      out.push({ text, days: own ? undefined : (carry ?? lineDays) });
    });
  }
  return out;
}
