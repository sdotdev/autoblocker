import { describe, expect, test } from 'bun:test';
import { GYM, MON, RULES, SCHOOL_DAY, TUE, at, lesson } from './fixtures.ts';
import { HOUR_REM, calendar, hueOf } from './calendar.ts';
import { addHomework, emptyState, finish, reflow, type State } from './state.ts';
import { weekday as weekdayOf } from './time.ts';

const T = (day: number, hhmm: string) => at(day, Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3)));
const PER_MIN = HOUR_REM / 60;

function week(now = T(MON, '09:40')): State {
  let s: State = { ...emptyState(RULES), anchors: [SCHOOL_DAY] };
  s = addHomework(s, { title: 'Maths worksheet', subject: 'Maths', due: TUE, size: 'quick' }, T(MON, '07:30'));
  return reflow(s, now);
}

describe('the day grid', () => {
  const s = week();
  const c = calendar(s, T(MON, '09:40'), 0, false);
  const day = c.days[0];
  const school = day.containers[0];
  const kid = (label: string) => school.kids.find((k) => k.label === label)!;

  test('runs from wake-up to lights-out, in rem, an hour label for each hour', () => {
    expect(c.hours[0].label).toBe('7 am');
    expect(c.hours.at(-1)!.label).toBe('10 pm');
    expect(c.height).toBe(16 * HOUR_REM);
    expect(c.hours[1].top).toBe(HOUR_REM);
  });

  test('School is a container: it holds its lessons, and sits where its hours are', () => {
    expect(day.containers).toHaveLength(1);
    expect(school.label).toBe('School');
    expect(school.sub).toBe('8:30 am to 3:30 pm · 7 h');
    expect(school.top).toBeCloseTo(90 * PER_MIN, 2);
    expect(school.height).toBeCloseTo(420 * PER_MIN, 2);
    expect(school.kids.filter((k) => k.kind === 'lesson').map((k) => k.label)).toEqual(['Maths', 'English', 'Science', 'History', 'Art']);
  });

  test('what is inside is placed from the container, beside its spine', () => {
    const maths = kid('Maths');
    expect(maths.top).toBe(0);
    expect(maths.left).toBeGreaterThan(0);
    expect(kid('English').top).toBeCloseTo(75 * PER_MIN, 2); // 9:45 is 75 minutes after 8:30
  });

  test('a free period is outlined and says what it allows', () => {
    const lunch = school.kids.find((k) => k.tone === 'free' && k.height > 2)!;
    expect(lunch.label).toBe('Free period');
    expect(lunch.sub).toBe('Study only');
  });

  test('a task placed in a free period takes its place, and the free period closes up around it', () => {
    const w = kid('Maths worksheet');
    expect(w.tone).toBe('task');
    // The worksheet fills the 10:45 to 11:00 gap, so no sliver of free time is drawn over it.
    expect(school.kids.filter((k) => k.tone === 'free' && Math.abs(k.order - (10 * 60 + 45)) < 1)).toEqual([]);
  });

  test('nothing inside a container overlaps anything else inside it', () => {
    const sorted = [...school.kids].sort((a, b) => a.top - b.top);
    for (let i = 1; i < sorted.length; i++) expect(sorted[i].top).toBeGreaterThanOrEqual(sorted[i - 1].top + sorted[i - 1].height - 0.001);
  });

  test('travel and relax are drawn as quiet strips that are not pressed', () => {
    const quiet = day.blocks.filter((b) => b.tone === 'quiet');
    expect(quiet.length).toBeGreaterThan(0);
    expect(quiet.every((b) => !b.pressable)).toBe(true);
    expect(day.flat.some((b) => b.tone === 'quiet')).toBe(false);
  });

  test('nothing at the top level overlaps', () => {
    const top = [...day.blocks, ...day.containers].sort((a, b) => a.top - b.top);
    for (let i = 1; i < top.length; i++) expect(top[i].top).toBeGreaterThanOrEqual(top[i - 1].top + top[i - 1].height - 0.001);
  });

  test('the now line is where now is', () => {
    expect(day.nowTop).toBeCloseTo((9 * 60 + 40 - 7 * 60) * PER_MIN, 2);
  });

  test('the flat list, for a large text size, is every block with words, in time order', () => {
    const orders = day.flat.map((k) => k.order);
    expect(orders).toEqual([...orders].sort((a, b) => a - b));
    expect(day.flat.some((k) => k.label === 'Maths')).toBe(true);
    expect(day.flat.some((k) => k.label === 'School')).toBe(false);
  });
});

