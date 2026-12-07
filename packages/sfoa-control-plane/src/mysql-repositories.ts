import { sql, type Kysely, type Selectable, type Transaction } from 'kysely';
import {
  createSalesforceIdentityRoute,
  type IdentityRepository as RuntimeIdentityRepository,
  type SalesforceIdentityRoute,
} from '@sfoa/identity-runtime';
import {
  diagnosticVerificationStatusSchema,
  DSH_SCENARIO_SCOPE_MODES,
  DSH_SCENARIO_STATUSES,
  dshScenarioDownloadPath,
  freezeSnapshot,
  managedDmlFieldStrategySchema,
  normalizeSalesforceUsername,
  PLATFORM_USER_SOURCES,
  RUNTIME_SETTING_KEYS,
  type AttachmentStagingRecord,
  type BusinessUnitRecord,
  type DiagnosticConfigRecord,
  type DmlPolicyRecord,
  type DshScenarioAttachmentMeta,
  type DshScenarioFileContentRecord,
  type DshScenarioFileMetaRecord,
  type DshScenarioScopeMode,
  type DshStandardScenarioRecord,
  type IdentityCredentialRecord,
  type IdentityRouteRecord,
  type ManagedDmlFieldRuleRecord,
  type Page,
  type PlatformUserRecord,
  type PlatformUserSource,
  type RequestPolicySnapshot,
  type RuntimeDiscoveryPolicySnapshot,
  type RuntimeSettingKey,
  type RuntimeSettingRecord,
  type ToolControlRecord,
  type TotalPage,
} from './contracts.js';
import {
  DSH_SCENARIO_DEFAULT_BUSINESS_SYSTEM,
  readDshBusinessSystem,
  readDshPayloadBusinessSystem,
} from './dsh-scenario-contracts.js';
import { ControlPlaneError, toControlPlaneError } from './errors.js';
import type {
  AttachmentStagingCreateInput,
  AttachmentStagingRepository,
  BusinessUnitCreateInput,
  BusinessUnitRepository,
  BusinessUnitUpdateInput,
  ControlPlaneRepositories,
  ControlPlaneRepositoriesWithAuditTrace,
  DiagnosticConfigRepository,
  DiagnosticConfigWriteInput,
  DmlPolicyCreateInput,
  DmlPolicyRepository,
  DmlPolicyUpdateInput,
  DshScenarioCreateInput,
  DshScenarioFileInsert,
  DshScenarioRepository,
  DshScenarioScopeInput,
  DshScenarioUpdatePatch,
  DshScenarioVisibilityFilter,
  IdentityRouteCreateInput,
  IdentityCredentialCreateInput,
  IdentityCredentialRepository,
  IdentityRouteRepository,
  IdentityRouteUpdateInput,
  IdentityRouteListOptions,
  ListOptions,
  ManagedDmlFieldRuleCreateInput,
  ManagedDmlFieldRuleRepository,
  ManagedDmlFieldRuleUpdateInput,
  PlatformUserCreateInput,
  PlatformUserListOptions,
  PlatformUserRepository,
  PlatformUserUpdateInput,
  RuntimeSettingRepository,
  ToolControlRepository,
  ToolControlWriteInput,
} from './repositories.js';
import { MySqlAuditRepository } from './mysql-audit-repository.js';
// 保留旧模块路径的导出兼容；实现本身已按 Audit 领域拆分到独立文件。
export { MySqlAuditRepository };
import type { ControlPlaneDatabase } from './schema.js';
import type {
  AttachmentStagingTable,
  BusinessUnitTable,
  DiagnosticConfigTable,
  DmlPolicyTable,
  DmlManagedFieldRuleTable,
  DshScenarioBusinessUnitTable,
  DshScenarioFileTable,
  DshScenarioUserTable,
  DshStandardScenarioTable,
  IdentityRouteTable,
  IdentityCredentialTable,
  PlatformUserTable,
  RuntimeSettingTable,
  ToolControlTable,
} from './schema.js';

type Executor = Kysely<ControlPlaneDatabase> | Transaction<ControlPlaneDatabase>;

export class MySqlIdentityRouteRepository implements IdentityRouteRepository {
  public constructor(private readonly database: Executor) {}

  public async list(options: IdentityRouteListOptions): Promise<TotalPage<IdentityRouteRecord>> {
    const keyword = options.keyword?.trim();
    const condition = keyword ? identityRouteKeywordCondition(keyword) : undefined;
    let rowsQuery = this.database.selectFrom('sfoa_identity_route').selectAll();
    let countQuery = this.database.selectFrom('sfoa_identity_route').select(sql<string>`COUNT(*)`.as('count'));
    if (condition) {
      rowsQuery = rowsQuery.where(condition);
      countQuery = countQuery.where(condition);
    }
    const [rows, count] = await Promise.all([
      rowsQuery.orderBy('platform_user_id').orderBy('id').limit(options.limit).offset(options.offset).execute(),
      countQuery.executeTakeFirstOrThrow(),
    ]);
    const items = Object.freeze(rows.map(mapIdentityRoute));
    const total = Number(count.count);
    const hasMore = options.offset + items.length < total;
    return Object.freeze({
      items,
      total,
      limit: options.limit,
      offset: options.offset,
      count: items.length,
      hasMore,
      nextOffset: hasMore ? options.offset + items.length : null,
    });
  }

  public async countActive(): Promise<number> {
    const row = await this.database.selectFrom('sfoa_identity_route')
      .select(sql<string>`COUNT(*)`.as('count')).where('enabled', '=', 1).executeTakeFirstOrThrow();
    return Number(row.count);
  }

  public async getById(id: string): Promise<IdentityRouteRecord | undefined> {
    const row = await this.database.selectFrom('sfoa_identity_route').selectAll().where('id', '=', id).executeTakeFirst();
    return row ? mapIdentityRoute(row) : undefined;
  }

  public async getByPlatformUserId(platformUserId: string): Promise<IdentityRouteRecord | undefined> {
    const row = await this.database.selectFrom('sfoa_identity_route').selectAll()
      .where('platform_user_id', '=', platformUserId).executeTakeFirst();
    return row ? mapIdentityRoute(row) : undefined;
  }

  public async findActiveByPlatformUserId(platformUserId: string): Promise<IdentityRouteRecord | undefined> {
    const row = await this.database.selectFrom('sfoa_identity_route').selectAll()
      .where('platform_user_id', '=', platformUserId).where('enabled', '=', 1).executeTakeFirst();
    return row ? mapIdentityRoute(row) : undefined;
  }

  public async listActiveSalesforceUsernames(): Promise<readonly string[]> {
    const rows = await this.database.selectFrom('sfoa_identity_route').select('salesforce_username')
      .where('enabled', '=', 1).orderBy('salesforce_username').execute();
    return Object.freeze(rows.map((row) => row.salesforce_username));
  }

  public async create(input: IdentityRouteCreateInput): Promise<IdentityRouteRecord> {
    try {
      await this.database.insertInto('sfoa_identity_route').values({
        platform_user_id: input.platformUserId,
        user_name: input.userName,
        salesforce_username: input.salesforceUsername,
        enabled: input.enabled,
        can_manage_dsh_scenarios: input.canManageDshScenarios ?? false,
        remark: input.remark,
      }).executeTakeFirstOrThrow();
      const row = await this.database.selectFrom('sfoa_identity_route').selectAll()
        .where('platform_user_id', '=', input.platformUserId).executeTakeFirstOrThrow();
      return mapIdentityRoute(row);
    } catch (error) {
      throw mapWriteError(error, 'An identity route already exists for this platform user.');
    }
  }

  public async update(id: string, input: IdentityRouteUpdateInput): Promise<IdentityRouteRecord> {
    try {
      const result = await this.database.updateTable('sfoa_identity_route').set({
        platform_user_id: input.platformUserId,
        user_name: input.userName,
        salesforce_username: input.salesforceUsername,
        enabled: input.enabled,
        can_manage_dsh_scenarios: input.canManageDshScenarios,
        remark: input.remark,
        row_version: sql`row_version + 1`,
      }).where('id', '=', id).where('row_version', '=', input.rowVersion).executeTakeFirst();
      await assertOptimisticResult(result.numUpdatedRows, id, this);
      return (await this.getById(id)) as IdentityRouteRecord;
    } catch (error) {
      if (error instanceof ControlPlaneError) throw error;
      throw mapWriteError(error, 'An identity route already exists for this platform user.');
    }
  }

  public async disable(id: string, rowVersion: string): Promise<IdentityRouteRecord> {
    const current = await this.getById(id);
    if (!current) throw notFound('Identity route');
    return this.update(id, {
      platformUserId: current.platformUserId,
      userName: current.userName,
      salesforceUsername: current.salesforceUsername,
      enabled: false,
      canManageDshScenarios: current.canManageDshScenarios,
      remark: current.remark,
      rowVersion,
    });
  }

  public async delete(id: string, rowVersion: string): Promise<void> {
    const result = await this.database.deleteFrom('sfoa_identity_route')
      .where('id', '=', id).where('row_version', '=', rowVersion).executeTakeFirst();
    if (result.numDeletedRows > 0n) return;
    if (!(await this.getById(id))) throw notFound('Identity route');
    throw concurrentModification();
  }
}

