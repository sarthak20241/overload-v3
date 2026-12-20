"""Name, brand, category, unit and serving helpers shared by the OFF and USDA builders."""
import html
import re
from rules import fold, key

# Store-brand -> chain. The app searches foods.name only, so "lidl greek yogurt" finds
# Milbona only when the chain is written in the name: "Milbona (Lidl) Greek yogurt".
CHAINS = {
    'Lidl': """milbona pilos chef-select vitasia vemondo italiamo sondey solevita alesto kania dulano freshona
      crownfield favorina ocean-sea belbake snack-day culinea sol-mar freeway metzgerfrisch trattoria-alfredo mcennedy
      nixe gelatelli meine-kaserei maribel combino lovilio bellarom eridanous golden-sun landjunker pikok j-d-gross
      envia kuljanka select-go nautica fin-carre fischerstolz mister-choc saguaro 1001-delights grill-meister
      grillmeister lighthouse-bay bio-organic my-best-veggie realvalle confiserie-firenze vita-d-or alpenfest-style
      baresa tastino harvest-basket el-tequito mcennedy primadonna linessa bon-gelati grafschafter master-crumble
      choco-nussa cien deluxe-lidl simply-lidl firenze naturis valley-spire sweet-corner lord-nelson perlenbacher
      nase-nam-pase zar-legende nasa-mesnica certossa rivercote oaklands rowan-hill-bakery maitre-jean-pierre saint-alby
      toque-du-chef kong-strong""",
    'Hofer': """milfina milsani happy-harvest grandessa le-gusto zurück-zum-ursprung bbq-hofer lyttos cucina-nobile
      gourmet-finest-cuisine choceur moser-roth knusperone golden-bridge ombra trader-joe-s-aldi snack-fun rio-d-oro
      almare-seafood sweet-valley farmer-naturals-aldi river-cola mamia just-veg my-vay wonnemeyer desira bellasan cucina
      finest-bakery natur-aktiv asia-green-garden primana okus-podezelja okus-tradicije king-s-crown golden-gate barissimo village-bakery""",
    'Spar': 's-budget spar-natur-pur spar-veggie spar-vital despar spar-premium spar-enjoy natur-pur',
    'dm': 'dmbio dm-bio sportness',
    'Kaufland': 'k-classic k-bio k-take-it-veggie k-free k-favourites k-purland',
    'Mercator': 'lumpi-mercator mizica',
    'Eurospin': 'delizie-del-sole land-eurospin pascoli-italiani tre-mulini blues dolciando amo-essere',
    'Aldi': 'simply-nature friendly-farms millville clancy-s kirkwood fit-active specially-selected mama-cozzi-s',
}
# A retailer word in the brands text is trusted only when the barcode is the retailer's own.
OWN_CODE = {'Lidl': r'4056489|4335619|20\d{6}$', 'Aldi': r'4061|4068|4088600|4099|4070757|2\d{7}$', 'Kaufland': r'4063367|4337185',
            'Eurospin': r'8017596|2410[0-4]'}
OWN_CODE['Hofer'] = OWN_CODE['Aldi']
CHAIN_OF = {b: c for c, v in CHAINS.items() for b in v.split()}


def slug(s):
    return re.sub(r'[^a-z0-9]+', '-', re.sub(r'^[a-z]{2,3}:', '', fold(s))).strip('-')


_JUNK_BRAND = re.compile(r'\b(gmbh|kg|stiftung|d\.?o\.?o|d\.?d|s\.?p\.?a|s\.?r\.?l|inc|llc|ltd|co\.|corp|corporation|company|companies|plc|ag|s\.?a|lp|the)\b\.?', re.I)


def nice(s):
    """De-SHOUT, trim junk, collapse spaces."""
    s = html.unescape(html.unescape(s or '')).replace('\\', '').replace('’', "'")
    s = re.sub(r'\d{7,}|\d+[.,]\d\d ?€.*$|€ ?\d+.*$|nutri-?score.*$', ' ', s, flags=re.I)
    s = re.sub(r'\s+', ' ', s).strip()
    letters = [c for c in s if c.isalpha()]
    if letters and sum(c.isupper() for c in letters) / len(letters) > 0.6 and len(letters) > 3:
        s = ' '.join(w if re.fullmatch(r'[A-Z]\.?|BBQ|BLT|XL|XXL|UHT|IPA|NFL|USDA|TVP|MCT|BCAA|EAA', w) else w[:1].upper() + w[1:].lower() for w in s.split(' '))
        s = re.sub(r'([(\-/&])([a-z])', lambda m: m[1] + m[2].upper(), s)
    else:
        s = re.sub(r"\b[A-ZČŠŽĆĐÄÖÜ][A-ZČŠŽĆĐÄÖÜ']{3,}\b", lambda m: m[0][0] + m[0][1:].lower(), s)
    s = re.sub(r'^[^\w(]+|[^\w)%.!]+$', '', s).strip()
    return s[:1].upper() + s[1:]


