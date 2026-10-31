-- Verify schema_phase71_crowd_write_guards.sql against PROD, without leaving a trace.
--
-- The whole check is one DO block that ends by RAISING its results, so the
-- transaction always aborts and every test row (prices, votes, feedback,
-- profile edit) is rolled back. Read the results in the error message.
--
--   Before applying (dry-run the migration itself in the same transaction):
--     { echo 'begin;'; cat migrations/schema_phase71_crowd_write_guards.sql migrations/verify_phase71_crowd_write_guards.sql; } > /tmp/p71.sql
--     supabase db query --linked -f /tmp/p71.sql
--   After applying:
--     supabase db query --linked -f migrations/verify_phase71_crowd_write_guards.sql
--   (Pass SQL with -f: a bare argument starting with "--" is read as a flag.)
--
-- Every line must start with "ok". Identities are simulated the way PostgREST
-- does it: SET LOCAL ROLE anon/authenticated + request.jwt.claims.
DO $verify$
DECLARE
  owner_id   CONSTANT uuid := '3eac34e5-0db4-4d64-a1e8-e5391f83db4a';
  u          uuid;   -- a real non-owner contributor with no price in the last 24 h
  victim     uuid;   -- a second one, whose id the impersonation tests try to use
  st         record; -- an EE station to submit at
  med        double precision;
  res        text[] := '{}';
  pid        uuid;
  pid2       uuid;
  vid        uuid;
  ts         timestamptz;
  ok_n       integer;
  n0h        integer;
  n0d        integer;
  expect_n   integer;
  err        text;
  flood_ids  uuid[] := '{}';
  i          integer;
