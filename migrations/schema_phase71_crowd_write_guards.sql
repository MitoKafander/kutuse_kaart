-- Phase 71: bind crowd writes to the caller, pin their timestamps, cap floods.
--
-- Found 2026-10-31 in a security review (prompted by an outside AI scan of the
-- site). Everything below is reachable with nothing but the publishable key,
-- straight against /rest/v1. The app's own UI never does any of it; a script can:
--
--   (a) prices INSERT: the crowd branch of prices_insert_validated (phase 62,
--       "unchanged phase 31 invariant") never compares user_id with auth.uid(),
--       so any caller can file a price under another contributor's id (every
--       contributor id is public via the prices SELECT). Phase 48 closed exactly
--       this for votes; prices was missed.
--   (b) prices.reported_at and votes.created_at are client-writable. Freshness
--       is max(reported_at, latest upvote), so a row dated 2030 stays "fresh"
--       until 2030 — one request pins a fake price to the top of the map.
--   (c) Anonymous writes are unthrottled: phase 43's velocity trigger returns
--       early on user_id IS NULL and nothing else counts. With the client's
--       DOWNVOTE_THRESHOLD = -3, three anonymous downvotes take any price off
--       the map, so a loop over the fresh prices empties it.
--   (d) An authed user can UPDATE their vote onto a different price_id, and
--       re-confirm an upvote as often as they like (the 4 h cooldown in
--       StationDrawer.tsx is client-side only).
--   (e) user_profiles.display_name has no length limit at the DB layer; it is
--       shown to everyone on the leaderboard.
--
-- Already fine, so not touched: one vote per (user, price) is enforced by the
-- unique index unique_user_vote_logged_in; station_reports is authenticated-only
-- with UNIQUE (user_id, station_id, kind); feedback message length is checked.
--
-- Caps are sized from prod history (measured 2026-10-31): each sits well above
-- the highest real hourly/daily peak for its kind of caller, and no price has
-- ever drawn more than 2 anonymous votes. Hitting a cap raises check_violation (23514), so ManualPriceModal's retry
-- treats it as deterministic, with a message containing 'rate limit' that the
-- client maps to localized copy.
--
-- Who the guards apply to: API callers only (current_user anon/authenticated),
-- which is why the prices/votes trigger functions are SECURITY INVOKER — inside
-- a SECURITY DEFINER function current_user is the owner. service_role (seeders,
-- api/delete-account.ts, crons) and SQL-editor sessions are untouched, and the
-- owner keeps the phase 62 bypass. The INVOKER counts read prices/votes, which
-- are SELECT-able by everyone. feedback is not, so its trigger is DEFINER and
-- keys on user_id instead (no non-client code path inserts feedback).
--
-- Trigger order: BEFORE triggers fire alphabetically. trg_price_caller_guard
-- sorts after trg_price_bounds and before trg_price_submit_*, so the velocity
-- check already sees the server-pinned reported_at, and a capped flood is
-- refused before the band check's 14-day percentile query runs.
--
-- Concurrency: each cap takes a transaction-scoped advisory lock before
-- counting, so parallel requests can't each see "one below the cap". Rows
-- earlier in the same multi-row INSERT are visible to the count (row-level
-- BEFORE triggers see prior rows of the same command).
--
-- Rollback:
--   drop trigger trg_price_caller_guard on public.prices;
--   drop trigger trg_vote_caller_guard on public.votes;
--   drop trigger trg_feedback_caller_guard on public.feedback;
--   drop function public.enforce_price_caller_guard(), public.enforce_vote_caller_guard(),
--     public.enforce_feedback_caller_guard();
--   alter table public.user_profiles drop constraint user_profiles_display_name_len;
--   then re-run section 4 of schema_phase62_admin_price_bypass.sql for the old policy.
--
-- Verify (prod dry-run, rolls itself back): migrations/verify_phase71_crowd_write_guards.sql

-- 1. prices: identity binding. Same shape as phase 48's votes_insert_scoped,
--    added to the crowd branch only; the owner branch is unchanged.
DROP POLICY IF EXISTS "prices_insert_validated" ON prices;
CREATE POLICY "prices_insert_validated" ON prices
  FOR INSERT
  WITH CHECK (
    price > 0 AND price < 10
    AND fuel_type IN ('Bensiin 95', 'Bensiin 98', 'Diisel', 'LPG')
    AND station_id IS NOT NULL
    AND (
      -- Owner: full geo bypass, may use the 'admin' entry_method.
      (is_kyts_admin(auth.uid()) AND user_id = auth.uid())
      OR
      -- Everyone else: phase 31 invariant + the row belongs to the caller.
      (entry_method IN ('camera', 'manual')
        AND submitted_lat IS NOT NULL
        AND submitted_lon IS NOT NULL
        AND (
          ((select auth.uid()) IS NULL     AND user_id IS NULL) OR
          ((select auth.uid()) IS NOT NULL AND user_id = (select auth.uid()))
        ))
    )
  );

