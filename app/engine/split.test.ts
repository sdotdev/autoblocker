import { describe, expect, test } from 'bun:test';
import { splitInput } from './split.ts';

const texts = (s: string) => splitInput(s).map((c) => c.text);

describe('splitting what was typed', () => {
  test.each([
    ['gym at 6 and dentist tomorrow 4pm', ['gym at 6', 'dentist tomorrow 4pm']],
    ['maths ran 20 over, history reading by wed', ['maths ran 20 over', 'history reading by wed']],
    ['gym at 6; dentist tomorrow 4pm', ['gym at 6', 'dentist tomorrow 4pm']],
    ['dentist tomorrow 4pm, then gym at 6', ['dentist tomorrow 4pm', 'gym at 6']],
    ['gym at 6 and then call mum at 8', ['gym at 6', 'call mum at 8']],
    ['maths mon wed 9-10, english tue thu 10:15-11:15', ['maths mon wed 9-10', 'english tue thu 10:15-11:15']],
    ['school 8:30 to 15:30 weekdays, travel 20 min', ['school 8:30 to 15:30 weekdays', 'travel 20 min']],
    ['gym at 6 & dentist tomorrow 4pm', ['gym at 6', 'dentist tomorrow 4pm']],
    ['gym at 6 and homework', ['gym at 6', 'homework']],
  ])('splits %s', (input, want) => {
    expect(texts(input)).toEqual(want);
  });

  test.each([
    'buy milk and eggs',
    'buy milk, eggs, bread',
    'pick up mum and dad at 5',
    'work tue, thu, sat 4-9pm',
    'work tue and thu 4-9pm',
    'tue and thu 4-5pm swimming',
    'mac and cheese for dinner',
    "didn't finish maths, ran out of time",
    'I need to read chapter 3 and write the summary by friday',
    'taking longer, 45 minutes more',
  ])('keeps %s whole', (input) => {
    expect(texts(input)).toEqual([input]);
  });

  test('every line is its own sentence, and bullets and numbers are dropped', () => {
    expect(texts('- gym at 6\n2. dentist tomorrow 4pm\n\n  call mum at 8  ')).toEqual(['gym at 6', 'dentist tomorrow 4pm', 'call mum at 8']);
  });

  test('a header gives its days to what follows', () => {
    expect(splitInput('monday: maths 9-10, english 10:15-11:15')).toEqual([
      { text: 'maths 9-10', days: [1] },
      { text: 'english 10:15-11:15', days: [1] },
    ]);
    expect(splitInput('Tuesday\nMaths 9-10\nEnglish 10:15-11:15\nWednesday\nArt 1-2')).toEqual([
      { text: 'Maths 9-10', days: [2] },
      { text: 'English 10:15-11:15', days: [2] },
      { text: 'Art 1-2', days: [3] },
    ]);
    expect(splitInput('Mon-Fri: school 8:30-3:30\nTue - maths 9-10')).toEqual([
      { text: 'school 8:30-3:30', days: [1, 2, 3, 4, 5] },
      { text: 'maths 9-10', days: [2] },
    ]);
  });

  test('a lone day word is not a header', () => {
    expect(splitInput('friday')).toEqual([{ text: 'friday' }]);
  });

  test('the days of the first sentence carry to the next lesson on the line', () => {
    expect(splitInput('monday maths 9-10, english 10:15-11:15')).toEqual([{ text: 'monday maths 9-10' }, { text: 'english 10:15-11:15', days: [1] }]);
    expect(splitInput('swimming mon wed fri 7am and dentist 4pm')[1].days).toBeUndefined();
  });
});
