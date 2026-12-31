# Kyts — RESUME HERE

## ▶ NOW: Growth push (started 2026-09-29, checkpoint ~2026-11-24)

Decided with Mikk: traction is flat (~130–150 sessions/week, 3–4 contributors
besides him, ~8 Estonian stations priced < 24 h on a median day), and the only
thing that ever moved it was Facebook posting (17 Aug week: 845 sessions). So
for 6–8 weeks: **distribution in Tallinn, no new countries or big features.**

- **Mikk:** ~2 Facebook posts/week into rotating groups, voice from
  `Notes/MARKETING_STRATEGY.md`. Fresh numbers + drafts: `node scripts/gen_content_pack.mjs`
  → `Notes/content-packs/` (local, gitignored).
- **Weekly check:** `npm run kpis`. Targets for a normal week by the checkpoint:
  ≥ 8 contributors besides Mikk · ≥ 40 EE stations fresh < 24 h (median day) ·
  ≥ 250 sessions. If steady posting does not move them, Kyts is Mikk's own
  tool rather than a community product — decide then, don't drift.
- **Shipped for it:** share button + post-submit share toast, `?station=` links,
  install prompt at the moment of value (CHANGELOG 2026-09-29).
- **Frozen:** new countries (DE parked — `Notes/Germany_Data_Options.md`),
  big features. Fixes and user feedback only.
- ⏳ **The checkpoint date has passed and no decision is written down** (noted
  2026-12-31). Run `npm run kpis`, compare with the targets above, decide with Mikk.


Operational quick-start for a fresh/parallel session. Depth lives in `CHANGELOG.md` and workspace memory (`memory/project_kutuse_kaart.md`); this is just enough to get going.

