import { assertEquals } from 'jsr:@std/assert';
import { renderBegan, renderCounted, renderEnded, renderRound, resetRenderCosts, takeRenderCosts } from './renderCost.ts';

Deno.test('renders are summed by screen, the most costly first', () => {
  resetRenderCosts();
  renderBegan('layout', 0); renderEnded('layout', 10);
  renderBegan('history', 10); renderEnded('history', 410);
  renderBegan('layout', 500); renderEnded('layout', 520);
  assertEquals(takeRenderCosts(), 'history:1:400 layout:2:30');
});

Deno.test('a take empties the count', () => {
  resetRenderCosts();
  renderBegan('index', 0); renderEnded('index', 5);
  takeRenderCosts();
  assertEquals(takeRenderCosts(), '');
});

Deno.test('an end with no begin counts nothing; a thrown-away render is overwritten', () => {
  resetRenderCosts();
  renderEnded('index', 5);
  renderBegan('index', 100); renderBegan('index', 200); renderEnded('index', 230);
  assertEquals(takeRenderCosts(), 'index:1:30');
});

Deno.test('list rows are counted, not timed', () => {
  resetRenderCosts();
  renderCounted('SessionCard'); renderCounted('SessionCard');
  renderBegan('history', 0); renderEnded('history', 7);
  assertEquals(takeRenderCosts(), 'history:1:7 SessionCard:2:0');
});

Deno.test('a reset drops a render that was open', () => {
  resetRenderCosts();
  renderBegan('index', 0);
  resetRenderCosts();
  renderEnded('index', 50);
  assertEquals(takeRenderCosts(), '');
});

Deno.test('a reset starts a new round, so a late reader can tell', () => {
  resetRenderCosts();
  const round = renderRound();
  assertEquals(renderRound(), round);
  resetRenderCosts();
  assertEquals(renderRound(), round + 1);
});
