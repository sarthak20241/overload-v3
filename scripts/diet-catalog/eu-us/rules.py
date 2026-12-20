"""Shared accuracy + duplicate rules for the EU/US catalog import.

Every source (Open Food Facts, USDA Branded, official restaurant tables) writes
the same JSONL row shape and passes through check_row() and Deduper. No source
gets its own weaker copy of the rules.

Row: name, brand, barcode, source ('off'|'usda'|'web_verified'), region, food_category,
base_unit ('g'|'ml'), kcal, protein_g, carb_g, fat_g, fiber_g, sugar_g, sat_fat_g,
sodium_mg, servings [{label, grams, is_default, seq}], src (where the numbers came
from), pop (popularity, higher first), carb_basis ('net' EU label | 'total' US label),
optional: kj, polyols_g, alcohol_g.
"""
import re
import unicodedata

CATEGORIES = {'protein', 'legume', 'dairy', 'grain', 'vegetable', 'fruit', 'fat_oil', 'nuts_seeds',
              'prepared_dish', 'snack', 'beverage', 'sweet', 'supplement', 'condiment', 'other'}


def num(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool) and v == v and abs(v) != float('inf')


def energy_range(r):
    """kcal range the macros can explain. EU labels: carbs exclude fibre (fibre = 2 kcal/g).
    US labels: carbs include fibre, which counts anywhere from 0 to 4 kcal/g."""
    p, c, f = r['protein_g'], r['carb_g'], r['fat_g']
    fib = r.get('fiber_g') or 0
    pol = min(r.get('polyols_g') or 0, c)
    alc = 7 * (r.get('alcohol_g') or 0)
    if r.get('carb_basis') == 'total':
        lo = 4 * p + 4 * max(0, c - fib - pol) + 9 * f + alc
        hi = 4 * p + 4 * c + 9 * f + alc
    else:
        lo = 4 * p + 4 * (c - pol) + 9 * f + alc
        hi = 4 * p + 4 * c + 9 * f + 2 * fib + alc
    return lo, hi


# (word regex, must-not regex, min kcal, max kcal): plain foods whose energy is well known.
_NOT_PLAIN = (r'flavou?r|chocolate|choco|cookie|biscuit|cake|bar\b|sauce|popcorn|peanut|almond|cashew|nut\b|nuts|seed|'
              r'bean|bread|cracker|chicken|pasta|rice|powder|condensed|evaporated|coconut|apple|pumpkin|croissant|'
              r'caramel|cream|ice|dry|dried|spray|light|lite|reduced|spread|whey|shake|kefir|coffee|latte|tea\b')
SANITY = [
    (r'^(?:\S+ ){0,4}(?:unsalted |salted )?butter$|\bmaslo\b', _NOT_PLAIN + r'|arasid|kikirik|mandl|light|lahk|namaz|keks|piskot|kakav', 600, 780),
    (r'\b(?:olive|sunflower|rapeseed|canola|vegetable) oil\b|\b(?:oljcno|soncnicno|bucno) olje\b',
     r'\bin\b|\bwith\b|\bv\b|\bz\b|tuna|sardine|chip|crisp|spray|dress|spread|mayo|marin|tomato', 780, 905),
    (r'\b(?:whole|skim|skimmed|semi[- ]skimmed|2%|1%|fresh) milk$|\b(?:sveze|alpsko) mleko$', _NOT_PLAIN, 28, 75),
    (r'\byogh?urts?\b|\bjogh?urt|\byaourts?\b', r'drink|dress|sauce|dip|pretzel|raisin|bar\b|cover|coat', 28, 260),
    (r'\bcheddar\b|\bgouda\b|\bemmental', r'light|lite|reduced|fat free|sauce|soup|cracker|chip|crisp|mac|dip|vegan|spread|slices', 270, 480),
    (r'\b(?:mineral|spring|sparkling) water$', r'juice|lemon|flavou?r', 0, 5),
]
SANITY += [
    (r'\bghee\b|\bbutter (?:ghee|with)\b|\bsalted butter\b|\bunsalted butter\b', r'peanut|almond|cashew|cookie|biscuit|light|spread|whipped|oil|caramel|popcorn|cracker|rice|crepe|bread|shortbread', 600, 910),
    (r'\bmozzarella\b', r'free|skim|light|lite|stick|pizza|salad|tomato|sauce|bread|vegan|panini|pasta|chicken|bites', 150, 400),
    (r'\bdark chocolate\b', r'sugar|protein|milk|drink|cocoa|ice|yog|pudding|mousse|syrup|covered|filled|bar\b|almond drink|oat|quark|skyr|dessert', 400, 660),
]
SANITY = [(re.compile(a), re.compile(b), lo, hi) for a, b, lo, hi in SANITY]