def brand_of(brands, hofer=False, code=''):
    """First real brand in an OFF brands string -> (brand, chain)."""
    brands = html.unescape(html.unescape(brands or ''))
    parts = [b.strip() for b in re.split(r'[,;]', brands) if b.strip()]
    parts = [re.sub(r'\s*\((lidl|hofer|aldi|spar)\)\s*$', '', p, flags=re.I) or p for p in parts]
    slugs = [slug(p) for p in parts]
    joined = fold(brands or '')
    chain = next((CHAIN_OF[s] for s in slugs if s in CHAIN_OF), None)
    for c in ('Lidl', 'Hofer', 'Aldi', 'Kaufland', 'Eurospin'):
        own = all(re.search(r'\b(lidl|hofer|aldi|kaufland|eurospin)\b', fold(p)) for p in parts) or re.match(OWN_CODE[c], code.lstrip('0'))
        if not chain and own and re.search(rf'\b{c.lower()}\b', joined):
            chain = c
    if chain in ('Hofer', 'Aldi'):  # same company: Hofer in Slovenia and Austria, Aldi elsewhere
        chain = 'Hofer' if hofer else 'Aldi'
    order = sorted(range(len(parts)), key=lambda i: (slugs[i] not in CHAIN_OF, bool(re.search(r'\b(lidl|hofer|aldi|kaufland)\b', fold(parts[i]))), i))
    for i in order:
        b = nice(re.sub(r'\s+', ' ', _JUNK_BRAND.sub('', parts[i])).strip(' .,&-'))
        b = {'DmBio': 'dmBio', 'Dmbio': 'dmBio'}.get(b, b)
        if 2 <= len(b) <= 40 and sum(c.isalpha() for c in b) >= 2:
            return b, chain
    return (chain, chain) if chain else (None, None)


