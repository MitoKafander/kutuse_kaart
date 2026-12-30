export const FUEL_TYPES_ALL = ['Bensiin 95', 'Bensiin 98', 'Diisel', 'LPG'] as const;
export const DEFAULT_FUELS = ['Bensiin 95', 'Bensiin 98', 'Diisel'] as const;

const FUEL_LABEL_KEYS: Record<string, string> = {
  'Bensiin 95': 'fuelType.bensiin95',
  'Bensiin 98': 'fuelType.bensiin98',
  'Diisel': 'fuelType.diisel',
  'LPG': 'fuelType.lpg',
};

// `t` is optional so data-layer callers (no React context) keep the canonical
// Estonian identifier. UI callers should pass a translator to render localised
// labels while the underlying string-id ('Bensiin 95' etc.) stays the DB key.
export function fuelLabel(type: string, t?: (key: string) => string): string {
  const key = FUEL_LABEL_KEYS[type];
  if (!key || !t) return type;
  const out = t(key);
  return out === key ? type : out;
}

const REGION_SUFFIXES = ['maakond', 'vald', 'linn'] as const;
type RegionSuffix = typeof REGION_SUFFIXES[number];

/**
 * Administrative nouns to drop when a region name has to fit inside its own
 * shape on the map. Estonian names are short ("Jõelähtme vald", 14 chars) but
 * Latvian and Lithuanian ones carry much longer tails — "Vilkaviškio rajono
 * savivaldybė" is 30 — and the label renderer skips any name too wide for the
 * region's bounding box, which silently hid every Lithuanian label.
 *
 * Matched case-insensitively from the END, repeatedly, so two-word tails like
 * "rajono savivaldybė" and "miesto savivaldybė" both reduce to the place name.
 */
const STRIPPABLE_TAIL_WORDS = new Set([
  // Estonian
  'maakond', 'vald', 'linn',
  // Latvian
  'novads', 'pilsēta', 'reģions',
  // Lithuanian
  'apskritis', 'savivaldybė', 'rajono', 'miesto', 'rajonas',
]);

// Region names ship from the DB as Estonian strings — "Harju maakond",
// "Jõelähtme vald", "Narva linn". The proper-name part stays as-is in every
// locale; only the trailing administrative noun gets swapped via region.suffix.*
// keys. Falls back to the original string when no translator is supplied.
export function localizeRegionName(name: string, t?: (key: string) => string): string {
  if (!t) return name;
  const lastSpace = name.lastIndexOf(' ');
  if (lastSpace === -1) return name;
  const suffix = name.slice(lastSpace + 1) as RegionSuffix;
  if (!REGION_SUFFIXES.includes(suffix)) return name;
  const translated = t(`region.suffix.${suffix}`);
  if (translated === `region.suffix.${suffix}`) return name;
  return `${name.slice(0, lastSpace)} ${translated}`;
}

/**
 * Strips the administrative noun entirely — for compact tiles and map labels
 * where the type is implied by context. Handles multi-word tails, so
 * "Vilkaviškio rajono savivaldybė" -> "Vilkaviškio" and "Alūksnes novads" ->
 * "Alūksnes". Never strips the last remaining word: "Rīga" stays "Rīga".
 */
export function stripRegionSuffix(name: string): string {
  const parts = name.trim().split(/\s+/);
  while (parts.length > 1 && STRIPPABLE_TAIL_WORDS.has(parts[parts.length - 1].toLowerCase())) {
    parts.pop();
  }
  return parts.join(' ');
}

import type { Station } from './types';
import { CURRENCIES, currencyForCountry, type CurrencyCode } from './constants/countries';

/**
 * Render a pump price in its own currency.
 *
 * Kyts shows the local currency as the headline figure, always: a Swede hunting
 * cheap fuel needs '17,49 kr', because that is the number on the sign and the
 * number they pay. A converted euro figure is at best a footnote and at worst
 * noise. EUR output is byte-identical to what the app rendered before currencies
 * existed ('€1.789'), so nothing moved for the four eurozone countries.
 *
 * `decimals` overrides the currency default for the few callers that want a
 * coarser axis (the StationDrawer chart ticks use 2).
 */
