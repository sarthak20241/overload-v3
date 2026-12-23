// deno test --allow-all lib/unitPrefs.test.ts
import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import {
  METRIC, cmFromFeet, distanceNum, distanceTextIn, feetInches, barePortionIn, foodAmountIn, pendingFor, gramsText, heightText, homeCountry,
  liftInput, liftTextIn, loadableKg, parseDistance, parseLift, readUnits, servingChoices,
  servingLabelIn, stepLift, textInUnits, typedNumber, tapeChangeText, weightChangeText, weightNum,
  unitsBefore, unitsForCountry, weightText, type Units,
} from './unitPrefs.ts';

const US: Units = unitsForCountry('US');

Deno.test('each country starts from its own habits', () => {
  assertEquals(US, { lift: 'lbs', body: 'lbs', length: 'ft', distance: 'mi', food: 'oz' });
  assertEquals(unitsForCountry('CA'), { lift: 'lbs', body: 'lbs', length: 'ft', distance: 'km', food: 'g' });
  assertEquals(unitsForCountry('gb'), { lift: 'kg', body: 'kg', length: 'ft', distance: 'mi', food: 'g' });
  assertEquals(unitsForCountry('IN'), { lift: 'kg', body: 'kg', length: 'ft', distance: 'km', food: 'g' });
  for (const c of ['DE', 'AU', '', null, 'constructor']) assertEquals(unitsForCountry(c), METRIC);
});

Deno.test('countries that mix metric with feet or pounds start from their own mix', () => {
  // Every zone name a phone may send, old spellings too, with the region stuck on US.
  const from = (timeZone: string) => unitsForCountry(homeCountry({ timeZone, region: 'US' }));
  for (const z of ['Karachi', 'Dhaka', 'Dacca', 'Kathmandu', 'Katmandu', 'Colombo', 'Manila']) {
    assertEquals(from(`Asia/${z}`), { ...METRIC, length: 'ft' }, z);
  }
  for (const z of ['Guatemala', 'Tegucigalpa', 'El_Salvador', 'Managua', 'Panama', 'Santo_Domingo']) {
    assertEquals(from(`America/${z}`), { ...METRIC, lift: 'lbs', body: 'lbs' }, z);
  }
  for (const z of ['Nassau', 'Belize', 'Cayman']) {
    assertEquals(from(`America/${z}`), { lift: 'lbs', body: 'lbs', length: 'ft', distance: 'mi', food: 'g' }, z);
  }
  // Neighbours with no habit of their own stay metric.
  for (const z of ['Costa_Rica', 'Mexico_City', 'Bogota']) assertEquals(from(`America/${z}`), METRIC, z);
});

Deno.test('the time zone decides the country, not the phone language', () => {
  // An Android phone in India set to "English (United States)".
  assertEquals(homeCountry({ timeZone: 'Asia/Kolkata', region: 'US' }), 'IN');
  assertEquals(homeCountry({ timeZone: 'Asia/Calcutta', region: 'US' }), 'IN');
  // A country with no row of its own never falls through to the region's US.
  assertEquals(homeCountry({ timeZone: 'Europe/Berlin', region: 'US' }), null);
  assertEquals(homeCountry({ timeZone: 'America/Sao_Paulo', region: 'BR' }), null);
  assertEquals(homeCountry({ timeZone: 'America/Los_Angeles', region: 'IN' }), 'US');
  assertEquals(homeCountry({ timeZone: 'America/Indiana/Knox', region: null }), 'US');
  assertEquals(homeCountry({ timeZone: 'America/Toronto', region: 'US' }), 'CA');
  // No usable zone: the region is all there is.
  assertEquals(homeCountry({ timeZone: null, region: 'us' }), 'US');
  assertEquals(homeCountry({ timeZone: 'UTC', region: 'GB' }), 'GB');
  assertEquals(homeCountry({}), null);
});

