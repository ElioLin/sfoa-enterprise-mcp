-- Business units and the platform-user registry (DSH-02).
--
-- 1. Two registers, not two user directories.
--
--    `sfoa_identity_route` answers one question only: which Salesforce account does this platform
--    user run as. It stays untouched here, and it must not grow a business-unit column: the moment
--    the same person's business unit has two sources, a disagreement has no arbiter.
--
--    `sfoa_platform_user` answers a different question: who is this person, which business unit do
--    they belong to, and are they allowed to use the platform at all. It is a superset of the
--    route table, not a parallel one. A Salesforce user is expected to have a row here; a
--    non-Salesforce user has ONLY a row here and deliberately no route, no credential and no CRM
--    account. Neither register grants anything on behalf of the other.
--
-- 2. `business_unit_api` is the only matching key; `label` is presentation.
--
--    The DSH plugin and every visibility decision compare on the API code, so renaming a business
--    unit (label) can never silently revoke or grant access. For that reason the column is
--    utf8mb4_0900_as_cs, exactly like `sfoa_identity_route.platform_user_id`: 'crm' and 'CRM' are
--    different identifiers, and an operator who types a different case is told so instead of
--    being quietly matched to somebody else's scenarios.
--
-- 3. `sfoa_platform_user.business_unit_api` is nullable on purpose.
--
--    NULL means "registered but not yet classified". That user resolves to no business unit and
--    therefore sees only the always-visible scenarios. Making it NOT NULL would force a value on
--    the backfill rows below that nobody could have known, and the honest state is "unknown".
--
-- 4. Backfill keeps today's behaviour exactly.
--
--    Every existing route holder becomes a platform user with source 'ROUTE_BACKFILL' and a NULL
--    business unit. Without this the new visibility rule would classify every current user as
--    unregistered on the first deploy. The `ON DUPLICATE KEY UPDATE` clause is a deliberate no-op: a
--    rerun after a partial crash must never overwrite a name an operator has since corrected.
--
--    Both sides of that no-op must be table-qualified. `INSERT ... SELECT` puts the source table in
--    scope alongside the target, and `sfoa_identity_route` has its own `id` and `platform_user_id`,
--    so an unqualified column is genuinely ambiguous to MySQL (ER_NON_UNIQ_ERROR 1052) rather than
--    meaning "the row being inserted".
--
-- 5. `source` records who created the row, so auto-created rows can be audited and cleaned up.
--
--    MANUAL      created in the Admin Console「用户与事业体」page
--    ROUTE_AUTO  created automatically when an operator adds an identity route for an unseen user
--    ROUTE_BACKFILL created by this migration from an existing identity route
CREATE TABLE IF NOT EXISTS sfoa_business_unit (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  business_unit_api VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_cs NOT NULL
    COMMENT '事业体编码，权限匹配唯一键，创建后不可修改',
  label VARCHAR(128) NOT NULL COMMENT '展示名称，可随时修改，不参与权限匹配',
  enabled BOOLEAN NOT NULL DEFAULT TRUE COMMENT '停用后不再出现在场景范围下拉与可见性匹配中',
  remark VARCHAR(512) NULL,
  row_version BIGINT UNSIGNED NOT NULL DEFAULT 1,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  CONSTRAINT uq_sfoa_business_unit_api UNIQUE (business_unit_api),
  CONSTRAINT chk_sfoa_business_unit_version CHECK (row_version >= 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE INDEX idx_sfoa_business_unit_enabled ON sfoa_business_unit (enabled, business_unit_api);

CREATE TABLE IF NOT EXISTS sfoa_platform_user (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  platform_user_id VARCHAR(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_cs NOT NULL
    COMMENT '平台用户编号，与身份路由共用同一外部标识',
  user_name VARCHAR(128) NOT NULL COMMENT '姓名，仅展示，不作匹配',
  business_unit_api VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_cs NULL
    COMMENT '所属事业体，NULL 表示已建档未归类，只能看到全员可见场景',
  enabled BOOLEAN NOT NULL DEFAULT TRUE COMMENT '停用后该用户在 DSH 侧视为未认证',
  source VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'MANUAL'
    COMMENT 'MANUAL / ROUTE_AUTO / ROUTE_BACKFILL',
  remark VARCHAR(512) NULL,
  row_version BIGINT UNSIGNED NOT NULL DEFAULT 1,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  CONSTRAINT uq_sfoa_platform_user_id UNIQUE (platform_user_id),
  CONSTRAINT chk_sfoa_platform_user_version CHECK (row_version >= 1),
  CONSTRAINT chk_sfoa_platform_user_source CHECK (source IN ('MANUAL', 'ROUTE_AUTO', 'ROUTE_BACKFILL')),
  CONSTRAINT fk_sfoa_platform_user_business_unit FOREIGN KEY (business_unit_api)
    REFERENCES sfoa_business_unit (business_unit_api) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE INDEX idx_sfoa_platform_user_business_unit
  ON sfoa_platform_user (business_unit_api, enabled, platform_user_id);

INSERT INTO sfoa_platform_user (platform_user_id, user_name, business_unit_api, enabled, source)
SELECT r.platform_user_id, r.user_name, NULL, r.enabled, 'ROUTE_BACKFILL'
FROM sfoa_identity_route r
WHERE r.platform_user_id <> ''
ON DUPLICATE KEY UPDATE sfoa_platform_user.platform_user_id = sfoa_platform_user.platform_user_id;
