// Settings by sentence: "wake at 6:30", "I need 9 hours sleep", "relax 20 min after school",
// "wind down 30 minutes", "preview tomorrow at 9pm". They set state.rules and re-plan.

import type { Applied, Intent, ParseContext, Setting } from './intent.ts';
import { reflow, type State } from './state.ts';
import { clock12, minutesText } from './time.ts';
import { clockIn, durationIn, type Clock } from './when.ts';

const OFF = /\b(no|skip|without|remove|turn off|stop|drop|disable|zero|none)\b/;
const LATER = /\b(now|today|tonight|tomorrow|later|this)\b/;

/** Let "wake 7" and "preview for 9pm" read like "wake at 7". */
const withAt = (t: string): string =>
  t.replace(/\b(wake(?: up)?|get up|bed ?time|go to bed|preview|check[- ]?in|lights[- ]?out) (?:time )?(?:to |is |for |by |around |= )?(?=\d)/, '$1 at ');

const readClock = (text: string): Clock | null => clockIn(withAt(text), { nowMin: 0, onToday: false });

/** The hour on a clock face, 0 to 11 (12 is 0), for choosing am or pm by what the setting is. */
const face = (c: Clock) => c.startMin % 720;

const num = (key: Setting, value: number, note?: string): Intent => ({ type: 'setting', key, value, note });

export function parseSetting(text: string, _ctx: ParseContext): Intent | null {
  const c = readClock(text);
  const d = durationIn(text);

  // Wake time. The morning unless am or pm is said.
  if (/\b(?:wake(?: up)?|get up|rise)\b/.test(text) && c && !/\b(routine|ready)\b/.test(text) && !/\b(?:tomorrow|tonight|today)\b/.test(text)) {
    const m = c.loose ? face(c) : c.startMin;
    const note = /\b(on|every|each)\b|\bweek ?days?\b/.test(text) ? 'The wake time is the same every day.' : undefined;
    return num('wake', m, note);
  }

  // Bedtime: lights-out, which sets the hours of sleep from the wake time.
  if (/\b(?:bed ?time|go to bed|lights[- ]?out|in bed)\b/.test(text) && c) {
    const f = face(c);
    const h = Math.floor(f / 60);
    const m = !c.loose ? c.startMin : h === 0 ? 0 : h >= 6 ? f + 720 : f;
    return num('bed', m);
  }

  // Hours of sleep.
  if (/\bsleep\b/.test(text) && d && /\b(?:h|hr|hrs|hours?)\b/.test(d.matched) && !c && !/\b(?:nap|now|tonight|today|tomorrow)\b/.test(text)) return num('sleep', d.minutes / 60);

  // Night-before preview.
  if (/\b(?:preview|check[- ]?in)\b/.test(text) && c && !/^(?:show|what|when|am|do)\b/.test(text)) {
    return num('preview', c.loose ? face(c) + 720 : c.startMin);
  }

  // Routine in the morning.
  if (/\b(?:wake[- ]?up routine|morning routine|getting ready|get ready|routine)\b/.test(text) && d && !c) return num('routine', d.minutes);

  // Relax after school or work, and wind-down before bed.
  if (/\b(?:relax|unwind|chill)(?:ing)?\b/.test(text) && !c && !LATER.test(text) && (/^(?:i )?(?:want |need |like |get |set |change |make |update )?(?:my |the |a |some )?(?:\d+ ?\w+ )?(?:to |of )?(?:relax|unwind|chill|no|skip|without|remove|turn off)/.test(text) || /\bafter\b/.test(text))) {
    if (d) return num('relax', d.minutes);
    if (OFF.test(text)) return num('relax', 0);
  }
  if (/\bwind[- ]?down\b/.test(text) && !c && !LATER.test(text)) {
    if (d) return num('winddown', d.minutes);
    if (OFF.test(text)) return num('winddown', 0);
  }

  // The most homework in a day.
  if (/\b(?:homework|study|work|tasks?)\b/.test(text) && /\b(?:max(?:imum)?|no more than|at most|limit|cap|up to)\b/.test(text) && /\b(?:a|per|each|every) day\b|\bdaily\b/.test(text) && d) {
    return num('cap', d.minutes);
  }
  if (/\bdaily (?:cap|limit)\b/.test(text) && d) return num('cap', d.minutes);
  return null;
}

const BOUNDS: Record<Setting, [number, number, string]> = {
  wake: [0, 24 * 60 - 1, ''],
  bed: [0, 24 * 60 - 1, ''],
  preview: [0, 24 * 60 - 1, ''],
  sleep: [4, 12, 'Sleep needs 4 to 12 hours.'],
  relax: [0, 120, 'Relax time is 0 to 120 minutes.'],
  winddown: [0, 120, 'Wind-down is 0 to 120 minutes.'],
  routine: [0, 120, 'The wake-up routine is 0 to 120 minutes.'],
  cap: [15, 600, 'A daily limit of homework is 15 minutes to 10 hours.'],
};

const lightsOut = (wakeMin: number, sleepHours: number): number => (((wakeMin - sleepHours * 60) % 1440) + 1440) % 1440;
const hoursText = (h: number): string => `${Number.isInteger(h) ? h : h.toFixed(1)} hours`;

export function applySetting(state: State, i: Extract<Intent, { type: 'setting' }>, now: number): Applied {
  const r = state.rules;
  const nothing = (message: string): Applied => ({ state, message, ok: false });
  let value = i.value;
  let key = i.key;

  if (key === 'bed') {
    // Lights-out sets the hours of sleep: from bedtime round to the next wake-up.
    value = ((((r.wakeMin - i.value) % 1440) + 1440) % 1440) / 60;
    value = Math.round(value * 2) / 2;
    key = 'sleep';
  }
  const [lo, hi, why] = BOUNDS[key];
  if (value < lo || value > hi) return nothing(why || 'That time is not valid.');

  const rules = { ...r };
  let text: string;
  switch (key) {
    case 'wake':
      rules.wakeMin = value;
      text = `Wake-up is now ${clock12(value)}. With ${hoursText(r.sleepHours)} of sleep, lights-out is ${clock12(lightsOut(value, r.sleepHours))}.`;
      break;
    case 'sleep':
      rules.sleepHours = value;
      text = `Sleep is now ${hoursText(value)}: lights-out at ${clock12(lightsOut(r.wakeMin, value))}, up at ${clock12(r.wakeMin)}.`;
      break;
    case 'relax':
      rules.unwindMin = value;
      text = value === 0 ? 'No relax time after school or work now.' : `Relax time after school or work is now ${minutesText(value)}.`;
      break;
    case 'winddown':
      rules.windDownMin = value;
      text = value === 0 ? 'No wind-down before bed now.' : `Wind-down before bed is now ${minutesText(value)}, ending at lights-out (${clock12(lightsOut(r.wakeMin, r.sleepHours))}).`;
      break;
    case 'preview':
      rules.checkInMin = value;
      text = `The night-before preview is now at ${clock12(value)}.`;
      break;
    case 'routine':
      rules.wakeRoutineMin = value;
      text = `The wake-up routine is now ${minutesText(value)}.`;
      break;
    case 'cap':
      rules.dailyTaskCapMin = value;
      text = `Homework that is not due soon is now capped at ${minutesText(value)} a day.`;
      break;
  }
  const next = reflow({ ...state, rules }, now, 'your routine changed');
  return { state: next, ok: true, changed: true, message: `${text}${i.note ? ` ${i.note}` : ''} The days ahead are re-planned.` };
}
