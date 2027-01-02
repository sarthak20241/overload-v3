/**
 * When a program, plan or workout chat may force its terminal tool.
 *
 * isPureAffirmative: the user's turn is just "yes, go" ("build it", "sounds
 * good"). RefineChatScreen then sets forceTool, so the model builds through
 * tool_use instead of writing the plan as unsaveable chat text. Conservative
 * on purpose: "yes but bump volume" is a substantive turn and must not force.
 *
 * asksToBuild: Drona's last question asks whether to build (its discuss rules
 * end a proposal with "Want me to build it now, or adjust the shape first?").
 * The goal intake's Build it / Change something buttons show only then, never
 * under a clarifying question, since BUILD_IT forces the build.
 *
 * Pure. Covered by lib/coachAffirm.test.ts.
 */

import { language, type Lang } from './i18n.ts';

/** The goal intake's Build it button sends this; it must stay a pure affirmative. English in every language. */
export const BUILD_IT = 'Build it';

/** Small letters, no accents, straight quotes: people type "si" for "sí" and "cree-le" for "crée-le". */
const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/’/g, "'").replace(/\u00a0/g, ' ');

/**
 * The same two rules in the app's other languages, read on `plain` text.
 * `yes`: the whole turn is a yes. A word that only agrees with a fact
 * ("genau", "exacto") is left out: it answers a question, it orders nothing.
 * `offer`: a question that offers to build THE plan.
 */