## Reconnect / access
- **Repo:** `/Users/mitokafander/Documents/AI Projects/kytuse_kaart/` · GitHub `MitoKafander/kutuse_kaart` (repo still named *kutuse_kaart*; the app is **Kyts**).
- **Deploy:** push to `origin/main` → Vercel auto-deploys to **https://kyts.ee**. No staging. Mikk's MO is "ship and roll back if it breaks" — commit + push when the build is green. Rollback: `git revert <sha> && git push`, or one click in the Vercel dashboard.
- **Stack:** React/TS/Vite PWA · Supabase (project `sdtwolcoibcobpzgfqxx`) · Gemini 2.5 Flash (AI totem scan + market-insight text) · Vercel serverless (`api/`).
- **Gemini billing = PREPAY since 2026-09-13** (Google AI Studio, irreversible; €25 initial credit). Zero balance → Gemini calls fail silently (scans error, insights stop updating). Balance/top-up lives in AI Studio → Billing.
- **Secrets:** local `.env` holds `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`, `CRON_SECRET`, Sentry. ⚠️ `EIA_API_KEY` lives **only in Vercel env**, not local — local market-insight runs skip EIA. Despite the legacy names, `VITE_SUPABASE_ANON_KEY` holds the `sb_publishable_` key (since the first commit, 2026-04-06) and `SUPABASE_SERVICE_ROLE_KEY` the `sb_secret_` key (local + Vercel, since 2026-09-18).
- **DB read-only diagnostics:** service-role key in `.env` + `@supabase/supabase-js`; copy the paging loop in `scripts/diagnose_point_spam.js`. PostgREST caps every response at 1000 rows — always page.
- **Build / verify:** `npm run build` · `npx tsc --noEmit -p tsconfig.app.json` (frontend) · `npx tsc --noEmit -p api/tsconfig.json` (serverless) · `npm run verify:currency` (currency rendering + FX) · `npm run verify:scanner` (scanner country/currency contract) · `node scripts/verify_countries.mjs` (every country's catalog + live boundary fetch) · `node scripts/probe_country_osm.mjs <CC>` (step 0 of a new country) · `node scripts/cache_headroom.mjs` (cache is capped; only matters if the projection changes) · `npm run measure:chains` (after ANY `CHAIN_PATTERNS` edit — lists every raw name each brand swallows, per country). ESLint baseline = 0 errors / ~189 warnings, almost all `no-explicit-any` (deliberate).
- **Migrations:** DDL run by hand in the Supabase SQL editor (not the MCP). Latest applied = **phase 71** (`crowd_write_guards` — crowd writes bound to the caller, 2026-10-31); phase 70 = `explicit_grants` (2026-09-28). ⚠️ Migrations now go through `supabase db query --linked -f <file>` — the **CLI is authenticated**, see "SQL access" below. Supabase MCP `execute_sql` is **unauthorized** (no access token) — read/verify via the service-role `@supabase/supabase-js` client instead.
- **DB writes (data fixes):** service-role `.mjs` scripts under `scripts/` (e.g. `apply_station_audit_fix.mjs`, `apply_feedback_triage_2026-07-25.mjs`). `~/.claude/settings.json` allows `Bash(node scripts/*)`. ⚠️ Write these as **named committed scripts** — ad-hoc `_tmp_*.mjs` heredocs that write to prod get **auto-mode-classifier-DENIED** even under that allow rule; a committed `scripts/*.mjs` doing the same writes passes. ⚠️ The Supabase CLI refuses SQL writes in agent mode unless given `--yes`: ask Mikk first, then read the row back. For reads add `--read-only`.

## Verified state (2026-12-30, commits `62130ee` + `a4cfcda`, live)
- **Price form offers the last price** (`lastPricesByFuel()` in `src/utils.ts`, UI in `ManualPriceModal.tsx`): grey in the field + a "Sama · 9h tagasi" button per fuel. Two deliberate limits: only prices ≤ 24 h old (`EXPIRY_HOURS`, Mikk's call), and never filled in by itself, because an untouched old price would be stamped as fresh. An empty form can't be saved. Checked in a browser; not yet tried on a real phone.
- **8 Terminal stations added** (Tartu Ränilinna + seven missing since the first import); Estonia = 490 active. They have no prices until someone scans them. Terminal's Oiu site is left out on purpose: boats only.
- **Both feedback queues handled**; the suggestion behind the price form change is answered in the app.

## Verified state (2026-09-18)
- **Off Supabase's legacy API keys:** Vercel + local `SUPABASE_SERVICE_ROLE_KEY` = `sb_secret_` (prod dry-run insight → 200 with real `samples7d` + Gemini text), frontend on `sb_publishable_` since 2026-04-06, `package.json` pins Node 24.x. Legacy keys still **enabled** — disable after a 24h `edge_logs` check (needs the Supabase dashboard login). Detail in CHANGELOG.

## Verified state (2026-07-31)
- **Search now indexes `alt_name` + `addr:place`/`addr:village`** (commit `23f8496`, `src/App.tsx` only). Reported symptom: searching "peetri" never surfaced **Neste Peetri** (Veesaare tee 2, Rae vald) — OSM keeps its location in `alt_name` while `name` is a bare "Neste" and `addr:city` is absent, and since every query token must match some field, "peetri" dropped it. `alt_name` now indexed at weight 3 (name variant, not a locality); `addr:place`/`addr:village` folded into the weight-5 city field (all three answer "which settlement"). Verified by replaying the index+scoring over all 560 active prod stations: **0 stations lost from any prior query**; newly reachable = Neste Peetri, Circle K Märjamaa, Neste Valdeko, Diisel24 Päri (7 active stations have `alt_name` as their only location text), and "tallinna mnt neste" now ranks Neste Tallinna mnt first. _(Data note: 151 active stations still have neither `addr:city` nor `alt_name` — most carry the place inside `name` ("Jetoil Peetri tankla") so they remain findable. Latvian rows use `addr:district`/`addr:subdistrict` (novads/pagasts), still unindexed.)_

## Verified state (2026-07-25)
- **Main-screen search fixed + ranked** (commits `2b68a85` + `afcf89a`, pushed → deploying to kyts.ee; `src/App.tsx` only). The top-bar search used one whole-query `.includes()` per field, so "olerex pärnu" / "rapla circle k" (brand + place) matched nothing. Now: **tokenised** (every whitespace token must hit some field — brand/canonical/city/OSM-name/street/operator, any order), **diacritic-folded** (NFD strip → "parnu" finds "Pärnu"), **ranked** by field weight (city/brand 5 > name 3 > street 2 > operator 1, +3 whole-word) before the 10-cap, with a per-station `searchIndex` memo (built once per `[stations]`, not per keystroke) and the `getBrand` `'Tundmatu'` sentinel kept out of the haystack. Verified vs prod data: "olerex pärnu"→3, "rapla circle k"→the Rapla Circle K, "tallinn olerex"→10 Tallinn-city Olerex ranked, "tallinna mnt neste"→multi-word street still resolves. ⚠️ Reviewed via 14-agent adversarial workflow (0 ship-blockers). _(`Circle K (Uusküla, Risti)` IS Rapla's — its OSM `name` carries "Rapla" while addr is tagged Uusküla/Risti.)_
- **Both feedback queues at 0.** "Check feedback" pass: general `v_open_feedback` = 0, all `station_reports` actioned.
- **Station "Jõelähtme tankla" (`8ecf1e4e`) → renamed "Olerex"** — operator was already Olerex in amenities but `getBrand()` reads only `name`. Verified one-off (1/485 active EE stations), so no `getBrand` code change.
- **Vald-boundary feedback (`c175de51`) closed + reporter (Kaia) thanked** via in-app `feedback_replies`. Applied through committed `scripts/apply_feedback_triage_2026-07-25.mjs`.

## Verified state (2026-07-16)
- **Avastuskaart count integrity fixed (phase 64, applied + verified).** `recount_parish()` is now active-aware — deactivating/reactivating a station auto-adjusts `parishes.station_count` (the discovery-map denominator). Before, soft-deactivates never decremented → valds stranded at N-1/N. All 78 parishes + 15 maakonnad reconciled; global drift 0. See memory `reference_kyts_avastuskaart_counts`.
- **Phantom/duplicate audit applied** (`scripts/apply_station_audit_fix.mjs`): 11 stations deactivated + Circle K Pärnu-mnt-236 pair merged (kept "Circle K Järve automaat"). Removed shadow-dups from the "Jetoil PDF 2026-04-29" seed batch + gas/AdBlue/private/fleet-depot points. Counts auto-adjusted by the phase-64 trigger.
- **Station-report triage:** Airok→Elenger (deactivated, CNG/CBG out of scope), Terminal Oil Maardu (deactivated, fleet diislipunkt), Circle K Mustvee → rebranded Olerex, Hepa Kehtna dup deactivated.

## Verified state (2026-07-08, commit `49982db`, migration applied + deployed)
- **Owner-only admin price entry (phase 62)** — `migrations/schema_phase62_admin_price_bypass.sql` (applied) + `src/components/AdminPriceModal.tsx` + `App.tsx`. Lets **only** mikk.rosin@gmail.com (uid `3eac34e5-…`, email/password login) insert prices for **any station with a custom `reported_at`**, bypassing the proximity/velocity/band triggers — for cheap far-away/cross-border prices (the Latvia/Lithuania Facebook group) the crowd flow can't reach. Reached by **long-pressing the camera FAB (~550 ms)**; the modal renders only for the owner uid, normal tap = camera scan for everyone.
  - ⚠️ **The trigger bypass is deliberate, not a bug.** `is_kyts_admin(auth.uid())` early-returns in the phase31/43/51 trigger fns; RLS lets owner rows skip `submitted_lat/lon`; `entry_method` widened to `'admin'`. The 0.30–4.00 € CHECK still applies to the owner. Gated on `auth.uid()` (caller's JWT), so a forged `user_id` can't bypass.
  - Scope = existing stations only (modal can't create stations). Missing LV/LT stations need a seed first (`scripts/seed_latvia_border.js`).
  - FB scraping stays a NO (login wall — WebFetch only sees group title/author). Workflow: screenshot post → drop image in chat → read prices → enter via modal.
  - Insert auto-retries transient network failures (3× backoff); fails fast on real DB errors. Two entry points: long-press camera FAB (search) or StationDrawer "Admin: lisa hind" button (map-first, pre-selected).
- **Admin rows are excluded from all gamification (phase 63, `22e8703` + `migrations/schema_phase63_…sql`).** `entry_method='admin'` rows carry the owner's user_id but must NOT count toward his points / discovered maakonnad-vallad / brand collector / public footprint (curated far/cross-border data, not personal scans). Gamification is read-time, so the fix is view + client filters (`v_prices_earning`, `v_user_discoveries`, 3 leaderboard views, `get_user_footprint`; App.tsx `userContributedStationIds`). Retroactive — recomputes on read, no data cleanup.

## Verified state (2026-06-22, commit `490a88a`, deployed to prod)
- **Statistics page hardened** (`src/components/StatisticsDrawer.tsx`): robust pooled trend endpoints (no more n=1 swings), 14-day brand ranking, 24h "cheapest now" fallback with stale-marking, market-relative biggest-drops.
- **Market signal made honest** (`api/_lib/marketInsight/computeSignal.ts`, `api/generate-market-insight.ts`): confidence cap 90→70; **diesel `proxyReliable:false`** → emits "no timing edge", never a confident buy/wait (its US NY-Harbor proxy backtested ~0 vs EE diesel); gasoline RBOB signal kept; overall confidence follows the actionable leg.
- Signal changes apply on the **next cron firing** (06:00 / 15:00 UTC), not immediately.

## Nine countries — ✅ LIVE (Baltics -09-23, FI -09-24, SE+MT -09-26, NO+DK -09-27, PL -09-28)

Prod (2026-12-31): **490 EE + 548 LV + 742 LT + 1,890 FI + 2,955 SE + 69 MT + 2,158 NO + 1,921 DK +
8,022 PL = 18,795 active stations**. Poland alone is 43% of the catalogue.
Avastuskaart tiers: EE 15 maakonda / 78 valda, LV 5 planning regions / 42 novadi,
LT 10 apskritys / 60 savivaldybės, FI 19 maakuntaa / 308 kuntaa, SE 21 län / 290 kommuner,
MT 6 reġjuni / 68 kunsilli lokali, NO 15 fylker / 357 kommuner, DK 5 regioner / 98
kommuner, PL 16 województwa / 380 powiaty. SE, NO, DK and PL are non-euro — see the
currency notes below. Full detail in CHANGELOG 2026-09-23 / -24 / -26.

⚠️ **Malta is a weak fit and that was a known, accepted call:** 69 stations, 24 of them
unnamed, almost no chains, and Maltese pump prices are **set nationally** — so there is
little for a crowd-sourced price map to find. Flagged before seeding; the numbers are in
CHANGELOG 2026-09-26.

### Adding country ten

⚠️ **Germany is parked** (2026-09-29): official real-time prices exist by law
(MTS-K); crowd-sourcing there adds little, and the official data's free tier
cannot drive a country-wide map. Measured demand: 2 German sessions in 90 days.
All options, obligations and sources: `Notes/Germany_Data_Options.md`. Austria,
France and Italy may have similar official feeds; check before choosing one.

✅ **Sweden is done** (phases A–D of `Notes/Plan_Local_Currency.md`). Phase E, market
insight for a non-euro country, self-gates until Sweden has 20+ local prices — at that
point decide whether to make the USD-wholesale-vs-pump conversion per-currency or skip
insight outside the eurozone. Do not leave it emitting euro-shaped claims about kronor.

**Step 0 is `node scripts/probe_country_osm.mjs <CC>`.** It reports admin-level counts,
fuel count, stations-per-tile for each candidate tier and the cache cost, with a sanity
check that REJECTS a zero count. Do not retype it by hand: the hand-rolled version used
`total != null`, a throttled Overpass mirror answered 200 with an empty result, and it
reported "Poland has no powiaty and no fuel stations". That nearly chose a tier.

**Currency is a solved shape.** A new one needs one row in `price_bounds`, one entry in
`CURRENCIES`, one block in `CURRENCY_SCAN`, and its ECB rate in `fx_rates` (insert it
rather than waiting for the cron, or cross-border ranking is off until 06:00). NOK, DKK
and PLN all went in that way. Note `integerDigits`: krone prices have 2 digits before the
separator, złoty and euro have 1.

**The client holds ONE country's stations, not all of them** (2026-09-29,
`src/hooks/useStationStore.ts`): the active country in full, plus cross-border
slices on demand — near the user (price entry, Cheapest nearby, first-run
country), along a route, and favourites/own history by id. Anything new that
needs another country's stations must ask the store (`loadNear`, `ensureBox`,
`loadIds`), not assume `stations` holds them. Estonia's open went 8.8 MB → 0.3 MB.

**The first-paint cache is CAPPED at 1,500 stations nearest the last map centre**
(`CACHE_LIMIT` in App.tsx, 2026-09-27), so its cost is a constant ~0.61 MiB whatever the
country holds. **Catalogue size is no longer a ceiling** — Poland (8,027) and even
Germany (~14,000) fit. Measured: the cache is worth keeping (SE first marker 2,165 → 144
ms), so don't drop it; and re-measure with `node scripts/cache_headroom.mjs` only if the
per-station projection in `cacheableStation` changes.

⚠️ **Unplaced stations: SNAP within 500 m, else SKIP.** A forecourt on a quay often sits
metres outside the municipality polygon because OSM's boundary follows the historic shore
— Denmark had five at 5–110 m. The seeder snaps those to the nearest municipality and
skips only what is genuinely outside (Norway's Svalbard pumps, hundreds of km away). Never
insert a null `parish_id`: 0 such rows exist across all nine countries.
⚠️ `seed_country_regions.mjs` re-checks placement WITHOUT the snap and will report those as
"unplaced". It leaves them alone — don't make it write.

⚠️ **A name can say "closed".** OSM mappers rename a dead forecourt ("Nieczynna stacja
paliw") rather than retag it, so `amenity=fuel` survives the fetch. `CLOSED_NAME_RE` in
`scripts/_lib/stations.mjs` makes the seeder skip those; run
`node scripts/deactivate_closed_named_stations.mjs` (then `--write`) after any seed to
catch what a new language spells differently, and add its stem to the regex.

⚠️ **Check a chain pattern against ALL nine countries, not the one that introduced it.**
`npm run measure:chains` prints the raw names each brand swallows, per country. Its first
run caught `yx` eating Poland's Tyxon and `q8` eating six OKQ8 spellings — both patterns
had looked clean against their own country's OSM cache.

**Three ways to group level-2 into level-1, pick by what the country actually has:**
a statutory code carried on each unit (Sweden's `ref:scb`, Norway's kommunenummer in
`ref` — exact, preferred; **Denmark's kommunekode does NOT encode its region**, so check
before assuming),
a statutory table (Latvia keyed by name, **Malta keyed by ISO 3166-2** — when OSM has no
level-1 tier at all), or centroid-in-polygon (Lithuania, Finland, Denmark, Poland — only
geometry available, and cheap when level-1 is a handful: DK's 5 and PL's 16 vs SE's 21).
⚠️ **A country may have MORE than two tiers.** Poland has three (województwo / powiat /
gmina); `probe_country_osm.mjs` prints stations-per-tile for each so you can pick the one
that reads as a collectable area (aim for ~6–25, not 3).
⚠️ **CHAIN_PATTERNS is first-match-wins and substring-based.** `q8` must sit below `okq8`
or 445 Swedish stations get rebranded. A chain whose name is a common substring cannot be
patterned at all — no `ok` (Denmark's largest, 629 sites) and no `driv` (Norway, 170);
both are named exactly that in OSM and group unaided.
⚠️ **Key such a table by a code, not a name, unless you have checked for duplicates** —
Malta has two councils called `Ir-Rabat` and two called `Żebbuġ`.
🔑 **Source the grouping, don't recall it.** Malta's councils carry `wikidata` tags, so
P131 gave the mapping — and it is **six** regions since the 2021 reform, not the five I
would have written from memory. Cross-check whatever geometry can settle (Gozo Region =
the 14 councils across the channel).
🔑 **Empty level-2 tiles are already handled** — `useRegionProgress` filters
`station_count > 0`, so a council with no stations is excluded rather than uncompletable.
Malta shows 37 of its 68.

Sweden's measured facts, so nobody re-derives them: OSM **admin_level 4 = 21 län** and
**7 = 290 kommuner**, both full covers — **not level 8**, which has only 83 relations and is
the same partial-cover trap Finland's level 7 was. Region id band **401–421**. ~2,800
stations puts the localStorage cache near **66%** of quota. There is **no `sv` locale**, so
Swedes get the English UI.

Finland needed **no new code paths** — it went in as data plus one entry in each registry,
which is what makes this a repeatable recipe rather than a one-off. Every script takes
**positional country codes** (`node scripts/seed_country_stations.mjs FI`) and defaults to
`SEEDABLE_COUNTRIES` in `scripts/_lib/regions.mjs` when given none. Every step is
idempotent, so a bare re-run after an OSM refresh is safe and re-checks the lot.

**Register the country first** (the seeds read all of these):
- `src/constants/countries.ts` — flag, name key, center/zoom/bbox, boundary paths, the two
  tier names, preferred locale.
- `scripts/_lib/regions.mjs` — its region-id table (next free 100-band), region emoji, and
  add the code to `SEEDABLE_COUNTRIES`.
- `scripts/fetch_country_osm.mjs` `ADMIN` — the two admin_levels **and the sanity bounds**.
  Check the levels against OSM by hand: Finland's level-2 tier is 8, not 5 (it has no 5),
  and its level 7 covers only 69 of 308 units — a partial cover that looks like a working
  answer. Latvia's pilsētas were the same trap.
- `src/i18n/locales/*.json` — country name + both tier names in all SEVEN locales (et/en/ru/fi/lv/lt/pl).
  Tier names in `pl.json` are GENITIVE PLURAL ("województw", "gmin") because they only ever
  follow a count ("3/16 {{unit}}").
- A country with its OWN language gets `preferredLocale` = that code, which also makes a
  browser in that language open onto that country. ⚠️ A locale shared by several countries
  (`en` for SE/MT/NO/DK) deliberately matches none — first-match-wins used to send every
  `en-US` browser to Sweden.
- `src/utils.ts` `CHAIN_PATTERNS` if the country's OSM data names chains inside `name`
  rather than tagging `brand=` (Finland needed six). **Verify each new pattern is inert
  against every existing active station before seeding** — a loose pattern silently
  rebrands another country's rows.

**Then, in this order:**

1. **Apply the migration** — only if the schema needs changing. Phases 65 and 66 made the
   schema country-generic, so a fifth country needs no DDL at all. If one is needed:
   `supabase db query --linked -f migrations/<file>.sql`, rehearsed in Docker first (below).
2. `node scripts/fetch_country_osm.mjs XX` — caches OSM into `.osm-cache/` (gitignored,
   ~18 MB, reused for 72 h). Read-only. Expect mirror 504s; it rotates and retries.
3. `node scripts/rebuild_boundaries_country.mjs XX` — writes
   `public/{regions,municipalities}_xx.geojson`. **Commit these.** They are the step that
   got forgotten for Finland, and a missing one fails silently (see the `vercel.json`
   gotcha).
4. **Deploy the client** — merge + push, wait for Vercel. This must happen before step 5.
5. `node scripts/seed_country_regions.mjs XX --dry-run`, then without the flag.
6. `node scripts/seed_country_stations.mjs XX --dry-run`, then without the flag. The dry
   run prints exactly what it would insert, and re-runs report `new: 0`.
7. `node scripts/verify_countries.mjs` — must end "All checks passed". The checks that
   matter are the Estonian invariants (15 maakonnad / 78 parishes / 0 count drift) and the
   **live boundary-file fetch**, which is what catches an undeployed geojson.
   `SKIP_LIVE_CHECK=1` skips the live half for offline runs.
8. Optional, once ~20 local prices exist:
   `curl -H "Authorization: Bearer $CRON_SECRET" .../api/generate-market-insight?country=XX`
   — under 20 samples it deliberately skips rather than inventing an insight.

**Why step 4 sits where it does.** The migration is safe against the live old bundle (it
reads explicit column lists that adding a column can't break), but the moment new rows land
in `maakonnad`/`parishes`, an old bundle whose `toCountryCode()` doesn't know the code
falls back to `'EE'` and merges the new regions into Estonia's Avastuskaart — inflated
denominators, foreign badges in the Estonian grid. Deploy first and the seeds are invisible
until a user switches country. **Regions before stations** is the other fixed order:
`stations.parish_id` is an FK.

### SQL access (Claude CAN run DDL here)
`supabase db query --linked "<sql>"` and `-f <file>` work: the **CLI is authenticated**
even though the Supabase **MCP is not** (`SUPABASE_ACCESS_TOKEN` unset → every
`mcp__supabase__*` call returns Unauthorized). Link once with
`supabase link --project-ref sdtwolcoibcobpzgfqxx --yes`. Note the auto-mode classifier
denies applying a migration as a "Production Deploy" — that needs Mikk's go-ahead or a
Bash permission rule.

**Rehearse any migration before prod**, it's cheap and it already paid:
```
supabase db dump --linked -f /tmp/prod_schema.sql          # read-only
docker run -d --name pg-rehearsal -e POSTGRES_PASSWORD=postgres \
  public.ecr.aws/supabase/postgres:17.6.1.104              # same version as prod
docker exec -i pg-rehearsal psql -U postgres -q < /tmp/prod_schema.sql     # ON_ERROR_STOP off: the dump re-creates an extension the image has
docker exec -i pg-rehearsal psql -U postgres -v ON_ERROR_STOP=1 < migrations/<file>.sql
```
The image restarts Postgres once during init, so wait for **two consecutive** successful
`select 1`s, not one. This caught phase 65 failing *halfway through*: `CREATE OR REPLACE
VIEW` can only APPEND columns, so adding `country` in the middle of
`v_user_parish_progress` errors with "cannot change name of view column" — it needs an
explicit `drop view` of the dependent + the view first.

## Next steps (loose priority)
0. 🔖 **Gemini on prepay: calls WORK** (2026-09-18 prod dry-run insight generated Gemini text). Still open: confirm auto-reload or a low-balance alert in AI Studio → Billing. Camera-scan health: PostHog (`~/.config/kyts/posthog.json`, HogQL on `ai_scan_success`/`ai_scan_failure` with `model_used`/`code`).
0b. **Disable Supabase legacy anon/service_role keys** once Mikk is logged in to supabase.com in the Playwright browser: 24h `edge_logs` check for legacy use (query in Point `RESUME_HERE.md` 🔖), then Dashboard → Settings → API Keys (reversible). Detail: CHANGELOG 2026-09-18.
1. **Check feedback** when asked — **TWO channels:** general `feedback` → `v_open_feedback`, AND per-station complaints → `station_reports` / `v_station_report_counts` (no `resolved_at` — closing = taking the action). Never seed prices from feedback; anonymous feedback can't receive replies. Detail in memory `project_kyts_feedback_triage`. Fast path: `node scripts/check_feedback.mjs`. **Both queues handled as of 2026-12-30** (old station reports stay listed, since they have no resolved flag). Standing scope call: Jetoil Betooni/Laekvere DP. _(Vald-boundary "double line" FULLY FIXED 2026-07-21 — both layers re-sourced from OSM; see gotcha.)_
2. **Diesel timing stays OFF** unless Mikk subscribes to a gasoil feed (~$20-30/mo Twelve Data Grow / EODHD — he declined for now). If he does: wire the feed in `api/_lib/marketInsight/fetchMarketData.ts`, flip `proxyReliable: true` in `api/generate-market-insight.ts`, then **validate it correlates** with EE diesel before trusting it.
3. **Brand-collector noise outside Estonia.** Measured 2026-09-25 against prod, so use
   these numbers rather than re-guessing: chain-match coverage is **EE 95% · FI 90% ·
   LV 82% · LT 80%** of active stations, and the *collector list* carries **EE 26 · FI 88 ·
   LT 68 · LV 54** single-station "brands" — `getBrand()` falls back to the raw OSM name, so
   every unmatched local forecourt becomes its own entry. Those entries can never be
   completed (a brand win needs `total >= 2`), so they are list clutter, not a broken
   feature: collectible brands are EE 13 · FI 12 · LT 33 · LV 19, and Lithuania actually has
   more than Estonia. ⚠️ An earlier read of this said "EE 78% vs LV/LT 25%" — that was
   wrong, don't propagate it. The work, if it's worth doing, is chain patterns against the
   LV/LT/FI name distributions (Finland's six took it from 343 raw names to 138 brands),
   each verified inert against every other country's stations first.
4. **Latvia's level-1 tier is too coarse** (5 planning regions, ~110 stations each, vs
   Estonia's 15 maakonda at ~32). Measured effect: LV has **zero** single-station tiles
   where Estonia has 12, so the Avastuskaart's easy early wins don't exist there. Splitting
   Rīga out is the smallest change that moves the distribution. Level-2 re-tiering is
   PARKED — the hybrids were measured and none beat the statutory novadi.
5. Progressive TS typing pass (the ~185 `any`s) — only worth doing alongside `supabase gen types typescript`.

## Gotchas (the time-costing ones)
- **A local build talks to the PRODUCTION database.** Testing the price form in `vite preview` = block every non-GET request in the browser first, or a test price goes live. The fake GPS also expires: set it again after opening the form.
- **Is a Terminal station missing?** Their full list with coordinates is the `phpvar = {"stations"…}` JSON inside https://terminalenergia.ee/teenindusjaamad/. New sites are there before OSM has them.
- **New table = explicit `grant` in the same file (Supabase, from 2026-10-30).** New `public` tables are no longer auto-granted to anon/authenticated/service_role ([discussion](https://github.com/orgs/supabase/discussions/45329)); without grants the app gets `42501 permission denied` even with correct RLS. Grant all three roles what they need, then RLS + policies. Phase 70 pins every existing table's grants, so replaying the schema files into a fresh project needs it run LAST.
- **Map shows "API KEY REQUIRED" watermark?** CARTO basemaps need a key since 2026 (fixed 2026-09-18, `930110e`). Key = `VITE_CARTO_KEY`, Vercel **Production, type Config** (public by design; Vercel warns about the `VITE_` prefix — ignore). Key is **referer-restricted to kyts.ee + www.kyts.ee** (CARTO rejects `localhost`), so it's NOT in local `.env` → local dev shows the watermark, harmless. Free tier = 5M tiles/mo, non-commercial; manage at carto.com/basemaps/apikey (sign in with info@mikkrosin.ee). CARTO attribution must stay visible (terms).
- **AI scan / market insight failing with an auth/quota/billing error (not `AI_UPSTREAM_BUSY`)?** Check the Gemini prepay credit balance in AI Studio first. Since 2026-09-13 an empty balance stops the calls instead of billing.
- **Overpass answers `200 {elements: []}` when it's busy.** Not an error, not empty data — a
  throttled mirror. `scripts/_lib/overpass.mjs` rotates mirrors until a response passes a
  declared sanity check; use it for any new OSM query rather than a bare `fetch`, or a seed
  will one day read "this country has no municipalities" and act on it.
- **Region ids are hand-allocated and permanent:** EE 1-15, LV 101-105, LT 201-210,
  FI 301-319, SE 401-421, MT 501-506, NO 601-615, DK 701-705, PL 801-816 (`scripts/_lib/regions.mjs`), one 100-wide band per country and
  `verify_countries.mjs` asserts nothing strays out of its band. They're `maakonnad.id` in prod AND `maakond_id`
  inside the shipped boundary geojson — renumbering silently unlinks the drawn map from the
  catalog. Level-2 ids are OSM relation ids, same as Estonia's 78 parishes.
- **Latvia has no admin_level=4 in OSM.** Its 5 planning regions are a statutory grouping
  in `LV_MUNICIPALITY_REGION`, not geometry. The loader throws if OSM's municipality list
  and that table ever disagree in either direction — if a Latvian reform lands, that's the
  error you'll see, and the table is what needs editing.
- 🔴 **A stale `onConflict` list raises 42P10; PostgREST does NOT fall back to an insert.**
  Phase 68 widened `user_loyalty_discounts`' unique key to `(user_id, brand, currency)` while
  `App.tsx` still upserted on `(user_id, brand)`, so **every loyalty save failed silently for
  a day**. The migration rehearsal was green and the bundle shipped fine — nothing exercised a
  write through the client's own call shape. **Any migration that touches a unique or primary
  key must `grep -rn onConflict src/ scripts/` and fix every match.**
  `migrations/verify_phase68_currency.sql` now asserts each client `onConflict` list resolves
  to a real constraint, so the harness fails instead of production.
- 🔴 **The scanner DROPS prices outside its per-currency range — a gap there returns an
  empty scan, not a degraded one.** `CURRENCY_SCAN` in `api/parse-prices.ts` feeds both the
  prompt hint and the server filter; a currency the client can send but that table lacks
  means every scan in that country silently yields nothing. `npm run verify:scanner` asserts
  it. ⚠️ **`ALLOWED_BRANDS` is GENERATED** from `CHAIN_PATTERNS` — add a chain and run
  `node scripts/sync_scanner_brands.mjs --write`, never edit it by hand. It drifted once and
  cost brand detection on 43% of stations. ⚠️ Adding a country means adding its fuel row
  labels to the prompt too, or its totems read as unknown fuels.
- 🔑 **`fx_rates` is for comparison ONLY (phase 69).** A price is displayed in its own
  currency, always; a converted figure is a footnote (`≈`) and a sort key for CheapestNearby
  and the route planner. **Never write a converted value into `prices`.** `convertPrice`
  returns null rather than guessing when a rate is missing, and an unconvertible candidate
  must never sort as cheapest. `as_of` is the ECB's publication date, not our fetch time —
  rates are legitimately 1-3 days old over a weekend. Refreshed by the market-insight cron,
  non-fatally. ⚠️ That cron's dry-run flag is **`dryRun=1`**, not `dry=1`; the wrong one runs
  it for real and spends a Gemini call.
- 🔑 **Prices carry a currency (phase 68), and the local one is what users see.** `price_bounds`
  (EUR 0.30–4.00 @3dp, SEK 5.00–40.00 @2dp) is the server authority, enforced by
  `enforce_price_bounds()` / `trg_price_bounds`; `src/constants/countries.ts` `CURRENCIES`
  mirrors it for client-side input validation, the same arrangement `MAX_SUBMIT_KM` has with
  the proximity trigger — **change one and you must change the other.** Adding a currency is
  one INSERT into `price_bounds` plus one entry in `CURRENCIES`; no migration needed.
  ⚠️ `enforce_price_bounds` has **no `is_kyts_admin()` bypass** — the phase-50 CHECK it
  replaced applied to the owner too, and restoring a bypass would silently widen phase 62.
  ⚠️ Never render a price with a bare `€`: use `formatPrice` / `formatStationPrice` /
  `formatSubunitDelta` from `src/utils.ts`. Deliberately not `Intl.NumberFormat` — see
  CHANGELOG 2026-09-26 for why (it would change Estonian rendering *and* get Swedish wrong).
  ⚠️ Loyalty discounts are **absolute subunits**, so they are scoped to the active country's
  currency on both read and write.
  Remaining phases (FX, the scanner, Sweden's data) are in `Notes/Plan_Local_Currency.md`.
- **PostgREST 1000-row cap — `stations` is way OVER it** (6,672 rows after Sweden; it was 610 before the Baltic seed). Any `.limit(N>1000)` *and any bare `.select()`* silently truncates, and a truncated station list looks exactly like a complete one. This shipped broken for ~15 minutes on 2026-09-23: the live map showed LT 23/742 and EE 430/482. Client reads go through `fetchAllRows` (App.tsx), scripts through `fetchAll` (`scripts/_lib/db.mjs`). Everything else is small (parishes 180, maakonnad 30, v_reporters 41, user_profiles 61) — **stations is the one to watch**, and the next table to cross 1k will fail the same silent way.
- 🔑 **The country selector is `CountryBubble` ON THE MAP — the only one.** Left edge above
  the freshness slider. Not in the profile drawer: a signed-out user is pinned to the
  Settings tab and never reaches Profile, so no in-drawer position serves everyone. The
  Avastuskaart card carries a flag+name LABEL only, because the bubble is hidden behind the
  drawer while you read its counters. ⚠️ Don't add a second one, and don't add a button
  that navigates to it — both were tried and rejected on 2026-09-27.
- 🔑 **ONE COUNTRY ON THE MAP (2026-09-27).** `activeCountry` decides which stations exist
  — map, search, pills, freshness counts, Avastuskaart, statistics, leaderboard, currency.
  Per-country visibility is gone; `user_profiles.hidden_countries` and
  `show_latvian_stations` remain in the schema only as the rollback path.
  ⚠️ **"Cheapest nearby" and the route planner deliberately read EVERY country** — they are
  proximity/corridor tools and a pump 2 km over the border is the right answer. `mapStations`
  therefore carries a *selected* station across the border so it stays drawable.
  ⚠️ **`countryForCoords` is a bbox test and is wrong at some borders** (Haparanda → FI).
  Both the first-run country guess and the scan currency now prefer the **nearest catalogued
  station within 3 km**, geometry only as fallback. Don't reintroduce a bare bbox call
  anywhere the answer changes behaviour.
- 🔴 **A hardcoded list in a checker is a check that silently narrows.** Three loops in
  `verify_countries.mjs` iterated a literal country list, so **Sweden was seeded and the
  verifier printed "All checks passed" while three of its sections were not looking at
  Sweden at all** — the same class that let Finland ship with undeployed boundaries. All
  three now derive from the data or from `src/constants/countries.ts`. Apply the same rule
  to anything new: derive the list, do not type it.
- **A missing file under `public/` returns 200, not 404.** `vercel.json` rewrites
  `/((?!api/|assets/).*)` to index.html, so an undeployed static asset answers **200 with
  content-type text/html**; the boundary loader in `App.tsx` (`.catch(() => null)` around
  `fetch(url).then(r => r.ok ? r.json() : null)`) swallows the parse error and caches the
  null *per country*, so the layer is silently absent for the rest of the session. Network tab shows 200, the file
  exists locally, the DB catalog matches — every upstream signal looks healthy. This is how
  Finland's Avastuskaart shipped empty. Grepping the *bundle* for the filename does not
  test it (the string is in `countries.ts` regardless); **check the served content-type**,
  which `verify_countries.mjs` now does for all eight boundary files.
- **Yahoo & Stooq are dead for serverless fetches:** Yahoo 429s (needs cookie+crumb), Stooq returns a JS bot-challenge page. Use proper APIs (EIA, Frankfurter) only — don't re-attempt scraping them.
- **Price inserts have DB guards** (phases 31/43/50/51): proximity (1 km), velocity (130 km/h), static band (€0.30–4.00), per-fuel ±35% median band. Rejections surface as SQLSTATE 23514 → friendly Estonian copy. Don't "fix" a rejected insert by loosening these without checking the data first.
- **Overlapping-window stats lie:** the diesel "mean-reversion" that looked real (r=−0.53) was a measurement artifact; a bias-free split-half test put it at −0.05. Validate any autocorrelation with disjoint windows.
- **Read-only analysis scripts are throwaway:** the DB-audit scripts this session were written under `scripts/` and deleted after use — recreate from the `diagnose_point_spam.js` pattern when needed. (Exception kept as a record: `apply_station_audit_fix.mjs`, idempotent.)
- **Deactivating a station strands its vald pre-phase-64** unless `station_count` is recomputed. Post-phase-64 the trigger auto-adjusts; the old `hide_*.sql` scripts did a manual recompute. If you ever bulk-edit `active`, verify `station_count` drift = 0 after.
- **Vald-boundary "double lines" were a DATA problem, not styling — FULLY FIXED 2026-07-21.** The shipped geojsons were simplified per-polygon so neighbours' shared borders didn't coincide (only ~26% of vald-vald edges). Fix: **both layers re-sourced from current OSM** via `scripts/rebuild_boundaries.mjs` (Overpass admin_level=7 → `scripts/osm_assemble_boundaries.cjs` → DB-join by osm_id → mapshaper simplify+dissolve). Adjacent municipalities share the same OSM ways → single lines by construction: interior vald-vald 26%→**100%**, county-vs-vald 11.8%→**99.8%**. The app's 78 parish ids ARE OSM relation ids (join is exact); geometry is drawn-only so Avastuskaart counts (DB-driven) are untouched. To regenerate when boundaries change: re-run the Overpass query in `rebuild_boundaries.mjs`, then the script. Confirmed live on kyts.ee (single vald lines at field zoom, 0 console errors). ⚠️ Estonia is now 78 municipalities (Toila merged into Jõhvi 2025-11-28).