export function formatPrice(
  value: number | null | undefined,
  currency: CurrencyCode = 'EUR',
  decimals?: number,
): string {
  if (value == null || !Number.isFinite(value)) return '—';
  const c = CURRENCIES[currency] ?? CURRENCIES.EUR;
  const n = value.toFixed(decimals ?? c.decimals).replace('.', c.decimalSeparator);
  return c.symbolPosition === 'prefix' ? `${c.symbol}${n}` : `${n}\u00a0${c.symbol}`;
}

/** Same, for a price attached to a station (the common case). */
export function formatStationPrice(
  value: number | null | undefined,
  station: { country?: unknown } | null | undefined,
  decimals?: number,
): string {
  return formatPrice(value, currencyForCountry(station?.country), decimals);
}

/**
 * ECB reference rates as the client holds them: EUR base, one entry per quote
 * currency, carrying the feed's own publication date (phase 69).
 */
export type FxRates = Partial<Record<CurrencyCode, { rate: number; asOf: string }>>;

/**
 * Convert between currencies, triangulating through EUR because that is what the
 * ECB publishes.
 *
 * Returns null when the rate is missing rather than guessing — a wrong
 * conversion on a fuel price is worse than no conversion, and every caller is
 * written to degrade to "show local only, don't rank across the boundary".
 */
export function convertPrice(
  value: number | null | undefined,
  from: CurrencyCode,
  to: CurrencyCode,
  rates: FxRates,
): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  if (from === to) return value;
  const eur = from === 'EUR' ? value : (rates[from]?.rate ? value / rates[from]!.rate : null);
  if (eur == null) return null;
  if (to === 'EUR') return eur;
  const r = rates[to]?.rate;
  return r ? eur * r : null;
}

/**
 * A price expressed in the viewer's own currency, purely so cross-border lists
 * can be ordered. Never rendered: the pump figure is what users read.
 *
 * Null means "not comparable", and callers must sort those last rather than
 * letting a missing rate masquerade as the cheapest option.
 */
export function comparablePrice(
  value: number | null | undefined,
  stationCurrency: CurrencyCode,
  homeCurrency: CurrencyCode,
  rates: FxRates,
): number | null {
  return convertPrice(value, stationCurrency, homeCurrency, rates);
}

/**
 * The secondary annotation for a price in a foreign currency: '≈ 1,55 €'.
 *
 * Returns null when the currencies match (nothing to say) or no rate is known
 * (nothing honest to say). The '≈' is load-bearing — it marks the figure as
 * derived from a daily reference rate, not a price anyone quoted.
 */
export function formatConverted(
  value: number | null | undefined,
  from: CurrencyCode,
  to: CurrencyCode,
  rates: FxRates,
): string | null {
  if (from === to) return null;
  const converted = convertPrice(value, from, to, rates);
  if (converted == null) return null;
  return `≈ ${formatPrice(converted, to)}`;
}

/** The unit shown next to a price input or axis, e.g. '€/l' or 'kr/l'. */
export function priceUnit(currency: CurrencyCode = 'EUR'): string {
  return `${(CURRENCIES[currency] ?? CURRENCIES.EUR).symbol}/l`;
}

/**
 * Placeholder for a price input: '0,000' for EUR, '00,00' for SEK.
 *
 * Always a comma, deliberately — the price input normalises whatever is typed to
 * a comma and swaps it back to a dot before parseFloat, so its separator is its
 * own convention and is NOT the display separator (EUR displays '€1.789' with a
 * dot). Both currencies Kyts handles write decimals with a comma, so one
 * character covers them; a dot-input locale would need this modelled properly.
 */
export function pricePlaceholder(currency: CurrencyCode = 'EUR'): string {
  const c = CURRENCIES[currency] ?? CURRENCIES.EUR;
  return `${'0'.repeat(c.integerDigits)},${'0'.repeat(c.decimals)}`;
}

/** The subunit label for a loyalty-discount input, e.g. '¢/l' or 'öre/l'. */
export function subunitUnit(currency: CurrencyCode = 'EUR'): string {
  return `${(CURRENCIES[currency] ?? CURRENCIES.EUR).subunitSymbol}/l`;
}

