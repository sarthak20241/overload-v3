// deno test --allow-all --import-map=lib/offerNotice.test-import-map.json lib/offerNotice.test.ts
import { assert, assertEquals } from 'jsr:@std/assert';
import AsyncStorage from './test-shims/asyncStorage.ts';
import { dropOfferNotice, OFFER_CONSENT, offerNoticeChoice, offerNoticeTurn, planOfferNotice, setOfferNoticeChoice } from './offerNotice.ts';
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

Deno.test('a no, a purchase or a sign-out wins over a note still being set', async () => {
  await setOfferNoticeChoice('u5', 'on');
  let done!: () => void;
  phone.slow = new Promise<void>((r) => { done = r; });
  const planning = planOfferNotice('u5', HOUR); // the phone takes its time
  const no = setOfferNoticeChoice('u5', 'off');
  done();
  assertEquals(await planning, false);
  await no;
  phone.slow = null;
  assertEquals(phone.note, null);

  // Asked before a server call, dropped while that call was out.
  await setOfferNoticeChoice('u5', 'on');
  const turn = offerNoticeTurn();
  await dropOfferNotice();
  assertEquals(await planOfferNotice('u5', HOUR, turn), false);
  assertEquals(phone.note, null);
});

Deno.test('off, then on, while the phone still sets the first note: the second one stays', async () => {
  await setOfferNoticeChoice('u7', 'on');
  let done!: () => void;
  phone.slow = new Promise<void>((r) => { done = r; });
  const asked = new Promise<void>((r) => { phone.asked = r; });
  const first = planOfferNotice('u7', HOUR);
  await asked; // past the saved yes, waiting on the phone
  phone.slow = null; // the phone answers the next one at once
  const again = (async () => {
    await setOfferNoticeChoice('u7', 'off');
    await setOfferNoticeChoice('u7', 'on');
    return planOfferNotice('u7', HOUR);
  })();
  await new Promise((r) => setTimeout(r, 5));
  done();
  assertEquals(await first, false);
  assertEquals(await again, true);
  phone.asked = null;
  assert(phone.note, 'said yes, so a note is set');
  await dropOfferNotice();
});

Deno.test('a no that could not be saved is not called saved, and still holds until the app closes', async () => {
  await setOfferNoticeChoice('u6', 'on');
  const save = AsyncStorage.setItem;
  AsyncStorage.setItem = () => Promise.reject(new Error('disk full'));
  try {
    assertEquals(await setOfferNoticeChoice('u6', 'off'), false);
  } finally {
    AsyncStorage.setItem = save;
  }
  assertEquals(await offerNoticeChoice('u6'), 'off');
  assertEquals(await planOfferNotice('u6', HOUR), false);
  assertEquals(await setOfferNoticeChoice('u6', 'on'), true);
  assertEquals(await planOfferNotice('u6', HOUR), true);
});

Deno.test('an account that never agreed clears a note left by another one', async () => {
  assert(phone.note);
  assertEquals(await planOfferNotice('never', HOUR), false);
  assertEquals(phone.note, null);
});

Deno.test('the words before the phone asks name the price note (App Review 4.5.4)', () => {
  assert(/lower price/.test(OFFER_CONSENT));
});
