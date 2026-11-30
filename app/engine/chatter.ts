// What is not a plan: greetings, "help", questions it cannot answer, commands it does not have, gibberish.
// These are answered in words, never turned into tasks. Read before the plain rules make a task of anything.

import type { Intent, ParseContext } from './intent.ts';
import { clockIn, dateIn, durationIn, norm } from './when.ts';

export const EXAMPLES = '"gym at 6", "dentist tomorrow 4pm", "history homework due friday", "school mon-fri 8:30-3:30", "maths ran 20 over" or "didn\'t finish the essay"';

const SHORT = '"gym at 6" or "history homework due friday"';

export const HELP = `I plan your day from what you type. Try ${EXAMPLES}. Ask "what's next" or "when am I free". Say "undo" to take back the last change.`;

const GREETING = /^(?:hi+|hello+|hey+|hiya|yo|howdy|good (?:morning|afternoon|evening)|(?:hi|hello|hey) (?:there|everyone|app|buddy))[!. ]*$/;
const HELPING = /^(?:help(?: me| please)?|\?+|how (?:does|do) (?:this|it|you) work|how do i use (?:this|it)|how to use (?:this|it)|what can you do|what do you do|what can i (?:say|type|do|ask)(?: here)?|what are you|who are you|commands|examples|instructions|tips|options)[?!. ]*$/;
const THANKS = /^(?:thanks?(?: you| a lot| so much)?|thx|ty|cheers|ta|cool|nice|great|ok|okay|k|got it|perfect|awesome|good|lol|haha|bye|goodbye|yes|yeah|yep|no|nope|maybe)[!. ]*$/;
const FEELING = /^(?:i'?m|i am|im|i feel|i'?m feeling|feeling|i hate|i love|i like|i don'?t (?:know|want|feel|like|care)|i do not|idk|ugh+|argh+|meh|no idea|nothing|nevermind|never mind|nvm|forget it|whatever|why|because|so tired|so bored)\b/;
const QUESTION_WORD = /^(?:what|whats|what's|when|when's|whens|where|why|who|whose|how|which)\b/;
const QUESTION_AUX = /^(?:is|are|am|do|does|did|can|could|will|would|should|shall|have|has|may)\b/;
const COMMAND = /^(swap|switch|trade|exchange|reorder|merge|sync|export|import|share|print|snooze|search)\b/;
const CUE = /\b(have to|need to|gotta|must|should|got to|remind me|to do|todo|to-do|finish|complete|work on|add|put|schedule|book|buy|call|do|make|write|read|revise|study|practi[cs]e|clean|tidy|wash|cook)\b/;

const help = (message: string): Intent => ({ type: 'help', message });
const unclear = (message: string): Intent => ({ type: 'unclear', message });

/** Mashed keys, or no word in it: "asdfghjkl", "zzzz", "9", "😀". */
export function gibberish(text: string): boolean {
  const letters = text.replace(/[^a-z]/g, '');
  if (letters.length === 0) return true;
  if (letters.length < 2) return true;
  return text.split(/\s+/).some((w) => {
    const l = w.replace(/[^a-z]/g, '');
    if (l.length < 4) return false;
    if (/(.)\1{3,}/.test(l)) return true;
    if (/(?:asdf|sdfg|dfgh|fghj|ghjk|hjkl|qwer|wert|erty|rtyu|tyui|yuio|uiop|zxcv|xcvb|cvbn|vbnm|qazw|wsxe)/.test(l)) return true;
    if (/[bcdfghjklmnpqrstvwxz]{6,}/.test(l)) return true;
    const vowels = l.replace(/[^aeiouy]/g, '').length;
    return l.length >= 8 && vowels / l.length < 0.1;
  });
}

/** The whole of what was typed, if it is a greeting, a call for help or an exchange of pleasantries. */
export function parseTalk(input: string): Intent | null {
  const t = norm(input).replace(/[.!]+$/, '').trim();
  if (HELPING.test(t)) return help(HELP);
  if (GREETING.test(t)) return help(`Hi! ${HELP}`);
  if (THANKS.test(t)) return help('Anything else that changed? Say "help" for examples, or "undo" to take back the last change.');
  return null;
}

const hasWhen = (text: string, ctx: ParseContext): boolean =>
  clockIn(text, { nowMin: ctx.nowMin, onToday: false }) !== null || dateIn(text, ctx.day) !== null || durationIn(text) !== null;

/** A question it has no answer for: it never becomes a task. Read before the rules that would take it for a statement. */
export function parseQuestion(text: string, input: string, ctx: ParseContext): Intent | null {
  const asked = /\?\s*$/.test(norm(input));
  if (QUESTION_WORD.test(text) || (asked && QUESTION_AUX.test(text)) || (asked && !hasWhen(text, ctx) && !CUE.test(text))) {
    return unclear(`I can only answer a few questions: "what's next", "when am I free", "what's on tomorrow" or "when is maths". To change something, say it as a statement, like "gym at 6". Say "help" for more.`);
  }
  return null;
}

/** What is left over when no rule claimed it: commands it lacks, feelings, noise. Null when it may be a plan. */
export function parseChatter(text: string, input: string, ctx: ParseContext): Intent | null {

  const verb = COMMAND.exec(text);
  if (verb) {
    return unclear(`I can't ${verb[1]} things. I can move one thing at a time, like "move maths to 10" or "move gym to tomorrow". Say "help" for what I can do.`);
  }

  if (FEELING.test(text) && !CUE.test(text) && !hasWhen(text, ctx)) {
    return unclear(`I can only plan things, so I did not add that. Try ${SHORT}.`);
  }

  if (gibberish(text)) {
    return unclear(`I couldn't understand "${input.trim().slice(0, 40)}". Try ${SHORT}, or say "help".`);
  }
  return null;
}