# first hit wins; matched against OFF category tags / USDA category + folded name
_CAT = [
    ('supplement', r'protein-powder|whey-protein|dietary-supplement|bodybuilding-supplement|\bcreatine\b|\bbcaa\b|mass gainer'),
    ('beverage', r'en:beverages\b|en:waters|en:sodas|en:juices|en:fruit-juices|en:energy-drinks|en:teas|en:coffees|en:beers|en:wines|en:plant-based-milk|\bsoda|\bjuice|water|\bcoffee|\btea\b|\bdrinks?\b|beverage|alcohol|\bkombucha'),
    ('dairy', r'en:dairies|en:milks|en:cheeses|en:yogurts|en:butters|en:creams\b|en:fermented-milk|\bcheese|\byogurt|\bmilk\b|\bbutter\b(?! cookie)|\bskuta\b|\bjogurt|\bsir\b|cottage|\bcream\b'),
    ('sweet', r'en:chocolates|en:candies|en:confectioner|en:ice-cream|en:desserts|en:sweet-spreads|en:jams|en:honeys|en:sugars|en:cakes|en:pastries|en:biscuits\b|chocolate|candy|ice cream|cookie|cake|dessert|sugar|syrup|jam|honey|pastr|donut|pudding|\bgum\b|gelatin'),
    ('fat_oil', r'en:(?:[a-z]+-)*(?<!in-)(?<!and-)oils$|en:fats|en:margarines|^(?!.*\b(?:in|with|con|all|tuna|sardine|tonno)\b).*\boils?\b|margarine|shortening'),
    ('nuts_seeds', r'en:nuts\b|en:seeds\b|en:nut-butters|en:peanut|\bnuts?\b|almond|cashew|peanut butter|\bseeds?\b|pistachio'),
    ('snack', r'en:salty-snacks|en:crisps|en:chips|en:crackers|en:popcorn|en:snacks|en:cereal-bars|en:protein-bars|chips|pretzel|cracker|popcorn|\bsnack|\bbars?\b|puffs|jerky'),
    ('prepared_dish', r'en:meals|en:pizzas|en:sandwiches|en:soups|en:prepared|en:salads|en:ready|pizza|soup|entree|dinner|\bmeals?\b|burrito|sandwich|prepared|frozen appetizer|lasagna|macaroni & cheese'),
    ('protein', r'en:meats|en:seafood|en:fishes|en:eggs|en:hams|en:sausages|en:meat-analogues|en:poultr|en:tofu|meat|sausage|salami|pepperoni|cold cuts|prosciutto|\bham\b|bacon|chicken|turkey|beef|pork|fish|seafood|tuna|shrimp|\beggs?\b|poultry|tofu'),
    ('legume', r'en:legumes|en:pulses|en:beans|en:lentils|en:chickpeas|\bbeans?\b|lentil|chickpea|hummus'),
    ('condiment', r'en:condiments|en:sauces|en:spices|en:mustards|en:vinegars|en:dips|sauce|ketchup|mustard|mayo|dressing|salsa|pickle|seasoning|\bdips?\b|vinegar|spice|gravy|relish'),
    ('grain', r'en:breads|en:pastas|en:cereals|en:breakfast-cereals|en:rices|en:flours|en:noodles|en:mueslis|bread|pasta|cereal|rice|flour|noodle|tortilla|oat|granola|bagel|\bbuns?\b|muffin|waffle|pancake|dough'),
    ('vegetable', r'en:vegetables|en:frozen-vegetables|en:canned-vegetables|en:mushrooms|vegetable|tomato|potato|\bcorn\b|\bpeppers?\b|onion|olive'),
    ('fruit', r'en:fruits|en:dried-fruits|en:frozen-fruits|fruit|berr|apple|banana|raisin'),
]
# Slovenian / Croatian words, for local products that carry no category tag
_LOCAL = {
    'dairy': r'mleko|mlijeko|jogurt|skuta|\bsir\b|sirni|smetana|maslo\b|kefir|mozzarella|mocarela',
    'protein': r'meso|mesn|pisca|puran|govej|svinj|slanina|prsut|sunka|salama|klobas|hrenovk|pasteta|losos|\btuna|tunina|jajc|cevap|pecenic|krvavic|posebna',
    'grain': r'kruh|moka|testenin|\briz|kosmic|zemlj|struck|toast|rezanc|njok|granola|musli',
    'sweet': r'cokolad|piskot|keks|\bdzem|marmelad|\bmed\b|bombon|sladoled|torta|rogljic|puding|namaz|kakav',
    'snack': r'\bcips|smoki|krekerj|palck|grisin',
    'beverage': r'\bsok\b|pijaca|napitek|\bvoda\b|pivo|vino|ledeni caj|nektar',
    'fat_oil': r'\bolje\b|\bulje\b|margarin',
    'nuts_seeds': r'oresc|orehi|mandlj|lesnik|indijsk|arasid|kikirik|seme\b|semena',
    'legume': r'fizol|grah|\bcicerik|\blec[ae]\b|\bsoja',
    'condiment': r'omak|gorcic|kis\b|zacimb|ajvar|majonez|kecap|\bsol\b',
    'vegetable': r'zelenjav|paradizn|krompir|\bpesa|zelje|kumaric|koruz|gobe|spinac|paprik',
    'fruit': r'sadj|jabolk|jagod|borovnic|banan|marelic|sliv|malin|breskev',
    'prepared_dish': r'\bpica\b|\bjuha|burek|lazanj|solata|rizota|golaz|sendvic|struklj|cmok',
}
_LOCAL = {k: v + '|' + x for k, v, x in ((k, v, {
    'grain': 'farina|musli|tortellini|fettuccin|spaghet|fusilli|penne|brot|brod\\b|pane\\b|nudel|vollkorn',
    'protein': 'pollo|salmon|lachs|hamburger|burger\\b|schinken|prosciutto|wurst|jambon|tonno|huhn|poulet',
    'dairy': 'feta\\b|skyr|kase\\b|joghurt|yogur|formaggio|queso|fromage|quark|mozzarel',
    'sweet': 'caramel|zucchero|azucar|zucker|schoko|cioccolat|eis\\b|gelato|torte|kuchen|biscott',
    'beverage': 'ginger ale|\\bcola\\b|saft\\b|succo|limo\\b|eistee|smoothie', 'condiment': 'tahin|senf|sugo|mayo',
    'fruit': 'cherry|kirsch|frucht|frutta', 'nuts_seeds': 'mandel|nusse|mandorl|nocciol|anacard'}.get(k, 'zzzz')) for k, v in _LOCAL.items())}