describe('phone and wide', () => {
  const s = week();

  test('a phone draws one day and always has a week of date chips', () => {
    const c = calendar(s, T(MON, '09:40'), 0, false);
    expect(c.days).toHaveLength(1);
    expect(c.strip.map((d) => d.dow)).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
    expect(c.strip[0].isToday).toBe(true);
    expect(c.strip[0].isSelected).toBe(true);
    expect(c.strip[0].busy).toBe(true);
    expect(c.strip[5].busy).toBe(false); // Saturday has nothing planned
  });

  test('a wide window draws the school week, and the weekend only when something is on it', () => {
    const c = calendar(s, T(MON, '09:40'), 0, true);
    expect(c.days.map((d) => d.dow)).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri']);
  });

  test('moving by days moves the selection and the title', () => {
    expect(calendar(s, T(MON, '09:40'), 1, false).title).toBe('Tomorrow');
    expect(calendar(s, T(MON, '09:40'), 1, false).days[0].dow).toBe('Tue');
    expect(calendar(s, T(MON, '09:40'), 2, false).title).toBe('Wednesday');
  });

  test('a day before today shows what was fixed, and a day beyond the plan shows the timetable', () => {
    const friday = calendar(s, T(MON + 7, '09:40'), -3, false).days[0]; // the Friday before
    expect(friday.dow).toBe('Fri');
    expect(friday.containers.some((b) => b.label === 'School')).toBe(true);
    expect(friday.flat.some((k) => k.tone === 'task')).toBe(false); // nothing is planned behind us
    const sunday = calendar(s, T(MON + 7, '09:40'), -1, false).days[0];
    expect(sunday.containers).toHaveLength(0);
    const far = calendar(s, T(MON, '09:40'), 40, false).days[0];
    expect(far.containers.length > 0).toBe(weekdayOf(MON + 40) >= 1 && weekdayOf(MON + 40) <= 5);
  });
});

describe('what is happening now', () => {
  test('inside a lesson: the lesson, until when, and chips to say what changed', () => {
    const c = calendar(week(), T(MON, '09:00'), 0, false);
    expect(c.focus).toBe('Maths');
    expect(c.line).toBe('Until 9:30 am');
    expect(c.chips.map((x) => x.label)).toEqual(['+15 min', '+30 min', 'Done']);
  });

  test('in a free period: nothing to run over, so no chips', () => {
    const c = calendar(week(), T(MON, '12:30'), 0, false);
    expect(c.focus).toBe('Free period');
    expect(c.chips).toEqual([]);
  });

  test('the evening before: tomorrow is ready to look at until it is approved', () => {
    const s = week(T(MON, '20:45'));
    expect(calendar(s, T(MON, '20:45'), 0, false).tomorrowReady).toBe(true);
    expect(calendar({ ...s, approvedDay: MON }, T(MON, '20:45'), 0, false).tomorrowReady).toBe(false);
    expect(calendar(s, T(MON, '12:00'), 0, false).tomorrowReady).toBe(false);
  });
});

describe('how it looks', () => {
  const c = calendar(week(), T(MON, '10:00'), 0, false);

  test('a subject keeps its colour on every day', () => {
    expect(hueOf('Maths')).toBe(hueOf('maths'));
    const wide = calendar(week(), T(MON, '10:00'), 0, true);
    const maths = wide.days.map((d) => d.containers[0].kids.find((k) => k.label === 'Maths')!.hue);
    expect(new Set(maths).size).toBe(1);
    expect([...Array(6).keys()]).toContain(maths[0]);
  });

  test('every block you can press is at least 24 px tall, so a 15 minute one still can be pressed', () => {
    const all = [...c.days[0].blocks, ...c.days[0].containers.flatMap((x) => x.kids)];
    for (const k of all.filter((x) => x.pressable)) expect(k.height).toBeGreaterThanOrEqual(1.5 - 0.001);
    expect(all.some((k) => !k.pressable)).toBe(true); // the thin strips are drawn, not pressed
  });

  test('the Now card knows how far through the lesson you are', () => {
    // English runs 9:45 to 10:45, so 10:00 is a quarter of the way.
    expect(c.focus).toBe('English');
    expect(c.progress).toBeCloseTo(0.25, 2);
    expect(c.left).toBe('45 min left');
    expect(c.nowTone).toBe('lesson');
  });

  test('it names the day and says which chip is picked', () => {
    expect(c.weekday).toBe('Monday');
    expect(c.dateText).toBe('30 November');
    expect(c.selIndex).toBe(0);
    expect(calendar(week(), T(MON, '10:00'), 3, false).selIndex).toBe(3);
  });

  test('asleep, the card says so', () => {
    const night = calendar(week(T(MON, '23:30')), T(MON, '23:30'), 0, false);
    expect(night.nowTone).toBe('sleep');
    expect(night.left).toContain('of sleep left');
  });
});

