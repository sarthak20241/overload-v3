import { assertEquals } from 'jsr:@std/assert@1';
import { bumpSteps, formatStepsFull, parseStepsText, validSteps } from './stepsEntry.ts';

Deno.test('typed steps: plain, grouped and "k" counts become a whole number', () => {
  assertEquals(parseStepsText('10000'), 10000);
  assertEquals(parseStepsText(' 10,000 '), 10000);
  assertEquals(parseStepsText('10 000'), 10000);
  assertEquals(parseStepsText('10.000'), 10000);
  assertEquals(parseStepsText('10k'), 10000);
  assertEquals(parseStepsText('7.5k'), 7500);
  assertEquals(parseStepsText('7,5k'), 7500);
  assertEquals(parseStepsText('843'), 843);
});

Deno.test('typed steps: empty, zero, words, decimals and absurd counts are refused', () => {
  assertEquals(parseStepsText(''), null);
  assertEquals(parseStepsText('0'), null);
  assertEquals(parseStepsText('abc'), null);
  assertEquals(parseStepsText('10.5'), null);
  assertEquals(parseStepsText('-500'), null);
  assertEquals(parseStepsText('250000'), null);
  assertEquals(parseStepsText('1,00'), null);
});

Deno.test('a step count is 1 to 100,000, rounded', () => {
  assertEquals(validSteps(9999.6), 10000);
  assertEquals(validSteps(0), null);
  assertEquals(validSteps(100_001), null);
  assertEquals(validSteps('10000'), null);
});

Deno.test('stepper stays in range and the label groups thousands', () => {
  assertEquals(bumpSteps(200, -500), 0);
  assertEquals(bumpSteps(99_800, 500), 100_000);
  assertEquals(formatStepsFull(10500), '10,500');
});