# Parent tags say the food class reliably; loose words in the most specific tag do not
# ('milk-substitutes' is not dairy, 'potato-crisps' is not a vegetable).
_MIXED = re.compile(r'^en:(?:meals|sandwiches|salads|soups|pizzas|prepared-meals|prepared-salads|burgers|filled-pastas|stuffed-pastas)$')
_PARENT = [(c, re.compile(rf'^en:(?:{p})$')) for c, p in (
    ('supplement', 'dietary-supplements|protein-powders|bodybuilding-supplements'),
    ('snack', 'crisps|potato-crisps|chips-and-fries-crisps|crackers|crackers-appetizers|popcorn|corn-chips|salty-snacks|cereal-bars|protein-bars|bars|puffed-salty-snacks'),
    ('sweet', 'ice-creams|ice-creams-and-sorbets|frozen-desserts|chocolates|milk-chocolates|dark-chocolates|confectioneries|candies|biscuits|cakes|pastries|biscuits-and-cakes|chocolate-candies|bonbons|jams|honeys|sugars|syrups|sweet-spreads|chocolate-spreads|puddings|dairy-desserts|desserts'),
    ('beverage', 'milk-substitutes|plant-based-milk-alternatives|juices-and-nectars|fruit-juices|sodas|waters|energy-drinks|iced-teas|teas|coffees|beers|wines|alcoholic-beverages|smoothies|carbonated-drinks|non-alcoholic-beverages'),
    ('fat_oil', 'margarines|vegetable-oils|olive-oils'),
    ('condiment', 'sauces|condiments|spices|mustards|vinegars|dips|pestos'),
    ('grain', 'breakfast-cereals|mueslis|breads|pastas|dry-pastas|rices|flours|noodles|cereal-flours|oat-flakes'),
    ('protein', 'fishes|fishes-and-their-products|seafood|meats|meats-and-their-products|prepared-meats|eggs|sausages|hams|meat-alternatives|poultries|canned-fishes'),
    ('dairy', 'cheeses|yogurts|butters|milks|creams|fermented-milk-products|quarks|fresh-cheeses'),
    ('nuts_seeds', 'nuts|nut-butters|nuts-and-their-products'),
    ('legume', 'legumes|pulses|canned-legumes|legumes-and-their-products'),
)]
_CAT = [(c, re.compile(p + ('|' + _LOCAL[c] if c in _LOCAL else ''))) for c, p in _CAT]


def category(tags, name=''):
    """Tags first (the source's own class); the name only when tags say nothing."""
    tags = [t.lower() for t in tags or [] if 'foods-and-beverages' not in t and 'foods-and-drinks' not in t]
    if any(_MIXED.match(t) for t in tags):
        return 'prepared_dish'
    if 'en:yogurts' in tags or 'en:cheeses' in tags:
        return 'dairy'
    if 'en:nut-butters' in tags:
        return 'nuts_seeds'
    for c, rx in _PARENT:
        if any(rx.match(t) for t in tags):
            return c
    for hay in tags[::-1] + [fold(name)]:  # most specific tag first
        for c, rx in _CAT:
            if rx.search(hay):
                return c
    return 'other'


_DRY = re.compile(r'dehydrated|powder|instant|to-be-diluted|tea-bags|ground-coffee|coffee-beans|coffee-capsule|coffee-pods|herbal-teas?$|^en:teas$|cocoa')
_DRY_NAME = re.compile(r'powder|v prahu|pulver|polvere|poudre|instant|\bmix\b|ground coffee|coffee beans|tea bags|capsul|whey|kakav|cocoa|mleta kava')