export class MySqlIdentityCredentialRepository implements IdentityCredentialRepository {
  public constructor(private readonly database: Executor) {}

  public async getById(id: string): Promise<IdentityCredentialRecord | undefined> {
    const row = await this.database.selectFrom('sfoa_identity_credential').selectAll().where('id', '=', id).executeTakeFirst();
    return row ? mapIdentityCredential(row) : undefined;
  }

  public async getByTokenHash(tokenHash: string): Promise<IdentityCredentialRecord | undefined> {
    const row = await this.database.selectFrom('sfoa_identity_credential').selectAll()
      .where('token_hash', '=', tokenHash).executeTakeFirst();
    return row ? mapIdentityCredential(row) : undefined;
  }

  public async getActiveByRouteId(identityRouteId: string): Promise<IdentityCredentialRecord | undefined> {
    const rows = await this.database.selectFrom('sfoa_identity_credential').selectAll()
      .where('identity_route_id', '=', identityRouteId).where('status', '=', 'ACTIVE').limit(2).execute();
    if (rows.length > 1) {
      throw new ControlPlaneError(
        'MCP_CONTROL_PLANE_CONFIGURATION_INVALID',
        'An identity route has more than one active USER_BOUND credential.',
      );
    }
    return rows[0] ? mapIdentityCredential(rows[0]) : undefined;
  }

  public async listActiveByRouteIds(identityRouteIds: readonly string[]): Promise<readonly IdentityCredentialRecord[]> {
    if (identityRouteIds.length === 0) return Object.freeze([]);
    const rows = await this.database.selectFrom('sfoa_identity_credential').selectAll()
      .where('identity_route_id', 'in', [...identityRouteIds]).where('status', '=', 'ACTIVE')
      .orderBy('identity_route_id').execute();
    return Object.freeze(rows.map(mapIdentityCredential));
  }

  public async listByRouteId(identityRouteId: string): Promise<readonly IdentityCredentialRecord[]> {
    const rows = await this.database.selectFrom('sfoa_identity_credential').selectAll()
      .where('identity_route_id', '=', identityRouteId).orderBy('id', 'desc').execute();
    return Object.freeze(rows.map(mapIdentityCredential));
  }

  public async create(input: IdentityCredentialCreateInput): Promise<IdentityCredentialRecord> {
    try {
      const inserted = await this.database.insertInto('sfoa_identity_credential').values({
        identity_route_id: input.identityRouteId,
        credential_type: input.credentialType,
        token_hash: input.tokenHash,
        token_ciphertext: input.tokenCiphertext,
        token_last4: input.tokenLast4,
        status: 'ACTIVE',
        generated_at: input.generatedAt,
        last_used_at: null,
        revoked_at: null,
      }).executeTakeFirstOrThrow();
      if (inserted.insertId === undefined) {
        throw new ControlPlaneError('MCP_RUNTIME_CONTROL_PLANE_UNAVAILABLE', 'Credential persistence returned no identifier.');
      }
      return (await this.getById(inserted.insertId.toString())) as IdentityCredentialRecord;
    } catch (error) {
      throw mapWriteError(error, 'An active USER_BOUND credential already exists for this identity route.');
    }
  }

  public async revoke(id: string, rowVersion: string, revokedAt: Date): Promise<IdentityCredentialRecord> {
    const result = await this.database.updateTable('sfoa_identity_credential').set({
      status: 'REVOKED',
      token_ciphertext: null,
      revoked_at: revokedAt,
      row_version: sql`row_version + 1`,
    }).where('id', '=', id).where('row_version', '=', rowVersion).where('status', '=', 'ACTIVE').executeTakeFirst();
    if (result.numUpdatedRows === 0n) {
      if (!(await this.getById(id))) throw notFound('Identity credential');
      throw concurrentModification();
    }
    return (await this.getById(id)) as IdentityCredentialRecord;
  }

  public async markLastUsed(id: string, usedAt: Date): Promise<void> {
    await this.database.updateTable('sfoa_identity_credential')
      .set({ last_used_at: usedAt })
      .where('id', '=', id).where('status', '=', 'ACTIVE').executeTakeFirst();
  }

  public async deleteByRouteId(identityRouteId: string): Promise<void> {
    await this.database.deleteFrom('sfoa_identity_credential').where('identity_route_id', '=', identityRouteId).executeTakeFirst();
  }
}

export class MySqlIdentityRepository implements RuntimeIdentityRepository {
  private readonly routes: MySqlIdentityRouteRepository;
  public constructor(database: Executor) {
    this.routes = new MySqlIdentityRouteRepository(database);
  }

  public async findByPlatformUserId(platformUserId: string): Promise<SalesforceIdentityRoute | undefined> {
    const route = await this.routes.findActiveByPlatformUserId(platformUserId);
    return route
      ? createSalesforceIdentityRoute({
          platformUserId: route.platformUserId,
          salesforceUsername: route.salesforceUsername,
          credentialProfile: 'sfoa-shared-jwt',
          connectionRole: 'USER',
          aliases: [],
        })
      : undefined;
  }
}

export class MySqlToolControlRepository implements ToolControlRepository {
  public constructor(private readonly database: Executor) {}

  public async list(options: ListOptions): Promise<Page<ToolControlRecord>> {
    const rows = await this.database.selectFrom('sfoa_tool_control').selectAll()
      .orderBy('tool_name').limit(options.limit + 1).offset(options.offset).execute();
    return page(rows.map(mapTool), options);
  }

  public async countEnabled(): Promise<number> {
    const row = await this.database.selectFrom('sfoa_tool_control')
      .select(sql<string>`COUNT(*)`.as('count')).where('enabled', '=', 1).executeTakeFirstOrThrow();
    return Number(row.count);
  }

  public async getByName(toolName: string): Promise<ToolControlRecord | undefined> {
    const row = await this.database.selectFrom('sfoa_tool_control').selectAll().where('tool_name', '=', toolName).executeTakeFirst();
    return row ? mapTool(row) : undefined;
  }

  public async listEnabledNames(): Promise<readonly string[]> {
    const rows = await this.database.selectFrom('sfoa_tool_control').select('tool_name')
      .where('enabled', '=', 1).orderBy('tool_name').execute();
    return Object.freeze(rows.map((row) => row.tool_name));
  }

  public async createIfAbsent(toolName: string, enabled: boolean, remark: string | null): Promise<ToolControlRecord> {
    await this.database.insertInto('sfoa_tool_control').values({ tool_name: toolName, enabled, remark })
      .ignore().executeTakeFirst();
    return (await this.getByName(toolName)) as ToolControlRecord;
  }

  public async update(toolName: string, input: ToolControlWriteInput): Promise<ToolControlRecord> {
    const current = await this.getByName(toolName);
    if (!current) throw notFound('Tool control');
    if (!input.rowVersion) {
      throw new ControlPlaneError('MCP_ADMIN_INPUT_INVALID', 'rowVersion is required to update Tool control.');
    }
    const result = await this.database.updateTable('sfoa_tool_control').set({
      enabled: input.enabled,
      remark: input.remark,
      row_version: sql`row_version + 1`,
    }).where('tool_name', '=', toolName).where('row_version', '=', input.rowVersion).executeTakeFirst();
    if (result.numUpdatedRows === 0n) throw concurrentModification();
    return (await this.getByName(toolName)) as ToolControlRecord;
  }
}

export class MySqlDmlPolicyRepository implements DmlPolicyRepository {
  public constructor(private readonly database: Executor) {}

  public async list(options: ListOptions): Promise<Page<DmlPolicyRecord>> {
    const rows = await this.database.selectFrom('sfoa_dml_policy').selectAll()
      .orderBy('object_api_name').limit(options.limit + 1).offset(options.offset).execute();
    return page(rows.map(mapDml), options);
  }

  public async countEnabled(): Promise<number> {
    const row = await this.database.selectFrom('sfoa_dml_policy')
      .select(sql<string>`COUNT(*)`.as('count')).where('enabled', '=', 1).executeTakeFirstOrThrow();
    return Number(row.count);
  }

  public async getById(id: string): Promise<DmlPolicyRecord | undefined> {
    const row = await this.database.selectFrom('sfoa_dml_policy').selectAll().where('id', '=', id).executeTakeFirst();
    return row ? mapDml(row) : undefined;
  }

  public async getByObjectApiName(objectApiName: string): Promise<DmlPolicyRecord | undefined> {
    const row = await this.database.selectFrom('sfoa_dml_policy').selectAll()
      .where('object_api_name', '=', objectApiName).executeTakeFirst();
    return row ? mapDml(row) : undefined;
  }

  public async listEnabled(): Promise<readonly DmlPolicyRecord[]> {
    const rows = await this.database.selectFrom('sfoa_dml_policy').selectAll()
      .where('enabled', '=', 1).orderBy('object_api_name').execute();
    return Object.freeze(rows.map(mapDml));
  }