/**
 * A price *movement* in subunits: fuel talk is "up 2.5 cents", not
 * "up 0.025 euro". Takes the delta in major units and renders it in minor ones.
 * EUR output ('2.5¢') is unchanged from before currencies existed; SEK says öre,
 * which is a word and so carries a space.
 */
export function formatSubunitDelta(
  majorDelta: number | null | undefined,
  currency: CurrencyCode = 'EUR',
  decimals = 1,
): string {
  if (majorDelta == null || !Number.isFinite(majorDelta)) return '—';
  const c = CURRENCIES[currency] ?? CURRENCIES.EUR;
  const n = (majorDelta * 100).toFixed(decimals).replace('.', c.decimalSeparator);
  return c.subunitSpaced ? `${n}\u00a0${c.subunitSymbol}` : `${n}${c.subunitSymbol}`;
}

export type ReporterMap = Record<string, string>;

// Reporter name for a price. userId may be null on legacy pre-auth rows;
// returns the locale's price.anonymous string in that case. The `reporterMap`
// is populated from the v_reporters view (phase 36) once on load — absent
// entries fall back to the same anonymous label, so the UI stays readable
// even if the view race-loses to the prices fetch.
export function getReporter(
  userId: string | null | undefined,
  reporterMap: ReporterMap | null | undefined,
  t: (key: string) => string
): string {
  if (!userId) return t('price.anonymous');
  const name = reporterMap?.[userId];
  return name && name.trim() ? name : t('price.anonymous');
}

// Shared geolocation helper. Timeout is deliberately generous (15 s) so Brave/desktop
// users have time to accept the permission prompt on second+ invocations without
// failing with a bogus "position unavailable".
export type GeolocationErrorKind = 'permission' | 'unavailable' | 'timeout' | 'unsupported';

export function getCurrentPositionAsync(options: PositionOptions = {}): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) {
      const err = new Error('Geolocation not supported') as Error & { kind: GeolocationErrorKind };
      err.kind = 'unsupported';
      reject(err);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      resolve,
      (e) => {
        const kind: GeolocationErrorKind =
          e.code === 1 ? 'permission' :
          e.code === 3 ? 'timeout' :
          'unavailable';
        const err = new Error(e.message || kind) as Error & { kind: GeolocationErrorKind; code: number };
        err.kind = kind;
        err.code = e.code;
        reject(err);
      },
      { enableHighAccuracy: true, maximumAge: 30000, timeout: 15000, ...options }
    );
  });
}

export function geolocationErrorMessageKey(kind: GeolocationErrorKind): string {
  if (kind === 'permission') return 'geo.error.permission';
  if (kind === 'timeout') return 'geo.error.timeout';
  if (kind === 'unsupported') return 'geo.error.unsupported';
  return 'geo.error.unavailable';
}

