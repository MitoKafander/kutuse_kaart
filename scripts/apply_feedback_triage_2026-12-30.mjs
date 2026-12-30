// Feedback triage 2026-12-30: two owner station reports + one missing station.
//
//   1. report b4132999  wrong_info on "Premium-7" (Võru)  — "See on circle k"
//      Filed on site one minute after a camera scan there. The row's own OSM
//      name was already "Circle K" (node 1893895155); only the stale brand tag
//      said Premium-7, and `name` was seeded from the brand. Circle K bought
//      most of the Premium 7 network in 2016.
//   2. report 03a12713  wrong_info on a nameless station (Malta) — "Fuel hub"
//      OSM way 1142412447 has no name. fuel-prices.eu lists "Fuel Hub", REWS
//      licence PRS97, at 35.91126/14.48710 = the same forecourt.
//   3. NEW: Terminal Ränilinna, Teemandi tn 6, Tartu. Seen by the owner, opened
//      2026-12-16 (terminalenergia.ee, "Avasime Tartus oma 55. tankla").
//      Coordinates from Terminal's own station page; the address register's
//      building point for Teemandi tn 6 is ~10 m away. Not in OSM yet, so a
//      later OSM import must not add it a second time.
//
// No prices are written. Idempotent.
// Run from project root: `node scripts/apply_feedback_triage_2026-12-30.mjs`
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

const VORU = '3f15a641-3795-4021-ace6-a1a1f7a38097';
const MALTA = 'e52da86a-959d-4d84-bfdd-d7e9842f85fb';
const TARTU_PARISH = 351439;

async function rename(step, id, name, amenityPatch) {
  const { data: before, error: readErr } = await sb.from('stations').select('id, name, amenities').eq('id', id).single();
  if (readErr) throw new Error(`${step}: read failed: ${readErr.message}`);
  if (before.name === name) return console.log(`${step}: already "${name}" — skipping`);
  const { error } = await sb
    .from('stations')
    .update({ name, amenities: { ...(before.amenities || {}), ...amenityPatch } })
    .eq('id', id);
  if (error) throw new Error(`${step}: rename failed: ${error.message}`);
  console.log(`${step}: "${before.name}" -> "${name}"`);
}

await rename('1. Võru', VORU, 'Circle K', { brand: 'Circle K' });
await rename('2. Malta', MALTA, 'Fuel Hub', { name: 'Fuel Hub', brand: 'Fuel Hub' });

const NEW = {
  name: 'Terminal',
  latitude: 58.351077,
  longitude: 26.68945,
  country: 'EE',
  parish_id: TARTU_PARISH,
  active: true,
  amenities: {
    amenity: 'fuel',
    name: 'Terminal Ränilinna',
    brand: 'Terminal',
    operator: 'AS Terminal',
    'addr:city': 'Tartu',
    'addr:street': 'Teemandi',
    'addr:housenumber': '6',
    'addr:postcode': '50105',
    'addr:country': 'EE',
    opening_hours: '24/7',
    website: 'https://terminalenergia.ee/petrol-station/ranilinna/',
    source: 'manual 2026-12-30: terminalenergia.ee station page; opened 2026-12-16; not in OSM yet',
  },
};

{
  // ~150 m box: nothing may already stand here.
  const { data: near, error } = await sb
    .from('stations')
    .select('id, name, active')
    .gte('latitude', NEW.latitude - 0.00135).lte('latitude', NEW.latitude + 0.00135)
    .gte('longitude', NEW.longitude - 0.0026).lte('longitude', NEW.longitude + 0.0026);
  if (error) throw new Error(`3. proximity check failed: ${error.message}`);
  if (near.length) {
    console.log('3. Terminal Ränilinna: a station already stands here — skipping', near);
  } else {
    const { data, error: insErr } = await sb.from('stations').insert(NEW).select('id').single();
    if (insErr) throw new Error(`3. insert failed: ${insErr.message}`);
    console.log(`3. Terminal Ränilinna: inserted ${data.id}`);
  }
}

// --- verify with the publishable key, i.e. what the app itself can read ----
const { data: renamed } = await pub.from('stations').select('id, name, active, amenities').in('id', [VORU, MALTA]);
const { data: added } = await pub
  .from('stations')
  .select('id, name, active, latitude, longitude, parish_id, amenities')
  .eq('parish_id', TARTU_PARISH)
  .eq('amenities->>name', 'Terminal Ränilinna');
console.log('\nAs the app sees it:', JSON.stringify({ renamed, added }, null, 2));

const { data: parish } = await sb.from('parishes').select('name, station_count').eq('id', TARTU_PARISH).single();
const { count } = await sb
  .from('stations')
  .select('id', { count: 'exact', head: true })
  .eq('parish_id', TARTU_PARISH)
  .eq('active', true);
console.log(`${parish.name}: station_count ${parish.station_count}, active rows ${count}`);
