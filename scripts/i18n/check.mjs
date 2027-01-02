/**
 * Does every word people read have one in each language (lib/i18n/<lang>.ts)?
 *
 *   node scripts/i18n/check.mjs            what is missing, wrong or not used any more
 *   node scripts/i18n/check.mjs es         one language
 *   node scripts/i18n/check.mjs --json     every tr() sentence with the places it is used
 *
 * Wrong = a {value} that is in one language and not in the other: it would show
 * as "{n}" on the screen, or be lost. Exits 1 on missing or wrong.
 * English text that is not in tr() yet: node scripts/i18n/wrap.cjs (lists, changes nothing).
 */
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
const ts = createRequire(import.meta.url)('typescript');

const files = execSync('git ls-files -co --exclude-standard app components lib hooks constants').toString().trim().split('\n')
  .filter((f) => /\.tsx?$/.test(f) && !/\.test\.|\.d\.ts$|^lib\/i18n/.test(f) && fs.existsSync(f));

/** sentence -> places */
export const used = new Map();
const unclear = [];
for (const f of files) {
  const src = fs.readFileSync(f, 'utf8');
  if (!/\btr\(/.test(src)) continue;
  const sf = ts.createSourceFile(f, src, ts.ScriptTarget.Latest, true, f.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const visit = (n) => {
    if (ts.isCallExpression(n) && n.expression.getText() === 'tr' && n.arguments[0]) {
      const at = `${f}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;
      const take = (a) => {
        if (ts.isParenthesizedExpression(a)) take(a.expression);
        else if (ts.isStringLiteral(a) || ts.isNoSubstitutionTemplateLiteral(a)) used.set(a.text, [...(used.get(a.text) ?? []), at]);
        else if (ts.isConditionalExpression(a)) { take(a.whenTrue); take(a.whenFalse); }
        else if (ts.isBinaryExpression(a)) { take(a.left); take(a.right); }
        else if (ts.isTemplateExpression(a) && !/^`\$\{[^`]*\}\|\|\w+`$/.test(a.getText())) unclear.push(`${at}  a value inside the sentence: use tr('... {n}', { n })`);
      };
      take(n.arguments[0]);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
}

if (process.argv.includes('--json')) {
  console.log(JSON.stringify(Object.fromEntries(used), null, 1));
  process.exit(0);
}

const read = async (lang) => {
  const js = ts.transpileModule(fs.readFileSync(`lib/i18n/${lang}.ts`, 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  return import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`);
};
const vars = (s) => [...new Set(s.match(/\{\w+\}/g) ?? [])].sort().join(' ');
const all = fs.readdirSync('lib/i18n').filter((f) => /^[a-z]{2}\.ts$/.test(f)).map((f) => f.slice(0, 2));
const asked = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const unknown = asked.filter((a) => !all.includes(a));
if (unknown.length) {
  console.error(`No such language: ${unknown.join(', ')}. There are: ${all.join(', ')}.`);
  process.exit(1);
}

// German lists the words that come from data too; every language needs the same ones.
const { SHOWN } = await read('de');
const needed = new Map([...used, ...SHOWN.map((k) => [k, ['a word from data (SHOWN in de.ts)']])]);
const known = new Set([...needed.keys()].flatMap((k) => [k, k.trim()]));

for (const u of unclear) console.log(`NOT CLEAR  ${u}`);
let bad = unclear.length;
for (const lang of asked.length ? asked : all) {
  const list = (await read(lang))[lang];
  const missing = [...needed.keys()].filter((k) => !Object.hasOwn(list, k) && !Object.hasOwn(list, k.trim()));
  const wrong = Object.entries(list).filter(([k, v]) => !v || v.includes('||') || vars(k) !== vars(v));
  const old = Object.keys(list).filter((k) => !known.has(k));
  for (const k of missing) console.log(`${lang} MISSING    ${JSON.stringify(k)}  ${needed.get(k)[0]}`);
  for (const [k, v] of wrong) console.log(`${lang} WRONG      ${JSON.stringify(k)} -> ${JSON.stringify(v)}`);
  if (old.length) console.log(`${lang} ${old.length} sentences are not used any more${process.argv.includes('--old') ? ':\n' + old.join('\n') : ' (--old lists them)'}`);
  console.log(`${lang}  ${needed.size} sentences, ${missing.length} missing, ${wrong.length} wrong.`);
  bad += missing.length + wrong.length;
}
process.exit(bad ? 1 : 0);
