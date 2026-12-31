import type { GovService } from "./types";

/**
 * Where is the person asking about? Answers must come from that place (plus
 * federal programs), never from another city, county or state.
 */
export interface Place {
  state?: string; // two-letter code
  city?: string;
  county?: string;
}

const STATES: Record<string, string> = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut",
  DE: "Delaware", DC: "District of Columbia", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois",
  IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland",
  MA: "Massachusetts", MI: "Michigan", MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana",
  NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey", NM: "New Mexico", NY: "New York",
  NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania",
  RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah",
  VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
};

// Two-letter codes that are also everyday words only count right after a comma or a city.
const WORDLIKE = new Set(["IN", "OR", "ME", "HI", "OK", "OH", "ID", "MA", "PA", "LA", "MS", "AL", "CO", "DE", "VA"]);

const ZIP_RANGES: [number, number, string][] = [
  [5, 5, "NY"], [10, 27, "MA"], [28, 29, "RI"], [30, 38, "NH"], [39, 49, "ME"], [50, 59, "VT"], [60, 69, "CT"],
  [70, 89, "NJ"], [100, 149, "NY"], [150, 196, "PA"], [197, 199, "DE"], [200, 205, "DC"], [206, 219, "MD"],
  [220, 246, "VA"], [247, 268, "WV"], [270, 289, "NC"], [290, 299, "SC"], [300, 319, "GA"], [320, 349, "FL"],
  [350, 369, "AL"], [370, 385, "TN"], [386, 397, "MS"], [398, 399, "GA"], [400, 427, "KY"], [430, 459, "OH"],
  [460, 479, "IN"], [480, 499, "MI"], [500, 528, "IA"], [530, 549, "WI"], [550, 567, "MN"], [570, 577, "SD"],
  [580, 588, "ND"], [590, 599, "MT"], [600, 629, "IL"], [630, 658, "MO"], [660, 679, "KS"], [680, 693, "NE"],
  [700, 714, "LA"], [716, 729, "AR"], [730, 749, "OK"], [750, 799, "TX"], [800, 816, "CO"], [820, 831, "WY"],
  [832, 838, "ID"], [840, 847, "UT"], [850, 865, "AZ"], [870, 884, "NM"], [885, 885, "TX"], [889, 898, "NV"],
  [900, 961, "CA"], [967, 968, "HI"], [970, 979, "OR"], [980, 994, "WA"], [995, 999, "AK"],
];

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function findState(text: string): string | undefined {
  if (/\bwashington,?\s+d\.?\s?c\b|\bd\.c\.|\bDC\b/i.test(text)) return "DC";
  // Longest names first so "West Virginia" wins over "Virginia".
  for (const [code, name] of Object.entries(STATES).sort((a, b) => b[1].length - a[1].length)) {
    if (new RegExp(`\\b${name}\\b`, "i").test(text)) return code;
  }
  for (const code of Object.keys(STATES)) {
    const pattern = WORDLIKE.has(code) ? `,\\s*${code}\\b` : `(?:\\b${code}\\b|,\\s*(?i:${code})\\b)`;
    const re = WORDLIKE.has(code) ? new RegExp(pattern) : new RegExp(`\\b${code}\\b|,\\s*${code.toLowerCase()}\\b`);
    if (re.test(text)) return code;
  }
  const zip = text.match(/(?<![$\d,.])\b(\d{5})(?:-\d{4})?\b(?!\s*(?:dollars|a year|per year|\/))/);
  if (zip) {
    const prefix = Math.floor(Number(zip[1]) / 100);
    return ZIP_RANGES.find(([lo, hi]) => prefix >= lo && prefix <= hi)?.[2];
  }
  return undefined;
}