  public async create(input: DmlPolicyCreateInput): Promise<DmlPolicyRecord> {
    try {
      await this.database.insertInto('sfoa_dml_policy').values({
        object_api_name: input.objectApiName,
        allow_create: input.allowCreate,
        allow_update: input.allowUpdate,
        attachment_enabled: input.attachmentEnabled,
        enabled: input.enabled,
        remark: input.remark,
      }).executeTakeFirstOrThrow();
      const row = await this.database.selectFrom('sfoa_dml_policy').selectAll()
        .where('object_api_name', '=', input.objectApiName).executeTakeFirstOrThrow();
      return mapDml(row);
    } catch (error) {
      throw mapWriteError(error, 'A DML policy already exists for this Salesforce object.');
    }
  }

  public async update(id: string, input: DmlPolicyUpdateInput): Promise<DmlPolicyRecord> {
    try {
      const result = await this.database.updateTable('sfoa_dml_policy').set({
        object_api_name: input.objectApiName,
        allow_create: input.allowCreate,
        allow_update: input.allowUpdate,
        attachment_enabled: input.attachmentEnabled,
        enabled: input.enabled,
        remark: input.remark,
        row_version: sql`row_version + 1`,
      }).where('id', '=', id).where('row_version', '=', input.rowVersion).executeTakeFirst();
      if (result.numUpdatedRows === 0n) {
        if (!(await this.getById(id))) throw notFound('DML policy');
        throw concurrentModification();
      }
      return (await this.getById(id)) as DmlPolicyRecord;
    } catch (error) {
      if (error instanceof ControlPlaneError) throw error;
      throw mapWriteError(error, 'A DML policy already exists for this Salesforce object.');
    }
  }

  public async disable(id: string, rowVersion: string): Promise<DmlPolicyRecord> {
    const current = await this.getById(id);
    if (!current) throw notFound('DML policy');
    return this.update(id, { ...current, enabled: false, rowVersion });
  }
}

export class MySqlManagedDmlFieldRuleRepository implements ManagedDmlFieldRuleRepository {
  public constructor(private readonly database: Executor) {}

  public async listByDmlPolicyId(dmlPolicyId: string, options: ListOptions): Promise<Page<ManagedDmlFieldRuleRecord>> {
    const rows = await this.database.selectFrom('sfoa_dml_managed_field_rule').selectAll()
      .where('dml_policy_id', '=', dmlPolicyId)
      .orderBy('target_field_api_name').orderBy('id')
      .limit(options.limit + 1).offset(options.offset).execute();
    return page(rows.map(mapManagedDmlFieldRule), options);
  }

  public async getById(id: string): Promise<ManagedDmlFieldRuleRecord | undefined> {
    const row = await this.database.selectFrom('sfoa_dml_managed_field_rule').selectAll()
      .where('id', '=', id).executeTakeFirst();
    return row ? mapManagedDmlFieldRule(row) : undefined;
  }

  public async listEnabledByDmlPolicyIds(dmlPolicyIds: readonly string[]): Promise<readonly ManagedDmlFieldRuleRecord[]> {
    if (dmlPolicyIds.length === 0) return Object.freeze([]);
    const rows = await this.database.selectFrom('sfoa_dml_managed_field_rule').selectAll()
      .where('dml_policy_id', 'in', [...dmlPolicyIds]).where('enabled', '=', 1)
      .orderBy('dml_policy_id').orderBy('target_field_api_name').orderBy('id').execute();
    return Object.freeze(rows.map(mapManagedDmlFieldRule));
  }

  public async create(input: ManagedDmlFieldRuleCreateInput): Promise<ManagedDmlFieldRuleRecord> {
    try {
      const result = await this.database.insertInto('sfoa_dml_managed_field_rule').values({
        dml_policy_id: input.dmlPolicyId,
        target_field_api_name: input.targetFieldApiName,
        strategy: input.strategy,
        apply_on_create: input.applyOnCreate,
        apply_on_update: input.applyOnUpdate,
        lookup_object_api_name: input.lookupObjectApiName,
        lookup_match_field_api_name: input.lookupMatchFieldApiName,
        enabled: input.enabled,
        remark: input.remark,
      }).executeTakeFirstOrThrow();
      return (await this.getById(String(result.insertId))) as ManagedDmlFieldRuleRecord;
    } catch (error) {
      throw mapWriteError(error, '该字段已配置 MCP 托管规则。');
    }
  }

  public async update(id: string, input: ManagedDmlFieldRuleUpdateInput): Promise<ManagedDmlFieldRuleRecord> {
    try {
      const result = await this.database.updateTable('sfoa_dml_managed_field_rule').set({
        target_field_api_name: input.targetFieldApiName,
        strategy: input.strategy,
        apply_on_create: input.applyOnCreate,
        apply_on_update: input.applyOnUpdate,
        lookup_object_api_name: input.lookupObjectApiName,
        lookup_match_field_api_name: input.lookupMatchFieldApiName,
        enabled: input.enabled,
        remark: input.remark,
        row_version: sql`row_version + 1`,
      }).where('id', '=', id).where('row_version', '=', input.rowVersion).executeTakeFirst();
      if (result.numUpdatedRows === 0n) {
        if (!(await this.getById(id))) throw notFound('Managed DML field rule');
        throw concurrentModification();
      }
      return (await this.getById(id)) as ManagedDmlFieldRuleRecord;
    } catch (error) {
      if (error instanceof ControlPlaneError) throw error;
      throw mapWriteError(error, '该字段已配置 MCP 托管规则。');
    }
  }

  public async disable(id: string, rowVersion: string): Promise<ManagedDmlFieldRuleRecord> {
    const current = await this.getById(id);
    if (!current) throw notFound('Managed DML field rule');
    return this.update(id, { ...current, enabled: false, rowVersion });
  }

  public async delete(id: string, rowVersion: string): Promise<void> {
    const result = await this.database.deleteFrom('sfoa_dml_managed_field_rule')
      .where('id', '=', id).where('row_version', '=', rowVersion).executeTakeFirst();
    if (result.numDeletedRows === 0n) {
      if (!(await this.getById(id))) throw notFound('Managed DML field rule');
      throw concurrentModification();
    }
  }
}

export class MySqlDiagnosticConfigRepository implements DiagnosticConfigRepository {
  public constructor(private readonly database: Executor) {}

  public async get(): Promise<DiagnosticConfigRecord | undefined> {
    const row = await this.database.selectFrom('sfoa_diagnostic_config').selectAll().where('id', '=', '1').executeTakeFirst();
    return row ? mapDiagnostic(row) : undefined;
  }

  public async upsert(input: DiagnosticConfigWriteInput): Promise<DiagnosticConfigRecord> {
    const current = await this.get();
    if (!current) {
      await this.database.insertInto('sfoa_diagnostic_config').values({
        id: '1',
        salesforce_username: input.salesforceUsername,
        enabled: input.enabled,
        verification_status: 'NOT_VERIFIED',
        last_verified_at: null,
        last_error_code: null,
        last_error_message_safe: null,
        test_metadata_type: input.testMetadataType,
        test_metadata_full_name: input.testMetadataFullName,
      }).executeTakeFirstOrThrow();
      return (await this.get()) as DiagnosticConfigRecord;
    }
    if (!input.rowVersion) throw concurrentModification();
    const result = await this.database.updateTable('sfoa_diagnostic_config').set({
      salesforce_username: input.salesforceUsername,
      enabled: input.enabled,
      verification_status: 'NOT_VERIFIED',
      last_verified_at: null,
      last_error_code: null,
      last_error_message_safe: null,
      test_metadata_type: input.testMetadataType,
      test_metadata_full_name: input.testMetadataFullName,
      row_version: sql`row_version + 1`,
    }).where('id', '=', '1').where('row_version', '=', input.rowVersion).executeTakeFirst();
    if (result.numUpdatedRows === 0n) throw concurrentModification();
    return (await this.get()) as DiagnosticConfigRecord;
  }

  public async recordVerification(input: Parameters<DiagnosticConfigRepository['recordVerification']>[0]): Promise<DiagnosticConfigRecord> {
    const result = await this.database.updateTable('sfoa_diagnostic_config').set({
      verification_status: input.status,
      last_verified_at: new Date(),
      last_error_code: input.errorCode,
      last_error_message_safe: input.errorMessageSafe,
      row_version: sql`row_version + 1`,
    }).where('id', '=', '1').where('row_version', '=', input.rowVersion).executeTakeFirst();
    if (result.numUpdatedRows === 0n) throw concurrentModification();
    return (await this.get()) as DiagnosticConfigRecord;
  }
}

export class MySqlRuntimeSettingRepository implements RuntimeSettingRepository {
  public constructor(private readonly database: Executor) {}

  public async list(): Promise<readonly RuntimeSettingRecord[]> {
    const rows = await this.database.selectFrom('sfoa_runtime_setting').selectAll().orderBy('setting_key').execute();
    return Object.freeze(rows.map(mapRuntimeSetting));
  }

  public async get(key: RuntimeSettingKey): Promise<RuntimeSettingRecord | undefined> {
    const row = await this.database.selectFrom('sfoa_runtime_setting').selectAll().where('setting_key', '=', key).executeTakeFirst();
    return row ? mapRuntimeSetting(row) : undefined;
  }