def unit_for(cat, tags, name, kcal, protein=0):
    """'ml' only for things poured and labelled per 100 ml."""
    tags = [t.lower() for t in tags or []]
    n = fold(name)
    dry = _DRY_NAME.search(n) or any(_DRY.search(t) for t in tags if t != 'en:milks-liquid-and-powder' and 'iced-tea' not in t) and 'en:iced-teas' not in tags
    if dry and kcal > 120:
        return 'g'
    if cat == 'fat_oil':
        return 'ml' if 700 < kcal < 860 and protein < 1 and not re.search(r'margarin|rama|spread', n) else 'g'
    if re.search(r'maple syrup|ahornsirup|sirop d.erable', n):
        return 'ml'
    milk = 'en:milks' in tags or 'en:milks-liquid-and-powder' in tags or re.search(r'\bmilk drink|\bdrinking yogurt|yogurt drink', n)
    if kcal <= 120 and (cat == 'beverage' and (not dry or kcal > 25) or cat == 'dairy' and milk):
        return 'ml'
    if cat == 'beverage' and re.search(r'coconut milk|syrup|sirup|vodka|gin\b|whisk|rum\b|liqueur|likor', n):
        return 'ml'
    return 'g'


def servings(unit, grams, text, pack=None):
    """Real label serving first, then a small single pack, then 100 g/ml."""
    out, seen = [], set()

    def put(label, g, seq):
        g = round(g, 1)
        label = re.sub(r'\s+', ' ', label).strip()[:60]
        if label.lower() not in seen:
            seen.add(label.lower())
            out.append({'label': label, 'grams': g, 'is_default': False, 'seq': seq})
    fmt = lambda g: f'{g:g}'
    if grams and pack and abs(grams - pack) < 1:
        grams = None  # 'serving' is just the whole pack; the pack line below covers it
    if grams and 3 <= grams <= (750 if unit == 'ml' else 500) and not (pack and grams > pack * 1.05):
        g = round(grams, 1)
        if True:
            m = re.match(r'^\s*([\d.,/½¼¾⅓⅔ ]+\s+[A-Za-z][A-Za-z .\-]{1,24}?)\s*(?:\(|$|,|\|)', text or '')
            unitish = re.compile(r'^\s*[\d.,/ ]+\s*(g|gr|grm|gram|grams|ml|mlt|oz|oza|onz|cl|l|kg|fl oz)\.?\s*$', re.I)
            house = m[1].strip().lower() if m and not unitish.match(m[1]) else None
            if house or abs(g - 100) > 0.05:
                put(f'{house or "1 serving"} ({fmt(g)} {unit})', g, 0)
    if pack and 15 <= pack <= 400 and not any(abs(s['grams'] - pack) < 0.6 for s in out) and abs(pack - 100) > 0.05:
        put(f'1 pack ({fmt(round(pack, 1))} {unit})', pack, 1)
    put(f'100 {unit}', 100, 999)
    big = out[0]['grams'] >= 250 and unit == 'g'
    (out[0] if out[0]['seq'] == 0 and not big else out[-1])['is_default'] = True
    return out


def pack_size(q):
    """'150 g' -> 150, '0,5 l' -> 500. Multipacks ('6 x 30 g') return None."""
    if not q or re.search(r'\dx|\bx\b|×|\*|\+', q.lower()):
        return None
    m = re.fullmatch(r'\s*([\d.,]+)\s*(kg|g|gr|ml|cl|dl|l)\.?\s*(?:e|℮)?\s*', q.lower())
    if not m:
        return None
    try:
        v = float(m[1].replace(',', '.'))
    except ValueError:
        return None
    return v * {'kg': 1000, 'g': 1, 'gr': 1, 'ml': 1, 'cl': 10, 'dl': 100, 'l': 1000}[m[2]]


_SIZE = re.compile(r"""[\s,(\-–]*\b(?:\d+\s*[x×]\s*)?\d+(?:[.,]\d+)?\s*(?:[- ]?(?:packs?|count)|kg|g|gr|grs|ml|cl|dl|l|lt|ltr|litre|liter|litri|oz|ounces?|fl\.? ?oz|fluid ounces?|lbs?|pounds?|ct|count|kcal|kj)\b\.?(?:\s*e\b)?\)?""", re.I)


def strip_size(s):
    """Pack sizes make the same food look like different foods: 'Cola 500ml' == 'Cola 1.5L'."""
    t = re.sub(r'\s+', ' ', _SIZE.sub(' ', s)).strip(' ,-–(')
    t = re.sub(r'\(\s*\)', '', t).strip()
    return t if sum(c.isalpha() for c in t) >= 3 else s
