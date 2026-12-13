import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeAnswerStyle, sanitizeChatStyle } from '../src/lib/answerText.ts';

test('removes chatbot residue and staged openers', () => {
  assert.equal(
    sanitizeAnswerStyle("Great question! Let's dive in. I led the migration to Postgres."),
    'I led the migration to Postgres.'
  );
  assert.equal(sanitizeAnswerStyle("Here's the thing: I shipped the redesign."), 'I shipped the redesign.');
  assert.equal(sanitizeAnswerStyle('The thing is, I ran support for two years.'), 'I ran support for two years.');
});

test('removes a trailing chatbot closer', () => {
  assert.equal(sanitizeAnswerStyle('I led the migration. I hope this helps!'), 'I led the migration.');
  assert.equal(sanitizeAnswerStyle('I led the onboarding rewrite. Let me know if you want more detail.'), 'I led the onboarding rewrite.');
});

test('converts curly quotation marks to straight quotes', () => {
  assert.equal(sanitizeAnswerStyle('She said \u201Cship it\u201D on Friday.'), 'She said "ship it" on Friday.');
  assert.equal(sanitizeAnswerStyle('I\u2019ve owned the roadmap.'), "I've owned the roadmap.");
});

test('strips decorative leading emoji and arrows only', () => {
  assert.equal(sanitizeAnswerStyle('\u{1F680} I led the launch.'), 'I led the launch.');
  assert.equal(sanitizeAnswerStyle('\u2192 Ship the fix.'), 'Ship the fix.');
  assert.equal(sanitizeAnswerStyle('I liked the \u{1F680} launch plan.'), 'I liked the \u{1F680} launch plan.');
});

test('removes a leading knowledge-limit clause', () => {
  assert.equal(
    sanitizeAnswerStyle('Based on available information, I led the onboarding rewrite.'),
    'I led the onboarding rewrite.'
  );
});

test('chat sanitizer preserves bullet lists while still cleaning style', () => {
  const input = 'Here are the options:\n\n- First option\n- Second option';
  assert.equal(sanitizeChatStyle(input), input);
  assert.equal(sanitizeChatStyle("Great question! Here are the options:\n- First\n- Second"), 'Here are the options:\n- First\n- Second');
});

test('answer sanitizer strips bullet markers', () => {
  assert.equal(sanitizeAnswerStyle('Options:\n- First option\n- Second option'), 'Options:\nFirst option\nSecond option');
});

test('sanitizeAnswerStyle is idempotent', () => {
  const input = "Great question! Let's dive in \u2014 here is why \u{1F680}. I led the migration. I hope this helps!";
  const once = sanitizeAnswerStyle(input);
  assert.equal(sanitizeAnswerStyle(once), once);
});

test('sanitizeAnswerStyle still preserves paragraph breaks and NEEDS INPUT markers', () => {
  const input = 'Here is a draft:\n\n**First** paragraph.\n\nSecond paragraph. NEEDS INPUT: team size.';
  const output = sanitizeAnswerStyle(input);
  assert.equal(output, 'First paragraph.\n\nSecond paragraph. NEEDS INPUT: team size.');
});