  public async upsert(key: RuntimeSettingKey, value: unknown, rowVersion?: string): Promise<RuntimeSettingRecord> {
    if (!RUNTIME_SETTING_KEYS.includes(key)) throw new ControlPlaneError('MCP_ADMIN_INPUT_INVALID', `Runtime setting ${key} is not allowed.`);
    const encoded = JSON.stringify(value);
    if (encoded === undefined || Buffer.byteLength(encoded, 'utf8') > 4096) {
      throw new ControlPlaneError('MCP_ADMIN_INPUT_INVALID', 'Runtime setting JSON must be at most 4096 bytes.');
    }
    const current = await this.get(key);
    if (!current) {
      await this.database.insertInto('sfoa_runtime_setting').values({ setting_key: key, setting_value_json: encoded }).executeTakeFirstOrThrow();
      return (await this.get(key)) as RuntimeSettingRecord;
    }
    if (!rowVersion) throw concurrentModification();
    const result = await this.database.updateTable('sfoa_runtime_setting').set({
      setting_value_json: encoded,
      row_version: sql`row_version + 1`,
    }).where('setting_key', '=', key).where('row_version', '=', rowVersion).executeTakeFirst();
    if (result.numUpdatedRows === 0n) throw concurrentModification();
    return (await this.get(key)) as RuntimeSettingRecord;
  }
}

export class MySqlAttachmentStagingRepository implements AttachmentStagingRepository {
  public constructor(private readonly database: Executor) {}

  public async create(input: AttachmentStagingCreateInput): Promise<AttachmentStagingRecord> {
    try {
      await this.database.insertInto('sfoa_attachment_staging').values({
        attachment_ref: input.attachmentRef,
        platform_user_id: input.platformUserId,
        source_channel: input.sourceChannel,
        run_id: input.runId,
        file_name: input.fileName,
        mime_type: input.mimeType,
        byte_size: input.byteSize,
        content_sha256: input.contentSha256,
        staged_path: input.stagedPath,
        state: 'STAGED',
        created_at: input.createdAt,
        expires_at: input.expiresAt,
      }).executeTakeFirstOrThrow();
    } catch (error) {
      throw mapWriteError(error, 'This attachment reference is already staged.');
    }
    const created = await this.getByRef(input.attachmentRef);
    if (!created) throw notFound('Attachment staging row');
    return created;
  }

  public async getByRef(attachmentRef: string): Promise<AttachmentStagingRecord | undefined> {
    const row = await this.database.selectFrom('sfoa_attachment_staging').selectAll()
      .where('attachment_ref', '=', attachmentRef).executeTakeFirst();
    return row ? mapAttachmentStaging(row) : undefined;
  }

  public async markConsumed(id: string, consumedAt: Date): Promise<void> {
    await this.database.updateTable('sfoa_attachment_staging')
      .set({ state: 'CONSUMED', consumed_at: consumedAt, failure_code: null })
      .where('id', '=', id).where('state', 'in', ['UPLOADING', 'OUTCOME_UNKNOWN']).executeTakeFirst();
  }

  public async claimUpload(id: string, platformUserId: string, now: Date): Promise<boolean> {
    const result = await this.database.updateTable('sfoa_attachment_staging')
      .set({ state: 'UPLOADING', failure_code: null })
      .where('id', '=', id).where('platform_user_id', '=', platformUserId)
      .where('state', 'in', ['STAGED', 'RETRYABLE']).where('expires_at', '>', now)
      .where('bytes_removed_at', 'is', null).executeTakeFirst();
    return result.numUpdatedRows === 1n;
  }

  public async releaseUpload(id: string): Promise<void> {
    await this.database.updateTable('sfoa_attachment_staging').set({ state: 'STAGED' })
      .where('id', '=', id).where('state', '=', 'UPLOADING').executeTakeFirst();
  }

  public async markFailed(id: string, failureCode: string, retryable = false): Promise<boolean> {
    const result = await this.database.updateTable('sfoa_attachment_staging')
      .set({ state: retryable ? 'RETRYABLE' : 'FAILED', failure_code: failureCode })
      .where('id', '=', id).where('state', 'in', ['STAGED', 'RETRYABLE', 'UPLOADING']).executeTakeFirst();
    return result.numUpdatedRows === 1n;
  }

  public async markOutcomeUnknown(id: string): Promise<void> {
    await this.database.updateTable('sfoa_attachment_staging')
      .set({ state: 'OUTCOME_UNKNOWN', failure_code: 'MCP_ATTACHMENT_OUTCOME_UNKNOWN' })
      .where('id', '=', id).where('state', '=', 'UPLOADING').executeTakeFirst();
  }

  public async markExpired(id: string, now: Date): Promise<boolean> {
    const result = await this.database.updateTable('sfoa_attachment_staging')
      .set({
        failure_code: sql`CASE WHEN state = 'UPLOADING' THEN 'MCP_ATTACHMENT_OUTCOME_UNKNOWN' ELSE failure_code END`,
        state: sql`CASE WHEN state = 'UPLOADING' THEN 'OUTCOME_UNKNOWN'
          WHEN state IN ('STAGED', 'RETRYABLE') THEN 'EXPIRED' ELSE state END`,
      })
      .where('id', '=', id).where('bytes_removed_at', 'is', null)
      .where((eb) => eb.or([eb('state', '!=', 'UPLOADING'), eb('expires_at', '<=', now)]))
      .executeTakeFirst();
    return result.numUpdatedRows === 1n;
  }

  public async markBytesRemoved(id: string, now: Date): Promise<void> {
    await this.database.updateTable('sfoa_attachment_staging').set({ bytes_removed_at: now })
      .where('id', '=', id).executeTakeFirst();
  }

  public async listExpired(now: Date, limit: number): Promise<readonly AttachmentStagingRecord[]> {
    const rows = await this.database.selectFrom('sfoa_attachment_staging').selectAll()
      .where('bytes_removed_at', 'is', null).where('expires_at', '<=', now)
      .orderBy('expires_at').orderBy('id').limit(limit).execute();
    return Object.freeze(rows.map(mapAttachmentStaging));
  }

  public async listStagedByOwner(platformUserId: string): Promise<readonly AttachmentStagingRecord[]> {
    const rows = await this.database.selectFrom('sfoa_attachment_staging').selectAll()
      .where('platform_user_id', '=', platformUserId).where('bytes_removed_at', 'is', null)
      .orderBy('id').execute();
    return Object.freeze(rows.map(mapAttachmentStaging));
  }

  public async deleteById(id: string): Promise<void> {
    await this.database.deleteFrom('sfoa_attachment_staging').where('id', '=', id).executeTakeFirst();
  }
}

/**
 * DSH standard scenarios and their preset attachment bytes (DSH-01).
 *
 * Every write is one statement per table and carries its own `version` / `revision`; the service
 * computed them under `getByIdForUpdate`. The only SQL-side arithmetic here is `updated_at`,
 * which MySQL maintains.
 */
export class MySqlDshScenarioRepository implements DshScenarioRepository {
  public constructor(private readonly database: Executor) {}

  public async listVisible(
    includeArchived: boolean,
    businessSystem?: string,
    visibility?: DshScenarioVisibilityFilter,
  ): Promise<readonly DshStandardScenarioRecord[]> {
    let query = this.database.selectFrom('crm_dsh_standard_scenarios').selectAll()
      .where('status', 'in', includeArchived ? ['PUBLISHED', 'ARCHIVED'] : ['PUBLISHED']);
    // The column is `utf8mb4_0900_ai_ci`, so `=` is already an exact, case-insensitive match and
    // `idx_crm_dsh_scenario_business_system` is still usable (a LOWER() wrapper would not be).
    if (businessSystem !== undefined) query = query.where('business_system', '=', businessSystem);
    if (visibility !== undefined) query = query.where(this.visibilityClause(visibility));
    const rows = await query.orderBy('updated_at', 'desc').orderBy('scenario_id').execute();
    return this.attachScopes(rows.map(mapDshScenario));
  }

  /**
   * The scope predicate, written as one SQL fragment rather than three chained Kysely calls.
   *
   * It is a single `OR` group so the optimiser can stop at the first matching branch, and it is
   * expressed against the outer table name because the two `EXISTS` subqueries correlate on it.
   * A caller with no business unit simply omits that branch: an `= NULL` comparison would never
   * match and would only cost a scan.
   */
  private visibilityClause(visibility: DshScenarioVisibilityFilter): ReturnType<typeof sql<boolean>> {
    return sql<boolean>`(
      crm_dsh_standard_scenarios.scope_mode = 'ALL'
      ${visibility.businessUnitApi === null
        ? sql``
        : sql`OR EXISTS (
            SELECT 1 FROM crm_dsh_scenario_business_units bu
            WHERE bu.scenario_id = crm_dsh_standard_scenarios.scenario_id
              AND bu.business_unit_api = ${visibility.businessUnitApi}
          )`}
      ${visibility.platformUserId === null
        ? sql``
        : sql`OR EXISTS (
            SELECT 1 FROM crm_dsh_scenario_users su
            WHERE su.scenario_id = crm_dsh_standard_scenarios.scenario_id
              AND su.platform_user_id = ${visibility.platformUserId}
          )`}
    )`;
  }