BEGIN
  SELECT s.id, s.latitude, s.longitude INTO st
  FROM stations s JOIN prices p ON p.station_id = s.id
  WHERE s.country = 'EE' AND p.fuel_type = 'Diisel'
  ORDER BY p.reported_at DESC LIMIT 1;
  SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY p.price) INTO med
  FROM prices p JOIN stations s ON s.id = p.station_id
  WHERE s.country = 'EE' AND p.fuel_type = 'Diisel' AND p.reported_at > now() - INTERVAL '14 days';
  med := round(med::numeric, 3);
  SELECT p.user_id INTO u FROM prices p
  WHERE p.user_id IS NOT NULL AND p.user_id <> owner_id
  GROUP BY p.user_id HAVING max(p.reported_at) < now() - INTERVAL '1 day'
  ORDER BY count(*) DESC LIMIT 1;
  -- No recent prices either, so the phase 43 velocity trigger (which keys on
  -- the row's user_id) can't refuse the forged row first: the refusal must be RLS.
  SELECT p.user_id INTO victim FROM prices p
  WHERE p.user_id IS NOT NULL AND p.user_id NOT IN (owner_id, u)
  GROUP BY p.user_id HAVING max(p.reported_at) < now() - INTERVAL '1 day'
  ORDER BY count(*) DESC LIMIT 1;
  res := res || format('info station %s, diesel median %s, test user %s…, victim %s…', st.id, med, left(u::text, 8), left(victim::text, 8));

  -- ── prices ────────────────────────────────────────────────────────────
  SET LOCAL ROLE anon;
  PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);

  BEGIN
    INSERT INTO prices (station_id, fuel_type, price, user_id, entry_method, submitted_lat, submitted_lon)
    VALUES (st.id, 'Diisel', med, victim, 'manual', st.latitude, st.longitude);
    res := res || 'FAIL anon filed a price under a real user id'::text;
  EXCEPTION WHEN others THEN
    res := res || (CASE WHEN SQLSTATE = '42501' THEN 'ok  ' ELSE 'FAIL' END
      || ' anon cannot file under another user id (RLS): ' || SQLSTATE || ' ' || left(SQLERRM, 50));
  END;

  INSERT INTO prices (station_id, fuel_type, price, user_id, entry_method, submitted_lat, submitted_lon, reported_at)
  VALUES (st.id, 'Diisel', med, NULL, 'manual', st.latitude, st.longitude, '2030-01-01')
  RETURNING id, reported_at INTO pid, ts;
  res := res || (CASE WHEN ts = now() THEN 'ok  ' ELSE 'FAIL' END || ' anon reported_at 2030 pinned to server time: ' || ts);

  RESET ROLE;
  PERFORM set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', u)::text, true);
  SET LOCAL ROLE authenticated;

  BEGIN
    INSERT INTO prices (station_id, fuel_type, price, user_id, entry_method, submitted_lat, submitted_lon)
    VALUES (st.id, 'Diisel', med, victim, 'manual', st.latitude, st.longitude);
    res := res || 'FAIL signed-in user filed a price as someone else'::text;
  EXCEPTION WHEN others THEN
    res := res || (CASE WHEN SQLSTATE = '42501' THEN 'ok  ' ELSE 'FAIL' END
      || ' signed-in user cannot file as someone else (RLS): ' || SQLSTATE || ' ' || left(SQLERRM, 50));
  END;
  BEGIN
    INSERT INTO prices (station_id, fuel_type, price, user_id, entry_method, submitted_lat, submitted_lon)
    VALUES (st.id, 'Diisel', med, NULL, 'manual', st.latitude, st.longitude);
    res := res || 'FAIL signed-in user filed an unattributed (anonymous) row'::text;
  EXCEPTION WHEN others THEN
    res := res || (CASE WHEN SQLSTATE = '42501' THEN 'ok  ' ELSE 'FAIL' END
      || ' signed-in user cannot dodge their caps with user_id NULL: ' || SQLSTATE);
  END;

  INSERT INTO prices (station_id, fuel_type, price, user_id, entry_method, submitted_lat, submitted_lon, reported_at)
  VALUES (st.id, 'Diisel', med, u, 'camera', st.latitude, st.longitude, '2020-01-01')
  RETURNING id, reported_at INTO pid2, ts;
  res := res || (CASE WHEN ts = now() THEN 'ok  ' ELSE 'FAIL' END || ' signed-in own price accepted, reported_at pinned: ' || ts);

  RESET ROLE;
  PERFORM set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', owner_id)::text, true);
  SET LOCAL ROLE authenticated;
  INSERT INTO prices (station_id, fuel_type, price, user_id, entry_method, reported_at)
  VALUES (st.id, 'Diisel', med, owner_id, 'admin', '2026-10-01 12:00+00')
  RETURNING reported_at INTO ts;
  res := res || (CASE WHEN ts = '2026-10-01 12:00+00' THEN 'ok  ' ELSE 'FAIL' END || ' owner admin entry keeps its chosen time: ' || ts);

  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '{}', true);
  INSERT INTO prices (station_id, fuel_type, price, user_id, entry_method, submitted_lat, submitted_lon, reported_at)
  VALUES (st.id, 'Diisel', med, NULL, 'manual', st.latitude, st.longitude, '2026-10-02 12:00+00')
  RETURNING reported_at INTO ts;
  res := res || (CASE WHEN ts = '2026-10-02 12:00+00' THEN 'ok  ' ELSE 'FAIL' END || ' service/SQL session untouched by the guard: ' || ts);

  -- Anonymous flood: must stop exactly at the cap.
  SELECT count(*) FILTER (WHERE reported_at > now() - INTERVAL '1 hour'), count(*) INTO n0h, n0d
  FROM prices WHERE user_id IS NULL AND reported_at > now() - INTERVAL '1 day';
  expect_n := greatest(0, least(40 - n0h, 100 - n0d));
  SET LOCAL ROLE anon;
  PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
  ok_n := 0; err := NULL;
  FOR i IN 1..120 LOOP
    BEGIN
      INSERT INTO prices (station_id, fuel_type, price, user_id, entry_method, submitted_lat, submitted_lon)
      VALUES (st.id, 'Diisel', med, NULL, 'camera', st.latitude, st.longitude) RETURNING id INTO pid;
      ok_n := ok_n + 1; flood_ids := flood_ids || pid;
    EXCEPTION WHEN others THEN err := SQLSTATE || ' ' || SQLERRM; EXIT;
    END;
  END LOOP;
  res := res || (CASE WHEN ok_n = expect_n AND err LIKE '23514 rate limit%' THEN 'ok  ' ELSE 'FAIL' END
    || format(' anon price flood stopped after %s (expected %s; %s already in the hour): %s', ok_n, expect_n, n0h, left(err, 70)));

  -- Signed-in flood: per-account cap.
  RESET ROLE;
  SELECT count(*) FILTER (WHERE reported_at > now() - INTERVAL '1 hour'), count(*) INTO n0h, n0d
  FROM prices WHERE user_id = u AND reported_at > now() - INTERVAL '1 day';
  expect_n := greatest(0, least(80 - n0h, 300 - n0d));
  PERFORM set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', u)::text, true);
  SET LOCAL ROLE authenticated;
  ok_n := 0; err := NULL;
  FOR i IN 1..120 LOOP
    BEGIN
      INSERT INTO prices (station_id, fuel_type, price, user_id, entry_method, submitted_lat, submitted_lon)
      VALUES (st.id, 'Diisel', med, u, 'camera', st.latitude, st.longitude);
      ok_n := ok_n + 1;
    EXCEPTION WHEN others THEN err := SQLSTATE || ' ' || SQLERRM; EXIT;
    END;
  END LOOP;
  res := res || (CASE WHEN ok_n = expect_n AND err LIKE '23514 rate limit%' THEN 'ok  ' ELSE 'FAIL' END
    || format(' signed-in price flood stopped after %s (expected %s): %s', ok_n, expect_n, left(err, 70)));

  -- ── votes ─────────────────────────────────────────────────────────────
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
  SET LOCAL ROLE anon;
  INSERT INTO votes (price_id, user_id, vote_type, created_at) VALUES (pid2, NULL, 'down', '2030-01-01')
  RETURNING created_at INTO ts;
  res := res || (CASE WHEN ts = now() THEN 'ok  ' ELSE 'FAIL' END || ' anon vote created_at 2030 pinned: ' || ts);
  INSERT INTO votes (price_id, user_id, vote_type) VALUES (pid2, NULL, 'down');
  BEGIN
    INSERT INTO votes (price_id, user_id, vote_type) VALUES (pid2, NULL, 'down');
    res := res || 'FAIL a third anonymous vote landed on one price (anon alone can hide it)'::text;
  EXCEPTION WHEN others THEN
    res := res || ('ok   third anon vote on one price refused: ' || left(SQLERRM, 60));
  END;

  RESET ROLE;
  PERFORM set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', u)::text, true);
  SET LOCAL ROLE authenticated;
  INSERT INTO votes (price_id, user_id, vote_type) VALUES (pid2, u, 'up') RETURNING id INTO vid;
  BEGIN
    INSERT INTO votes (price_id, user_id, vote_type) VALUES (pid2, u, 'down');
    res := res || 'FAIL signed-in user stacked a second vote on one price'::text;
  EXCEPTION WHEN others THEN
    res := res || ('ok   second vote by same user refused: ' || SQLSTATE);
  END;
  UPDATE votes SET price_id = flood_ids[1], created_at = '2030-01-01' WHERE id = vid;
  SELECT price_id, created_at INTO pid, ts FROM votes WHERE id = vid;
  res := res || (CASE WHEN pid = pid2 AND ts = now() THEN 'ok  ' ELSE 'FAIL' END
    || ' vote UPDATE cannot move price_id or set created_at: ' || ts);

  -- Anonymous vote flood across many prices.
  RESET ROLE;
  SELECT count(*) FILTER (WHERE created_at > now() - INTERVAL '1 hour'), count(*) INTO n0h, n0d
  FROM votes WHERE user_id IS NULL AND created_at > now() - INTERVAL '1 day';
  expect_n := greatest(0, least(20 - n0h, 50 - n0d));
  PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
  SET LOCAL ROLE anon;
  ok_n := 0; err := NULL;
  FOR i IN 1..least(array_length(flood_ids, 1), 60) LOOP
    BEGIN
      INSERT INTO votes (price_id, user_id, vote_type) VALUES (flood_ids[i], NULL, 'up');
      ok_n := ok_n + 1;
    EXCEPTION WHEN others THEN err := SQLSTATE || ' ' || SQLERRM; EXIT;
    END;
  END LOOP;
  res := res || (CASE WHEN ok_n = expect_n AND err LIKE '23514 rate limit%' THEN 'ok  ' ELSE 'FAIL' END
    || format(' anon vote flood stopped after %s (expected %s): %s', ok_n, expect_n, left(err, 70)));

  -- ── feedback ──────────────────────────────────────────────────────────
  RESET ROLE;
  SELECT count(*) INTO n0h FROM feedback WHERE user_id IS NULL AND created_at > now() - INTERVAL '1 hour';
  SELECT count(*) INTO n0d FROM feedback WHERE user_id IS NULL AND created_at > now() - INTERVAL '1 day';
  expect_n := greatest(0, least(10 - n0h, 30 - n0d));
  SET LOCAL ROLE anon;
  ok_n := 0; err := NULL;
  FOR i IN 1..20 LOOP
    BEGIN
      INSERT INTO feedback (message, user_agent) VALUES ('phase71 verify', repeat('u', 5000));
      ok_n := ok_n + 1;
    EXCEPTION WHEN others THEN err := SQLSTATE || ' ' || SQLERRM; EXIT;
    END;
  END LOOP;
  RESET ROLE;
  SELECT max(char_length(user_agent)) INTO i FROM feedback WHERE message = 'phase71 verify';
  res := res || (CASE WHEN ok_n = expect_n AND err LIKE '23514 rate limit%' AND i = 500 THEN 'ok  ' ELSE 'FAIL' END
    || format(' anon feedback flood stopped after %s (expected %s), user_agent cut to %s: %s', ok_n, expect_n, i, left(err, 50)));

  -- ── display_name ──────────────────────────────────────────────────────
  BEGIN
    INSERT INTO user_profiles (id, display_name) VALUES (u, repeat('x', 33))
    ON CONFLICT (id) DO UPDATE SET display_name = excluded.display_name;
    res := res || 'FAIL a 33-character display_name was stored'::text;
  EXCEPTION WHEN check_violation THEN
    res := res || 'ok   33-character display_name refused'::text;
  END;

  RAISE EXCEPTION 'PHASE71 VERIFY (rolled back)%', E'\n' || array_to_string(res, E'\n');
END
$verify$;