export function detectPlace(text: string, registry: GovService[]): Place | null {
  let state = findState(text);
  let city: string | undefined;
  let county: string | undefined;

  // County: "Mecklenburg County"
  const counties = new Map<string, Set<string>>();
  const cities = new Map<string, { state: string; county?: string }[]>();
  for (const s of registry) {
    const { city: c, county: k, state: st } = s.scope;
    if (!st) continue;
    if (k) (counties.get(k) ?? counties.set(k, new Set()).get(k)!).add(st);
    if (c) {
      const list = cities.get(c) ?? cities.set(c, []).get(c)!;
      const hit = list.find((x) => x.state === st);
      if (!hit) list.push({ state: st, county: k });
      else hit.county ??= k;
    }
  }

  // Cities: only when written as a place ("in Reading", "Mobile, AL"), longest name first.
  const names = [...cities.keys()].sort((a, b) => b.length - a.length);
  for (const name of names) {
    const options = cities.get(name)!.filter((o) => !state || o.state === state);
    if (!options.length) continue;
    const n = esc(name);
    const asPlace = new RegExp(
      `\\b(?:in|near|from|around|live in|living in|moved to)\\s+${n}\\b|\\b${n}\\s*,|\\b${n}\\s+(?:${Object.keys(STATES).join("|")})\\b|^\\s*${n}\\b[\\s.?!]*$`,
      "i"
    );
    if (asPlace.test(text) || (state && new RegExp(`\\b${n}\\b`, "i").test(text))) {
      city = name;
      if (options.length === 1) {
        state = options[0].state;
        county = options[0].county;
      }
      break;
    }
  }

  for (const [name, states] of counties) {
    if (new RegExp(`\\b${esc(name.replace(/ County$/i, ""))}\\s+(?:County|Parish)\\b`, "i").test(text)) {
      if (state && !states.has(state)) continue;
      county = name;
      if (!state && states.size === 1) state = [...states][0];
      break;
    }
  }

  return state || city || county ? { state, city, county } : null;
}

/** The most recent message that names a place wins. */
export function placeFromMessages(userTexts: string[], registry: GovService[]): Place | null {
  for (let i = userTexts.length - 1; i >= 0; i--) {
    const place = detectPlace(userTexts[i], registry);
    if (place) return place;
  }
  return null;
}

// Federal entries that are really one state's or city's office or page.
const LOCAL_OFFICE = /district|health ?care system|medical center|clinic|vet(?:erans)? center|field office|support center|regional|waitlist|phoenix|tucson/i;
// "VA Hampton", "VA Portland": a named VA site (but not "VA Health Care").
const NAMED_VA = /\bVA (?!Health|Disability|Benefits)[A-Z][a-z]+/;
// The same national program was entered once per state sweep: show it once.
const NATIONAL = [/lifeline(?!.*crisis)/i, /\b988\b/, /disability insurance|SSDI|SSI\b|supplemental security/i, /retirement|social security/i, /medicare/i, /healthcare\.gov|marketplace/i, /VA health|VA disability/i, /FAFSA|student aid/i, /USAJOBS/i, /FEMA/i, /HUD/, /IRS|free file|VITA/i, /SBA|small business/i, /naturalization|USCIS|immigration/i];

function isLocalOffice(s: GovService): boolean {
  if (LOCAL_OFFICE.test(s.name) || NAMED_VA.test(s.name)) return true;
  if (s.scope.state && !STATES[s.scope.state]) return true; // territories (PR, GU, VI...)
  const state = s.scope.state && STATES[s.scope.state];
  return !!state && s.scope.state !== "WA" && s.scope.state !== "DC" && new RegExp(`\\b${state}\\b`, "i").test(s.name);
}

const same = (a?: string, b?: string) =>
  !!a && !!b && a.replace(/ county$/i, "").toLowerCase() === b.replace(/ county$/i, "").toLowerCase();

/** National programs, plus only the state, county and city programs that serve this place. */
export function servicesForPlace(registry: GovService[], place: Place | null): GovService[] {
  const seen = new Set<RegExp>();
  return registry.filter((s) => {
    const { level, state, county, city } = s.scope;
    if (level === "federal") {
      if (isLocalOffice(s)) return !!place?.state && state === place.state && (!city || !place.city || same(city, place.city));
      const program = NATIONAL.find((re) => re.test(s.name));
      if (!program) return true;
      if (seen.has(program)) return false;
      seen.add(program);
      return true;
    }
    if (!place?.state || state !== place.state) return false;
    if (level === "state") return true;
    if (level === "county") return same(county, place.county);
    return same(city, place.city);
  });
}

export function placeLabel(place: Place): string {
  const parts = [place.city ?? (place.county ? `${place.county.replace(/ County$/i, "")} County` : undefined)];
  parts.push(place.state ? (parts[0] ? place.state : STATES[place.state]) : undefined);
  return parts.filter(Boolean).join(", ");
}

/** Words naming the place, so they are not scored as if they described a need. */
export function placeWords(place: Place | null): Set<string> {
  if (!place) return new Set();
  const text = [place.city, place.county, place.state, place.state && STATES[place.state], "county", "city"];
  return new Set(text.filter(Boolean).join(" ").toLowerCase().split(/\s+/));
}
