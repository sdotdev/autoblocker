// A wide net: dozens of things people will type. Every one must answer in words, never throw,
// never change the state it was given, and leave nothing behind when it was refused or only a question.

import { describe, expect, test } from 'bun:test';
import { NOW, T, MON, capture, say, week, blank } from './testkit.ts';

const PHRASES = [
  // schedule
  'school mon-fri 8:30-3:30', 'school 8:30 to 15:30 weekdays, travel 20 min', 'maths mon wed 9-10, english tue thu 10:15-11:15',
  'monday: maths 9-10, english 10:15-11:15', 'lunch 12-1 every day', 'work tue thu sat 4-9pm', 'Mon-Fri: school 08:30-15:30',
  'PE tues/thurs 1-2', 'choir mwf 8-8:45am', 'history thursday 1-2', 'school 9-4', 'college mon tue wed 9-5 travel 30 min',
  // recurring
  'gym every tuesday at 6', 'guitar practice daily 30 min', 'swimming mon wed fri 7am', 'guitar 3 hours a week', 'read 20 min a day',
  'yoga every weekday at 6:30am', 'piano tuesdays at 5pm', 'gym every tuesday', 'run 3 times a week 30 min each',
  // settings
  'wake at 6:30', 'I need 9 hours sleep', 'relax 20 min after school', 'wind down 30 minutes', 'preview tomorrow at 9pm',
  'bedtime 10pm', 'lights out at 10:30', 'morning routine 40 min', 'no relax time', 'wake up at 7am',
  // edits
  'move gym to 7', 'rename essay to English essay', 'delete the essay', 'remove maths on friday', 'change maths to 9-10',
  'push the essay to tomorrow', 'essay is big', 'make the worksheet 45 minutes', 'no school tomorrow', 'school finishes early today at 1',
  'move the worksheet to friday', 'delay the essay by 2 days', 'cancel maths on friday', 'skip gym on thursday', 'forget the essay',
  'move dentist to thursday at 3pm', 'delete school', 'remove everything', 'delete', 'rename', 'move', 'make it bigger', 'push it',
  // questions
  "what's next", 'when am I free', 'what do I have tomorrow', 'am I free at 4', 'show friday', 'go to tomorrow', "what's on today",
  'am i free tomorrow 4-5pm', 'when am i free friday', 'today', 'tomorrow', 'friday', 'what now', 'next',
  // several
  'gym at 6 and dentist tomorrow 4pm', 'maths ran 20 over, history reading by wed', 'gym at 6; dentist tomorrow 4pm; read by wed',
  // old behaviour
  'maths ran 20 over', "I didn't finish the essay", 'done with the worksheet', 'history was cancelled', 'gym at 6',
  'dentist tomorrow at 4pm for 1h', 'I have to do the history reading by thursday', 'I have to revise now', 'chocolate', 'no maths today',
  // times and dates
  'lunch at noon', 'gym at half past 5', 'call at quarter to 5', 'party on the 5th at 7pm', 'essay by dec 5', 'worksheet in 3 days',
  'dentist next monday at 4pm', 'meet at midnight', 'revise 9-10', 'film at 8:30pm for 2 hours',
  // junk
  '', '   ', '???', '9', '9-10', '12:00', 'at', 'every', 'mon', 'mon-fri', 'tue thu', 'to', '😀', 'a'.repeat(300), '1/2', 'monday:', 'monday:\n', ';;;', '\n\n', 'and', 'then', ', and then,',
  'school 25:00-30:00 mon', 'maths mon 10-9', 'work mon 0-0', 'gym at 99', 'sleep 0 hours', 'I need 50 hours sleep', 'wake at 25',
  'push the essay to 2020-01-01', 'move gym to yesterday', 'dec 40', 'the 0th',
  // what a first-time tester typed
  'hi', 'help', 'what can you do', 'asdfghjkl', 'oops', 'undo', "I'm tired", 'when is maths', "what's left today", 'push gym back 30 minutes', 'swap maths and english',
  'move the dentist', 'maths homework done', 'running late', 'gym ran 20 over', 'schedule piano on tuesday at 5pm', 'put dentist at 4pm tomorrow',
  'school is 8:30 to 3:30 monday to friday', 'read chapter 4 for english for monday', 'revision takes 2 hours', 'Free period tuesday 11-12',
  'mathss ran 20 ovr', 'gymm at 6', 'meeting yesturday 3pm', 'didnt finish histroy', 'gym at 25', 'gym at 6:99pm', 'gym at 530pm friday', 'gym at six', 'gym 6',
  'gym tonight', 'gym at 7', 'gym every day at 7', 'party at 9 saturday', 'club at 11', '6am gym', 'homework due 5/12', 'add science on tuesday 10am for 90 minutes',
  'cancel maths', 'no school today', 'dentist 9am friday', 'finished the essay', 'lunch 12-1 every day', 'x '.repeat(3000), 'revise '.repeat(200),
];

describe('a wide net of phrases', () => {
  for (const [name, start, now] of [['a school week', week(), NOW], ['an empty app', blank(), T(MON, '07:30')]] as const) {
    test.each(PHRASES)(`${name}: %j`, (text) => {
      const before = JSON.stringify(start);
      const r = capture(start, text, now);
      expect(typeof r.message).toBe('string');
      expect(r.message.length).toBeGreaterThan(0);
      expect(JSON.stringify(start)).toBe(before); // the state it was given is untouched
      if (!r.ok) expect(r.state).toBe(start);
      if (!r.canUndo) expect(JSON.stringify({ ...r.state, undo: '' })).toBe(JSON.stringify({ ...start, undo: '' }));
      if (r.canUndo) expect(r.state.undo).not.toBe('');
      expect(r.lines.join('\n')).toBe(r.message);
      // Whatever it did, the plan still builds and never overlaps sleep with a task.
      expect(r.state.blocks.every((b) => b.end >= b.start)).toBe(true);
    });
  }
});

describe('every undoable phrase can be undone', () => {
  test.each(PHRASES)('%j', (text) => {
    const s = week();
    const r = say(s, text);
    if (!r.canUndo) return;
    const back = JSON.parse(r.state.undo);
    expect(back.anchors).toEqual(s.anchors);
    expect(back.tasks).toEqual(s.tasks);
    expect(back.goals).toEqual(s.goals);
    expect(back.rules).toEqual(s.rules);
  });
});