def check_row(r):
    """Return None if the row is good, else a short reject reason."""
    for k in ('kcal', 'protein_g', 'carb_g', 'fat_g'):
        if not num(r.get(k)):
            return 'missing_macro'
    k, p, c, f = r['kcal'], r['protein_g'], r['carb_g'], r['fat_g']
    if k <= 0 or k > 902:
        return 'kcal_out_of_range'
    if min(p, c, f) < 0 or max(p, c, f) > 100:
        return 'macro_out_of_range'
    fib = r.get('fiber_g')
    if fib is not None and (not num(fib) or fib < 0 or fib > 100):
        return 'fiber_out_of_range'
    if fib and 2 * fib > k + 3:
        return 'fiber_energy_over_kcal'
    if p + c + f + (0 if r.get('carb_basis') == 'total' else (fib or 0)) > 102:
        return 'mass_over_100'
    if r.get('sugar_g') is not None and (r['sugar_g'] < 0 or r['sugar_g'] > c + 0.6):
        return 'sugar_over_carb'
    if r.get('sat_fat_g') is not None and (r['sat_fat_g'] < 0 or r['sat_fat_g'] > f + 0.6):
        return 'sat_over_fat'
    if r.get('sodium_mg') is not None and (r['sodium_mg'] < 0 or r['sodium_mg'] > 40000):
        return 'sodium_out_of_range'
    if r.get('kj') and num(r['kj']) and abs(r['kj'] / 4.184 - k) > max(6, 0.06 * k):
        return 'kj_kcal_disagree'
    if k > 15 and p + c + f < 0.5 and not r.get('alcohol_g'):
        return 'kcal_without_macros'
    lo, hi = energy_range(r)
    if k < lo - max(8, 0.08 * lo) or k > hi + max(8, 0.08 * hi):
        return 'atwater'
    n = fold(r['name'])
    if r.get('food_category') in ('dairy', 'beverage') and re.search(r'milk|mleko|milch|lait|latte|yogh?urt|joghurt|jogurt|fromage blanc', n):
        m = re.search(r'(\d+(?:[.,]\d+)?) ?%', n)
        plain = not re.search(r'cheese|sir\b|kase|quark|skuta|protein|fruit|sadn|choc|cocoa|less|reduc|lakt|lact|sugar|sukr|natural|bio \d', n)
        if m and plain and float(m[1].replace(',', '.')) <= 12 and abs(float(m[1].replace(',', '.')) - f) > 1.5:
            return 'fat_percent_disagrees'
        if re.search(r'\bwhole milk$|latte intero|lait entier$|vollmilch$', n) and f < 2.8 and r.get('base_unit') == 'ml':
            return 'fat_percent_disagrees'
    if re.search(r'\b(?:syrup|sirup|sirop|sciroppo)\b', n) and k < 120 and not re.search(r'\bin\b|\bwith\b|light|zero|sugar free|no sugar|sauce|fruit|peach|cherr|pear|pineapple|ananas', n):
        return 'implausible_for_food'
    for yes, no, a, b in SANITY:
        if (yes.search(n) and not no.search(n) and not (a <= k <= b)
                and r.get('food_category') not in ('prepared_dish', 'grain', 'snack')):
            return 'implausible_for_food'
    if r.get('food_category') not in CATEGORIES:
        return 'bad_category'
    if r.get('base_unit') not in ('g', 'ml'):
        return 'bad_base_unit'
    if r['name'].count('(') != r['name'].count(')'):
        return 'bad_name'
    if r['food_category'] == 'other' and r['source'] == 'off' and not r.get('tags') and not r.get('reviewed'):
        return 'cannot_tell_what_it_is'
    letters = sum(ch.isalpha() for ch in r['name'])
    if letters < 3 or len(r['name']) > 120 or '�' in r['name']:
        return 'bad_name'
    if r.get('brand') and key(r['name']) == key(r['brand']):
        return 'name_is_only_brand'
    s = r.get('servings') or []
    if sum(bool(x['is_default']) for x in s) != 1 or any(not num(x['grams']) or x['grams'] <= 0 for x in s):
        return 'bad_servings'
    if len({x['label'].lower() for x in s}) != len(s):
        return 'dup_serving_label'
    return None