Deno.test('an update changes nothing on a phone that was already in use', () => {
  assertEquals(unitsBefore({ weightUnit: 'kg', tape: 'cm' }), METRIC);
  // Body weight in lbs, but sets were always shown in kg.
  assertEquals(unitsBefore({ weightUnit: 'lbs', tape: 'in' }), { ...METRIC, body: 'lbs', length: 'ft' });
});

Deno.test('stored units are checked field by field', () => {
  assertEquals(readUnits({ lift: 'lbs', body: 'stone', food: 'oz' }), { ...METRIC, lift: 'lbs', food: 'oz' });
  for (const bad of [null, 'lbs', [], 3]) assertEquals(readUnits(bad), null);
});

Deno.test('every half pound survives a save and a read', () => {
  for (let lb = 0.5; lb <= 1200; lb += 0.5) {
    const kg = parseLift(String(lb), 'lbs');
    assertEquals(liftInput(kg, 'lbs'), String(lb));
  }
});

Deno.test('a prefilled weight logged untouched is the same weight', () => {
  for (let kg = 0.25; kg <= 400; kg += 0.25) {
    assertEquals(parseLift(liftInput(kg, 'lbs'), 'lbs', [kg]), kg);
    assertEquals(parseLift(liftInput(kg, 'kg'), 'kg', [kg]), kg);
  }
  // Without `known` it drifts up, which read as a new PR.
  assert(parseLift('132.3', 'lbs') > 60);
  // A lbs weight shown in kg comes back exactly too.
  const bench = parseLift('135', 'lbs');
  assertEquals(liftInput(bench, 'kg'), '61.24');
  assertEquals(parseLift('61.24', 'kg', [bench]), bench);
  // A different number is the typed one.
  assertEquals(parseLift('62.5', 'kg', [bench, 60]), 62.5);
});

Deno.test('comma decimals are read', () => {
  assertEquals(typedNumber('62,5'), 62.5);
  assertEquals(parseLift('62,5', 'kg'), 62.5);
  assertEquals(parseDistance('1,5', 'km'), 1500);
  assertEquals(parseLift('', 'lbs'), 0);
  assertEquals(parseLift('-5', 'kg'), 0);
});

Deno.test('switching the unit converts a half-typed box, and back', () => {
  assertEquals(liftTextIn('60', 'kg', 'lbs'), '132.3');
  assertEquals(liftTextIn('132.3', 'lbs', 'kg', [60]), '60');
  assertEquals(liftTextIn('', 'kg', 'lbs'), '');
  assertEquals(liftTextIn('0', 'kg', 'lbs'), '0');
  assertEquals(distanceTextIn('5', 'km', 'mi'), '3.11');
  assertEquals(distanceTextIn('3.11', 'mi', 'km', [5000]), '5');
});

Deno.test('plus and minus land on weights the plates can make', () => {
  assertEquals(stepLift('60', 'kg', 1), '62.5');
  assertEquals(stepLift('1', 'kg', -1), '0');
  assertEquals(stepLift('61.2', 'kg', 1), '63.7');
  assertEquals(stepLift('135', 'lbs', 1), '140');
  assertEquals(stepLift('132.3', 'lbs', 1), '135');
  assertEquals(stepLift('132.3', 'lbs', -1), '130');
  assertEquals(stepLift('2.5', 'lbs', -1), '0');
  assertEquals(stepLift('', 'lbs', 1), '5');
});

Deno.test("a weight Drona sets can be loaded; kg is left alone", () => {
  assertEquals(liftInput(loadableKg(60, 'lbs'), 'lbs'), '132.5');
  assertEquals(liftInput(loadableKg(61.2, 'lbs'), 'lbs'), '135');
  assertEquals(loadableKg(61.2, 'kg'), 61.2);
  assertEquals(loadableKg(0, 'lbs'), 0);
});

Deno.test('miles', () => {
  assertEquals(distanceNum(5000, 'mi'), '3.11');
  assertEquals(distanceNum(5000, 'km'), '5');
  for (let d = 0.01; d < 60; d += 0.01) {
    const typed = String(Math.round(d * 100) / 100);
    assertEquals(distanceNum(parseDistance(typed, 'mi'), 'mi'), typed);
  }
  assertEquals(parseDistance('3.11', 'mi', [5000]), 5000);
});