  /** Loads both grant tables for a batch of rows, so a list read stays two extra queries total. */
  private async attachScopes(
    records: readonly DshStandardScenarioRecord[],
  ): Promise<readonly DshStandardScenarioRecord[]> {
    if (records.length === 0) return Object.freeze([]);
    const scenarioIds = records.map((record) => record.scenarioId);
    const [unitRows, userRows] = await Promise.all([
      this.database.selectFrom('crm_dsh_scenario_business_units')
        .select(['scenario_id', 'business_unit_api'])
        .where('scenario_id', 'in', scenarioIds)
        .orderBy('business_unit_api')
        .execute(),
      this.database.selectFrom('crm_dsh_scenario_users')
        .select(['scenario_id', 'platform_user_id'])
        .where('scenario_id', 'in', scenarioIds)
        .orderBy('platform_user_id')
        .execute(),
    ]);
    const unitsByScenario = new Map<string, string[]>();
    for (const row of unitRows) {
      const list = unitsByScenario.get(row.scenario_id) ?? [];
      list.push(row.business_unit_api);
      unitsByScenario.set(row.scenario_id, list);
    }
    const usersByScenario = new Map<string, string[]>();
    for (const row of userRows) {
      const list = usersByScenario.get(row.scenario_id) ?? [];
      list.push(row.platform_user_id);
      usersByScenario.set(row.scenario_id, list);
    }
    return Object.freeze(records.map((record) => Object.freeze({
      ...record,
      businessUnitApis: Object.freeze(unitsByScenario.get(record.scenarioId) ?? []),
      allowedPlatformUserIds: Object.freeze(usersByScenario.get(record.scenarioId) ?? []),
    })));
  }

  public async listScopes(
    scenarioIds?: readonly string[],
  ): Promise<ReadonlyMap<string, DshScenarioScopeInput>> {
    const ids = scenarioIds === undefined ? undefined : [...scenarioIds];
    if (ids !== undefined && ids.length === 0) return new Map();
    let unitQuery = this.database.selectFrom('crm_dsh_scenario_business_units')
      .select(['scenario_id', 'business_unit_api']);
    let userQuery = this.database.selectFrom('crm_dsh_scenario_users')
      .select(['scenario_id', 'platform_user_id']);
    let modeQuery = this.database.selectFrom('crm_dsh_standard_scenarios')
      .select(['scenario_id', 'scope_mode']);
    if (ids !== undefined) {
      unitQuery = unitQuery.where('scenario_id', 'in', ids);
      userQuery = userQuery.where('scenario_id', 'in', ids);
      modeQuery = modeQuery.where('scenario_id', 'in', ids);
    }
    const [unitRows, userRows, modeRows] = await Promise.all([
      unitQuery.execute(),
      userQuery.execute(),
      modeQuery.execute(),
    ]);
    const pending = new Map<string, { mode: DshScenarioScopeMode; units: string[]; users: string[] }>();
    for (const row of modeRows) {
      const mode = DSH_SCENARIO_SCOPE_MODES.find((candidate) => candidate === row.scope_mode);
      if (!mode) {
        throw new ControlPlaneError(
          'MCP_CONTROL_PLANE_CONFIGURATION_INVALID',
          `Stored DSH standard scenario ${row.scenario_id} has an unsupported scope mode.`,
        );
      }
      pending.set(row.scenario_id, { mode, units: [], users: [] });
    }
    for (const row of unitRows) pending.get(row.scenario_id)?.units.push(row.business_unit_api);
    for (const row of userRows) pending.get(row.scenario_id)?.users.push(row.platform_user_id);
    const scopes = new Map<string, DshScenarioScopeInput>();
    for (const [scenarioId, entry] of pending) {
      scopes.set(scenarioId, Object.freeze({
        scopeMode: entry.mode,
        businessUnitApis: Object.freeze([...entry.units].sort()),
        allowedPlatformUserIds: Object.freeze([...entry.users].sort()),
      }));
    }
    return scopes;
  }

  public async listDeletedIds(): Promise<readonly string[]> {
    const rows = await this.database.selectFrom('crm_dsh_standard_scenarios').select('scenario_id')
      .where('status', '=', 'DELETED').orderBy('scenario_id').execute();
    return Object.freeze(rows.map((row) => row.scenario_id));
  }

  public async getById(scenarioId: string): Promise<DshStandardScenarioRecord | undefined> {
    const row = await this.database.selectFrom('crm_dsh_standard_scenarios').selectAll()
      .where('scenario_id', '=', scenarioId).executeTakeFirst();
    if (!row) return undefined;
    const [record] = await this.attachScopes([mapDshScenario(row)]);
    return record;
  }

  public async getByIdForUpdate(scenarioId: string): Promise<DshStandardScenarioRecord | undefined> {
    const row = await this.database.selectFrom('crm_dsh_standard_scenarios').selectAll()
      .where('scenario_id', '=', scenarioId).forUpdate().executeTakeFirst();
    if (!row) return undefined;
    const [record] = await this.attachScopes([mapDshScenario(row)]);
    return record;
  }

  public async insert(input: DshScenarioCreateInput): Promise<DshStandardScenarioRecord> {
    try {
      await this.database.insertInto('crm_dsh_standard_scenarios').values({
        scenario_id: input.scenarioId,
        title: input.title,
        category: input.category,
        business_system: input.businessSystem,
        scope_mode: input.scope.scopeMode,
        description: input.description,
        version: input.version,
        revision: input.revision,
        scenario_payload: JSON.stringify(input.scenarioPayload),
        preset_attachments: JSON.stringify(input.presetAttachments),
        status: input.status,
        created_by_platform_uid: input.createdByPlatformUid,
        created_by_crm_user: input.createdByCrmUser,
        updated_by_platform_uid: input.updatedByPlatformUid,
      }).executeTakeFirstOrThrow();
      await this.writeScope(input.scenarioId, input.scope);
    } catch (error) {
      throw mapWriteError(error, 'A standard scenario already exists for this scenarioId.');
    }
    return (await this.getById(input.scenarioId)) as DshStandardScenarioRecord;
  }

  public async update(scenarioId: string, patch: DshScenarioUpdatePatch): Promise<DshStandardScenarioRecord> {
    const result = await this.database.updateTable('crm_dsh_standard_scenarios').set({
      title: patch.title,
      category: patch.category,
      business_system: patch.businessSystem,
      scope_mode: patch.scope.scopeMode,
      description: patch.description,
      version: patch.version,
      revision: patch.revision,
      scenario_payload: JSON.stringify(patch.scenarioPayload),
      preset_attachments: JSON.stringify(patch.presetAttachments),
      status: patch.status,
      updated_by_platform_uid: patch.updatedByPlatformUid,
    }).where('scenario_id', '=', scenarioId).executeTakeFirst();
    if (result.numUpdatedRows === 0n) throw notFound('Standard scenario');
    await this.writeScope(scenarioId, patch.scope);
    return (await this.getById(scenarioId)) as DshStandardScenarioRecord;
  }

  /**
   * Replaces a scenario's grants in place: delete then insert, inside whatever transaction the
   * caller already opened. Both tables are primary-keyed on `(scenario_id, …)`, so the delete is a
   * single index range and the insert cannot duplicate a grant.
   *
   * An `ALL` scope clears the grants rather than keeping stale ones: leaving them behind would let
   * a later flip back to `RESTRICTED` silently restore access nobody re-approved.
   */
  private async writeScope(scenarioId: string, scope: DshScenarioScopeInput): Promise<void> {
    await this.database.deleteFrom('crm_dsh_scenario_business_units')
      .where('scenario_id', '=', scenarioId).execute();
    await this.database.deleteFrom('crm_dsh_scenario_users')
      .where('scenario_id', '=', scenarioId).execute();
    if (scope.scopeMode === 'ALL') return;
    if (scope.businessUnitApis.length > 0) {
      await this.database.insertInto('crm_dsh_scenario_business_units')
        .values(scope.businessUnitApis.map((businessUnitApi) => ({ scenario_id: scenarioId, business_unit_api: businessUnitApi })))
        .execute();
    }
    if (scope.allowedPlatformUserIds.length > 0) {
      await this.database.insertInto('crm_dsh_scenario_users')
        .values(scope.allowedPlatformUserIds.map((platformUserId) => ({ scenario_id: scenarioId, platform_user_id: platformUserId })))
        .execute();
    }
  }

  public async listFiles(scenarioId: string): Promise<readonly DshScenarioFileMetaRecord[]> {
    const rows = await this.database.selectFrom('crm_dsh_scenario_files')
      .select(['attachment_id', 'scenario_id', 'file_name', 'mime_type', 'file_size', 'sha256', 'created_at'])
      .where('scenario_id', '=', scenarioId).orderBy('created_at').orderBy('attachment_id').execute();
    return Object.freeze(rows.map((row) => mapDshScenarioFileMeta(row)));
  }

  public async getFile(scenarioId: string, attachmentId: string): Promise<DshScenarioFileContentRecord | undefined> {
    const row = await this.database.selectFrom('crm_dsh_scenario_files').selectAll()
      .where('scenario_id', '=', scenarioId).where('attachment_id', '=', attachmentId).executeTakeFirst();
    if (!row) return undefined;
    return Object.freeze({
      ...mapDshScenarioFileMeta(row),
      content: Buffer.isBuffer(row.file_content) ? row.file_content : Buffer.from(row.file_content),
    });
  }

