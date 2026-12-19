/** ISO 3166-1 alpha-2 codes we have flag art for (generated from the flag-icons set). */
export const COUNTRY_CODES: readonly string[] = [
  "AD", "AE", "AF", "AG", "AI", "AL", "AM", "AO", "AQ", "AR", "AS", "AT", "AU", "AW", "AX", "AZ",
  "BA", "BB", "BD", "BE", "BF", "BG", "BH", "BI", "BJ", "BL", "BM", "BN", "BO", "BQ", "BR", "BS",
  "BT", "BV", "BW", "BY", "BZ", "CA", "CC", "CD", "CF", "CG", "CH", "CI", "CK", "CL", "CM", "CN",
  "CO", "CP", "CR", "CU", "CV", "CW", "CX", "CY", "CZ", "DE", "DG", "DJ", "DK", "DM", "DO", "DZ",
  "EC", "EE", "EG", "EH", "ER", "ES", "ET", "FI", "FJ", "FK", "FM", "FO", "FR", "GA", "GB", "GD",
  "GE", "GF", "GG", "GH", "GI", "GL", "GM", "GN", "GP", "GQ", "GR", "GS", "GT", "GU", "GW", "GY",
  "HK", "HM", "HN", "HR", "HT", "HU", "IC", "ID", "IE", "IL", "IM", "IN", "IO", "IQ", "IR", "IS",
  "IT", "JE", "JM", "JO", "JP", "KE", "KG", "KH", "KI", "KM", "KN", "KP", "KR", "KW", "KY", "KZ",
  "LA", "LB", "LC", "LI", "LK", "LR", "LS", "LT", "LU", "LV", "LY", "MA", "MC", "MD", "ME", "MF",
  "MG", "MH", "MK", "ML", "MM", "MN", "MO", "MP", "MQ", "MR", "MS", "MT", "MU", "MV", "MW", "MX",
  "MY", "MZ", "NA", "NC", "NE", "NF", "NG", "NI", "NL", "NO", "NP", "NR", "NU", "NZ", "OM", "PA",
  "PE", "PF", "PG", "PH", "PK", "PL", "PM", "PN", "PR", "PS", "PT", "PW", "PY", "QA", "RE",
  "RO", "RS", "RU", "RW", "SA", "SB", "SC", "SD", "SE", "SG", "SH", "SI", "SJ", "SK", "SL", "SM",
  "SN", "SO", "SR", "SS", "ST", "SV", "SX", "SY", "SZ", "TC", "TD", "TF", "TG", "TH", "TJ", "TK",
  "TL", "TM", "TN", "TO", "TR", "TT", "TV", "TW", "TZ", "UA", "UG", "UM", "US", "UY", "UZ", "VA",
  "VC", "VE", "VG", "VI", "VN", "VU", "WF", "WS", "XK", "YE", "YT", "ZA", "ZM", "ZW",
];

const CODE_SET = new Set(COUNTRY_CODES);

export function isValidCountry(code: unknown): code is string {
  return typeof code === 'string' && CODE_SET.has(code);
}

/** Headline-friendly names where the bare region name reads awkwardly in a sentence. */
const HEADLINE_NAMES: Record<string, string> = {
  US: 'the USA',
  GB: 'the UK',
  AE: 'the UAE',
  NL: 'the Netherlands',
  PH: 'the Philippines',
  CD: 'DR Congo',
  CG: 'Congo',
  KR: 'South Korea',
  KP: 'North Korea',
  CZ: 'Czechia',
  DO: 'the Dominican Republic',
  BS: 'the Bahamas',
  GM: 'the Gambia',
  MV: 'the Maldives',
  CF: 'the Central African Republic',
  VA: 'Vatican City',
  RU: 'Russia',
  IR: 'Iran',
  SY: 'Syria',
  LA: 'Laos',
  VN: 'Vietnam',
  TZ: 'Tanzania',
  BO: 'Bolivia',
  VE: 'Venezuela',
  MD: 'Moldova',
  TW: 'Taiwan',
  CI: 'Côte d’Ivoire',
};

let displayNames: Intl.DisplayNames | null = null;
export function countryName(code: string): string {
  try {
    displayNames ??= new Intl.DisplayNames(['en'], { type: 'region' });
    return displayNames.of(code) ?? code;
  } catch {
    return code;
  }
}

/** Name to use mid-sentence, e.g. "Nigeria just knocked out the USA". */
export function headlineName(code: string): string {
  return HEADLINE_NAMES[code] ?? countryName(code);
}

/** Capitalised headline name for the start of a sentence ("The USA just…"). */
export function headlineNameStart(code: string): string {
  const n = headlineName(code);
  return n.charAt(0).toUpperCase() + n.slice(1);
}

/** Best-effort country guess from the browser locale (e.g. en-NG → NG). */
export function guessCountryFromLocale(locales: readonly string[]): string {
  for (const l of locales) {
    const m = /[-_]([A-Za-z]{2})\b/.exec(l);
    if (m && isValidCountry(m[1].toUpperCase())) return m[1].toUpperCase();
  }
  return 'US';
}

/** Countries bots represent (keeps bot matches feeling global). */
export const BOT_COUNTRIES = ['US', 'NG', 'BR', 'GB', 'IN', 'JP', 'MX', 'GH', 'KE', 'DE', 'FR', 'PH', 'ZA', 'CA', 'KR', 'EG'];