describe('a narrow week column', () => {
  const wide = calendar(week(), T(MON, '10:00'), 0, true);
  const kids = wide.days[0].containers[0].kids;

  test('shows brief times and short names, so nothing is cut mid-word', () => {
    expect(kids.find((k) => k.label === 'English')!.sub).toBe('9:45–10:45');
    expect(kids.some((k) => k.tone === 'free' && k.label === 'Free' && k.sub === 'study only')).toBe(true);
  });

  test('names the week, not the day', () => {
    expect(wide.title).toBe('This week');
    expect(wide.dateText).toBe('30 Nov – 6 Dec');
    expect(calendar(week(), T(MON, '10:00'), 7, true).title).toBe('Next week');
  });
});

describe('what a block says about itself, for the preview and the panel', () => {
  const c = calendar(week(), T(MON, '10:00'), 0, false);
  const school = c.days[0].containers[0];
  const english = school.kids.find((k) => k.label === 'English')!;

  test('a lesson names its kind, its times, the block it is part of and why it is there', () => {
    expect(english.kindText).toBe('Lesson');
    expect(english.when).toBe('9:45 am to 10:45 am');
    expect(english.long).toBe('9:45 am to 10:45 am · 1 h');
    expect(english.short).toBe('9:45');
    expect(english.part).toBe('Part of School');
    expect(english.reason).toBe('English is a fixed lesson inside School.');
  });

  test('a free period and a homework block name themselves too', () => {
    const free = school.kids.find((k) => k.tone === 'free' && k.height > 2)!;
    expect(free.kindText).toBe('Free period');
    expect(free.part).toBe('Part of School');
    expect(school.kids.find((k) => k.tone === 'task')!.kindText).toBe('Homework');
  });

  test('the container has its own words, and every block is in the index to look up by id', () => {
    expect(school.kindText).toBe('Timetable');
    expect(school.when).toBe('8:30 am to 3:30 pm');
    expect(c.index.some((k) => k.id === school.id)).toBe(true);
    expect(c.index.some((k) => k.id === english.id)).toBe(true);
  });

  test('a block is placed from the top of its column whether or not it sits inside a block', () => {
    expect(english.abs).toBeCloseTo((9 * 60 + 45 - 7 * 60) * PER_MIN, 2);
    expect(english.top).toBeCloseTo(75 * PER_MIN, 2);
  });
});

describe('the first launch, and the weekend', () => {
  test('with nothing set up and nothing planned the day is empty, and the grid opens at the top', () => {
    const c = calendar(reflow({ ...emptyState(RULES) }, T(MON, '10:00')), T(MON, '10:00'), 0, false);
    expect(c.setup).toBe(true);
    expect(c.empty).toBe(true);
  });

  test('a one-off is not a timetable: the planner still asks for school, but the day is no longer empty', () => {
    const s = reflow({ ...emptyState(RULES), anchors: [GYM] }, T(MON, '10:00'));
    const c = calendar(s, T(MON, '10:00'), 0, false);
    expect(c.setup).toBe(true);
    expect(c.empty).toBe(false);
  });

  test('a weekend day you pick is drawn on a wide window even when nothing is on it', () => {
    const c = calendar(week(), T(MON, '10:00'), 5, true); // Saturday
    expect(c.days.map((d) => d.dow)).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);
    expect(c.days.find((d) => d.isSelected)!.dow).toBe('Sat');
  });

  test('the day picked is named whatever the width, for a wide window showing one day', () => {
    const c = calendar(week(), T(MON, '10:00'), 2, true);
    expect(c.dayTitle).toBe('Wednesday');
    expect(c.dayText).toBe('2 December');
    expect(c.nowRem).toBeCloseTo(3 * HOUR_REM, 2); // 10:00 is three hours into a day that starts at 7
  });
});

describe('where the grid opens', () => {
  test('on the edge of a block, so no short block is cut in half at the top of the screen', () => {
    for (const hhmm of ['09:40', '10:00', '11:10', '13:20']) {
      const c = calendar(week(T(MON, hhmm)), T(MON, hhmm), 0, true);
      const edges = c.days.flatMap((d) => [...d.containers.flatMap((x) => x.kids), ...d.blocks]).filter((k) => k.pressable).flatMap((k) => [k.abs, k.abs + k.height]);
      expect(edges.some((e) => Math.abs(e - c.scrollTo) < 0.01)).toBe(true);
    }
  });
});