  public async insertFile(input: DshScenarioFileInsert): Promise<DshScenarioFileMetaRecord> {
    await this.database.insertInto('crm_dsh_scenario_files').values({
      attachment_id: input.attachmentId,
      scenario_id: input.scenarioId,
      file_name: input.fileName,
      mime_type: input.mimeType,
      file_size: input.fileSize,
      sha256: input.sha256,
      file_content: input.content,
    }).executeTakeFirstOrThrow();
    const row = await this.database.selectFrom('crm_dsh_scenario_files')
      .select(['attachment_id', 'scenario_id', 'file_name', 'mime_type', 'file_size', 'sha256', 'created_at'])
      .where('attachment_id', '=', input.attachmentId).executeTakeFirstOrThrow();
    return mapDshScenarioFileMeta(row);
  }

  public async deleteFile(scenarioId: string, attachmentId: string): Promise<boolean> {
    const result = await this.database.deleteFrom('crm_dsh_scenario_files')
      .where('scenario_id', '=', scenarioId).where('attachment_id', '=', attachmentId).executeTakeFirst();
    return result.numDeletedRows > 0n;
  }

  public async deleteFilesForScenario(scenarioId: string): Promise<number> {
    const result = await this.database.deleteFrom('crm_dsh_scenario_files')
      .where('scenario_id', '=', scenarioId).executeTakeFirst();
    return Number(result.numDeletedRows);
  }
}

/**
 * Business units (DSH-02).
 *
 * `business_unit_api` is the identifier every visibility decision compares, so the update path has
 * no way to express a new one: renaming a business unit is a `label` change and nothing else. This
 * is what lets an operator fix a display name without re-auditing a single scenario grant.
 *
 * Deletion is physical and guarded by the caller's reference counts. Disabling a unit is a
 * different operation: a disabled unit stops appearing in pickers but still resolves for the
 * scenarios already granted to it, so it can never be used as a substitute for "remove access".
 */
export class MySqlBusinessUnitRepository implements BusinessUnitRepository {
  public constructor(private readonly database: Executor) {}

  public async list(includeDisabled: boolean): Promise<readonly BusinessUnitRecord[]> {
    let query = this.database.selectFrom('sfoa_business_unit').selectAll();
    if (!includeDisabled) query = query.where('enabled', '=', 1);
    const rows = await query.orderBy('business_unit_api').execute();
    return Object.freeze(rows.map(mapBusinessUnit));
  }

  public async getByApi(businessUnitApi: string): Promise<BusinessUnitRecord | undefined> {
    const row = await this.database.selectFrom('sfoa_business_unit').selectAll()
      .where('business_unit_api', '=', businessUnitApi).executeTakeFirst();
    return row ? mapBusinessUnit(row) : undefined;
  }

  public async findExistingApis(businessUnitApis: readonly string[]): Promise<readonly string[]> {
    if (businessUnitApis.length === 0) return Object.freeze([]);
    const rows = await this.database.selectFrom('sfoa_business_unit').select('business_unit_api')
      .where('business_unit_api', 'in', [...businessUnitApis]).execute();
    return Object.freeze(rows.map((row) => row.business_unit_api));
  }

  public async create(input: BusinessUnitCreateInput): Promise<BusinessUnitRecord> {
    try {
      await this.database.insertInto('sfoa_business_unit').values({
        business_unit_api: input.businessUnitApi,
        label: input.label,
        enabled: input.enabled,
        remark: input.remark,
      }).executeTakeFirstOrThrow();
    } catch (error) {
      throw mapWriteError(error, 'A business unit already exists for this API code.');
    }
    return (await this.getByApi(input.businessUnitApi)) as BusinessUnitRecord;
  }

  public async update(businessUnitApi: string, input: BusinessUnitUpdateInput): Promise<BusinessUnitRecord> {
    const result = await this.database.updateTable('sfoa_business_unit').set({
      label: input.label,
      enabled: input.enabled,
      remark: input.remark,
      row_version: sql`row_version + 1`,
    }).where('business_unit_api', '=', businessUnitApi)
      .where('row_version', '=', input.rowVersion).executeTakeFirst();
    if (result.numUpdatedRows === 0n) {
      if (!(await this.getByApi(businessUnitApi))) throw notFound('Business unit');
      throw concurrentModification();
    }
    return (await this.getByApi(businessUnitApi)) as BusinessUnitRecord;
  }

  public async delete(businessUnitApi: string, rowVersion: string): Promise<void> {
    const result = await this.database.deleteFrom('sfoa_business_unit')
      .where('business_unit_api', '=', businessUnitApi)
      .where('row_version', '=', rowVersion).executeTakeFirst();
    if (result.numDeletedRows === 0n) {
      if (!(await this.getByApi(businessUnitApi))) throw notFound('Business unit');
      throw concurrentModification();
    }
  }

  public async countScenarioReferences(businessUnitApi: string): Promise<number> {
    const row = await this.database.selectFrom('crm_dsh_scenario_business_units')
      .select(sql<string>`COUNT(*)`.as('count'))
      .where('business_unit_api', '=', businessUnitApi).executeTakeFirstOrThrow();
    return Number(row.count);
  }

  public async countUserReferences(businessUnitApi: string): Promise<number> {
    const row = await this.database.selectFrom('sfoa_platform_user')
      .select(sql<string>`COUNT(*)`.as('count'))
      .where('business_unit_api', '=', businessUnitApi).executeTakeFirstOrThrow();
    return Number(row.count);
  }
}

/**
 * The platform-user registry (DSH-02).
 *
 * This class never reads `sfoa_identity_route`: a non-Salesforce user has no route row, and joining
 * one in would silently hide exactly the users this table exists to represent. Whether a person can
 * run a Salesforce tool is a separate question answered by a separate repository.
 */
export class MySqlPlatformUserRepository implements PlatformUserRepository {
  public constructor(private readonly database: Executor) {}

  public async list(options: PlatformUserListOptions): Promise<TotalPage<PlatformUserRecord>> {
    const keyword = options.keyword?.trim();
    const condition = keyword ? platformUserKeywordCondition(keyword) : undefined;
    let rowsQuery = this.database.selectFrom('sfoa_platform_user').selectAll();
    let countQuery = this.database.selectFrom('sfoa_platform_user')
      .select(sql<string>`COUNT(*)`.as('count'));
    if (condition) {
      rowsQuery = rowsQuery.where(condition);
      countQuery = countQuery.where(condition);
    }
    if (options.includeDisabled !== true) {
      rowsQuery = rowsQuery.where('enabled', '=', 1);
      countQuery = countQuery.where('enabled', '=', 1);
    }
    if (options.businessUnitApi !== undefined) {
      rowsQuery = rowsQuery.where('business_unit_api', '=', options.businessUnitApi);
      countQuery = countQuery.where('business_unit_api', '=', options.businessUnitApi);
    }
    if (options.unclassified === true) {
      rowsQuery = rowsQuery.where('business_unit_api', 'is', null);
      countQuery = countQuery.where('business_unit_api', 'is', null);
    }
    const [rows, count] = await Promise.all([
      rowsQuery.orderBy('platform_user_id').limit(options.limit).offset(options.offset).execute(),
      countQuery.executeTakeFirstOrThrow(),
    ]);
    const items = Object.freeze(rows.map(mapPlatformUser));
    const total = Number(count.count);
    const hasMore = options.offset + items.length < total;
    return Object.freeze({
      items,
      total,
      limit: options.limit,
      offset: options.offset,
      count: items.length,
      hasMore,
      nextOffset: hasMore ? options.offset + items.length : null,
    });
  }

  public async getByPlatformUserId(platformUserId: string): Promise<PlatformUserRecord | undefined> {
    const row = await this.database.selectFrom('sfoa_platform_user').selectAll()
      .where('platform_user_id', '=', platformUserId).executeTakeFirst();
    return row ? mapPlatformUser(row) : undefined;
  }

  public async create(input: PlatformUserCreateInput): Promise<PlatformUserRecord> {
    try {
      await this.database.insertInto('sfoa_platform_user').values({
        platform_user_id: input.platformUserId,
        user_name: input.userName,
        business_unit_api: input.businessUnitApi,
        enabled: input.enabled,
        source: input.source,
        remark: input.remark,
      }).executeTakeFirstOrThrow();
    } catch (error) {
      throw mapWriteError(error, 'A platform user profile already exists for this platform user.');
    }
    return (await this.getByPlatformUserId(input.platformUserId)) as PlatformUserRecord;
  }

  public async update(platformUserId: string, input: PlatformUserUpdateInput): Promise<PlatformUserRecord> {
    const result = await this.database.updateTable('sfoa_platform_user').set({
      user_name: input.userName,
      business_unit_api: input.businessUnitApi,
      enabled: input.enabled,
      remark: input.remark,
      row_version: sql`row_version + 1`,
    }).where('platform_user_id', '=', platformUserId)
      .where('row_version', '=', input.rowVersion).executeTakeFirst();
    if (result.numUpdatedRows === 0n) {
      if (!(await this.getByPlatformUserId(platformUserId))) throw notFound('Platform user');
      throw concurrentModification();
    }
    return (await this.getByPlatformUserId(platformUserId)) as PlatformUserRecord;
  }

