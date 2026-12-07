-- Platform-user self-registration (DSH-02.2).
--
-- 1. One new `source` value, no new column and no new table.
--
--    A plugin user who holds a valid Buntu token (or a client-token-gated platform-identity header)
--    but has never been entered into `sfoa_platform_user` can now create their own row on first
--    access to the standard-scenario surface. The row is deliberately unclassified
--    (`business_unit_api = NULL`), so it sees only the always-visible scenarios until an operator
--    assigns a business unit in the Console — RunAI business units and MCP business units are not
--    the same vocabulary, so nothing here could be matched automatically.
--
--    MANUAL          created in the Admin Console「用户与事业体」page
--    ROUTE_AUTO      created automatically when an operator binds an identity route for an unseen user
--    ROUTE_BACKFILL  created by migration 020 from an identity route that already existed
--    SELF_REGISTERED created by the plugin itself through POST /api/dsh/platform-users/register
--
-- 2. `source` is VARCHAR(16) with `ascii_bin`; `SELF_REGISTERED` is 15 characters, so the column
--    width is unchanged. Only the CHECK constraint has to admit the new value.
--
-- 3. `DROP CHECK` is the MySQL 8.0.16+ spelling and the Control Plane baseline is MySQL 8.x
--    (8.0.30 local, 8.0.39 on the test server), so it is used directly. `DROP CONSTRAINT` is the
--    same statement under an older name and would only be needed below 8.0.16.
--
-- 4. Nothing is backfilled: previously auto-created rows keep the source they were written with,
--    and an existing row is never rewritten by the new endpoint.
ALTER TABLE sfoa_platform_user
  DROP CHECK chk_sfoa_platform_user_source;

ALTER TABLE sfoa_platform_user
  ADD CONSTRAINT chk_sfoa_platform_user_source
  CHECK (source IN ('MANUAL', 'ROUTE_AUTO', 'ROUTE_BACKFILL', 'SELF_REGISTERED'));