const OTHER: Partial<Record<Lang, { yes: RegExp; offer: RegExp }>> = {
  de: {
    yes: /^(ja|jo|klar|gern|gerne|passt|mach das|los|leg los|ja,? bitte|ja,? mach das|erstell(e|en)?( es| ihn| den plan)?)$/,
    offer: /\bsoll ich (es|ihn|das|dies|den (plan|trainingsplan)|das programm|die phasen?)\b[^?]*\b(erstellen|bauen|aufbauen)\?/,
  },
  es: {
    yes: /^(si|sip|dale|vale|claro|venga|vamos|adelante|perfecto|genial|de una|si,? (por favor|claro|dale|adelante)|(si,? )?(hazlo|crealo|crea el plan))$/,
    // "Lo creo" is also "I believe it": "No lo creo, ¿cambiamos los días?" offers nothing.
    offer: /^(?!.*\bno (te )?lo creo\b).*((^|[^a-z])(te )?(lo creo|creo (el|este|tu) (plan|programa))\b|\bquieres que (te )?(lo cree|cree (el|este|tu) (plan|programa))\b|\bempiezo a crear(lo| (el|este|tu) (plan|programa))\b)/,
  },
  fr: {
    yes: /^(oui|ouais|d'accord|vas[- ]y|allez|c'est parti|ca marche|ca me va|parfait|nickel|carrement|bien sur|oui,? (stp|s'il te plait|vas[- ]y|parfait)|(oui,? )?(fais|cree|lance)[- ]le|(oui,? )?cree le plan)$/,
    offer: /\bje (te )?(le )?cree (le|ce|ton) (plan|programme)\b|\bje (te )?le cree\b|\bque je (te )?(le cree|cree (le|ce|ton) (plan|programme))\b/,
  },
  it: {
    yes: /^(si|certo|dai|vai|va bene|perfetto|ottimo|procedi|volentieri|andiamo|vai pure|facciamolo|assolutamente|si,? (grazie|certo|dai|vai|per favore|procedi)|(si,? )?(fallo|crealo|crea il piano))$/,
    offer: /(^|[^a-z])(te )?(lo creo|creo (il|questo|il tuo) (piano|programma))\b|\bvuoi che (te )?(lo crei|crei (il|questo) (piano|programma))\b|\bposso crear(lo|e (il|questo|il tuo) (piano|programma))\b|\bprocedo a crear(lo|e (il|questo) (piano|programma))\b/,
  },
  pt: {
    yes: /^(sim|pode|pode sim|pode ser|manda ver|bora|vamos|vai|quero|claro|com certeza|fechado|beleza|blz|ta bom|perfeito|sim,? (por favor|pode|claro|quero)|((sim|pode),? )?(monta|montar|cria|criar|pode montar|pode criar|faz|fazer)( o plano)?)$/,
    offer: /\b(posso|devo|vamos|quer que eu|pronto para|posso ja) (montar|criar|monte|crie)( (o|esse|este|seu) (plano|programa)| agora|\?)|(^|[^a-z])(monto|crio) (o|esse|este|seu) (plano|programa)\b/,
  },
  nl: {
    yes: /^(ja|jaa|jep|graag|zeker|jazeker|prima|goed|is goed|doen|top|akkoord|ga je gang|ja,? (graag|hoor|prima|doe maar|zeker)|(ja,? )?(doe|maak|bouw|start|begin) maar|(ja,? )?(maak|bouw) het( plan)?|klinkt goed|lijkt me goed|ziet er goed uit|laten we gaan)$/,
    offer: /\bzal ik (het|dit|je) ?(nu |zo |plan |programma |schema )*(maken|bouwen|opzetten)\?|\bwil je dat ik (het|dit) ?(nu |zo |plan |programma )*(maak|bouw|opzet)\b/,
  },
};

export function isPureAffirmative(text: string): boolean {
  // Strip trailing punctuation and lowercase. Keep length budget tight —
  // anything past ~30 chars is almost certainly carrying additional intent
  // beyond the affirmation.
  const clean = text.trim().toLowerCase().replace(/^¡|\s*[.!?,]+$/g, '');
  if (clean.length === 0 || clean.length > 30) return false;
  if (OTHER[language()]?.yes.test(plain(clean))) return true;
  const patterns: RegExp[] = [
    /^yes$/,
    /^yeah$/,
    /^yep$/,
    /^yup$/,
    /^sure$/,
    /^ok$/,
    /^okay$/,
    /^go$/,
    /^go ahead$/,
    /^do it$/,
    /^let'?s do it$/,
    /^let'?s go$/,
    /^sounds good$/,
    /^looks good$/,
    /^perfect$/,
    /^great$/,
    /^alright$/,
    /^please$/,
    /^yes please$/,
    /^yes go ahead$/,
    /^go for it$/,
    /^proceed$/,
    /^definitely$/,
    /^absolutely$/,
    /^confirm$/,
    // "build" / "build it" family — common in discuss flows where the user
    // is approving the proposed structure and asking for the build. Mirror
    // each variant for yes/yeah/yep/yup + build to catch typical phrasings
    // like "yep build", "yes build it", "yeah build it now".
    /^build$/,
    /^build it$/,
    /^build it now$/,
    /^build the (plan|workout)$/,
    /^build it please$/,
    /^(yes|yeah|yep|yup|ok|okay|sure) build$/,
    /^(yes|yeah|yep|yup|ok|okay|sure) build it$/,
    /^(yes|yeah|yep|yup|ok|okay|sure) build it now$/,
    /^(yes|yeah|yep|yup|ok|okay|sure)[, ]+(go|do it|build it)$/,
    /^make it$/,
    /^create it$/,
    /^let'?s build$/,
    /^let'?s build it$/,
    /^confirmed$/,
    /^finalize$/,
    /^finalise$/,
    /^generate$/,
    /^generate it$/,
    /^generate the (plan|workout)$/,
  ];
  return patterns.some(p => p.test(clean));
}

/**
 * True when the last question in Drona's message asks whether to build the
 * plan. A clarifying question ("How many days can you train?", "Do you want
 * to build up your legs first?") is not one.
 */
export function asksToBuild(text: string | null | undefined): boolean {
  const t = (text ?? '').trim();
  // Every question in the closing paragraph: Drona may close with two
  // ("Want me to build it? Or change the days first?").
  const last = t.split(/\n\s*\n/).pop() ?? '';
  const questions = last.match(/[^.!?\n]*\?/g) ?? [];
  // An offer to build THE plan: "want me to build it", "shall I build this",
  // "should I build the program". A bare "build" ("build up your legs first?")
  // or a question that only mentions building ("can I build it around your
  // race?") is not one. Drona's discuss rules phrase the offer this way.
  const offer = /\b(want me to|shall i|should i|ready for me to|happy for me to|ok for me to|okay for me to|go ahead and) build (it|this|that|the (program|plan|phases?))\b/i;
  const other = OTHER[language()]?.offer;
  return questions.some((q) => offer.test(q) || !!other?.test(plain(q)));
}
