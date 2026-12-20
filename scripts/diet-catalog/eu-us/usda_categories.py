"""USDA branded_food_category -> app food_category. First matching line wins."""
import re
from names import category
from rules import fold

_MAP = [(c, re.compile(p, re.I)) for c, p in (
    ('snack', r'^popcorn|^chips|snack|^crackers|cereal/muesli bars|granola bars'),
    ('condiment', r'ketchup|pasta & pizza sauces|salad dressing|dips & salsa|sauces|seasoning|gravy|condiment|herbs|pickles'),
    ('nuts_seeds', r'nut & seed butters|^nuts'),
    ('legume', r'canned & bottled beans'),
    ('sweet', r'candy|cookies|biscuits/cookies|cakes|cake,|chocolate|ice cream|frozen desserts|jam,|syrups|honey|sugar|puddings|gelatin|'
              r'pastr|dessert|confection|chewing gum|sweet spreads|sweet bakery|croissants'),
    ('prepared_dish', r'pizza|dinners|entree|soup|chili|lunch|ready-made|sandwich|subs|wraps|sushi|appetizers|flavored rice|french fries|'
                      r'frozen prepared|deli salads|other deli|savoury bakery|variety packs|stuffing|cooked & prepared|combination'),
    ('grain', r'^cereal|bread|pasta|^rice|noodle|flour|dough|pancakes|grain|mixes/supplies'),
    ('protein', r'salami|sausage|meat|bacon|poultry|fish|seafood|tuna|eggs|patties|shellfish'),
    ('beverage', r'juice, nectar|soda|drinks?$|\btea\b|coffee|water|plant based milk|breakfast drinks|milk additives|powdered drinks'),
    ('dairy', r'^cheese|^milk|^yogurt|^cream'),
    ('fat_oil', r'oils'),
)]


def usda_category(bc, name):
    n = fold(name)
    has = lambda p: re.search(p, n)
    if bc in ('Butter & Spread', 'Butter/Butter Substitutes'):
        return 'fat_oil' if has(r'margarine|spread|vegetable oil|buttery|plant|vegan') else 'dairy' if has(r'butter|ghee') else category([], name)
    if bc in ('Milk/Milk Substitutes', 'Milk') and has(r'almond|soy|oat\b|coconut|rice|cashew|hemp|pea\b'):
        return 'beverage'
    if bc == 'Mexican Dinner Mixes':
        return 'grain' if has(r'tortilla|shell|tostada|wrap') and not has(r'kit|dinner') else 'prepared_dish'
    if bc.startswith('Frozen Fruit'):
        return 'beverage' if has(r'juice|lemonade|limeade|smoothie|cocktail|concentrate|punch|daiquiri|colada|margarita') else 'fruit'
    if bc == 'Canned Fruit' or bc.startswith(('Fruit', 'Berries')):
        return 'fruit'
    if bc in ('Canned Vegetables', 'Frozen Vegetables', 'Tomatoes'):
        return 'legume' if has(r'\bbeans?\b|lentil|chickpea|garbanzo') and not has(r'green bean|wax bean|string bean') else 'vegetable'
    if bc.startswith(('Vegetable', 'Pre-Packaged')) and 'Oils' not in bc:
        if has(r'\bbeans\b|lentil|chickpea|garbanzo|split pea|hummus') and not has(r'green beans|soup|salad'):
            return 'legume'
        if has(r'raisin|prune|\bdates?\b|apple|berr|mango|fig|apricot|grape|pear\b|peach|orange|banana|pineapple|cherr|melon|lemon|lime\b|kiwi'):
            return 'fruit'
        return 'prepared_dish' if has(r'soup|salad|meal|burger|kit|dinner|casserole|stew') else 'vegetable'
    if bc.startswith(('Biscuits/Cookies', 'Processed Cereal', 'Flours')):
        if has(r'cracker|crisp|\bbars?\b|matzo'):
            return 'snack'
        if has(r'vegetable protein|gluten'):
            return 'protein'
    if bc.startswith('Frozen Pancakes'):
        return 'grain'
    if has(r'jerky|meat stick|beef stick'):
        return 'snack'
    for c, rx in _MAP:
        if rx.search(bc):
            return c
    return category([], name)
