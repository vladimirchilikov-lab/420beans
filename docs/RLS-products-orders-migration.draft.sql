-- =====================================================================
-- DRAFT ONLY — NOT EXECUTABLE AS-IS. NOTHING HAS BEEN RUN.
-- RLS migration proposal for public.products + public.orders (420 Beans).
--
-- REQUIRED FIRST (read-only, on production + staging):
--   1. Backup (pg_dump) + snapshot pg_class.relrowsecurity,
--      pg_class.relforcerowsecurity, pg_policies, grants (table + column).
--   2. List EVERY existing policy. Because permissive policies are OR-ed,
--      a new restrictive policy does not remove an existing `USING (true)`.
--   3. Confirm exact schema, real policy names, consumers, and that
--      `service_role` server-side processes have what they need.
--   4. See docs/RLS-products-orders-plan.md.
--
-- This draft deliberately DOES NOT drop or alter unknown policies/grants.
-- Fill in reviewed policy names + exact `REVOKE`/`GRANT` statements in a
-- separate, reviewed migration. Do not paste secrets.
-- =====================================================================

BEGIN;

-- ── Products: public read-only; writes only via trusted server ─────────
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;

CREATE POLICY products_public_read
  ON public.products
  FOR SELECT
  TO anon, authenticated
  USING (true);        -- narrow e.g. USING (active = true) ONLY if `active`
                       -- is confirmed to exist; optionally replace `true`
                       -- column restriction with REVOKE + targeted GRANTs.

-- If any confirmed permissive policy would OR-open more access, remove it:
-- DROP POLICY "<confirmed-policy-name>" ON public.products;

-- If an `active`/`published` column exists, prefer:
--   USING (active = true)   -- only after confirming the column name

-- Column-level minimization (fill exact names after inspecting schema):
-- REVOKE SELECT ON TABLE public.products FROM anon, authenticated;
-- GRANT SELECT (
--   id, name, description, price, price_500, price_1000, image_url,
--   category, badge, roast, stripe_link
-- ) ON TABLE public.products TO anon, authenticated;

-- No INSERT / UPDATE / DELETE policies for anon / authenticated.

COMMIT;

BEGIN;

-- ── Orders: no access for anon / authenticated ──────────────────────────
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.orders FROM anon;
REVOKE ALL ON TABLE public.orders FROM authenticated;

-- Remove ONLY confirmed permissive policies after listing them:
-- DROP POLICY "<confirmed-policy-name>" ON public.orders;

-- No SELECT/INSERT/UPDATE/DELETE policy for anon/authenticated.
-- server-side `service_role` (webhook insert, admin read/update, order
-- status check) must have what it needs; verify, don't assume.

COMMIT;

-- ── ROLLBACK (template; restore from verified snapshot) ────────────────
-- BEGIN;
--   DROP POLICY IF EXISTS products_public_read ON public.products;
--   -- restore exactly the policies removed by this migration (saved SQL)
--   -- restore exactly the grants revoked by this migration (GRANT ...)
--   -- ALTER TABLE public.products DISABLE ROW LEVEL SECURITY;   -- emergency
--   -- ALTER TABLE public.orders   DISABLE ROW LEVEL SECURITY;   -- emergency
-- COMMIT;