def fold(s):
    s = unicodedata.normalize('NFKD', s or '')
    s = ''.join(ch for ch in s if not unicodedata.combining(ch)).lower()
    return s.replace('ß', 'ss').replace('đ', 'd').replace('ł', 'l').replace('ø', 'o').replace('’', "'")


def key(s):
    return re.sub(r'[^a-z0-9%]+', ' ', fold(s).replace("'", '')).strip()


_STOP = {'the', 'and', 'of', 'with', 'in', 'a', 'de', 'la', 'le', 'et', 'und', 'mit', 'z', 's', 'in', 'g', 'ml', 'oz', 'lidl', 'aldi', 'hofer'}


def tokens(s):
    return frozenset(t[:-1] if len(t) > 3 and t.endswith('s') else t for t in key(s).split() if t not in _STOP)


def gtin(b):
    b = re.sub(r'\D', '', str(b or ''))
    if len(b) == 8 and b[0] == '0':  # UPC-E short code -> full UPC-A
        x, e = b[1:7], b[6]
        b = '0' + (x[:2] + e + '0000' + x[2:5] if e in '012' else x[:3] + '00000' + x[3:5] if e == '3'
                   else x[:4] + '00000' + x[4] if e == '4' else x[:5] + '0000' + e) + b[7]
    b = b.lstrip('0')
    return b if len(b) >= 7 else None


def macro_close(a, b):
    return (abs(a['kcal'] - b['kcal']) <= max(2, 0.015 * a['kcal'])
            and all(abs(a[k] - b[k]) <= 0.5 for k in ('protein_g', 'carb_g', 'fat_g')))


_FLAV = re.compile(r'berr|choc|cocoa|vanil|straw|cherr|peach|lemon|orang|apple|mango|banan|coco|nut|almond|mint|honey|salt|cheese|paprik|chil|onion|garlic|'
                   r'tomat|pepper|herb|caram|coffee|erdb|himb|kirsch|zitron|pfirsich|fraise|framb|citron|fragol|limon|jagod|malin|borov|lesn|green|black|white|rot|red')


def flavours(words):
    return any(_FLAV.search(w) for w in words)


def squash(s):
    """Name without spaces or punctuation: 'Corn Flakes' and 'Cornflakes' are one name."""
    return re.sub(r'[\W_]+', '', fold(s).replace('œ', 'oe'))


class Deduper:
    """Reject a row that repeats the catalog or an earlier (better ranked) new row."""

    def __init__(self, existing):
        self.codes, self.names, self.bags, self.buckets = set(), set(), set(), {}
        for e in existing:
            self.add(e)

    @staticmethod
    def _bucket_keys(r, spread):
        k = round(r['kcal'])
        w = max(3, int(0.02 * k) + 1) if spread else 0
        return range(k - w, k + w + 1)

    def add(self, r):
        g = gtin(r.get('barcode'))
        if g:
            self.codes.add(g)
        self.names.add(r['name'].lower())
        self.names.add(squash(r['name']))
        t = tokens(r['name'])
        self.bags.add(t)
        for k in self._bucket_keys(r, False):
            self.buckets.setdefault(k, []).append((t, key(r.get('brand') or ''), r))

    def why(self, r):
        g = gtin(r.get('barcode'))
        if g and g in self.codes:
            return 'dup_barcode'
        if r['name'].lower() in self.names or squash(r['name']) in self.names:
            return 'dup_name'
        t = tokens(r['name'])
        if t in self.bags:
            return 'dup_name_words'
        b = key(r.get('brand') or '')
        for k in self._bucket_keys(r, True):
            for t2, b2, o in self.buckets.get(k, ()):
                if not macro_close(r, o):
                    continue
                if b and b2 and not (b == b2 or b in b2 or b2 in b):
                    continue
                same = ('sugar_g', 'sat_fat_g', 'sodium_mg', 'fiber_g')
                tg, to = (r.get('tags') or [None])[-1], (o.get('tags') or [None])[-1]
                if (b and b2 and tg and tg == to and all(r[x] == o[x] for x in ('kcal', 'protein_g', 'carb_g', 'fat_g'))
                        and all(r.get(x) == o.get(x) for x in same) and r.get('sodium_mg') is not None and not flavours(t ^ t2)):
                    return 'dup_all_numbers_same_type'
                inter = len(t & t2)
                if inter and (inter / len(t | t2) >= 0.6 or (b and b2 and (t <= t2 or t2 <= t))):
                    return 'dup_brand_name_macros'
        return None