Deno.test('feet and inches never read 5 ft 12', () => {
  assertEquals(feetInches(172), { ft: 5, inch: 8 });
  assertEquals(feetInches(182.5), { ft: 6, inch: 0 });
  assertEquals(heightText(172, 'ft'), `5'8"`);
  assertEquals(heightText(172.4, 'cm'), '172 cm');
  for (let t = 48; t < 96; t++) {
    const cm = cmFromFeet(Math.floor(t / 12), t % 12);
    assertEquals(feetInches(cm), { ft: Math.floor(t / 12), inch: t % 12 });
  }
});

Deno.test('food amounts follow the food unit, named portions do not', () => {
  assertEquals(foodAmountIn(150, 'g', 'oz'), { quantity: 5.3, label: 'oz' });
  assertEquals(foodAmountIn(1.5, '100 g', 'oz'), { quantity: 5.3, label: 'oz' });
  assertEquals(foodAmountIn(250, 'ml', 'oz'), { quantity: 8.5, label: 'fl oz' });
  assertEquals(foodAmountIn(5, 'g', 'oz'), { quantity: 0.18, label: 'oz' });
  assertEquals(foodAmountIn(8, 'oz', 'g'), { quantity: 227, label: 'g' });
  assertEquals(foodAmountIn(12, 'fl oz', 'g'), { quantity: 355, label: 'ml' });
  for (const label of ['roti', '250 ml bottle', 'cup', '1 cup (240 g)', 'large']) {
    assertEquals(foodAmountIn(2, label, 'oz'), { quantity: 2, label });
  }
  assertEquals(foodAmountIn(150, 'g', 'g'), { quantity: 150, label: 'g' });
  assertEquals(foodAmountIn(4, 'oz', 'oz'), { quantity: 4, label: 'oz' });
  assertEquals(gramsText(40.4, 'g'), '40 g');
  assertEquals(gramsText(40, 'oz'), '1.4 oz');
});

Deno.test('servings to pick from: ounces are offered, and words are kept', () => {
  assertEquals(servingLabelIn('100 g', 'oz'), '3.5 oz');
  assertEquals(servingLabelIn('100 g', 'g'), '100 g');
  assertEquals(servingLabelIn('1 roti', 'oz'), '1 roti');
  assertEquals(servingLabelIn('1/2 cup', 'oz'), '1/2 cup');
  const s = [{ label: '1 roti', grams: 40 }, { label: '100 g', grams: 100 }];
  assertEquals(servingChoices(s, 'g', 'g', '1 roti'), s);
  assertEquals(servingChoices(s, 'g', 'oz', '1 roti').at(-1), { label: 'oz', grams: 28.3495 });
  assertEquals(servingChoices(s, 'ml', 'oz', '1 roti').at(-1), { label: 'fl oz', grams: 29.5735 });
  // Picked in ounces, then switched to grams: the count is in grams now, with its chip.
  assertEquals(servingChoices(s, 'g', 'g', 'oz').at(-1), { label: 'g', grams: 1 });
  // A line logged as 150 x "g" must not offer a "0.04 oz" chip.
  const g = [{ label: 'g', grams: 1 }];
  assertEquals(servingChoices(g, 'g', 'oz', 'oz'), [{ label: 'oz', grams: 28.3495 }]);
  assertEquals(servingChoices(g, 'g', 'g', 'g'), g);
  // A drink logged in ml on a food weighed in grams is counted in fl oz.
  assertEquals(servingChoices(g, 'g', 'oz', 'fl oz').map((c) => c.label), ['fl oz']);
});