-- 2. prices: server time + flood caps.
CREATE OR REPLACE FUNCTION public.enforce_price_caller_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  anon_per_hour CONSTANT INTEGER := 40;
  anon_per_day  CONSTANT INTEGER := 100;
  user_per_hour CONSTANT INTEGER := 80;
  user_per_day  CONSTANT INTEGER := 300;
  n_hour        INTEGER;
  n_day         INTEGER;
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') OR is_kyts_admin(auth.uid()) THEN
    RETURN NEW;
  END IF;

  NEW.reported_at := now();

  IF auth.uid() IS NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('kyts:price:anon'));
    SELECT count(*) FILTER (WHERE reported_at > now() - INTERVAL '1 hour'), count(*)
      INTO n_hour, n_day
    FROM prices
    WHERE user_id IS NULL AND reported_at > now() - INTERVAL '1 day';
    IF n_hour >= anon_per_hour OR n_day >= anon_per_day THEN
      RAISE EXCEPTION 'rate limit: anonymous price submissions (% in 1 h, % in 24 h)', n_hour, n_day
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    PERFORM pg_advisory_xact_lock(hashtext('kyts:price:' || auth.uid()::text));
    SELECT count(*) FILTER (WHERE reported_at > now() - INTERVAL '1 hour'), count(*)
      INTO n_hour, n_day
    FROM prices
    WHERE user_id = auth.uid() AND reported_at > now() - INTERVAL '1 day';
    IF n_hour >= user_per_hour OR n_day >= user_per_day THEN
      RAISE EXCEPTION 'rate limit: price submissions for this account (% in 1 h, % in 24 h)', n_hour, n_day
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_price_caller_guard ON prices;
CREATE TRIGGER trg_price_caller_guard
  BEFORE INSERT ON prices
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_price_caller_guard();

-- 3. votes: server time, immutable target, server-side refresh cooldown,
--    anonymous caps. An anonymous caller can put at most 2 votes on one price,
--    so anonymous votes alone can never reach DOWNVOTE_THRESHOLD (-3).
CREATE OR REPLACE FUNCTION public.enforce_vote_caller_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  anon_per_hour  CONSTANT INTEGER  := 20;
  anon_per_day   CONSTANT INTEGER  := 50;
  anon_per_price CONSTANT INTEGER  := 2;
  -- Mirrors VOTE_REFRESH_COOLDOWN_HOURS in StationDrawer.tsx.
  refresh_cooldown CONSTANT INTERVAL := INTERVAL '4 hours';
  n_hour         INTEGER;
  n_day          INTEGER;
  n_price        INTEGER;
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    NEW.price_id := OLD.price_id;
    NEW.user_id  := OLD.user_id;
    -- Re-confirming the same vote inside the cooldown keeps the old timestamp
    -- (no freshness bump) instead of erroring; the client already shows a
    -- cooldown toast for that case.
    IF NEW.vote_type = OLD.vote_type AND OLD.created_at > now() - refresh_cooldown THEN
      NEW.created_at := OLD.created_at;
    ELSE
      NEW.created_at := now();
    END IF;
    RETURN NEW;
  END IF;

  NEW.created_at := now();

  IF auth.uid() IS NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('kyts:vote:anon'));
    SELECT count(*) FILTER (WHERE created_at > now() - INTERVAL '1 hour'), count(*)
      INTO n_hour, n_day
    FROM votes
    WHERE user_id IS NULL AND created_at > now() - INTERVAL '1 day';
    SELECT count(*) INTO n_price FROM votes WHERE price_id = NEW.price_id AND user_id IS NULL;
    IF n_hour >= anon_per_hour OR n_day >= anon_per_day OR n_price >= anon_per_price THEN
      RAISE EXCEPTION 'rate limit: anonymous votes (% in 1 h, % in 24 h, % on this price)', n_hour, n_day, n_price
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_vote_caller_guard ON votes;
CREATE TRIGGER trg_vote_caller_guard
  BEFORE INSERT OR UPDATE ON votes
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_vote_caller_guard();

-- 4. feedback: flood caps (anonymous pool + per account) and a bounded
--    user_agent. DEFINER because anon cannot SELECT feedback to count it.
CREATE OR REPLACE FUNCTION public.enforce_feedback_caller_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  per_hour CONSTANT INTEGER := 10;
  per_day  CONSTANT INTEGER := 30;
  n_hour   INTEGER;
  n_day    INTEGER;
BEGIN
  NEW.created_at := now();
  NEW.user_agent := left(NEW.user_agent, 500);

  PERFORM pg_advisory_xact_lock(hashtext('kyts:feedback:' || coalesce(NEW.user_id::text, 'anon')));
  SELECT count(*) FILTER (WHERE created_at > now() - INTERVAL '1 hour'), count(*)
    INTO n_hour, n_day
  FROM feedback
  WHERE user_id IS NOT DISTINCT FROM NEW.user_id AND created_at > now() - INTERVAL '1 day';
  IF n_hour >= per_hour OR n_day >= per_day THEN
    RAISE EXCEPTION 'rate limit: feedback (% in 1 h, % in 24 h)', n_hour, n_day
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_feedback_caller_guard ON feedback;
CREATE TRIGGER trg_feedback_caller_guard
  BEFORE INSERT ON feedback
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_feedback_caller_guard();

-- 5. display_name: same limit as the ProfileDrawer input (maxLength 32).
ALTER TABLE public.user_profiles DROP CONSTRAINT IF EXISTS user_profiles_display_name_len;
ALTER TABLE public.user_profiles ADD CONSTRAINT user_profiles_display_name_len
  CHECK (display_name IS NULL OR char_length(display_name) <= 32);
