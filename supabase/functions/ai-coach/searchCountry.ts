// Which country Precise's web search should favour, from the user's time zone.
//
// Exa ranks results for one country higher (`userLocation`), which brings up
// the packs sold there. That is right for our users in India and wrong for
// anyone else: a user in Texas logging "Oreos"
// wants the US pack, not the Indian one. user_profiles.timezone is the one
// location signal we already hold (the app keeps it current), so it decides.
//
// Values are plain country names, which regionRules.ts matches on too;
// countryCode turns one into the two-letter code Exa wants.
// An unknown zone returns null: no boost at all is safer than boosting the
// wrong country. A user with no zone stored gets the fallback, because almost
// every account today is in India.
//
// Import-free so deno can test it alone.

const EXACT: Record<string, string> = {
  "Asia/Kolkata": "india", "Asia/Calcutta": "india",
  "Asia/Karachi": "pakistan", "Asia/Dhaka": "bangladesh", "Asia/Kathmandu": "nepal",
  "Asia/Katmandu": "nepal", "Asia/Colombo": "sri lanka", "Asia/Thimphu": "bhutan",
  "Indian/Maldives": "maldives",
  "Asia/Dubai": "united arab emirates", "Asia/Riyadh": "saudi arabia", "Asia/Qatar": "qatar",
  "Asia/Kuwait": "kuwait", "Asia/Bahrain": "bahrain", "Asia/Muscat": "oman",
  "Asia/Singapore": "singapore", "Asia/Kuala_Lumpur": "malaysia", "Asia/Jakarta": "indonesia",
  "Asia/Bangkok": "thailand", "Asia/Manila": "philippines", "Asia/Ho_Chi_Minh": "vietnam",
  "Asia/Tokyo": "japan", "Asia/Seoul": "south korea", "Asia/Shanghai": "china", "Asia/Taipei": "taiwan",
  "Europe/London": "united kingdom", "Europe/Dublin": "ireland", "Europe/Paris": "france",
  "Europe/Berlin": "germany", "Europe/Madrid": "spain", "Europe/Rome": "italy",
  "Europe/Amsterdam": "netherlands", "Europe/Brussels": "belgium", "Europe/Zurich": "switzerland",
  "Europe/Vienna": "austria", "Europe/Stockholm": "sweden", "Europe/Oslo": "norway",
  "Europe/Copenhagen": "denmark", "Europe/Helsinki": "finland", "Europe/Warsaw": "poland",
  "Europe/Lisbon": "portugal", "Europe/Athens": "greece", "Europe/Istanbul": "turkey",
  "Europe/Moscow": "russia",
  "Africa/Johannesburg": "south africa", "Africa/Lagos": "nigeria", "Africa/Nairobi": "kenya",
  "Africa/Cairo": "egypt",
  "Pacific/Auckland": "new zealand", "Pacific/Honolulu": "united states",
  "America/Sao_Paulo": "brazil", "America/Bogota": "colombia", "America/Lima": "peru",
  "America/Santiago": "chile",
};

const US = new Set([
  "America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles", "America/Phoenix",
  "America/Anchorage", "America/Detroit", "America/Boise", "America/Juneau", "America/Adak",
]);
const CANADA = new Set([
  "America/Toronto", "America/Vancouver", "America/Edmonton", "America/Winnipeg", "America/Halifax",
  "America/St_Johns", "America/Regina", "America/Montreal",
]);
const MEXICO = new Set(["America/Mexico_City", "America/Monterrey", "America/Tijuana", "America/Cancun"]);

export function countryForTimezone(tz: string | null | undefined, fallback: string | null): string | null {
  const zone = (tz ?? "").trim();
  if (!zone) return fallback;
  // Own properties only: a zone string like "constructor" must not read Object.prototype.
  if (Object.hasOwn(EXACT, zone)) return EXACT[zone];
  if (US.has(zone) || zone.startsWith("America/Indiana/") || zone.startsWith("America/Kentucky/") ||
    zone.startsWith("America/North_Dakota/") || zone.startsWith("US/")) return "united states";
  if (CANADA.has(zone) || zone.startsWith("Canada/")) return "canada";
  if (MEXICO.has(zone)) return "mexico";
  if (zone.startsWith("America/Argentina/")) return "argentina";
  if (zone.startsWith("Australia/")) return "australia";
  return null;
}

/** ISO 3166-1 alpha-2 code for every name above. */
const CODES: Record<string, string> = {
  "india": "IN", "pakistan": "PK", "bangladesh": "BD", "nepal": "NP", "sri lanka": "LK", "bhutan": "BT",
  "maldives": "MV", "united arab emirates": "AE", "saudi arabia": "SA", "qatar": "QA", "kuwait": "KW",
  "bahrain": "BH", "oman": "OM", "singapore": "SG", "malaysia": "MY", "indonesia": "ID", "thailand": "TH",
  "philippines": "PH", "vietnam": "VN", "japan": "JP", "south korea": "KR", "china": "CN", "taiwan": "TW",
  "united kingdom": "GB", "ireland": "IE", "france": "FR", "germany": "DE", "spain": "ES", "italy": "IT",
  "netherlands": "NL", "belgium": "BE", "switzerland": "CH", "austria": "AT", "sweden": "SE", "norway": "NO",
  "denmark": "DK", "finland": "FI", "poland": "PL", "portugal": "PT", "greece": "GR", "turkey": "TR",
  "russia": "RU", "south africa": "ZA", "nigeria": "NG", "kenya": "KE", "egypt": "EG", "new zealand": "NZ",
  "brazil": "BR", "colombia": "CO", "peru": "PE", "chile": "CL", "united states": "US", "canada": "CA",
  "mexico": "MX", "argentina": "AR", "australia": "AU",
};

/** The code for a country name from this file. Null for anything else: a
 *  search with no country beats one Exa refuses. */
export function countryCode(name: string | null | undefined): string | null {
  const key = (name ?? "").trim().toLowerCase();
  return Object.hasOwn(CODES, key) ? CODES[key] : null;
}

/** Every country name countryForTimezone can return, for the test that each has a code. */
export const COUNTRY_NAMES: readonly string[] = [
  ...new Set([...Object.values(EXACT), "united states", "canada", "mexico", "argentina", "australia"]),
];
