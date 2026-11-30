// A typical school week, shared by the engine tests and the first-run defaults.

import { at, parseClock, parseDay } from './time.ts';
import type { Anchor, Goal, Rules, Task } from './types.ts';

export const RULES: Rules = {
  wakeMin: parseClock('07:00'),
  sleepHours: 8,
  unwindMin: 30,
  windDownMin: 45,
  wakeRoutineMin: 30,
  checkInMin: parseClock('20:30'),
  dailyTaskCapMin: 120,
};

export const MON = parseDay('2026-11-30');
export const TUE = MON + 1;
export const WED = MON + 2;
export const THU = MON + 3;
export const FRI = MON + 4;
export const WEEKDAYS = [1, 2, 3, 4, 5];

export const SCHOOL: Anchor = {
  id: 'school',
  title: 'School',
  days: WEEKDAYS,
  startMin: parseClock('08:30'),
  endMin: parseClock('15:30'),
  travelBefore: 20,
  travelAfter: 20,
  type: 'class',
};

export const MATHS: Anchor = {
  id: 'maths',
  title: 'Maths',
  days: [1, 3],
  startMin: parseClock('09:00'),
  endMin: parseClock('10:00'),
  travelBefore: 15,
  travelAfter: 10,
  type: 'class',
};

export const ENGLISH: Anchor = {
  id: 'english',
  title: 'English',
  days: [1, 3],
  startMin: parseClock('10:15'),
  endMin: parseClock('11:15'),
  travelBefore: 0,
  travelAfter: 0,
  type: 'class',
};

export const GYM: Anchor = {
  id: 'gym',
  title: 'Gym',
  days: [2],
  startMin: parseClock('17:30'),
  endMin: parseClock('18:30'),
  travelBefore: 10,
  travelAfter: 10,
  type: 'other',
};

export const task = (id: string, due: number, over: Partial<Task> = {}): Task => ({
  id,
  title: id,
  subject: '',
  due,
  size: 'medium',
  priority: 2,
  category: 'study',
  estMin: 0,
  actualMin: 0,
  status: 'todo',
  ...over,
});

export const GUITAR: Goal = { id: 'guitar', title: 'Guitar', targetMin: 150, blockMin: 30, prefer: 'evening' };

export { at };

/** School with lessons inside. The gaps between lessons are free periods. */
export const lesson = (id: string, title: string, from: string, to: string, days?: number[]) => ({
  id,
  title,
  days,
  startMin: parseClock(from),
  endMin: parseClock(to),
});

export const SCHOOL_DAY: Anchor = {
  id: 'school',
  title: 'School',
  days: WEEKDAYS,
  startMin: parseClock('08:30'),
  endMin: parseClock('15:30'),
  travelBefore: 20,
  travelAfter: 20,
  type: 'class',
  inside: 'study',
  lessons: [
    lesson('maths', 'Maths', '08:30', '09:30'),
    lesson('english', 'English', '09:45', '10:45'),
    lesson('science', 'Science', '11:00', '12:00'),
    // 12:00 to 13:00 is lunch, a free period.
    lesson('history', 'History', '13:00', '14:00'),
    lesson('art', 'Art', '14:15', '15:15'),
  ],
};