export const haversineKm = (lat1: number, lon1: number, lat2: number, lon2: number): number => {
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

// Price freshness constants and helpers
export const FRESH_HOURS = 5;
export const EXPIRY_HOURS = 24;

/**
 * Stops for the freshness slider, in hours.
 *
 * Capped at 48h on purpose. The map is a "what does fuel cost right now" tool:
 * a month-old price rendered next to a two-hour-old one is worse than no price,
 * and the styling only distinguishes fresh from not-fresh. Two days is the
 * outer edge of still-probably-true.
 *
 * EXPIRY_HOURS (24) is both a stop and the default, so the map behaves exactly
 * as it did before the slider existed until someone drags it.
 */
export const AGE_STOPS = [2, FRESH_HOURS, 12, EXPIRY_HOURS, 48] as const;

/**
 * "5 h" / "48 h" for a stop, localised. Every stop is expressed in hours: the
 * scale tops out at 48, and "48 h" reads as a freshness budget in a way that
 * "2 d" does not. The days branch only exists for a future wider scale.
 */
export function ageStopLabel(hours: number, t: (key: string, opts?: any) => string): string {
  if (!Number.isFinite(hours)) return t('freshness.all');
  if (hours <= 48) return t('freshness.hours', { n: hours });
  return t('freshness.days', { n: Math.round(hours / 24) });
}

import type { Price, Vote } from './types';

export function getEffectiveTimestamp(price: Pick<Price, 'id' | 'reported_at'>, allVotes: Vote[]): Date {
  const reportedAt = new Date(price.reported_at);
  const latestUpvote = allVotes
    .filter(v => v.price_id === price.id && v.vote_type === 'up')
    .reduce((latest, v) => {
      const t = new Date(v.created_at);
      return t > latest ? t : latest;
    }, reportedAt);
  return latestUpvote;
}

export function getPriceAgeHours(price: Pick<Price, 'id' | 'reported_at'>, allVotes: Vote[]): number {
  const effective = getEffectiveTimestamp(price, allVotes);
  return (Date.now() - effective.getTime()) / (1000 * 60 * 60);
}

export function isPriceExpired(price: Pick<Price, 'id' | 'reported_at'>, allVotes: Vote[]): boolean {
  return getPriceAgeHours(price, allVotes) > EXPIRY_HOURS;
}

/**
 * The newest price per fuel at one station, for the "same as last time" hint in
 * the price form. Only prices the app still treats as current (EXPIRY_HOURS,
 * counted from the last upvote like everywhere else): pump prices move daily,
 * so an older figure is unlikely to be the same and only invites a wrong tap.
 * A price that voters have marked wrong (net score below zero)
 * is skipped, so the form never offers a disputed figure for re-confirmation.
 */
export function lastPricesByFuel(
  stationId: string | number,
  prices: Price[],
  allVotes: Vote[],
  now: number = Date.now(),
): Record<string, Price> {
  const own = prices.filter(p =>
    String(p.station_id) === String(stationId)
    && now - getEffectiveTimestamp(p, allVotes).getTime() <= EXPIRY_HOURS * 3_600_000);
  if (!own.length) return {};
  const ids = new Set(own.map(p => p.id));
  const score: Record<string, number> = {};
  for (const v of allVotes) {
    if (ids.has(v.price_id)) score[v.price_id] = (score[v.price_id] ?? 0) + (v.vote_type === 'up' ? 1 : -1);
  }
  const out: Record<string, Price> = {};
  for (const p of own) {
    if ((score[p.id] ?? 0) < 0) continue;
    const best = out[p.fuel_type];
    if (!best || new Date(p.reported_at).getTime() > new Date(best.reported_at).getTime()) out[p.fuel_type] = p;
  }
  return out;
}

export function isPriceFresh(price: Pick<Price, 'id' | 'reported_at'>, allVotes: Vote[]): boolean {
  return getPriceAgeHours(price, allVotes) <= FRESH_HOURS;
}

// Haversine distance from a point to a great-circle segment [A, B], approximated
// by projecting onto the segment in local equirectangular coordinates. Good enough
// for short road-segment distances (<100km) at Estonia latitudes.
export function pointToSegmentKm(pLat: number, pLon: number, aLat: number, aLon: number, bLat: number, bLon: number): number {
  const latToKm = 111.32;
  const lonToKm = 111.32 * Math.cos((pLat * Math.PI) / 180);
  const ax = aLon * lonToKm, ay = aLat * latToKm;
  const bx = bLon * lonToKm, by = bLat * latToKm;
  const px = pLon * lonToKm, py = pLat * latToKm;
  const dx = bx - ax, dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.sqrt((px - ax) ** 2 + (py - ay) ** 2);
  let t = ((px - ax) * dx + (py - ay) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  const qx = ax + t * dx, qy = ay + t * dy;
  return Math.sqrt((px - qx) ** 2 + (py - qy) ** 2);
}

// Distance from point to nearest segment in a route polyline (LatLng pairs).
export function pointToRouteKm(pLat: number, pLon: number, route: [number, number][]): number {
  let best = Infinity;
  for (let i = 0; i < route.length - 1; i++) {
    const d = pointToSegmentKm(pLat, pLon, route[i][0], route[i][1], route[i + 1][0], route[i + 1][1]);
    if (d < best) best = d;
  }
  return best;
}

// Loyalty discounts: flat cents off per brand (e.g. { 'Alexela': 4 } = -€0.04/L)
export type LoyaltyDiscounts = Record<string, number>;

export function getNetPrice(gross: number, brand: string, discounts: LoyaltyDiscounts, apply: boolean): number {
  if (!apply) return gross;
  const centsOff = discounts[brand];
  if (!centsOff || centsOff <= 0) return gross;
  return Math.max(0, gross - centsOff / 100);
}

export function hasDiscount(brand: string, discounts: LoyaltyDiscounts, apply: boolean): boolean {
  if (!apply) return false;
  return (discounts[brand] ?? 0) > 0;
}

// Canonical Baltic fuel chains. The `match` value is a normalized substring
// (lowercase, hyphens → spaces, whitespace collapsed) and is searched anywhere
// in the station name, so "Kristiine Circle K tankla", "Kärdla Olerex",
// "Eksar-Transoil Masti tankla", "HEPA", "Jetgas", "Premium-7", and "Thori
// tanklad" all collapse to their canonical brand for filtering, loyalty
// discounts, and colour assignment.
const CHAIN_PATTERNS: { match: string; canonical: string }[] = [
  { match: 'circle k',       canonical: 'Circle K' },
  { match: 'olerex',         canonical: 'Olerex' },
  { match: 'alexela',        canonical: 'Alexela' },
  { match: 'neste',          canonical: 'Neste' },
  { match: 'terminal',       canonical: 'Terminal' },
  { match: 'krooning',       canonical: 'Krooning' },
  { match: 'jetoil',         canonical: 'Jetoil' },
  { match: 'jetgas',         canonical: 'JetGas' },
  { match: 'statoil',        canonical: 'Statoil' },
  { match: 'eesti autogaas', canonical: 'Eesti Autogaas' },
  { match: 'propaan',        canonical: 'Propaan' }, // AS Propaan autogas (LPG) stations — propaan.ee

  { match: 'eksar transoil', canonical: 'Eksar Transoil' },
  { match: 'premium 7',      canonical: 'Premium 7' },
  { match: 'hepa',           canonical: 'Hepa' },
  { match: 'thor',           canonical: 'Thor' }, // matches "Thor" and "Thori"
  { match: 'gooil',          canonical: 'GoOil' }, // single-station Tartu chain (gooil.ee), Ringtee 21
  { match: 'go oil',         canonical: 'GoOil' }, // also matches Jetoil PDF spelling "GO OIL TANKLA"
  // Saare Kütus — Saaremaa chain. OSM tags some nodes with brand=Saare Kütus
  // (caught by the first pattern) but others only carry their local station
  // name, so we enumerate the five current stations explicitly. See
  // saarekytus.ee for the authoritative list.
  { match: 'saare kütus',     canonical: 'Saare Kütus' },
  { match: 'roonimäe tankla', canonical: 'Saare Kütus' },
  { match: 'aia tänava tankla', canonical: 'Saare Kütus' },
  { match: 'pihtla tee tankla', canonical: 'Saare Kütus' },
  { match: 'roomassaare tankla', canonical: 'Saare Kütus' },
  { match: 'orissaare tankla', canonical: 'Saare Kütus' },
  // Latvian chains. Counts are OSM's as of the phase-65 seed, for scale.
  { match: 'virsi',          canonical: 'Virši-A' },      // "Virši", "Virši-A", "Virsi" — 97
  { match: 'viada',          canonical: 'Viada' },        // 102, also the biggest LT chain
  { match: 'kool',           canonical: 'KOOL' },         // "KOOL" / "Kool" — 38
  { match: 'astarte',        canonical: 'Astarte Nafta' },
  { match: 'latvijas nafta', canonical: 'Latvijas Nafta' },
  { match: 'propana',        canonical: 'Latvijas Propāna Gāze' }, // folded: matches "Propāna"
  { match: 'lateva',         canonical: 'Lateva' },
  { match: 'gotika',         canonical: 'Gotika Auto' },
  { match: 'straujupite',    canonical: 'Straujupīte' },  // folded: matches "Straujupīte"
  { match: 'ziemelu nafta',  canonical: 'Ziemeļu Nafta' },
  { match: 'dinaz',          canonical: 'Dinaz' },
  { match: 'ingrida',        canonical: 'Ingrīda' },
  { match: 'kings',          canonical: 'Kings' },

  // Lithuanian chains. Viada, Circle K and Neste (above) are the top three
  // there too; these are the ones Lithuania has and Latvia doesn't.
  { match: 'baltic petroleum', canonical: 'Baltic Petroleum' }, // 77
  { match: 'orlen',          canonical: 'Orlen' },              // 29, ex-Orlen Lietuva
  { match: 'jozita',         canonical: 'Jozita' },
  { match: 'saurida',        canonical: 'Saurida' },
  { match: 'emsi',           canonical: 'EMSI' },               // "Emsi" / "EMSI"
  { match: 'alausa',         canonical: 'Alauša' },             // folded: matches "Alauša"
  { match: 'stateta',        canonical: 'Stateta' },
  { match: 'kvistija',       canonical: 'Kvistija' },
  { match: 'trevena',        canonical: 'Trevena' },
  { match: 'apsaga',         canonical: 'Apsaga' },
  { match: 'skulas',         canonical: 'Skulas' },
  { match: 'milda',          canonical: 'Milda' },

  // Finnish chains. OSM tags most Finnish forecourts as "<CHAIN> <place>"
  // rather than setting brand=, so without these every one of the ~100 "SEO
  // Kauhava"-style names becomes its own single-station brand — the same
  // fragmentation that makes the Latvian and Lithuanian brand collector weak.
  // Verified inert against every active EE/LV/LT station name before adding.
  // (Neste is already listed with the Estonian chains and is Finland's largest.)
  { match: 'abc',            canonical: 'ABC' },          // 443+ incl. "ABC Prisma …"
  { match: 'st1',            canonical: 'St1' },
  { match: 'teboil',         canonical: 'Teboil' },       // incl. Express / Truck / D
  { match: 'seo',            canonical: 'SEO' },          // "SEO", "Seo", "Hamarin Seo"
  { match: 'shell',          canonical: 'Shell' },        // incl. Shell Express
  { match: 'gulf',           canonical: 'Gulf' },

  // Swedish chains. Counts are OSM's at the phase-D seed, for scale. Circle K,
  // St1 and Gulf are already listed above and cover their Swedish forecourts;
  // Shell is inert here, having left Sweden when St1 bought its network.
  //
  // ORDER MATTERS — first match wins. `saifa` precedes `preem` because Såifa is
  // Preem's truck-stop network and OSM names it both ways round ("SÅIFA - Preem",
  // "Preem Såifa"); leading with saifa keeps every such site on one brand instead
  // of splitting on word order.
  { match: 'saifa',          canonical: 'Såifa' },        // folded: matches "SÅIFA"/"Såifa", 18
  { match: 'preem',          canonical: 'Preem' },        // 430
  // OSM spells OKQ8 three more ways. They MUST precede `q8` (in the Danish
  // block below) or six Swedish OKQ8 forecourts are branded as Denmark's Q8 —
  // found by `npm run measure:chains`. Hyphens fold to spaces, slashes do not,
  // so "OK/Q8" needs its own line.
  { match: 'ok q8',          canonical: 'OKQ8' },         // SE 3
  { match: 'ok/q8',          canonical: 'OKQ8' },         // SE 1
  { match: 'qkq8',           canonical: 'OKQ8' },         // SE 2 — an OSM typo, still OKQ8
  { match: 'okq8',           canonical: 'OKQ8' },         // 464. NOT bare "OK" —
  // "ok" is a substring of ordinary words (Biokaasu, Tehnoküla) and would
  // rebrand stations in other countries; OKQ8 is the chain that actually exists.
  { match: 'ingo',           canonical: 'Ingo' },         // 249
  { match: 'qstar',          canonical: 'Qstar' },        // 209
  // ⚠️ Known false positive: "Nybro Transport - Tankanläggning" (Swedish for a
  // tank installation) matches and will show as Tanka. One station in 3,411,
  // and the house rule is that a mis-branded station is fixed by renaming the
  // row, not by narrowing a pattern that is otherwise correct.
  { match: 'tanka',          canonical: 'Tanka' },        // 117
  { match: 'din x',          canonical: 'Din-X' },        // folded: matches "din-X", 107
  { match: 'bilisten',       canonical: 'Bilisten' },     // 25

  // Norwegian chains. Counts are OSM's at the phase-NO seed. Circle K (432)
  // and St1 (244) are already patterns above and cover their Norwegian
  // forecourts.
  //
  // `uno x` deliberately also catches two SWEDISH rows ("Uno-X Löberöd",
  // "Uno X"). Uno-X trades in both countries and those really are Uno-X, so
  // this is the rare collision that fixes something rather than breaking it —
  // the usual inert-against-other-countries rule exists to stop a pattern
  // renaming things it has no business renaming, not to stop it being right.
  //
  // ⚠️ THERE IS DELIBERATELY NO `driv` PATTERN, despite Driv being a real
  // chain with 170 forecourts. "Drivstoff" is Norwegian for fuel, so the
  // substring matches independents like "Dråpen Drivstoff" and "Coop Marked
  // Meløy Drivstoffpumpe" — ten distinct names that are not the chain. It is
  // also unnecessary: all 170 are named exactly "Driv" in OSM, so they already
  // group as one collector brand without help.
  { match: 'uno x',          canonical: 'Uno-X' },        // folded: matches "Uno-X", 304
  // Tyxon is a Polish independent whose name contains "yx". It has to sit
  // ABOVE `yx` or Norway's YX gains three Polish forecourts — the first stray
  // `npm run measure:chains` caught, on the day it was written.
  { match: 'tyxon',          canonical: 'Tyxon' },        // PL 3 — must precede `yx`
  { match: 'yx',             canonical: 'YX' },           // 253
  { match: 'esso',           canonical: 'Esso' },         // 227
  { match: 'lpg norge',      canonical: 'LPG Norge' },    // 38
  { match: 'automat1',       canonical: 'Automat1' },     // 32
  { match: 'bunker oil',     canonical: 'Bunker Oil' },   // 27

  // Danish chains. Circle K (225), Uno-X (204), Shell (165+44 Express), Ingo
  // (151) and Statoil (12) are already patterns above — Denmark shares most of
  // its forecourts with its neighbours.
  //
  // ⚠️ `q8` MUST stay below `okq8`, which sits in the Swedish block above.
  // "OKQ8" contains "q8", so on first-match-wins the wrong order would rebrand
  // all 445 Swedish OKQ8 stations as Q8. Verified both ways round below.
  { match: 'f24',            canonical: 'F24' },          // 122
  { match: 'q8',             canonical: 'Q8' },           // 111 — see the order note
  { match: "go'on",          canonical: "Go'on" },        // 107
  { match: 'oil!',           canonical: 'OIL!' },         // 67
  { match: 'bonus',          canonical: 'Bonus' },        // 33
  // ⚠️ NO `ok` PATTERN, even though OK is Denmark's LARGEST chain at 629
  // forecourts — the same refusal Sweden got, for the same reason: "ok" is a
  // substring of ordinary words (Biokaasu, Tehnoküla, Ilmajoki) and would
  // rebrand stations in other countries. Substring matching cannot express a
  // word boundary. It is also unnecessary for the bulk: all 629 are named
  // exactly "OK" and group as one collector brand unaided. Only the ~20
  // variants (OK Plus, OK Truck, OK Tank) fragment, which is the cheaper harm.
  //
  // ⚠️ NO `1 2 3` PATTERN either. Denmark's 1-2-3 is a Circle K discount brand
  // with 14 sites, but the folded pattern also catches a Latvian station
  // literally named "1-2-3" that has nothing to do with it.

  // Polish chains. Orlen (1,912 — the largest single chain in the whole app),
  // Shell (463) and Circle K (374) are already patterns above; Orlen arrived
  // with Lithuania.
  //
  // Polish OSM often prefixes a descriptive "Stacja paliw …" ("fuel station"),
  // so these patterns are doing real work beyond exact names.
  //
  // `bp` also catches one Norwegian and one Lithuanian station literally named
  // BP — correct, like `uno x` reaching into Sweden.
  { match: 'bp',             canonical: 'BP' },           // 587
  { match: 'moya',           canonical: 'Moya' },         // 470
  { match: 'avia',           canonical: 'Avia' },         // 145
  { match: 'pieprzyk',       canonical: 'Pieprzyk' },     // 99
  // ⚠️ Known false positive: "Dynamic Gas & Wash" contains "amic". One station,
  // against 28 that would otherwise fragment across Amic / Amic Energy / AMIC
  // Energy / Amic Energia — the trade is clearly worth it, same call as Tanka.
  { match: 'amic',           canonical: 'Amic' },         // 94 + 28 variants
  { match: 'watis',          canonical: 'Watis' },        // 67
  { match: 'lotos',          canonical: 'Lotos' },        // 60
  { match: 'huzar',          canonical: 'Huzar' },        // 47
  { match: 'bliska',         canonical: 'Bliska' },       // 45
  { match: 'intermarche',    canonical: 'Intermarché' },  // folded: matches "Intermarché", 41
  //
  // ⚠️ NO `mol` PATTERN, despite MOL having 319 Polish forecourts. All 319 are
  // named exactly "MOL" and group unaided; the pattern would gain two strays
  // ("Mol", "Moll") and cost a Norwegian independent — "Coop Marked Moldjord"
  // contains "mol". Two gained against one broken is not a trade worth making
  // when the 319 already work.
  //
  // ⚠️ NO `oktan` PATTERN. It would gain about two ("OKTAN", "Oktan - Kosma")
  // and cost two: a Polish "Troktan" and a Latvian chain genuinely called
  // "Oktans". The 37 exact "Oktan" rows group unaided.
];

// Diacritics are folded on BOTH sides (pattern and station name) so one
// pattern covers every spelling a chain shows up under across the Baltics:
// "Virši" / "Virši-A" / "Virsi", "Propāna" / "Propana", "Alauša" / "Alausa".
// Folding can only make a pattern match MORE names, never fewer, and the
// patterns below are written in their folded form.
function foldDiacritics(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function normalizeBrandKey(s: string): string {
  return foldDiacritics(s.toLowerCase()).replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
}

export function getBrand(name: string | null | undefined): string {
  if (!name) return 'Tundmatu';
  const n = normalizeBrandKey(name);
  for (const { match, canonical } of CHAIN_PATTERNS) {
    if (n.includes(normalizeBrandKey(match))) return canonical;
  }
  return name;
}

// Per-brand collector progress for the Avastuskaart drawer. `done` is the
// number of distinct stations of this brand the user has submitted a price
// at; `total` is the catalog count (stable regardless of the LV-stations
// view toggle). `collectedStationIds` is the subset of contributed station
// ids — the drawer renders them into a tap-through list.
export type BrandProgress = {
  brand: string;
  done: number;
  total: number;
  collectedStationIds: string[];
};

// `unknownLabel` lets callers pass a translated "Unknown" fallback. Defaults to
// the Estonian sentinel `Tundmatu` because `getBrand` also returns that string
// as an internal key used by filters and loyalty lookups — keep the default in
// sync with that key so data-layer callers (non-UI) don't accidentally localise.
export const getStationDisplayName = (station: Pick<Station, 'name' | 'amenities'>, unknownLabel: string = 'Tundmatu') => {
  const rawBrand = station.name;
  const city = station.amenities?.['addr:city'];
  const street = station.amenities?.['addr:street'];
  const nodeName = station.amenities?.name;
  const operator = station.amenities?.operator;

  const isUnknownBrand = !rawBrand || rawBrand === 'Tundmatu';
  const brand = isUnknownBrand ? (nodeName || operator || unknownLabel) : rawBrand;

  if (city && street) return `${brand} (${city}, ${street})`;
  if (city) return `${brand} (${city})`;
  if (street) return `${brand} (${street})`;
  if (!isUnknownBrand && nodeName && nodeName !== brand) return `${brand} (${nodeName})`;
  return brand;
};
