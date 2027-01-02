/** The card's words when we could not place a food (askUnder and the "nearest
 *  food" note in supabase/functions/ai-coach/foodOne.ts). match.ts looks for
 *  them, and foodOne.test.ts fails when the card's words change and these do not.
 *  "a guess": versions before 2027-01-02, which match.ts can run with AGENT=. */
export const ASKS = /no label|what is|nearest food|a guess/i;