Deno.test('a count of a bare unit follows the food unit; a sized serving keeps its count', () => {
  assertEquals(barePortionIn(150, 'g', 'oz'), { quantity: 5.3, label: 'oz' });
  assertEquals(barePortionIn(150, 'g', 'g'), { quantity: 150, label: 'g' });
  assertEquals(barePortionIn(6, 'oz', 'g'), { quantity: 170, label: 'g' });
  assertEquals(barePortionIn(250, 'ml', 'oz'), { quantity: 8.5, label: 'fl oz' });
  assertEquals(barePortionIn(1.5, '100 g', 'oz'), { quantity: 1.5, label: '100 g' });
  assertEquals(barePortionIn(2, 'roti', 'oz'), { quantity: 2, label: 'roti' });
  assertEquals(barePortionIn(0, 'g', 'oz'), { quantity: 0, label: 'oz' });
});

Deno.test('sentences written in kg read in lbs', () => {
  const t = (s: string) => textInUnits(s, US);
  assertEquals(t('Bench: 62.5 kg x 8, up from 60 kg.'), 'Bench: 137.8 lbs x 8, up from 132.3 lbs.');
  assertEquals(t('Bring weight 71.0 to 69.6 kg'), 'Bring weight 156.5 to 153.4 lbs');
  assertEquals(t('60-70 kg'), '132.3-154.3 lbs');
  // A week, a day or a rep count before the weight is not a weight.
  assertEquals(t('Week 3 - 60 kg'), 'Week 3 - 132.3 lbs');
  assertEquals(t('Week 40 - 60 kg'), 'Week 40 - 132.3 lbs');
  assertEquals(t('Day 2 → 80 kg'), 'Day 2 → 176.4 lbs');
  assertEquals(t('3 x 8 - 60 kg'), '3 x 8 - 132.3 lbs');
  assertEquals(t('0.5 kg/week'), '1.1 lbs/week');
  assertEquals(t('+0.4 kg a week'), '+0.9 lbs a week');
  assertEquals(t('4,915 kg moved, 60kg best'), '10,836 lbs moved, 132.3lbs best');
  assertEquals(t('Run 5 km at 10 km/h'), 'Run 3.1 mi at 10 km/h');
  // Protein per kg of body weight is not a weight to convert.
  assertEquals(t('1.6 to 2.2 g/kg'), '1.6 to 2.2 g/kg');
  assertEquals(t('Already 135 lbs'), 'Already 135 lbs');
  assertEquals(textInUnits('60 kg, 5 km', METRIC), '60 kg, 5 km');
  assertEquals(textInUnits('70 kg', { ...METRIC, lift: 'lbs' }, 'body'), '70 kg');
});

Deno.test("one account's unsent choice never goes to the next account on the phone", () => {
  assertEquals(pendingFor({ pending: true, owner: 'a' }, 'a'), true);
  assertEquals(pendingFor({ pending: true, owner: 'a' }, 'b'), false);
  assertEquals(pendingFor({ pending: true }, 'b'), true); // picked in sign-up
  assertEquals(pendingFor({ pending: false, owner: 'a' }, 'a'), false);
});

Deno.test('a weight reads with its unit', () => {
  assertEquals(weightText(60, 'kg'), '60kg');
  assertEquals(weightText(60, 'lbs', ' '), '132.3 lbs');
});

Deno.test('the change between two weights is the difference of the numbers on screen', () => {
  assertEquals(weightChangeText(84.6, 78.4, 'kg'), '\u22126.2 kg');
  assertEquals(weightChangeText(78.4, 84.6, 'kg'), '+6.2 kg');
  assertEquals(weightChangeText(80, 80.04, 'kg'), 'Same weight');
  assertEquals(tapeChangeText(82, 78, 'cm'), '\u22124 cm');
  assertEquals(tapeChangeText(82, 78, 'in'), '\u22121.6 in');
  assertEquals(tapeChangeText(82, 82, 'in'), 'Same');
  const lbs = Number(weightNum(84.6, 'lbs')) - Number(weightNum(78.4, 'lbs'));
  assertEquals(weightChangeText(84.6, 78.4, 'lbs'), `\u2212${Math.round(lbs * 10) / 10} lbs`);
});