describe('the Now card says what is really happening', () => {
  // School with one lesson late in the morning: the gap before it is a free period, and homework sits in the gap.
  const gap = (now: number): State => {
    const school = { ...SCHOOL_DAY, lessons: [lesson('english', 'English', '10:00', '11:00')] };
    let s: State = { ...emptyState(RULES), anchors: [school] };
    s = addHomework(s, { title: 'Chemistry', subject: 'Chemistry', due: TUE, size: 'medium' }, now);
    return reflow(s, now);
  };

  test('a homework block inside a free period is what the card names, with the Done button on it', () => {
    const now = T(MON, '08:35');
    const s = gap(now);
    const c = calendar(s, now, 0, false);
    expect(c.focus).toBe('Chemistry');
    expect(c.nowTone).toBe('task');
    expect(c.currentId).toBe(s.blocks.find((b) => b.kind === 'task')!.id);
    expect(c.chips.map((x) => x.label)).toContain('Done');
  });

  test('a free period lasts only until the next thing begins, and the next thing is never a free period', () => {
    const school = { ...SCHOOL_DAY, lessons: [lesson('english', 'English', '10:00', '11:00')] };
    const quiet = (now: number) => reflow({ ...emptyState(RULES), anchors: [school] }, now);
    const free = calendar(quiet(T(MON, '09:10')), T(MON, '09:10'), 0, false);
    expect(free.focus).toBe('Free period');
    expect(free.line).toBe('Until 10:00 am');
    expect(free.left).toBe('50 min left');
    const before = calendar(quiet(T(MON, '07:30')), T(MON, '07:30'), 0, false);
    expect(before.line).not.toMatch(/Free period/);
    // With homework due in the gap, the card names the next thing by its own name too.
    const early = calendar(gap(T(MON, '08:00')), T(MON, '08:00'), 0, false);
    expect(early.line).not.toMatch(/Free period/);
  });

  test('a block just finished is no longer now: the card does not keep showing it, nor offer to run it over', () => {
    const now = T(MON, '08:35');
    let s = gap(now);
    s = finish(s, s.blocks.find((b) => b.kind === 'task')!.id, now);
    const c = calendar(s, now, 0, false);
    expect(c.focus).not.toBe('Chemistry');
    expect(c.chips).toEqual([]);
    expect(c.currentId).toBe('');
  });
});

describe('words and looks that were confusing', () => {
  test('homework in a free period is not "part of School", but a lesson still is', () => {
    const c = calendar(week(), T(MON, '09:40'), 0, false);
    const kids = c.days[0].containers[0].kids;
    expect(kids.find((k) => k.tone === 'task')!.part).toBe('');
    expect(kids.find((k) => k.label === 'English')!.part).toBe('Part of School');
  });

  test('a free period says what it allows without saying free twice', () => {
    const kids = calendar(week(), T(MON, '09:40'), 0, false).days[0].containers[0].kids;
    const free = kids.find((k) => k.tone === 'free' && k.height > 2)!;
    expect(free.label).toBe('Free period');
    expect(free.sub).not.toMatch(/^Free/);
  });

  test('a school day with no lessons on it is still School, drawn as the same container with nothing in it', () => {
    const school = { ...SCHOOL_DAY, lessons: [lesson('maths', 'Maths', '08:30', '09:30', [1])] };
    const s = reflow({ ...emptyState(RULES), anchors: [school] }, T(MON, '07:30'));
    const tue = calendar(s, T(MON, '07:30'), 1, false).days[0];
    expect(tue.containers).toHaveLength(1);
    expect(tue.containers[0].kids).toEqual([]);
    expect(tue.containers[0].sub).toContain('No lessons today');
    expect(tue.containers[0].kindText).toBe('Timetable');
    expect(tue.blocks.filter((b) => b.label === 'School')).toEqual([]);
    // Opening it still finds it by its id.
    expect(calendar(s, T(MON, '07:30'), 1, false).index.filter((k) => k.id === tue.containers[0].id)).toHaveLength(1);
  });

  test('a week opens on its earliest block, so nothing sits unseen above the fold', () => {
    let s: State = { ...emptyState(RULES), anchors: [SCHOOL_DAY, { ...GYM, startMin: 7 * 60 + 30, endMin: 8 * 60 }] };
    s = reflow(s, T(MON, '12:00'));
    const wide = calendar(s, T(MON, '12:00'), 0, true);
    const first = wide.days.flatMap((d) => d.flat).filter((k) => k.tone !== 'free').sort((a, b) => a.abs - b.abs)[0];
    expect(wide.scrollTo).toBeLessThanOrEqual(first.abs);
    // A phone opens on now.
    expect(calendar(s, T(MON, '12:00'), 0, false).scrollTo).toBeGreaterThan(wide.scrollTo);
  });
});