  public async delete(platformUserId: string, rowVersion: string): Promise<void> {
    const result = await this.database.deleteFrom('sfoa_platform_user')
      .where('platform_user_id', '=', platformUserId)
      .where('row_version', '=', rowVersion).executeTakeFirst();
    if (result.numDeletedRows === 0n) {
      if (!(await this.getByPlatformUserId(platformUserId))) throw notFound('Platform user');
      throw concurrentModification();
    }
  }
}

export function createMySqlRepositories(database: Executor): ControlPlaneRepositoriesWithAuditTrace {
  const auditRepository = new MySqlAuditRepository(database);
  return Object.freeze({
    identityRoutes: new MySqlIdentityRouteRepository(database),
    identityCredentials: new MySqlIdentityCredentialRepository(database),
    tools: new MySqlToolControlRepository(database),
    dmlPolicies: new MySqlDmlPolicyRepository(database),
    attachmentStaging: new MySqlAttachmentStagingRepository(database),
    managedDmlFieldRules: new MySqlManagedDmlFieldRuleRepository(database),
    diagnostic: new MySqlDiagnosticConfigRepository(database),
    runtimeSettings: new MySqlRuntimeSettingRepository(database),
    audits: auditRepository,
    auditTraces: auditRepository,
    dshScenarios: new MySqlDshScenarioRepository(database),
    businessUnits: new MySqlBusinessUnitRepository(database),
    platformUsers: new MySqlPlatformUserRepository(database),
  });
}

export async function loadMySqlRequestPolicySnapshot(
  database: Kysely<ControlPlaneDatabase>,
  platformUserId: string,
): Promise<RequestPolicySnapshot> {
  try {
    return await database.transaction().setIsolationLevel('repeatable read').execute(async (transaction) => {
      const repositories = createMySqlRepositories(transaction);
      const [identityRoute, governance] = await Promise.all([
        repositories.identityRoutes.getByPlatformUserId(platformUserId),
        loadGlobalGovernance(repositories),
      ]);
      const { diagnostic } = governance;
      if (diagnostic?.enabled) {
        const userNames = await repositories.identityRoutes.listActiveSalesforceUsernames();
        const diagnosticName = normalizeSalesforceUsername(diagnostic.salesforceUsername);
        if (userNames.some((name) => normalizeSalesforceUsername(name) === diagnosticName)) {
          throw new ControlPlaneError(
            'MCP_CONTROL_PLANE_CONFIGURATION_INVALID',
            'The enabled Diagnostic Salesforce username conflicts with an active USER route.',
          );
        }
      }
      return freezeSnapshot({
        ...governance,
        identityRoute: identityRoute ?? null,
      });
    });
  } catch (error) {
    if (error instanceof ControlPlaneError) throw error;
    throw toControlPlaneError(error);
  }
}

/** Global catalog only: deliberately never reads an identity route, including diagnostic route checks. */
export async function loadMySqlDiscoveryPolicySnapshot(
  database: Kysely<ControlPlaneDatabase>,
): Promise<RuntimeDiscoveryPolicySnapshot> {
  try {
    return await database.transaction().setIsolationLevel('repeatable read').execute(
      (transaction) => loadGlobalGovernance(createMySqlRepositories(transaction)),
    );
  } catch (error) {
    if (error instanceof ControlPlaneError) throw error;
    throw toControlPlaneError(error);
  }
}

async function loadGlobalGovernance(repositories: ControlPlaneRepositories): Promise<RuntimeDiscoveryPolicySnapshot> {
  const [enabledTools, dmlPolicies, diagnostic, runtimeSettings] = await Promise.all([
    repositories.tools.listEnabledNames(),
    repositories.dmlPolicies.listEnabled(),
    repositories.diagnostic.get(),
    repositories.runtimeSettings.list(),
  ]);
  const managedDmlFieldRules = await repositories.managedDmlFieldRules
    .listEnabledByDmlPolicyIds(dmlPolicies.map((policy) => policy.id));
  return freezeSnapshot({
    mode: 'mysql', loadedAt: new Date().toISOString(), enabledTools, dmlPolicies, managedDmlFieldRules,
    diagnostic: diagnostic?.enabled ? diagnostic : null,
    runtimeSettings: Object.fromEntries(runtimeSettings.map((setting) => [setting.settingKey, setting.settingValue])),
  });
}

function mapDshScenario(row: Selectable<DshStandardScenarioTable>): DshStandardScenarioRecord {
  const status = DSH_SCENARIO_STATUSES.find((candidate) => candidate === row.status);
  if (!status) {
    throw new ControlPlaneError(
      'MCP_CONTROL_PLANE_CONFIGURATION_INVALID',
      `Stored DSH standard scenario ${row.scenario_id} has an unsupported status.`,
    );
  }
  const scopeMode = DSH_SCENARIO_SCOPE_MODES.find((candidate) => candidate === row.scope_mode);
  if (!scopeMode) {
    throw new ControlPlaneError(
      'MCP_CONTROL_PLANE_CONFIGURATION_INVALID',
      `Stored DSH standard scenario ${row.scenario_id} has an unsupported scope mode.`,
    );
  }
  const scenarioPayload = parseStoredJson(row.scenario_payload);
  return Object.freeze({
    scenarioId: row.scenario_id,
    title: row.title,
    category: row.category,
    // Column first, then the payload copy, then the default — the same order the write path uses.
    // Reading is lenient on purpose: one unusable stored value must not blank the whole catalogue.
    businessSystem: readDshBusinessSystem(row.business_system)
      ?? readDshPayloadBusinessSystem(scenarioPayload)
      ?? DSH_SCENARIO_DEFAULT_BUSINESS_SYSTEM,
    description: row.description,
    version: row.version,
    revision: Number(row.revision),
    scenarioPayload,
    presetAttachments: mapDshPresetAttachments(row.scenario_id, row.preset_attachments),
    status,
    scopeMode,
    // Grants live in their own tables and are attached by the repository after the row read; a
    // bare map is the honest "not loaded yet" state, never "this scenario has no grants".
    businessUnitApis: Object.freeze([]),
    allowedPlatformUserIds: Object.freeze([]),
    createdByPlatformUid: row.created_by_platform_uid,
    createdByCrmUser: row.created_by_crm_user,
    updatedByPlatformUid: row.updated_by_platform_uid,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  });
}

/**
 * `preset_attachments` is derived metadata: the authoritative bytes live in
 * `crm_dsh_scenario_files`. One unreadable entry is therefore dropped instead of failing the
 * whole catalogue (which would blank the plugin's home screen and the Admin list); the next
 * write rebuilds the array from the file table.
 */
function mapDshPresetAttachments(
  scenarioId: string,
  raw: string | null,
): readonly DshScenarioAttachmentMeta[] {
  const parsed = raw === null ? null : parseStoredJson(raw);
  if (!Array.isArray(parsed)) return Object.freeze([]);
  const items: DshScenarioAttachmentMeta[] = [];
  for (const entry of parsed) {
    if (typeof entry !== 'object' || entry === null) continue;
    const value = entry as Record<string, unknown>;
    const attachmentId = typeof value.attachmentId === 'string' ? value.attachmentId : undefined;
    const fileName = typeof value.fileName === 'string' ? value.fileName : undefined;
    const mimeType = typeof value.mimeType === 'string' ? value.mimeType : undefined;
    const fileSize = typeof value.fileSize === 'number' ? value.fileSize : undefined;
    const sha256 = typeof value.sha256 === 'string' ? value.sha256 : undefined;
    if (!attachmentId || !fileName || !mimeType || fileSize === undefined || !sha256) continue;
    items.push(Object.freeze({
      attachmentId,
      fileName,
      mimeType,
      fileSize,
      sha256,
      // Always recomputed from the owning ids: a stored absolute URL would go stale on a host move.
      downloadUrl: dshScenarioDownloadPath(scenarioId, attachmentId),
    }));
  }
  return Object.freeze(items);
}

function mapDshScenarioFileMeta(
  row: Omit<Selectable<DshScenarioFileTable>, 'file_content'>,
): DshScenarioFileMetaRecord {
  return Object.freeze({
    attachmentId: row.attachment_id,
    scenarioId: row.scenario_id,
    fileName: row.file_name,
    mimeType: row.mime_type,
    fileSize: Number(row.file_size),
    sha256: row.sha256,
    createdAt: toIso(row.created_at),
  });
}

function mapIdentityRoute(row: Selectable<IdentityRouteTable>): IdentityRouteRecord {  return Object.freeze({
    id: String(row.id), platformUserId: row.platform_user_id, userName: row.user_name,
    salesforceUsername: row.salesforce_username,
    enabled: Boolean(row.enabled),
    canManageDshScenarios: Boolean(row.can_manage_dsh_scenarios),
    remark: row.remark, rowVersion: String(row.row_version),
    createdAt: toIso(row.created_at), updatedAt: toIso(row.updated_at),
  });
}

