// deno test --allow-all --import-map=lib/offerNotice.test-import-map.json lib/offerNotice.test.ts
import { assert, assertEquals } from 'jsr:@std/assert';
import { OFFER_CONSENT, offerNoticeChoice, planOfferNotice, setOfferNoticeChoice } from './offerNotice.ts';
import { phone } from './test-shims/notifications.ts';

const HOUR = 3600_000;

Deno.test('someone who never agreed gets no price note, even with notifications allowed', async () => {
  assertEquals(await offerNoticeChoice('never'), null);
  assertEquals(await planOfferNotice('never', HOUR), false);
  assertEquals(phone.note, null);
});

Deno.test('a yes sets one note; a no drops it and later visits set none', async () => {
  await setOfferNoticeChoice('u1', 'on');
  assertEquals(await planOfferNotice('u1', HOUR), true);
  assert(phone.note!.seconds > 0);
  await setOfferNoticeChoice('u1', 'off');
  assertEquals(phone.note, null);
  assertEquals(await planOfferNotice('u1', HOUR), false);
  assertEquals(phone.note, null);
});

Deno.test('the yes belongs to the account, not the phone', async () => {
  await setOfferNoticeChoice('u2', 'on');
  assertEquals(await planOfferNotice('u3', HOUR), false);
  assertEquals(phone.note, null);
});

Deno.test('it never claims a note the phone did not take, or one whose time has passed', async () => {
  await setOfferNoticeChoice('u4', 'on');
  phone.allowed = false;
  assertEquals(await planOfferNotice('u4', HOUR), false);
  phone.allowed = true;
  assertEquals(await planOfferNotice('u4', 60 * HOUR), false);
  assertEquals(phone.note, null);
});

Deno.test('the words before the phone asks name the price note (App Review 4.5.4)', () => {
  assert(/lower price/.test(OFFER_CONSENT));
});
