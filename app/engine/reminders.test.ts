import { describe, expect, test } from 'bun:test';
import { ENGLISH, MATHS, MON, RULES, TUE, at } from './fixtures.ts';
import { reminders } from './reminders.ts';
import { addHomework, emptyState, type State } from './state.ts';

const T = (day: number, hhmm: string) => at(day, Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3)));

function planned(over: Partial<State> = {}): State {
  let s = { ...emptyState(RULES), anchors: [MATHS, ENGLISH], ...over };
  s = addHomework(s, { title: 'Worksheet', subject: 'Maths', due: TUE, size: 'medium' }, T(MON, '08:00'));
  return s;
}

describe('reminders', () => {
  test('are off until the person turns them on: nothing is scheduled', () => {
    const r = reminders(planned(), T(MON, '08:00'));
    expect(r.posts).toEqual([]);
  });

  test('turn the plan into system notifications with the right clock time', () => {
    const s = planned({ alertsOn: true, utcOffset: 60 }); // an hour east of UTC
    const r = reminders(s, T(MON, '08:00'));
    const hw = r.posts.find((p) => p.tag.startsWith('homework:'))!;
    expect(hw.buttons).toBe('homework');
    expect(hw.title).toBe('English is over');
    // 11:15 local is 10:15 UTC.
    expect(hw.at).toBe(Date.UTC(1970, 0, 1) + (T(MON, '11:15') - 60) * 60000);
    expect(r.posts.some((p) => p.tag.startsWith('preview:') && p.buttons === 'preview')).toBe(true);
  });

  test('send nothing again when nothing changed', () => {
    const s = planned({ alertsOn: true });
    const first = reminders(s, T(MON, '08:00'));
    const again = reminders({ ...s, alertSig: first.sig, scheduled: first.posts.map((p) => p.tag) }, T(MON, '08:00'));
    expect(again.posts).toEqual([]);
    expect(again.close).toEqual([]);
  });

  test('close what no longer applies, and everything when turned off', () => {
    const s = planned({ alertsOn: true });
    const first = reminders(s, T(MON, '08:00'));
    const tags = first.posts.map((p) => p.tag);
    const off = reminders({ ...s, alertsOn: false, alertSig: first.sig, scheduled: tags }, T(MON, '08:00'));
    expect(off.posts).toEqual([]);
    expect(off.close.sort()).toEqual([...tags].sort());
  });
});
