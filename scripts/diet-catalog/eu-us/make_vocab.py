"""English food words, from the names of the generic USDA and CoFID rows already in the catalog.
build_off.py uses them to tell an English product name from a local one.
Usage: make_vocab.py <existing.jsonl> <vocab.json>
"""
import json
import sys
from rules import key

words = {'skyr', 'bio'}
for line in open(sys.argv[1]):
    r = json.loads(line)
    if r['source'] in ('usda', 'cofid'):
        words.update(w for w in key(r['name']).split() if len(w) > 2)
json.dump(sorted(words), open(sys.argv[2], 'w'))
print(len(words))
