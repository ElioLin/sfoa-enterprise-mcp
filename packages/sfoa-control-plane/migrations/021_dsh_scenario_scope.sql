-- Scenario visibility scope (DSH-02).
--
-- 1. `scope_mode` is a two-value lifecycle field, written as VARCHAR + CHECK rather than ENUM to
--    match `status` in 018: the published contract has exactly two values, an unknown value can
--    never be written, and adding a third mode later is a contract change rather than a silent
--    enum widening.
--
--    ALL        visible to every authenticated user, including users with no business unit and
--               users not present in sfoa_platform_user at all
--    RESTRICTED visible only when the caller matches one of the scenario's business units or is
--               named explicitly in crm_dsh_scenario_users
--
--    DEFAULT 'ALL' is not cosmetic. Every row that exists when this migration runs was published
--    under the old unconditional contract, so ALL preserves the exact behaviour operators
--    configured. Tightening to RESTRICTED is an explicit, per-scenario decision.
--
--    The range fields are additionally mirrored into `scenario_payload` by the service layer, the
--    same way `businessSystem` is: the plugin's pick() reads the payload copy first, while the
--    column is what the server filters and counts on. The column is authoritative when they
--    disagree.
--
-- 2. crm_dsh_scenario_business_units is the many-to-many grant of a scenario to business units.
--
--    It carries a foreign key to sfoa_business_unit on purpose: a grant that names a business unit
--    which does not exist can never be satisfied, so it must not be storable. ON DELETE RESTRICT
--    means an operator cannot delete a business unit that is still granting scenarios, which is
--    the intended failure — reassign the scenarios first.
--
-- 3. crm_dsh_scenario_users is the explicit per-person allow-list and deliberately has NO foreign
--    key to sfoa_platform_user.
--
--    An allow-list entry is an additional grant for a person who may not be registered yet; the
--    visibility check compares the authenticated platform user id directly and never requires a
--    registry row to exist. Enforcing a foreign key here would turn "share this scenario with
--    Alice before her profile is created" into an error, and would leave the plugin able to read a
--    grant the server refuses to store. Orphan rows are bounded by ON DELETE CASCADE when the
--    scenario itself is physically removed.
CREATE TABLE IF NOT EXISTS crm_dsh_scenario_business_units (
  scenario_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '关联的标准场景 ID',
  business_unit_api VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_cs NOT NULL COMMENT '被授权的事业体编码',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT pk_crm_dsh_scenario_business_units PRIMARY KEY (scenario_id, business_unit_api),
  CONSTRAINT fk_crm_dsh_scenario_bu_scenario FOREIGN KEY (scenario_id)
    REFERENCES crm_dsh_standard_scenarios (scenario_id) ON DELETE CASCADE,
  CONSTRAINT fk_crm_dsh_scenario_bu_unit FOREIGN KEY (business_unit_api)
    REFERENCES sfoa_business_unit (business_unit_api) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE INDEX idx_crm_dsh_scenario_bu_unit
  ON crm_dsh_scenario_business_units (business_unit_api, scenario_id);

CREATE TABLE IF NOT EXISTS crm_dsh_scenario_users (
  scenario_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '关联的标准场景 ID',
  platform_user_id VARCHAR(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_cs NOT NULL COMMENT '被单独放行的平台用户编号',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT pk_crm_dsh_scenario_users PRIMARY KEY (scenario_id, platform_user_id),
  CONSTRAINT fk_crm_dsh_scenario_user_scenario FOREIGN KEY (scenario_id)
    REFERENCES crm_dsh_standard_scenarios (scenario_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE INDEX idx_crm_dsh_scenario_users_user
  ON crm_dsh_scenario_users (platform_user_id, scenario_id);

ALTER TABLE crm_dsh_standard_scenarios
  ADD COLUMN scope_mode VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'ALL'
    COMMENT 'ALL 全员可见 / RESTRICTED 仅授权事业体与白名单可见' AFTER business_system;

ALTER TABLE crm_dsh_standard_scenarios
  ADD CONSTRAINT chk_crm_dsh_scenario_scope_mode CHECK (scope_mode IN ('ALL', 'RESTRICTED'));
