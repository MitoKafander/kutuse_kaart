// Seven public Terminal stations that Kyts lacked, approved by the owner
// 2026-12-30. Found by comparing Terminal's own station list (the
// `phpvar = {"stations": …}` JSON inside https://terminalenergia.ee/teenindusjaamad/)
// with the catalogue: none of these had any row within 1.2 km.
//
// Each station's own page confirms public sale: all six automatic stations
// take cash and bank cards, and Mäeküla is a full-service station. Coordinates
// are Terminal's, checked against the address register (in-ADS); Ristiküla and
// Mehikoorma also match OSM fuel nodes 13856948761 and 14436983008.
//
// Deliberately NOT added: Oiu (its page: fuel access for boats only), Kunda and
// Maardu diislipunkt (already in the catalogue, deactivated as fleet-only), and
// the two Coffee Terminal cafés.
//
// No prices are written. Idempotent: a station within ~150 m means skip.
// Run from project root: `node scripts/add_missing_terminal_stations_2026-12-30.mjs`
import { createClient } from '@supabase/supabase-js';
import * as dotenv from 'dotenv';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const here = dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: join(here, '..', '.env') });

const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const url = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const sb = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY, opts);
const pub = createClient(url, process.env.VITE_SUPABASE_ANON_KEY, opts);

// parish = Kyts parishes.id. Toila belongs to Jõhvi vald since the 2025 merger.
const STATIONS = [
  { slug: 'maekula',     label: 'Mäeküla',     lat: 58.880227,  lon: 25.690418,  parish: 354997,   city: 'Mäeküla',            tags: { opening_hours: '24/7' } },
  { slug: 'antsla',      label: 'Antsla',      lat: 57.82568,   lon: 26.51392,   parish: 354570,   city: 'Antsla',             street: 'Raudtee', nr: '38' },
  { slug: 'toila',       label: 'Toila',       lat: 59.42638,   lon: 27.532034,  parish: 19894259, city: 'Toila alevik',       street: 'Sadama tee', nr: '2' },
  { slug: 'rapina',      label: 'Räpina sadam', lat: 58.1243752, lon: 27.5292356, parish: 351403,   city: 'Raigla küla' },
  { slug: 'mehikoorma',  label: 'Mehikoorma',  lat: 58.237436,  lon: 27.474032,  parish: 351403,   city: 'Mehikoorma alevik',  street: 'Kalda', nr: '10' },
  { slug: 'ristikula',   label: 'Ristiküla',   lat: 59.17998,   lon: 26.57768,   parish: 350807,   city: 'Ristiküla' },
  { slug: 'piirissaare', label: 'Piirissaare', lat: 58.3770704, lon: 27.5116457, parish: 354509,   city: 'Tooni küla' },
];

for (const s of STATIONS) {
  const { data: near, error } = await sb
    .from('stations')
    .select('id, name, active')
    .gte('latitude', s.lat - 0.00135).lte('latitude', s.lat + 0.00135)
    .gte('longitude', s.lon - 0.0026).lte('longitude', s.lon + 0.0026);
  if (error) throw new Error(`${s.label}: proximity check failed: ${error.message}`);
  if (near.length) {
    console.log(`${s.label}: a station already stands here — skipping`, near);
    continue;
  }
  const { data, error: insErr } = await sb
    .from('stations')
    .insert({
      name: 'Terminal',
      latitude: s.lat,
      longitude: s.lon,
      country: 'EE',
      parish_id: s.parish,
      active: true,
      amenities: {
        amenity: 'fuel',
        name: `Terminal ${s.label}`,
        brand: 'Terminal',
        operator: 'AS Terminal',
        'addr:city': s.city,
        ...(s.street ? { 'addr:street': s.street, 'addr:housenumber': s.nr } : {}),
        'addr:country': 'EE',
        website: `https://terminalenergia.ee/petrol-station/${s.slug}/`,
        source: 'manual 2026-12-30: terminalenergia.ee station page',
        ...s.tags,
      },
    })
    .select('id')
    .single();
  if (insErr) throw new Error(`${s.label}: insert failed: ${insErr.message}`);
  console.log(`${s.label}: inserted ${data.id}`);
}

// --- verify with the publishable key, i.e. what the app itself can read ----
const { data: seen } = await pub
  .from('stations')
  .select('id, name, active, latitude, longitude, parish_id, amenities')
  .eq('amenities->>source', 'manual 2026-12-30: terminalenergia.ee station page');
console.log(`\nAs the app sees it: ${seen.length} of ${STATIONS.length}`);
for (const r of seen) console.log(`  ${r.amenities.name} · ${r.latitude}, ${r.longitude} · active ${r.active}`);

for (const id of new Set(STATIONS.map((s) => s.parish))) {
  const { data: p } = await sb.from('parishes').select('name, station_count').eq('id', id).single();
  const { count } = await sb.from('stations').select('id', { count: 'exact', head: true }).eq('parish_id', id).eq('active', true);
  console.log(`  ${p.name}: station_count ${p.station_count}, active rows ${count}${p.station_count === count ? '' : '  <-- MISMATCH'}`);
}
