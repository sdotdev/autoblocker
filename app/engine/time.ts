// Time as plain integers, so the engine never touches a clock or a time zone.
//
// A day is the number of days since 1970-01-01 in the person's own calendar.
// An instant is `day * 1440 + minute of day`, so a time after midnight that
// still belongs to the evening before is just a number above 1440.

export const DAY = 1440;

export const at = (day: number, minuteOfDay: number): number => day * DAY + minuteOfDay;

/** 0 is Sunday. 1970-01-01 was a Thursday. */
export const weekday = (day: number): number => (((day + 4) % 7) + 7) % 7;

export const dayOf = (instant: number): number => Math.floor(instant / DAY);
export const minuteOf = (instant: number): number => ((instant % DAY) + DAY) % DAY;

/** Days since 1970-01-01 for a calendar date (Hinnant's days_from_civil). */
export function daysFromCivil(y: number, m: number, d: number): number {
  y -= m <= 2 ? 1 : 0;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

export function civilFromDays(z: number): { y: number; m: number; d: number } {
  z += 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const y = yoe + era * 400;
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp + (mp < 10 ? 3 : -9);
  return { y: y + (m <= 2 ? 1 : 0), m, d };
}

/** Days since the epoch for an ISO date such as "2026-11-30". */
export function parseDay(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  return daysFromCivil(y, m, d);
}

export function formatDay(day: number): string {
  const { y, m, d } = civilFromDays(day);
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** "07:30" for a minute of day or an instant (wraps past midnight). */
export function clock(instant: number): string {
  const m = minuteOf(instant);
  return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
}

/** "7:30 am" for the screens. */
export function clock12(instant: number): string {
  const m = minuteOf(instant);
  const h = Math.floor(m / 60);
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${pad(m % 60)} ${h < 12 ? 'am' : 'pm'}`;
}

export function parseClock(text: string): number {
  const [h, m] = text.split(':').map(Number);
  return h * 60 + (m || 0);
}

const NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const dayName = (day: number): string => NAMES[weekday(day)];

/** "today", "tomorrow", then the weekday name within a week, else a date. */
export function dayLabel(day: number, from: number): string {
  const diff = day - from;
  if (diff === 0) return 'today';
  if (diff === 1) return 'tomorrow';
  if (diff === -1) return 'yesterday';
  if (diff > 1 && diff < 7) return dayName(day);
  return dateShort(day);
}

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Mon 7 Dec": a date that cannot be read two ways. */
export function dateShort(day: number): string {
  const { m, d } = civilFromDays(day);
  return `${dayName(day).slice(0, 3)} ${d} ${MONTHS_SHORT[m - 1]}`;
}

/** "today", "tomorrow", or "on Fri 4 Dec": for a sentence like "Maths on Fri 4 Dec is off". */
export function dayOn(day: number, from: number): string {
  const diff = day - from;
  return diff === 0 ? 'today' : diff === 1 ? 'tomorrow' : diff === -1 ? 'yesterday' : `on ${dateShort(day)}`;
}

export const minutesText = (n: number): string => {
  if (n < 60) return `${n} min`;
  const h = Math.floor(n / 60);
  const r = n % 60;
  return r === 0 ? `${h} h` : `${h} h ${r} min`;
};

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "Monday 30 November". */
export function dateLabel(day: number): string {
  const { m, d } = civilFromDays(day);
  return `${dayName(day)} ${d} ${MONTHS[m - 1]}`;
}

export const dayLetters = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
