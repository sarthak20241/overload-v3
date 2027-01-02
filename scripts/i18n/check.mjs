/**
 * Does every word people read have a German one?
 *
 *   node scripts/i18n/check.mjs            what is missing, wrong or not used any more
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

const list = ts.transpileModule(fs.readFileSync('lib/i18n/de.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { de, SHOWN } = await import(`data:text/javascript;base64,${Buffer.from(list).toString('base64')}`);
const has = (k) => Object.hasOwn(de, k) || Object.hasOwn(de, k.trim());
const vars = (s) => [...new Set(s.match(/\{\w+\}/g) ?? [])].sort().join(' ');

const missing = [...used.keys()].filter((k) => !has(k));
const wrong = Object.entries(de).filter(([k, v]) => !v || vars(k) !== vars(v));
const known = new Set([...used.keys()].flatMap((k) => [k, k.trim()]).concat(SHOWN));
const old = Object.keys(de).filter((k) => !known.has(k));

for (const u of unclear) console.log(`NOT CLEAR  ${u}`);
for (const k of missing) console.log(`MISSING    ${JSON.stringify(k)}  ${used.get(k)[0]}`);
for (const [k, v] of wrong) console.log(`WRONG      ${JSON.stringify(k)} -> ${JSON.stringify(v)}`);
if (old.length) console.log(`${old.length} sentences in de.ts are not used any more${process.argv.includes('--old') ? ':\n' + old.join('\n') : ' (--old lists them)'}`);
console.log(`${used.size} sentences, ${missing.length} missing, ${wrong.length} wrong.`);
process.exit(missing.length || wrong.length || unclear.length ? 1 : 0);