function mapIdentityCredential(row: Selectable<IdentityCredentialTable>): IdentityCredentialRecord {
  if (row.credential_type !== 'USER_BOUND' || (row.status !== 'ACTIVE' && row.status !== 'REVOKED')) {
    throw new ControlPlaneError('MCP_CONTROL_PLANE_CONFIGURATION_INVALID', 'Stored identity credential type or status is invalid.');
  }
  return Object.freeze({
    id: String(row.id),
    identityRouteId: String(row.identity_route_id),
    credentialType: row.credential_type,
    tokenHash: row.token_hash,
    tokenCiphertext: row.token_ciphertext,
    tokenLast4: row.token_last4,
    status: row.status,
    generatedAt: toIso(row.generated_at),
    lastUsedAt: row.last_used_at ? toIso(row.last_used_at) : null,
    revokedAt: row.revoked_at ? toIso(row.revoked_at) : null,
    rowVersion: String(row.row_version),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  });
}

function mapTool(row: Selectable<ToolControlTable>): ToolControlRecord {
  return Object.freeze({
    id: String(row.id), toolName: row.tool_name, enabled: Boolean(row.enabled), remark: row.remark,
    rowVersion: String(row.row_version), createdAt: toIso(row.created_at), updatedAt: toIso(row.updated_at),
  });
}

function mapDml(row: Selectable<DmlPolicyTable>): DmlPolicyRecord {
  return Object.freeze({
    id: String(row.id), objectApiName: row.object_api_name, allowCreate: Boolean(row.allow_create),
    allowUpdate: Boolean(row.allow_update), attachmentEnabled: Boolean(row.attachment_enabled), enabled: Boolean(row.enabled), remark: row.remark,
    rowVersion: String(row.row_version), createdAt: toIso(row.created_at), updatedAt: toIso(row.updated_at),
  });
}

function mapAttachmentStaging(row: Selectable<AttachmentStagingTable>): AttachmentStagingRecord {
  return Object.freeze({
    id: String(row.id),
    attachmentRef: row.attachment_ref,
    platformUserId: row.platform_user_id,
    sourceChannel: row.source_channel,
    runId: row.run_id,
    fileName: row.file_name,
    mimeType: row.mime_type,
    byteSize: Number(row.byte_size),
    contentSha256: row.content_sha256,
    stagedPath: row.staged_path,
    state: row.state,
    failureCode: row.failure_code,
    createdAt: toIso(row.created_at),
    expiresAt: toIso(row.expires_at),
    consumedAt: row.consumed_at ? toIso(row.consumed_at) : null,
    bytesRemovedAt: row.bytes_removed_at ? toIso(row.bytes_removed_at) : null,
  });
}

function mapManagedDmlFieldRule(row: Selectable<DmlManagedFieldRuleTable>): ManagedDmlFieldRuleRecord {
  return Object.freeze({
    id: String(row.id),
    dmlPolicyId: String(row.dml_policy_id),
    targetFieldApiName: row.target_field_api_name,
    strategy: managedDmlFieldStrategySchema.parse(row.strategy),
    applyOnCreate: Boolean(row.apply_on_create),
    applyOnUpdate: Boolean(row.apply_on_update),
    lookupObjectApiName: row.lookup_object_api_name,
    lookupMatchFieldApiName: row.lookup_match_field_api_name,
    enabled: Boolean(row.enabled),
    remark: row.remark,
    rowVersion: String(row.row_version),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  });
}

function mapDiagnostic(row: Selectable<DiagnosticConfigTable>): DiagnosticConfigRecord {
  return Object.freeze({
    id: '1', salesforceUsername: row.salesforce_username, enabled: Boolean(row.enabled),
    verificationStatus: diagnosticVerificationStatusSchema.parse(row.verification_status),
    lastVerifiedAt: row.last_verified_at ? toIso(row.last_verified_at) : null,
    lastErrorCode: row.last_error_code, lastErrorMessageSafe: row.last_error_message_safe,
    testMetadataType: row.test_metadata_type, testMetadataFullName: row.test_metadata_full_name,
    rowVersion: String(row.row_version), createdAt: toIso(row.created_at), updatedAt: toIso(row.updated_at),
  });
}

function mapRuntimeSetting(row: Selectable<RuntimeSettingTable>): RuntimeSettingRecord {
  const key = RUNTIME_SETTING_KEYS.find((candidate) => candidate === row.setting_key);
  if (!key) throw new ControlPlaneError('MCP_CONTROL_PLANE_CONFIGURATION_INVALID', `Unknown runtime setting in database: ${row.setting_key}.`);
  return Object.freeze({ settingKey: key, settingValue: parseJson(row.setting_value_json), rowVersion: String(row.row_version), updatedAt: toIso(row.updated_at) });
}

function page<T>(rows: readonly T[], options: ListOptions): Page<T> {
  const hasMore = rows.length > options.limit;
  const items = Object.freeze(rows.slice(0, options.limit));
  return Object.freeze({
    items, limit: options.limit, offset: options.offset, count: items.length, hasMore,
    nextOffset: hasMore ? options.offset + items.length : null,
  });
}

function mapBusinessUnit(row: Selectable<BusinessUnitTable>): BusinessUnitRecord {
  return Object.freeze({
    id: String(row.id),
    businessUnitApi: row.business_unit_api,
    label: row.label,
    enabled: Boolean(row.enabled),
    remark: row.remark,
    rowVersion: String(row.row_version),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  });
}

function mapPlatformUser(row: Selectable<PlatformUserTable>): PlatformUserRecord {
  const source = PLATFORM_USER_SOURCES.find((candidate) => candidate === row.source);
  if (!source) {
    throw new ControlPlaneError(
      'MCP_CONTROL_PLANE_CONFIGURATION_INVALID',
      `Stored platform user ${row.platform_user_id} has an unsupported source.`,
    );
  }
  return Object.freeze({
    id: String(row.id),
    platformUserId: row.platform_user_id,
    userName: row.user_name,
    businessUnitApi: row.business_unit_api,
    enabled: Boolean(row.enabled),
    source,
    remark: row.remark,
    rowVersion: String(row.row_version),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  });
}

function platformUserKeywordCondition(keyword: string) {
  const escaped = keyword.toLocaleLowerCase('en-US').replace(/[!%_]/gu, (value) => `!${value}`);
  const pattern = `%${escaped}%`;
  return sql<boolean>`(
    LOWER(platform_user_id) LIKE ${pattern} ESCAPE '!'
    OR LOWER(user_name) LIKE ${pattern} ESCAPE '!'
    OR LOWER(remark) LIKE ${pattern} ESCAPE '!'
  )`;
}

function identityRouteKeywordCondition(keyword: string) {
  const escaped = keyword.toLocaleLowerCase('en-US').replace(/[!%_]/gu, (value) => `!${value}`);
  const pattern = `%${escaped}%`;
  return sql<boolean>`(
    LOWER(platform_user_id) LIKE ${pattern} ESCAPE '!'
    OR LOWER(user_name) LIKE ${pattern} ESCAPE '!'
    OR LOWER(salesforce_username) LIKE ${pattern} ESCAPE '!'
    OR LOWER(remark) LIKE ${pattern} ESCAPE '!'
  )`;
}

async function assertOptimisticResult(
  count: bigint,
  id: string,
  repository: IdentityRouteRepository,
): Promise<void> {
  if (count > 0n) return;
  if (!(await repository.getById(id))) throw notFound('Identity route');
  throw concurrentModification();
}

function parseJson(value: string | null): unknown {
  if (value === null) return null;
  try { return JSON.parse(value) as unknown; } catch { throw new ControlPlaneError('MCP_CONTROL_PLANE_CONFIGURATION_INVALID', 'Stored JSON is invalid.'); }
}

/**
 * JSON columns are returned as text by the Kysely MySQL dialect, but an adapter may already have
 * decoded them. Both shapes are accepted; only unparseable text is a configuration defect.
 */
function parseStoredJson(value: string | object | null): unknown {
  if (value === null) return null;
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    throw new ControlPlaneError('MCP_CONTROL_PLANE_CONFIGURATION_INVALID', 'Stored JSON is invalid.');
  }
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapWriteError(error: unknown, conflictMessage: string): ControlPlaneError {
  if (error instanceof ControlPlaneError) return error;
  if (isMysqlError(error) && (error.code === 'ER_DUP_ENTRY' || error.errno === 1062)) {
    return new ControlPlaneError('MCP_CONTROL_PLANE_CONFLICT', conflictMessage, { cause: error });
  }
  return toControlPlaneError(error);
}

function isMysqlError(error: unknown): error is Readonly<{ code?: string; errno?: number }> {
  return typeof error === 'object' && error !== null && ('code' in error || 'errno' in error);
}

function notFound(entity: string): ControlPlaneError {
  return new ControlPlaneError('MCP_CONTROL_PLANE_NOT_FOUND', `${entity} was not found.`);
}

function concurrentModification(): ControlPlaneError {
  return new ControlPlaneError('MCP_ADMIN_CONCURRENT_MODIFICATION', 'The configuration changed since it was loaded. Refresh and retry with the current rowVersion.');
}
