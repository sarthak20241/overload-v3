import { assertEquals } from 'jsr:@std/assert@1';
import { formImagesUrl, formQuery, formVideosUrl } from './exerciseFormSearch.ts';

Deno.test('query: the name plus "exercise form", spaces tidied', () => {
  assertEquals(formQuery('  Machine   Chest Press '), 'Machine Chest Press exercise form');
});

Deno.test('query: a name that already says "exercise" is not doubled', () => {
  assertEquals(formQuery('Dead bug exercise'), 'Dead bug exercise form');
});

Deno.test('query: a name that already says "form" is left as it is', () => {
  assertEquals(formQuery('Squat form'), 'Squat form');
});

Deno.test('query: an empty name gives nothing to search', () => {
  assertEquals(formQuery('   '), null);
  assertEquals(formVideosUrl(''), null);
  assertEquals(formImagesUrl(null), null);
});

Deno.test('videos: YouTube search, the query encoded', () => {
  assertEquals(
    formVideosUrl('Romanian Deadlift (DB)'),
    'https://www.youtube.com/results?search_query=Romanian%20Deadlift%20(DB)%20exercise%20form',
  );
});

Deno.test('videos: an invented name with & and / cannot break the URL', () => {
  assertEquals(
    formVideosUrl('Push-up & hold / 3s'),
    'https://www.youtube.com/results?search_query=Push-up%20%26%20hold%20%2F%203s%20exercise%20form',
  );
});

Deno.test('images: Google image search for the same query', () => {
  assertEquals(
    formImagesUrl('Cable Fly'),
    'https://www.google.com/search?tbm=isch&q=Cable%20Fly%20exercise%20form',
  );
});
